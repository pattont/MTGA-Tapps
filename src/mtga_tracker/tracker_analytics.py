"""Analytics-related CardTracker mixin methods."""

from __future__ import annotations

import json
import re
import sqlite3
import sys
import threading
import time
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from .analytics import AnalyticsStore, SessionSnapshot
from . import (
    deck_names,
    deck_names_file,
    deck_names_games,
    game_delete,
    game_derived,
    own_deck_names,
)
from .analytics_persistence import (
    analytics_card_base_name,
    persist_card_summary,
    persist_commanders,
    persist_drawn_cards,
    persist_mulligan_hands,
    persist_opening_hand,
    persist_submitted_deck,
)
from .format_normalizer import (
    deck_pool,
    is_direct_challenge_format,
    is_jump_in_format,
    is_midweek_format,
    is_momir_format,
    is_welcome_deck_format,
    normalize_match_format,
)
from .deck_llm import identify_deck, is_deck_llm_enabled
from .colors import BASIC_LAND_COLORS, HYBRID, deck_color_evidence
from .inventory import iter_inventory_snapshots, parse_inventory_snapshot
from .overlay_state import build_overlay_state, idle_overlay_state
from .rank_progress import (
    iter_constructed_rank_snapshots,
    parse_constructed_rank_snapshot,
    parse_limited_rank_snapshot,
)
from .replay_capture import REPLAY_VERSION, GameplayEvent, PendingEventRow, ReplayFact, replay_safe
from .replay_capture_events import ReplayEventsMixin
from .settings import TRACKED_MODE_DEFAULTS, tracked_modes
from .state import CardEvent


#: How each optional game mode is recognized, in the order a reason is named.
_MODE_TESTS = (
    ("jump_in", is_jump_in_format),
    ("midweek_magic", is_midweek_format),
    ("momir", is_momir_format),
    ("welcome_deck", is_welcome_deck_format),
    ("direct_challenge", is_direct_challenge_format),
)

#: What the console calls a game left out because its mode is not saved.
UNTRACKED_MODE_LABELS = {
    "practice": "practice game vs Sparky",
    "jump_in": "Jump In",
    "midweek_magic": "Midweek Magic",
    "momir": "Momir",
    "welcome_deck": "Welcome Deck Duels",
    "direct_challenge": "Direct Challenge",
}


def _momir_saved() -> bool:
    """Settings → Saved game modes' Momir box, for a raw payload that names Momir."""
    try:
        return tracked_modes()["momir"]
    except Exception:  # noqa: BLE001 - an unreadable settings file keeps the default
        return TRACKED_MODE_DEFAULTS["momir"]


def _deck_ai_types(raw_format: Optional[str]) -> List[str]:
    """The deck types Deck AI may answer with for a game of ``raw_format``: the
    deck-names file's types for its pool (``deck_names.deck_types``), or the six
    roles for a format with no pool or when the file cannot be read."""
    pool = deck_pool(raw_format) if isinstance(raw_format, str) else None
    try:
        deck_file = deck_names_file.current() if pool is not None else None
    except Exception:
        deck_file = None
    return deck_names.deck_types(deck_file, pool)


def _log_deck_ai_usage(db_path: Any, completion: Any) -> None:
    """One Deck AI request into the AI usage log (Settings → AI's monthly
    total), priced from the cached price list. Runs on Deck AI's thread and
    never raises: a failed write is reported once by ai_usage and dropped."""
    if db_path is None:
        return
    try:
        from . import ai_prices, ai_usage

        price = (
            None if completion.local else ai_prices.price_for(completion.provider, completion.model)
        )
        ai_usage.log_usage(
            Path(db_path),
            kind="deck_name",
            provider=completion.provider,
            model=completion.model,
            local=completion.local,
            completion=completion,
            input_chars=completion.input_chars,
            price=price,
        )
    except Exception:  # noqa: BLE001 - the usage log never costs Deck AI anything
        return


class TrackerAnalyticsMixin(ReplayEventsMixin):
    """SQLite analytics and dashboard persistence helpers used by CardTracker."""

    def _is_bot_match(self) -> bool:
        """Return True for MTGA bot matches that should stay out of analytics."""
        opponent_name = str(self.game_state.opponent_display_name or "").strip().lower()
        if opponent_name == "sparky":
            return True
        format_text = str(self.game_state.format_str or "").strip().lower()
        return format_text.startswith("aibotmatch")

    def _is_untracked_match(self) -> bool:
        """Return True for matches intentionally excluded from saved analytics."""
        return self._untracked_mode_reason() is not None or self.game_state.mid_game_attach

    def _untracked_mode_reason(self) -> Optional[str]:
        """Name the game mode that keeps this match out of history, or None.

        Jump In, Midweek Magic, Momir, Welcome Deck Duels and practice games
        vs Sparky are left out unless switched on in Settings → Saved
        game modes; Direct Challenge games are saved unless switched off.
        A match of two modes (Momir in Midweek Magic) is saved only when both
        are on. Both the resolved format and the raw queue/event name are
        checked: a Jump In game can persist with format "Unknown" while the
        event name still says Jump_In_MSH.
        """
        modes = self._game_modes()
        if not modes:
            return None
        saved = self._saved_game_modes()
        for mode in modes:
            if not saved.get(mode, False):
                return UNTRACKED_MODE_LABELS[mode]
        return None

    def _game_modes(self) -> List[str]:
        """The optional game modes this match belongs to (``TRACKED_MODE_DEFAULTS`` keys)."""
        state = self.game_state
        values = (state.format_str, state.player_deck_event_name)
        modes = [mode for mode, test in _MODE_TESTS if any(test(value) for value in values)]
        if self._is_bot_match():
            modes.insert(0, "practice")
        return modes

    def _saved_game_modes(self) -> Dict[str, bool]:
        """Settings → Saved game modes, read once per game.

        Read the first time the game is seen to belong to an optional mode,
        so flipping a box mid-game never saves half a game; it applies from
        the next game. An unreadable settings file keeps the defaults.
        """
        state = self.game_state
        if state.saved_game_modes is None:
            try:
                state.saved_game_modes = tracked_modes()
            except Exception:  # noqa: BLE001 - an unreadable settings file keeps the defaults
                state.saved_game_modes = dict(TRACKED_MODE_DEFAULTS)
        return state.saved_game_modes

    def _session_snapshot(self) -> SessionSnapshot:
        """Return the current session counters for analytics persistence."""
        return SessionSnapshot(
            session_id=self.session_id,
            started_at=self.session_start_time,
            games_played=self.session_games_played,
            wins=self.session_wins,
            losses=self.session_losses,
            draws=getattr(self, "session_draws", 0),
            unknown_results=self.session_unknown,
            runtime_seconds=self._session_play_runtime_seconds(),
        )

    def _analytics_store(self) -> AnalyticsStore:
        """Return an AnalyticsStore aligned with the current DB path."""
        path = getattr(self, "_console_db_path", None)
        store = getattr(self, "analytics", None)
        store_path = getattr(store, "path", None)
        desired_path = Path(path) if path is not None else None
        if store is None or store_path != desired_path:
            if store is not None:
                store.close()
            store = AnalyticsStore(desired_path)
            self.analytics = store
        return store

    def _record_console_log(self, text: str, style: Optional[str] = None) -> None:
        """Best-effort persistent storage for terminal output."""
        if self._is_untracked_match():
            # Nothing of an untracked match (Jump In, Midweek Magic, Momir,
            # Welcome Deck Duels, practice vs Sparky) is saved as history.
            # The live row is not history: it is what the overlay and the
            # Live Scoreboard show right now, and a practice game has a
            # library and odds like any other. Keep it current.
            self._write_live_status_only()
            return
        try:
            now = self._now()
            elapsed_seconds = None
            if self.game_state.game_start_time is not None:
                elapsed_seconds = max(
                    0, int((now - self.game_state.game_start_time).total_seconds())
                )
            if (
                getattr(self, "_replay_depth", 0) > 0
                and self.game_state.game_start_time
                and not self.game_state.match_complete
            ):
                self.__dict__.setdefault("_console_batch", []).append(
                    (
                        self.session_id,
                        now.isoformat(),
                        self.game_state.game_start_time.isoformat(),
                        elapsed_seconds,
                        self.game_state.turn_number or None,
                        self.game_state.active_player,
                        style,
                        text,
                        self.game_state.player_life,
                        self.game_state.opponent_life,
                    )
                )
                return
            self._analytics_store().record_console_log(
                self._session_snapshot(),
                created_at=now,
                match_started_at=self.game_state.game_start_time,
                elapsed_seconds=elapsed_seconds,
                turn_number=self.game_state.turn_number or None,
                active_player=self.game_state.active_player,
                style=style,
                text=text,
                player_life=self.game_state.player_life,
                opponent_life=self.game_state.opponent_life,
                live=self._live_status_snapshot(now),
            )
        except (OSError, sqlite3.Error, TypeError, ValueError):
            self._capture_issue("write_errors")

    def _write_live_status_only(self) -> None:
        """Replace the live row without recording a console line."""
        try:
            self._analytics_store().write_live_status(self._live_status_snapshot(self._now()))
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _capture_json(self):
        counts = dict(self.game_state.capture_counts)
        if self.game_state.mid_game_attach:
            counts["mid_game"] = 1
        elif self._is_untracked_match():
            counts["excluded"] = 1
        if getattr(self, "_detailed_logs_last_state", None) is False:
            counts["disabled"] = 1
        return json.dumps(counts, separators=(",", ":")) if counts else None

    def _live_status_snapshot(self, now: Optional[datetime] = None) -> Dict[str, Any]:
        """Current-state row for live_status (the dashboard's Live Log page)."""
        g = self.game_state
        in_game = bool(g.in_match and g.game_start_time and not g.match_complete)
        active_role: Optional[str] = None
        if g.active_player is not None:
            if g.active_player == g.player_seat_id:
                active_role = "player"
            elif g.active_player == g.opponent_seat_id:
                active_role = "opponent"
        on_play: Optional[int] = None
        if g.first_player_seat is not None and g.player_seat_id is not None:
            on_play = 1 if g.first_player_seat == g.player_seat_id else 0
        game_id: Optional[str] = None
        match_id: Optional[str] = None
        if in_game:
            try:
                match_id = self._current_match_id()
                game_id = self._current_game_id()
            except Exception:
                pass
        format_label: Optional[str] = None
        if g.format_str and g.format_str != "Unknown":
            try:
                # Friendly label ("Standard Best-of-3 Ranked"), same family the
                # dashboard's Recent Games shows — not the raw queue string.
                format_label = self._friendly_format_label()
            except Exception:
                format_label = g.format_str
        draw_stats = self._live_draw_stats() if in_game else None
        deck_stats = self._live_deck_land_stats() if in_game else None
        row: Dict[str, Any] = {
            "session_id": self.session_id,
            "updated_at": (now or self._now()).isoformat(),
            "in_game": 1 if in_game else 0,
            "capture_json": self._capture_json(),
            "bookmarkable": int(bool(game_id) and not self._is_untracked_match()),
            "player_colors": (
                self._live_colors_with_commanders(self.player_cards, g.player_commanders)
                if in_game
                else None
            ),
            "opponent_colors": (
                self._live_colors_with_commanders(self.opponent_cards, g.opponent_commanders)
                if in_game
                else None
            ),
            # Live scoreboard extras: lands played per side, when the current
            # turn started (for the turn timer), the player's live land/draw
            # numbers (for the draw-quality strip), and the opponent's
            # revealed cards (for the archetype guess).
            "player_lands": (
                self._live_lands_played(self._cards_played(player=True)) if in_game else None
            ),
            "opponent_lands": (
                self._live_lands_played(self._cards_played(player=False)) if in_game else None
            ),
            "turn_started_at": (
                g.turn_started_at.isoformat() if in_game and g.turn_started_at else None
            ),
            "lands_seen": draw_stats[0] if draw_stats else None,
            "cards_seen": draw_stats[1] if draw_stats else None,
            "ramped_lands": draw_stats[2] if draw_stats else None,
            "deck_size": deck_stats[0] if deck_stats else None,
            "deck_lands": deck_stats[1] if deck_stats else None,
            "opponent_cards": (self._live_opponent_card_names() if in_game else None),
            # Stream Kit: the opponent's played cards with types and costs, and
            # the player's flood/screw reading so far (Game Detail's math).
            "opponent_seen": (self._live_opponent_seen() if in_game else None),
            "draw_quality": None,
            "match_id": match_id,
            "game_id": game_id,
            "format": format_label,
            "match_type": g.match_type,
            "game_number": g.game_number,
            "player_name": g.player_display_name,
            "opponent_name": g.opponent_display_name,
            "deck_name": g.player_deck_name,
            "turn_number": g.turn_number or None,
            "active_role": active_role,
            "on_play": on_play,
            "player_life": g.player_life,
            "opponent_life": g.opponent_life,
            "mulligans": g.mulligan_count or 0,
            "game_started_at": g.game_start_time.isoformat() if g.game_start_time else None,
            "player_commanders": json.dumps(g.player_commanders) if g.player_commanders else None,
            "opponent_commanders": (
                json.dumps(g.opponent_commanders) if g.opponent_commanders else None
            ),
            "log_path": str(self.parser.log_path) if self.parser.log_path else None,
            "card_db_path": self._live_card_db_path(),
            "db_path": str(self._console_db_path),
            "tracker_version": self._live_tracker_version(),
        }
        try:
            row["overlay_json"] = self._overlay_state_json(
                in_game=in_game, format_label=format_label, on_play=on_play
            )
        except Exception:
            row["overlay_json"] = None
        if in_game:
            try:
                row["draw_quality"] = self._live_draw_quality(row.get("overlay_json"))
            except Exception:
                row["draw_quality"] = None
            # Freeze the live scoreboard as it stands: /api/live serves this
            # back between games, so loading the page after a game ends shows
            # the previous game's final scoreboard instead of a blank panel
            # (the client alone can only keep it while the page stays open).
            self._last_in_game_live_row = dict(row)
            self._last_in_game_live_json = None
            row["last_game_json"] = None
        else:
            cached = getattr(self, "_last_in_game_live_row", None)
            if (
                cached
                and g.match_complete
                and cached.get("game_started_at") == row.get("game_started_at")
            ):
                cached.update(
                    {
                        key: row.get(key)
                        for key in ("capture_json", "player_life", "opponent_life", "turn_number")
                    }
                )
                self._last_in_game_live_json = None
            if cached and getattr(self, "_last_in_game_live_json", None) is None:
                self._last_in_game_live_json = json.dumps(cached)
            row["last_game_json"] = self._last_in_game_live_json if cached else None
        return row

    def _live_color_index(self) -> Dict[str, str]:
        """Card name -> WUBRG identity for the Live Log scoreboard pips.

        Layered so a schema change in any one source can't blank the pips:
        mana costs give a baseline (a card's pips are at least its cost
        colors), the analytics DB's own cards table (filled by earlier
        backfills, so it works even when Arena's current schema hides the
        color column) refines it, and Arena's color-identity column — the
        authoritative source — wins when it is available.

        An empty build is NOT cached for the session: one transient failure
        (the analytics DB locked during startup migrations, Arena mid-update)
        used to blank the scoreboard pips until the tracker restarted.
        Instead an empty result is retried, at most every 30 seconds."""
        cached = getattr(self, "_live_color_index_cache", None)
        complete = bool(getattr(self, "_live_color_index_complete", False))
        if cached and complete:
            return cached
        if cached is not None:
            # Empty, or built without Arena's card DB (only the analytics
            # table's previously-seen cards): serve it, but rebuild every
            # 30 s until Arena's layers come through — otherwise a startup
            # race left the pips blind to every card not seen in an earlier
            # game for the whole session.
            last_attempt = getattr(self, "_live_color_index_attempt", 0.0)
            if time.monotonic() - last_attempt < 30.0:
                return cached
        self._live_color_index_attempt = time.monotonic()
        index: Dict[str, str] = {}
        hybrid_costs: Dict[str, str] = {}
        arena_layers = 0
        try:
            for name, parsed in (self.card_db.mana_cost_index_by_name() or {}).items():
                cost = str(parsed[0] if isinstance(parsed, tuple) else parsed or "")
                if "/" in cost:
                    hybrid_costs[str(name)] = cost
                letters = "".join(ch for ch in "WUBRG" if ch in cost)
                if letters:
                    index[str(name)] = letters
                elif cost.strip():
                    # A real cost with no colored pips ({2}, {X}{C}{C}) is a
                    # KNOWN colorless card, not colors-unknown.
                    index[str(name)] = "C"
            if index:
                arena_layers += 1
        except Exception:
            pass
        try:
            # Plain read connection: _analytics_connect() also UPSERTS the
            # session row, and that write can hit lock contention mid-game —
            # a pure SELECT is all the color layer needs and far less likely
            # to fail (a failed build here delays the pips by a retry cycle).
            conn = self._analytics_store().connect()
            if conn is not None:
                columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)")}
                cost_field = "mana_cost" if "mana_cost" in columns else "NULL"
                rows = conn.execute(
                    f"SELECT name, color_identity, {cost_field} FROM cards WHERE color_identity IS NOT NULL"
                ).fetchall()
                for name, identity, cost in rows:
                    if name:
                        index[str(name)] = str(identity) or "C"
                        if cost and "/" in cost:
                            hybrid_costs.setdefault(str(name), cost)
        except Exception:
            pass
        try:
            color_layer = self.card_db.color_identity_index_by_name() or {}
            for name, identity in color_layer.items():
                if name:
                    index[str(name)] = str(identity) or "C"
            if color_layer:
                arena_layers += 1
        except Exception:
            pass
        # Basic lands carry no color identity in Arena's DB but tell you the
        # deck's colors on turn one — they outrank every layer above.
        index.update(BASIC_LAND_COLORS)
        self._live_hybrid_costs = hybrid_costs
        self._live_color_index_cache = index
        self._live_color_index_complete = arena_layers > 0
        return index

    def _live_colors_for(self, cards) -> str:
        """WUBRG letters supported by cards a side has played
        this game — fills the Live Log scoreboard pips in real time (the
        game_card_summary rows only exist after the game persists)."""
        letters: set = set()
        for event in cards or []:
            identity = self._live_card_evidence(event)
            if not identity or identity == HYBRID:
                continue
            if identity == "C" and self._live_event_is_land(event):
                # A nonbasic land with no identity says nothing about the
                # deck's colors; only a spell can assert "colorless".
                continue
            letters.update(ch for ch in str(identity) if ch in "WUBRGC")
        colored = "".join(ch for ch in "WUBRG" if ch in letters)
        # All known cards colorless -> the side IS colorless ("C"), which the
        # scoreboard shows with the diamond pip.
        return colored or ("C" if "C" in letters else "")

    def _live_card_evidence(self, event) -> Optional[str]:
        """Deck colors supported by one play, HYBRID if ambiguous, None if unknown."""
        # Play events carry the display name — "Mountain (Land)",
        # "Smaug the Magnificent (Creature 6/6)" — and no card database
        # knows that string; the bare card name is what everything here
        # is keyed by.
        name = analytics_card_base_name(getattr(event, "card_name", "") or "")
        index = self._live_color_index()
        identity = (
            BASIC_LAND_COLORS.get(name)
            or index.get(name)
            or index.get(name.split(" // ")[0].strip())
        )
        if identity is None:
            # Not in the session index: ask Arena's DB for this one card
            # (cached per name) so a brand-new set or a late-readable
            # DB still lights the pips the turn the card is played.
            identity = self._live_color_lookup(name)
        costs = getattr(self, "_live_hybrid_costs", {})
        cost = costs.get(name) or costs.get(name.split(" // ")[0].strip())
        if identity and cost:
            return deck_color_evidence(identity, cost) or HYBRID
        return identity

    def _live_color_lookup(self, name: str) -> Optional[str]:
        """On-demand Arena DB lookup for one card name, remembered for the
        session once it answers (a miss is retried, Arena may download it)."""
        clean = str(name or "").strip()
        if not clean:
            return None
        cache = getattr(self, "_live_color_lookup_cache", None)
        if cache is None:
            cache = {}
            self._live_color_lookup_cache = cache
        if clean in cache:
            return cache[clean]
        try:
            lookup = getattr(self.card_db, "color_identity_for_name", None)
            identity = lookup(clean) if callable(lookup) else None
        except Exception:
            identity = None
        if identity is None:
            base = clean.split(" // ")[0].strip()
            if base != clean:
                return self._live_color_lookup(base)
            return None
        letters = identity or "C"
        cache[clean] = letters
        return letters

    def _live_colors_with_commanders(self, cards, commanders) -> str:
        """Colors from cards played, seeded with the commander's identity.

        In Brawl the commander is visible from the opening hand, so the pips
        can show the deck's full identity immediately instead of filling in
        one played card at a time."""
        letters: set = set(self._live_colors_for(cards))
        index = self._live_color_index()
        for name in commanders or []:
            clean = analytics_card_base_name(name or "")
            identity = index.get(clean) or index.get(clean.split(" // ")[0].strip())
            if identity:
                letters.update(ch for ch in str(identity) if ch in "WUBRGC")
        colored = "".join(ch for ch in "WUBRG" if ch in letters)
        return colored or ("C" if "C" in letters else "")

    @staticmethod
    def _live_event_is_land(event) -> bool:
        return str(getattr(event, "card_type_category", "") or "").casefold() == "land"

    def _live_lands_played(self, cards) -> int:
        """Lands a side has played this game — the scoreboard's lands readout."""
        return sum(1 for event in cards or [] if self._live_event_is_land(event))

    def _live_draw_stats(self) -> tuple:
        """(lands_seen, cards_seen, ramped_lands) for the player, live.

        Mirrors draw_quality's counting: opening hand plus recorded draws,
        with lands ramped from the library tagged so the strip can keep them
        out of the flood side, exactly like the game page's math.
        """
        g = self.game_state
        opening = g.starting_hand_events or []
        drawn = []
        if g.player_seat_id is not None:
            drawn = (g.drawn_card_events or {}).get(g.player_seat_id, []) or []
        lands_seen = sum(1 for e in opening if self._live_event_is_land(e)) + sum(
            1 for e in drawn if self._live_event_is_land(e)
        )
        ramped = sum(
            1 for e in drawn if getattr(e, "source", None) == "ramp" and self._live_event_is_land(e)
        )
        return lands_seen, len(opening) + len(drawn), ramped

    def _live_deck_land_stats(self) -> Optional[tuple]:
        """(deck_size, deck_lands) from the submitted decklist, cached per
        deck — feeds the live draw-quality strip's expected-lands math."""
        ids = self.game_state.submitted_deck_cards or []
        if not ids:
            return None
        cache_key = tuple(ids)
        cached = getattr(self, "_live_deck_land_cache", None)
        if cached and cached[0] == cache_key:
            return cached[1]
        lands = 0
        resolve = getattr(self.card_db, "get_card_type_category", None)
        if not callable(resolve):
            return None
        for arena_id in ids:
            try:
                if str(resolve(arena_id) or "").casefold() == "land":
                    lands += 1
            except Exception:
                continue
        result = (len(ids), lands)
        self._live_deck_land_cache = (cache_key, result)
        return result

    def _overlay_deck_names(self) -> List[str]:
        """The submitted maindeck as one card name per copy, cached per
        submission (grpId -> name goes through the card DB once)."""
        ids = self.game_state.submitted_deck_cards or []
        if not ids:
            return []
        cache_key = tuple(ids)
        cached = getattr(self, "_overlay_deck_names_cache", None)
        if cached and cached[0] == cache_key:
            return cached[1]
        names: List[str] = []
        for arena_id in ids:
            try:
                name = str(self.card_db.get_card_name(int(arena_id)) or "").strip()
            except Exception:
                name = ""
            if name and not name.startswith("Card #"):
                names.append(name)
        self._overlay_deck_names_cache = (cache_key, names)
        return names

    def _overlay_sideboard_names(self) -> List[str]:
        """The submitted sideboard as one card name per copy (cached like the
        maindeck)."""
        ids = getattr(self.game_state, "submitted_sideboard_cards", None) or []
        if not ids:
            return []
        cache_key = tuple(ids)
        cached = getattr(self, "_overlay_sideboard_names_cache", None)
        if cached and cached[0] == cache_key:
            return cached[1]
        names: List[str] = []
        for arena_id in ids:
            try:
                name = str(self.card_db.get_card_name(int(arena_id)) or "").strip()
            except Exception:
                name = ""
            if name and not name.startswith("Card #"):
                names.append(name)
        self._overlay_sideboard_names_cache = (cache_key, names)
        return names

    def _overlay_card_info(self, name: str) -> tuple:
        """(type_category, mana_cost, mana_value) for one deck card name."""
        cache = getattr(self, "_overlay_card_info_cache", None)
        if cache is None:
            cache = {}
            self._overlay_card_info_cache = cache
        if name in cache:
            return cache[name]
        type_category: Optional[str] = None
        mana_cost: Optional[str] = None
        mana_value: Optional[float] = None
        try:
            pool = list(self.game_state.submitted_deck_cards or []) + list(
                getattr(self.game_state, "submitted_sideboard_cards", None) or []
            )
            for arena_id in pool:
                if str(self.card_db.get_card_name(int(arena_id)) or "") == name:
                    resolve = getattr(self.card_db, "get_card_type_category", None)
                    type_category = str(resolve(int(arena_id)) or "") if callable(resolve) else None
                    break
        except Exception:
            type_category = None
        try:
            index = self.card_db.mana_cost_index_by_name() or {}
            parsed = index.get(name) or index.get(name.split(" // ")[0].strip())
            if isinstance(parsed, tuple):
                mana_cost = str(parsed[0]) if parsed[0] else None
                mana_value = float(parsed[1]) if parsed[1] is not None else None
        except Exception:
            pass
        info = (type_category or None, mana_cost, mana_value)
        cache[name] = info
        return info

    def _overlay_state_json(
        self,
        *,
        in_game: bool,
        format_label: Optional[str],
        on_play: Optional[int],
    ) -> Optional[str]:
        """The in-game overlay's payload (see overlay_state.py), or the idle
        shape between games. None only when there is nothing to say."""
        g = self.game_state
        # No timestamp in the state: nothing reads it, and stamping each
        # console line's time made every line a new overlay ETag, so pollers
        # downloaded and redrew an unchanged library on every line (and the
        # frozen post-game library on every line between games).
        if not in_game:
            # The game just ended: keep the final library on screen (marked
            # game_over) until Arena goes back to Home, which clears it.
            frozen = getattr(self, "_last_in_game_overlay_state", None)
            if frozen:
                ended = dict(frozen)
                ended["game_active"] = False
                ended["game_over"] = True
            else:
                ended = idle_overlay_state(game_active=False)
            # Explicit null outside the editor distinguishes current trackers
            # from older versions that only knew the match was unfinished.
            ended["sideboarding"] = self._current_game_id() if g.sideboarding else None
            return json.dumps(ended)
        from .overlay_zones import with_opponent_zones

        mid_game = getattr(g, "mid_game_attach", False)
        deck = None if mid_game else self._overlay_deck_names()
        if not deck:
            idle = idle_overlay_state(
                game_active=True, mid_game_attach=mid_game, deck_name=g.player_deck_name
            )
            return json.dumps(with_opponent_zones(self, idle))
        # Departures start from the kept opening hand; everything after it
        # is counted by _observe_library_zone_transfer. Once Arena has shown
        # the whole library (a search) they start from that instead: every
        # copy the snapshot lacks has left, however it went.
        departures: Dict[str, int] = dict(g.library_departures)
        if g.library_snapshot is not None:
            for name, total in Counter(deck).items():
                gone = total - int(g.library_snapshot.get(name, 0))
                if gone > 0:
                    departures[name] = departures.get(name, 0) + gone
        else:
            for name in g.starting_hand or []:
                departures[name] = departures.get(name, 0) + 1
        library_size = None
        if g.player_seat_id is not None:
            library_size = g.library_size_by_seat.get(int(g.player_seat_id))
        state = build_overlay_state(
            deck=deck,
            departures=departures,
            returns=g.library_returns,
            library_size=library_size,
            card_info=self._overlay_card_info,
            game_active=True,
            deck_name=g.player_deck_name,
            format_label=format_label,
            match_type=g.match_type,
            opponent_name=g.opponent_display_name,
            turn_number=g.turn_number or None,
            on_play=None if on_play is None else bool(on_play),
            player_commanders=g.player_commanders,
            opponent_commanders=g.opponent_commanders,
            sideboard=self._overlay_sideboard_names(),
            log_gap=bool(g.library_log_gap),
            # Before the hand is kept the library is short by the cards
            # being dealt, which is not a loss.
            count_unseen=bool(g.opening_hand_capture_closed and (g.turn_number or 0) >= 1),
        )
        self._last_in_game_overlay_state = with_opponent_zones(self, state)
        return json.dumps(state, separators=(",", ":"))

    def _overlay_left_results_screen(self) -> None:
        """Arena went back to Home: the finished game's library comes off
        the overlay at the next live-status write (forced by the heartbeat)."""
        if getattr(self, "_last_in_game_overlay_state", None) is None:
            return
        self._last_in_game_overlay_state = None
        self._live_status_dirty = True

    def _live_opponent_card_names(self) -> Optional[str]:
        """JSON list of distinct opponent card names revealed this game —
        the archetype guesser's input. Capped to keep the row small."""
        names: List[str] = []
        seen: set = set()
        for event in getattr(self, "opponent_cards", []) or []:
            name = str(getattr(event, "card_name", "") or "").strip()
            if name and name not in seen:
                seen.add(name)
                names.append(name)
            if len(names) >= 60:
                break
        return json.dumps(names) if names else None

    #: Distinct cards kept in the live row's opponent_seen list.
    LIVE_OPPONENT_SEEN_LIMIT = 40

    def _live_opponent_seen(self) -> Optional[str]:
        """JSON list of the opponent's played cards this game, first seen
        first: name, type, mana cost and value, and times played. Feeds the
        Stream Kit's opponent widget; the archetype guess keeps reading the
        plain name list.

        A played card's event name is its console label, "Shock (Instant)" or
        "Ajani's Pridemate (Creature 2/2)". The list carries the card's own
        name: the cost lookup, the card link and the hover image all need it,
        and one card cast at two sizes is still one card."""
        cards: Dict[str, Dict[str, Any]] = {}
        for event in getattr(self, "opponent_cards", []) or []:
            label = str(getattr(event, "card_name", "") or "").strip()
            name = analytics_card_base_name(label) or label
            if not name or name.startswith("Card #"):
                continue
            entry = cards.get(name)
            if entry is None:
                if len(cards) >= self.LIVE_OPPONENT_SEEN_LIMIT:
                    continue
                cost, value = self._live_card_cost(name)
                entry = {
                    "name": name,
                    "type": str(getattr(event, "card_type_category", "") or "Other"),
                    "mana_cost": cost,
                    "mana_value": value,
                    "count": 0,
                }
                cards[name] = entry
            entry["count"] += 1
        return json.dumps(list(cards.values()), separators=(",", ":")) if cards else None

    def _live_card_cost(self, name: str) -> tuple:
        """(mana_cost, mana_value) for any card name, from Arena's card DB."""
        cache = getattr(self, "_live_card_cost_cache", None)
        if cache is None:
            cache = {}
            self._live_card_cost_cache = cache
        if name in cache:
            return cache[name]
        cost: Optional[str] = None
        value: Optional[float] = None
        try:
            index = self.card_db.mana_cost_index_by_name() or {}
            parsed = index.get(name) or index.get(name.split(" // ")[0].strip())
            if isinstance(parsed, tuple):
                cost = str(parsed[0]) if parsed[0] else None
                value = float(parsed[1]) if parsed[1] is not None else None
        except Exception:
            pass
        cache[name] = (cost, value)
        return cache[name]

    def _live_draw_quality(self, overlay_json: Optional[str] = None) -> Optional[str]:
        """The player's draw quality so far, as JSON: Game Detail's
        draw_quality_metrics on the opening hand and the draws, with the
        overlay's chance that the next draw is a land. None without a
        decklist or after a mid-game attach."""
        from .draw_quality import draw_quality_metrics

        g = self.game_state
        if getattr(g, "mid_game_attach", False):
            return None
        deck_stats = self._live_deck_land_stats()
        if not deck_stats or not deck_stats[0]:
            return None
        deck_size, deck_lands = deck_stats

        def card_row(event) -> Dict[str, Any]:
            return {
                "type_category": getattr(event, "card_type_category", None),
                "display_name": getattr(event, "card_name", None),
                "source": getattr(event, "source", None),
            }

        opening = [card_row(event) for event in g.starting_hand_events or []]
        drawn_events = []
        if g.player_seat_id is not None:
            drawn_events = (g.drawn_card_events or {}).get(g.player_seat_id, []) or []
        drawn = [
            dict(card_row(event), draw_position=position)
            for position, event in enumerate(drawn_events, start=1)
        ]
        if not opening and not drawn:
            return None
        # The live row is rewritten with every console line; the metrics
        # change only when a card is seen.
        key = (
            deck_size,
            deck_lands,
            tuple((row["type_category"], row["display_name"]) for row in opening),
            tuple((row["type_category"], row["display_name"], row["source"]) for row in drawn),
        )
        cached = getattr(self, "_live_draw_quality_cache", None)
        if cached and cached[0] == key:
            metrics = cached[1]
        else:
            metrics = draw_quality_metrics(
                opening, drawn, len(drawn), deck_size, deck_lands=deck_lands
            )
            self._live_draw_quality_cache = (key, metrics)
        result: Dict[str, Any] = {
            key: metrics[key]
            for key in (
                "lands_seen",
                "total_cards_seen",
                "ramped_lands",
                "expected_lands_seen",
                "expected_land_rate",
                "deck_size",
                "deck_lands",
                "flood_probability_pct",
                "screw_probability_pct",
                "is_flood",
                "is_screw",
                "is_land_streak",
            )
        }
        reasons = (
            metrics["flood_reasons"]
            if metrics["is_flood"]
            else metrics["screw_reasons"] or metrics["streak_reasons"]
        )
        result["reason"] = reasons[0] if reasons else None
        result["next_land_pct"] = None
        result["library_size"] = None
        result["lands_left"] = None
        try:
            overlay = json.loads(overlay_json) if overlay_json else None
        except ValueError:
            overlay = None
        if isinstance(overlay, dict) and overlay.get("cards"):
            odds = overlay.get("land_odds") or {}
            result["next_land_pct"] = odds.get("1")
            # "N of M left" is a count; with cards gone unseen the lands
            # left are only a ceiling, so the chance stands alone.
            if not overlay.get("unseen"):
                result["library_size"] = overlay.get("library_size")
                result["lands_left"] = overlay.get("lands_left")
        return json.dumps(result, separators=(",", ":"))

    def _live_card_db_path(self) -> Optional[str]:
        cached = getattr(self, "_live_card_db_path_cache", "unset")
        if cached != "unset":
            return cached
        resolved: Optional[str] = None
        resolve = getattr(self.card_db, "_resolve_mtga_db_path", None)
        if callable(resolve):
            try:
                path = resolve()
                resolved = str(path) if path else None
            except Exception:
                resolved = None
        self._live_card_db_path_cache = resolved
        return resolved

    def _live_tracker_version(self) -> str:
        from . import __version__ as tracker_version

        return tracker_version

    def _live_heartbeat(self) -> None:
        """Bump live_status.updated_at every few seconds while idle, so the
        dashboard can tell a quiet tracker from a stopped one. When something
        changed the live row without a console line to carry it (the overlay
        state after Arena returns to Home), write the whole row instead."""
        now_monotonic = time.monotonic()
        dirty = getattr(self, "_live_status_dirty", False)
        last = getattr(self, "_last_live_heartbeat", 0.0)
        if not dirty and now_monotonic - last < 5.0:
            return
        self._last_live_heartbeat = now_monotonic
        self._live_status_dirty = False
        try:
            if dirty:
                self._analytics_store().write_live_status(self._live_status_snapshot())
            else:
                self._analytics_store().touch_live_status(self.session_id, datetime.now())
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _record_raw_payload_snapshot(self, payload_type: str, payload_text: str) -> None:
        """Best-effort sanitized raw payload persistence for diagnostics/replay."""
        if self._is_untracked_match():
            return
        if is_momir_format(payload_text) and not _momir_saved():
            return
        try:
            game_id = self._current_game_id() if self.game_state.game_start_time else None
            match_id = self._current_match_id() if self.game_state.game_start_time else None
            self._analytics_store().record_raw_payload(
                session_id=self.session_id,
                created_at=self._now(),
                payload_type=payload_type,
                payload_json=str(payload_text or ""),
                match_id=match_id,
                game_id=game_id,
            )
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _process_rank_progress(self, line: str) -> None:
        """Persist changed rank responses, linked to a ranked game when possible."""
        limited = parse_limited_rank_snapshot(line)
        if limited is not None:
            try:
                self._analytics_store().record_rank_snapshot(
                    self._session_snapshot(),
                    captured_at=self._now(),
                    rank_format="limited",
                    **limited,
                )
            except (OSError, sqlite3.Error, TypeError, ValueError):
                pass
        snapshot = parse_constructed_rank_snapshot(line)
        if snapshot is None:
            return
        match_id = None
        game_id = None
        if (
            self.game_state.game_start_time
            and self.game_state.match_complete
            and not self._is_untracked_match()
        ):
            normalized = normalize_match_format(
                self.game_state.format_str,
                default_best_of=3 if self.game_state.match_type == "best_of_3" else 1,
            )
            if normalized.family == "standard" and "(Ranked)" in normalized.label:
                match_id = self._current_match_id()
                game_id = self._current_game_id()
        try:
            self._analytics_store().record_rank_snapshot(
                self._session_snapshot(),
                captured_at=self._now(),
                match_id=match_id,
                game_id=game_id,
                **snapshot,
            )
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _process_inventory(self, line: str) -> None:
        """Persist the wildcard / gold / gem counts whenever Arena restates them."""
        snapshot = parse_inventory_snapshot(line)
        if snapshot is None:
            return
        try:
            self._analytics_store().record_inventory_snapshot(
                self._session_snapshot(), captured_at=self._now(), **snapshot
            )
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _backfill_inventory(self) -> None:
        """Import the inventory snapshots already present in the current Arena log."""
        log_path = getattr(self.parser, "log_path", None)
        if not log_path:
            return
        try:
            store = self._analytics_store()
            for captured_at, snapshot in iter_inventory_snapshots(log_path):
                store.record_inventory_snapshot(
                    self._session_snapshot(), captured_at=captured_at, **snapshot
                )
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _backfill_rank_progress(self) -> None:
        """Import changed rank snapshots already present in the current Arena log."""
        log_path = getattr(self.parser, "log_path", None)
        if not log_path:
            return
        try:
            store = self._analytics_store()
            for captured_at, snapshot in iter_constructed_rank_snapshots(log_path):
                store.record_rank_snapshot(
                    self._session_snapshot(),
                    captured_at=captured_at,
                    **snapshot,
                )
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return

    def _analytics_connect(self) -> Optional[sqlite3.Connection]:
        """Return initialized analytics DB connection, or None when disabled/unavailable."""
        try:
            conn = self._analytics_store().connect()
            if conn is None:
                return None
            # Commit (or roll back) immediately: leaving this upsert pending
            # would hold the WAL write lock for as long as the tracker idles,
            # blocking the dashboard's note saves with "database is locked".
            with conn:
                self._upsert_session_row(conn)
            # Committed: from now on a missing row means a reset.
            self._session_row_written = True
            return conn
        except (OSError, sqlite3.Error, TypeError, ValueError):
            return None

    def _ensure_analytics_schema(self, conn: sqlite3.Connection) -> None:
        """Create dashboard-friendly analytics tables if needed."""
        AnalyticsStore.ensure_schema(conn)

    @staticmethod
    def _run_analytics_write(
        conn: sqlite3.Connection,
        operation: Callable[[], None],
        *,
        attempts: int = 3,
        on_retry: Optional[Callable[[], None]] = None,
    ) -> None:
        """Run a SQLite write with bounded retries for transient lock contention."""
        for attempt in range(attempts):
            try:
                with conn:
                    operation()
                return
            except sqlite3.OperationalError as exc:
                conn.rollback()
                transient = "locked" in str(exc).lower() or "busy" in str(exc).lower()
                if not transient or attempt + 1 >= attempts:
                    raise
                if on_retry:
                    on_retry()
                time.sleep(0.1 * (attempt + 1))

    def _backfill_card_colors(self) -> None:
        """Fill missing card color identities from the Arena card database."""
        conn = self._analytics_connect()
        if conn is None:
            return
        try:
            self._backfill_card_metadata(conn)
        except (AttributeError, sqlite3.Error, OSError, TypeError, ValueError):
            return

    def _backfill_card_metadata(self, conn: sqlite3.Connection) -> None:
        """Fill cards' colours, mana costs and printed stats from the Arena
        card database, then forget the stored per-game values of games that
        used a card whose colour or cost was just learned: their deck and
        opponent colours were worked out without it."""
        missing_color, missing_cost = game_derived.cards_missing_metadata(conn)
        index = self.card_db.color_identity_index_by_name()
        if index:
            AnalyticsStore.backfill_card_colors(conn, index)
        mana_index = self.card_db.mana_cost_index_by_name()
        if mana_index:
            AnalyticsStore.backfill_card_mana(conn, mana_index)
        stats_index = self.card_db.stats_index_by_name()
        if stats_index:
            AnalyticsStore.backfill_card_stats(conn, stats_index)
        if missing_color or missing_cost:
            still_color, still_cost = game_derived.cards_missing_metadata(conn)
            learned = (missing_color - still_color) | (missing_cost - still_cost)
            if learned and game_derived.invalidate_for_cards(conn, learned):
                self._game_derived_refill_needed = True

    #: Every table whose display_name can carry a "Card #N" placeholder.
    _CARD_LABEL_TABLES = (
        "game_card_summary",
        "game_drawn_cards",
        "game_opening_hand_cards",
        "game_deck_cards",
        "game_mulligan_hands",
    )

    def _backfill_unresolved_card_labels(self) -> None:
        """Resolve leftover "Card #N" labels once the Arena card DB knows them.

        Cards can persist under their numeric fallback when a set is newer
        than the local card database, an object id slipped through, or —
        the big one — games were recorded while Arena's card DB could not be
        found at all. Each startup retries the lookup and rewrites every
        display_name that carried the placeholder, so a database recorded
        "blind" heals itself on the first launch that can see the card DB.

        Cost when there is nothing to fix: one SELECT per table returning
        zero rows. This must stay cheap — it runs on every startup.
        """
        conn = self._analytics_connect()
        if conn is None:
            return
        get_name = getattr(self.card_db, "get_card_name", None)
        if get_name is None:
            return
        # Collect labels from the cards table AND the game tables: a
        # display_name can carry a placeholder with no matching cards row.
        labels = set()
        try:
            for row in conn.execute("SELECT name FROM cards WHERE name LIKE 'Card #%'"):
                labels.add(str(row[0] or ""))
            for table_name in self._CARD_LABEL_TABLES:
                for row in conn.execute(
                    f"SELECT DISTINCT display_name FROM {table_name} "
                    "WHERE display_name LIKE 'Card #%'"
                ):
                    labels.add(str(row[0] or ""))
        except sqlite3.Error:
            return
        resolved = 0
        try:
            with conn:
                for old_name in sorted(labels):
                    match = re.match(r"^Card #(\d+)$", old_name)
                    if not match:
                        continue
                    grp_id = int(match.group(1))
                    try:
                        new_name = str(get_name(grp_id) or "")
                    except Exception:
                        continue
                    if not new_name or new_name.startswith("Card #"):
                        continue
                    changes_before = conn.total_changes
                    conn.execute(
                        "UPDATE OR IGNORE cards SET name = ?, arena_id = COALESCE(arena_id, ?) "
                        "WHERE name = ?",
                        (new_name, grp_id, old_name),
                    )
                    # OR IGNORE everywhere: a row for the real name may already
                    # exist in the same game (UNIQUE constraints) — never let
                    # one collision roll back the whole repair.
                    for table_name in self._CARD_LABEL_TABLES:
                        conn.execute(
                            f"UPDATE OR IGNORE {table_name} SET display_name = ? "
                            "WHERE display_name = ?",
                            (new_name, old_name),
                        )
                    conn.execute(
                        "UPDATE OR IGNORE participant_commanders SET card_name = ? "
                        "WHERE card_name = ?",
                        (new_name, old_name),
                    )
                    self._fold_stale_card_row(conn, old_name, new_name)
                    # Only labels where a row actually changed count — a
                    # duplicate-name no-op must not report "Resolved N" on
                    # every single launch.
                    if conn.total_changes != changes_before:
                        resolved += 1
                if resolved:
                    # A renamed row can change a card's type (a land that
                    # was "Card #N" counted as a spell): recompute everything.
                    game_derived.invalidate_all(conn)
        except sqlite3.Error:
            return
        if resolved:
            self._print_line(
                f"🃏 Resolved {resolved} previously unknown card label(s) from the Arena card DB."
            )

    def _fold_stale_card_row(self, conn, old_name: str, new_name: str) -> None:
        """Fold a leftover "Card #N" cards row into the real card's row.

        When the real name already had its own cards row, the rename above
        was a no-op and the placeholder row would linger — and be re-scanned
        on every launch. Repoint card_id references at the real row and
        delete the placeholder once nothing references it.
        """
        stale = conn.execute("SELECT id FROM cards WHERE name = ?", (old_name,)).fetchone()
        if stale is None:
            return
        real = conn.execute("SELECT id FROM cards WHERE name = ?", (new_name,)).fetchone()
        if real is None:
            return
        stale_id, real_id = int(stale[0]), int(real[0])
        reference_tables = self._CARD_LABEL_TABLES + ("participant_commanders",)
        remaining = 0
        for table_name in reference_tables:
            conn.execute(
                f"UPDATE OR IGNORE {table_name} SET card_id = ? WHERE card_id = ?",
                (real_id, stale_id),
            )
            remaining += int(
                conn.execute(
                    f"SELECT COUNT(*) FROM {table_name} WHERE card_id = ?", (stale_id,)
                ).fetchone()[0]
            )
        if remaining == 0:
            conn.execute("DELETE FROM cards WHERE id = ?", (stale_id,))

    def _reassign_misattributed_game_events(self) -> None:
        """Startup repair: move events that fall inside a DIFFERENT game's window.

        Same operation as db_audit --repair's event reassignment, run
        automatically so non-technical users never need the CLI, over the
        events written since the last launch did this (see maintenance_state;
        the first launch checks everything). Events outside every game window
        are deliberately left where they are (post-game tails belong to their
        game).
        """
        conn = self._analytics_connect()
        if conn is None:
            return
        try:
            from .db_audit import _repair_game_event_assignments

            repaired = 0

            def _run() -> None:
                nonlocal repaired
                name, version = "event_reassignment", self.EVENT_REASSIGNMENT_PASS_VERSION
                watermark = AnalyticsStore.maintenance_watermark(conn, name, version)
                newest = conn.execute("SELECT MAX(id) FROM game_events").fetchone()[0]
                repaired = _repair_game_event_assignments(
                    conn, min_event_id=int(watermark) if watermark else None
                )
                AnalyticsStore.set_maintenance_watermark(conn, name, version, int(newest or 0))

            self._run_analytics_write(conn, _run)
        except (ImportError, sqlite3.Error, OSError):
            return
        if repaired:
            self._print_line(
                f"🧭 Reassigned {repaired} game event(s) to the game matching their timestamps."
            )

    #: Bump when a fix needs the turn-time recovery to look at every game again.
    TURN_RECOVERY_PASS_VERSION = 1
    #: Bump when a fix needs the event reassignment to look at every event again.
    EVENT_REASSIGNMENT_PASS_VERSION = 1

    def _recover_missing_turn_timings(self) -> None:
        """Recover persisted turn durations from durable console headers at startup,
        for games recorded since the last launch did this (see maintenance_state)."""
        conn = self._analytics_connect()
        if conn is None:
            return
        try:

            def _run() -> None:
                name, version = "turn_time_recovery", self.TURN_RECOVERY_PASS_VERSION
                watermark = AnalyticsStore.maintenance_watermark(conn, name, version)
                newest = conn.execute("SELECT MAX(rowid) FROM games").fetchone()[0]
                AnalyticsStore.backfill_recovered_game_turn_times(
                    conn, min_game_rowid=int(watermark) if watermark else None
                )
                AnalyticsStore.set_maintenance_watermark(conn, name, version, int(newest or 0))

            self._run_analytics_write(conn, _run)
        except sqlite3.Error as exc:
            self._report_analytics_persistence_error(
                "historical turn timing recovery", "startup", exc
            )

    @staticmethod
    def _ensure_table_column(
        conn: sqlite3.Connection, table_name: str, column_name: str, column_type: str
    ) -> None:
        """Add a nullable column when an older analytics DB lacks it."""
        AnalyticsStore.ensure_table_column(conn, table_name, column_name, column_type)

    def _upsert_session_row(self, conn: sqlite3.Connection) -> None:
        """Persist current session counters.

        A row this session already wrote that is now gone means the dashboard
        reset the database (or a backup without it was restored). Writing the
        in-memory totals back would bring the old record back, so the tracker
        starts a fresh session first.

        Games of this session the player deleted (``deleted_games``) are taken
        out of the totals written; the in-memory counters stay as they are,
        because the next game's id is numbered from them.
        """
        if getattr(self, "_session_row_written", False):
            exists = conn.execute(
                "SELECT 1 FROM tracker_sessions WHERE id = ?", (self.session_id,)
            ).fetchone()
            if exists is None:
                self._start_session_after_reset()
        runtime_seconds = self._session_play_runtime_seconds()
        deleted = game_delete.session_deleted_totals(conn, self.session_id)
        conn.execute(
            """
            INSERT INTO tracker_sessions (
                id, started_at, ended_at, app_version, games_played, wins, losses, draws, unknown_results, runtime_seconds
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                ended_at = excluded.ended_at,
                games_played = excluded.games_played,
                wins = excluded.wins,
                losses = excluded.losses,
                draws = excluded.draws,
                unknown_results = excluded.unknown_results,
                runtime_seconds = excluded.runtime_seconds
            """,
            (
                self.session_id,
                self.session_start_time.isoformat(),
                datetime.now().isoformat(),
                None,
                max(0, int(self.session_games_played or 0) - deleted[0]),
                max(0, int(self.session_wins or 0) - deleted[1]),
                max(0, int(self.session_losses or 0) - deleted[2]),
                max(0, int(getattr(self, "session_draws", 0) or 0) - deleted[3]),
                max(0, int(self.session_unknown or 0) - deleted[4]),
                runtime_seconds,
            ),
        )

    def _current_game_ordinal(self) -> int:
        """Return stable 1-based game ordinal for DB ids."""
        completed_games = int(self.session_games_played or 0)
        if self.game_state.in_match and not self._session_stats_recorded_this_game:
            return completed_games + 1
        return max(1, completed_games)

    def _current_match_ordinal(self) -> int:
        """Return stable 1-based match ordinal for DB ids.

        When Arena's match UUID is known, the ordinal computed on first sight
        of that UUID is pinned for the session, so every game of a Bo3 match
        persists under the same tracker match id even if the heuristic inputs
        (session game count, game number) shift between games.
        """
        game_ordinal = self._current_game_ordinal()
        if self.game_state.match_type == "best_of_3":
            heuristic = max(1, game_ordinal - int(self.game_state.game_number or 1) + 1)
        else:
            heuristic = game_ordinal
        arena_match_id = getattr(self.game_state, "arena_match_id", None)
        if arena_match_id:
            ordinals = getattr(self, "_arena_match_ordinal_by_id", None)
            if ordinals is None:
                ordinals = self._arena_match_ordinal_by_id = {}
            return ordinals.setdefault(arena_match_id, heuristic)
        return heuristic

    def _current_match_id(self) -> str:
        """Return deterministic match id scoped to this tracker session."""
        return f"{self.session_id}:match:{self._current_match_ordinal()}"

    def _current_game_id(self) -> str:
        """Return deterministic game id scoped to this tracker session."""
        game_number = int(self.game_state.game_number or self._current_game_ordinal())
        return f"{self._current_match_id()}:game:{game_number}"

    def _purge_ghost_game_breadcrumbs(self) -> None:
        """Delete live-written rows for a game the ghost guard refused to save.

        Events and turn timings stream to SQLite during play, before the guard
        can know the "game" is a post-concede tail. Leaving them orphaned makes
        db_audit report a missing completed game and offer to reconstruct the
        very ghost we skipped — so remove the breadcrumbs with the skip.
        """
        game_id = self._current_game_id()
        # Rows still waiting in the per-message buffer belong to the ghost too.
        self._replay_discard_game_rows(game_id)
        conn = self._analytics_connect()
        if conn is None:
            return
        try:
            with conn:
                # Covers printed and silent (visible = 0) replay rows alike.
                for table_name in ("game_events", "game_turns", "replay_bookmarks"):
                    conn.execute(f"DELETE FROM {table_name} WHERE game_id = ?", (game_id,))
        except sqlite3.Error:
            # Cleanup is best-effort; the audit's orphan sweep also covers it.
            pass

    def _participant_id_for_role(self, game_id: str, role: str) -> str:
        """Return deterministic participant id for player/opponent roles."""
        return f"{game_id}:participant:{role}"

    def _participant_id_for_seat(self, game_id: str, seat_id: Optional[int]) -> Optional[str]:
        """Map a seat id to a deterministic participant id."""
        if seat_id == self.game_state.player_seat_id:
            return self._participant_id_for_role(game_id, "player")
        if seat_id == self.game_state.opponent_seat_id:
            return self._participant_id_for_role(game_id, "opponent")
        return None

    def _participant_snapshot(
        self, game_id: str, role: str, seat_id: Optional[int]
    ) -> Dict[str, Any]:
        """Return current participant metadata for summary persistence."""
        is_player = role == "player"
        observed_deck_size = None
        if seat_id in self.game_state.observed_starting_deck_total_by_seat:
            observed_deck_size = self.game_state.observed_starting_deck_total_by_seat[seat_id]
        metadata_deck_size = self.game_state.player_deck_total_cards if is_player else None
        deck_size = metadata_deck_size or observed_deck_size
        deck_size_source = (
            "metadata" if metadata_deck_size else ("observed" if observed_deck_size else None)
        )
        return {
            "id": self._participant_id_for_role(game_id, role),
            "game_id": game_id,
            "seat_id": seat_id,
            "role": role,
            "display_name": (
                self.game_state.player_display_name
                if is_player
                else self.game_state.opponent_display_name
            )
            or ("You" if is_player else "Opponent"),
            "deck_name": self.game_state.player_deck_name if is_player else None,
            "deck_id": self.game_state.player_deck_id if is_player else None,
            "deck_archetype": None if is_player else self._opponent_archetype(game_id),
            "deck_size": deck_size,
            "deck_size_source": deck_size_source,
            "opening_hand_size": (
                len(self.game_state.starting_hand)
                if is_player and self.game_state.starting_hand
                else None
            ),
            "mulligans": (
                self.game_state.mulligan_count if is_player else self._opponent_mulligan_count()
            ),
            "starting_life": self._starting_life_total_for_current_format(),
            "ending_life": (
                self.game_state.player_life if is_player else self.game_state.opponent_life
            ),
            "went_first": (
                1 if seat_id is not None and self.game_state.first_player_seat == seat_id else 0
            ),
        }

    def _record_game_event(self, text, style=None, fact=None) -> None:
        """Persist the same structured action sent to the renderer."""
        if not self.game_state.game_start_time or self._is_untracked_match():
            return
        try:
            event = (
                text if isinstance(text, GameplayEvent) else GameplayEvent.create(text, style, fact)
            )
            seat_id = event.actor
            game_id = self._current_game_id()
            row = PendingEventRow(
                self._replay_row_base(
                    self._participant_id_for_seat(game_id, seat_id),
                    self._replay_role_for_seat(seat_id),
                    silent=False,
                ),
                event.text,
                event.style,
                event.fact,
                1,
                seat_id,
            )
        except Exception:  # noqa: BLE001 - history is best effort, tracking is not
            self._capture_issue("dropped")
            return
        self._replay_append(row)

    def _record_library_event(
        self,
        seat_id: Optional[int],
        *,
        kind: str,
        looked: int,
        kept_top: int,
        bottomed: int,
        to_graveyard: int,
        source_card: Optional[str],
        top_names: Optional[List[str]],
        bottom_names: Optional[List[str]],
    ) -> None:
        """Best-effort ``game_library_events`` row for a scry (later: surveil).

        The per-seat totals in game_participant_stats are the sums of these
        rows; the rows themselves are what answer "which cards did I bottom
        with this deck". Names are only recorded for the player (NULL for
        the opponent, whose cards stay hidden)."""
        if not self.game_state.game_start_time:
            return
        if self._is_untracked_match():
            return
        conn = self._analytics_connect()
        if conn is None:
            return
        try:
            game_id = self._current_game_id()
            participant_id = self._participant_id_for_seat(game_id, seat_id)
            with conn:
                conn.execute(
                    """
                    INSERT INTO game_library_events (
                        game_id, participant_id, turn_number, event_time, kind,
                        looked, kept_top, bottomed, to_graveyard,
                        source_card, top_names, bottom_names
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        game_id,
                        participant_id,
                        self.game_state.turn_number or None,
                        self._now().isoformat(),
                        kind,
                        int(looked),
                        int(kept_top),
                        int(bottomed),
                        int(to_graveyard),
                        source_card,
                        json.dumps(list(top_names)) if top_names is not None else None,
                        json.dumps(list(bottom_names)) if bottom_names is not None else None,
                    ),
                )
        except sqlite3.Error:
            self._capture_issue("write_errors")

    def _persist_participant_stats(
        self,
        conn: sqlite3.Connection,
        game_id: str,
        participant_id: str,
        seat_id: Optional[int],
        cards_played: int,
    ) -> None:
        """Persist per-game stats for one participant."""
        stats = self.game_state.match_stats.get(int(seat_id), {}) if seat_id in (1, 2) else {}
        # Damage comes only from DamageDealt annotations (migration 42's
        # rule): dealt to the opposing player, taken from the opposing seat,
        # to the seat's own player (self), to permanents. Life paid is life
        # lost without damage from the seat's own source. life_lost stays the
        # raw total of every life decrease.
        damage_dealt = int(stats.get("total_damage", 0))
        damage_taken = int(stats.get("damage_taken", 0))
        life_lost = int(stats.get("life_lost", 0))
        self_damage = int(stats.get("self_damage", 0))
        library_remaining = self._final_library_size(seat_id)
        conn.execute(
            """
            INSERT INTO game_participant_stats (
                game_id,
                participant_id,
                attack_steps,
                attacking_creatures,
                attackers_lost,
                blocking_creatures,
                blockers_lost,
                damage_dealt,
                damage_taken,
                life_lost,
                self_damage,
                life_gained,
                cards_played,
                cards_drawn,
                cards_discarded,
                cards_milled,
                cards_exiled,
                removal_drawn,
                removal_played,
                wipes_drawn,
                wipes_played,
                bounces_drawn,
                bounces_played,
                creatures_removed,
                noncreatures_removed,
                creatures_bounced,
                noncreatures_bounced,
                poison_added,
                library_remaining,
                counters_drawn,
                counters_played,
                spells_countered,
                lands_lost,
                lands_replaced,
                tokens_created,
                tokens_destroyed,
                tokens_sacrificed,
                tokens_exiled,
                scries,
                scry_cards,
                scry_top,
                scry_bottom,
                damage_to_permanents,
                life_paid, combat_evidence
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(game_id, participant_id) DO UPDATE SET
                combat_evidence = excluded.combat_evidence,
                attack_steps = excluded.attack_steps,
                attacking_creatures = excluded.attacking_creatures,
                attackers_lost = excluded.attackers_lost,
                blocking_creatures = excluded.blocking_creatures,
                blockers_lost = excluded.blockers_lost,
                damage_dealt = excluded.damage_dealt,
                damage_taken = excluded.damage_taken,
                life_lost = excluded.life_lost,
                self_damage = excluded.self_damage,
                life_gained = excluded.life_gained,
                cards_played = excluded.cards_played,
                cards_drawn = excluded.cards_drawn,
                cards_discarded = excluded.cards_discarded,
                cards_milled = excluded.cards_milled,
                cards_exiled = excluded.cards_exiled,
                removal_drawn = excluded.removal_drawn,
                removal_played = excluded.removal_played,
                wipes_drawn = excluded.wipes_drawn,
                wipes_played = excluded.wipes_played,
                bounces_drawn = excluded.bounces_drawn,
                bounces_played = excluded.bounces_played,
                creatures_removed = excluded.creatures_removed,
                noncreatures_removed = excluded.noncreatures_removed,
                creatures_bounced = excluded.creatures_bounced,
                noncreatures_bounced = excluded.noncreatures_bounced,
                poison_added = excluded.poison_added,
                library_remaining = excluded.library_remaining,
                counters_drawn = excluded.counters_drawn,
                counters_played = excluded.counters_played,
                spells_countered = excluded.spells_countered,
                lands_lost = excluded.lands_lost,
                lands_replaced = excluded.lands_replaced,
                tokens_created = excluded.tokens_created,
                tokens_destroyed = excluded.tokens_destroyed,
                tokens_sacrificed = excluded.tokens_sacrificed,
                tokens_exiled = excluded.tokens_exiled,
                scries = excluded.scries,
                scry_cards = excluded.scry_cards,
                scry_top = excluded.scry_top,
                scry_bottom = excluded.scry_bottom,
                damage_to_permanents = excluded.damage_to_permanents,
                life_paid = excluded.life_paid
            """,
            (
                game_id,
                participant_id,
                int(stats.get("attacks", 0)),
                int(stats.get("attacking_creatures", 0)),
                int(stats.get("attackers_lost", 0)),
                int(stats.get("blocking_creatures", 0)),
                int(stats.get("blockers_lost", 0)),
                damage_dealt,
                damage_taken,
                life_lost,
                self_damage,
                int(stats.get("life_gain", 0)),
                cards_played,
                int(stats.get("cards_drawn", 0)),
                int(stats.get("cards_discarded", 0)),
                int(stats.get("cards_milled", 0)),
                int(stats.get("cards_exiled", 0)),
                int(stats.get("removal_drawn", 0)),
                int(stats.get("removal_played", 0)),
                int(stats.get("wipes_drawn", 0)),
                int(stats.get("wipes_played", 0)),
                int(stats.get("bounces_drawn", 0)),
                int(stats.get("bounces_played", 0)),
                int(stats.get("creatures_removed", 0)),
                int(stats.get("noncreatures_removed", 0)),
                int(stats.get("creatures_bounced", 0)),
                int(stats.get("noncreatures_bounced", 0)),
                int(stats.get("poison_added", 0)),
                library_remaining,
                int(stats.get("counters_drawn", 0)),
                int(stats.get("counters_played", 0)),
                int(stats.get("spells_countered", 0)),
                int(stats.get("lands_lost", 0)),
                int(stats.get("lands_replaced", 0)),
                int(stats.get("tokens_created", 0)),
                int(stats.get("tokens_destroyed", 0)),
                int(stats.get("tokens_sacrificed", 0)),
                int(stats.get("tokens_exiled", 0)),
                int(stats.get("scries", 0)),
                int(stats.get("scry_cards", 0)),
                None if stats.get("scry_split_unknown") else int(stats.get("scry_top", 0)),
                None if stats.get("scry_split_unknown") else int(stats.get("scry_bottom", 0)),
                int(stats.get("damage_to_permanents", 0)),
                None if stats.get("life_paid_unknown") else int(stats.get("life_paid", 0)),
                1,
            ),
        )

    def _final_library_size(self, seat_id: Optional[int]) -> Optional[int]:
        """The seat's library size as Arena last listed it, or None when it
        was never listed or a summarized message may have changed it since."""
        if seat_id not in (1, 2):
            return None
        g = self.game_state
        if int(seat_id) in g.library_stale_seats:
            return None
        size = g.library_size_by_seat.get(int(seat_id))
        return int(size) if size is not None else None

    def _refresh_session_participant_stats(self, conn: sqlite3.Connection) -> None:
        """Recompute session role aggregates from persisted game rows."""
        conn.execute(
            """
            INSERT INTO session_participant_stats (
                session_id,
                role,
                games,
                wins,
                losses,
                cards_played,
                cards_drawn,
                cards_discarded,
                cards_milled,
                damage_dealt,
                damage_taken
            )
            SELECT
                g.session_id,
                p.role,
                COUNT(*),
                SUM(CASE
                    WHEN (p.role = 'player' AND g.outcome = 'win')
                      OR (p.role = 'opponent' AND g.outcome = 'loss')
                    THEN 1 ELSE 0
                END),
                SUM(CASE
                    WHEN (p.role = 'player' AND g.outcome = 'loss')
                      OR (p.role = 'opponent' AND g.outcome = 'win')
                    THEN 1 ELSE 0
                END),
                SUM(s.cards_played),
                SUM(s.cards_drawn),
                SUM(s.cards_discarded),
                SUM(s.cards_milled),
                SUM(s.damage_dealt),
                SUM(s.damage_taken)
            FROM game_participant_stats s
            JOIN participants p ON p.id = s.participant_id
            JOIN games g ON g.id = s.game_id
            WHERE g.session_id = ?
            GROUP BY g.session_id, p.role
            ON CONFLICT(session_id, role) DO UPDATE SET
                games = excluded.games,
                wins = excluded.wins,
                losses = excluded.losses,
                cards_played = excluded.cards_played,
                cards_drawn = excluded.cards_drawn,
                cards_discarded = excluded.cards_discarded,
                cards_milled = excluded.cards_milled,
                damage_dealt = excluded.damage_dealt,
                damage_taken = excluded.damage_taken
            """,
            (self.session_id,),
        )

    def _upsert_match_analytics(
        self,
        conn: sqlite3.Connection,
        match_id: str,
        started_at: Optional[str],
        ended_at: str,
        winner_participant_id: Optional[str],
    ) -> None:
        """Persist the current match row."""
        normalized_format = normalize_match_format(
            self.game_state.format_str,
            default_best_of=3 if self.game_state.match_type == "best_of_3" else 1,
        )
        queue_event_name = self.game_state.authoritative_event_id
        conn.execute(
            """
            INSERT INTO matches (
                id,
                session_id,
                raw_match_id,
                started_at,
                ended_at,
                match_type,
                format,
                queue,
                event_name,
                best_of,
                games_played,
                winner_participant_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                raw_match_id = COALESCE(excluded.raw_match_id, matches.raw_match_id),
                ended_at = excluded.ended_at,
                match_type = excluded.match_type,
                format = excluded.format,
                queue = excluded.queue,
                event_name = excluded.event_name,
                best_of = excluded.best_of,
                games_played = excluded.games_played,
                winner_participant_id = excluded.winner_participant_id
            """,
            (
                match_id,
                self.session_id,
                getattr(self.game_state, "arena_match_id", None),
                started_at,
                ended_at,
                self.game_state.match_type,
                self.game_state.format_str,
                queue_event_name,
                queue_event_name,
                normalized_format.best_of,
                int(self.game_state.game_number or 1),
                winner_participant_id,
            ),
        )

    def _upsert_game_analytics(
        self,
        conn: sqlite3.Connection,
        game_id: str,
        match_id: str,
        started_at: Optional[str],
        ended_at: str,
        duration_seconds: Optional[int],
        outcome: str,
        reason: str,
        winner_participant_id: Optional[str],
    ) -> None:
        """Persist the current game row."""
        player_turns, opponent_turns = self._participant_turn_counts()
        conn.execute(
            """
            INSERT INTO games (
                id,
                session_id,
                match_id,
                game_number,
                started_at,
                ended_at,
                duration_seconds,
                total_turns,
                player_turns,
                opponent_turns,
                outcome,
                outcome_reason,
                winner_participant_id,
                replay_version, capture_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                replay_version = excluded.replay_version,
                capture_json = excluded.capture_json,
                ended_at = excluded.ended_at,
                duration_seconds = excluded.duration_seconds,
                total_turns = excluded.total_turns,
                player_turns = excluded.player_turns,
                opponent_turns = excluded.opponent_turns,
                outcome = excluded.outcome,
                outcome_reason = excluded.outcome_reason,
                winner_participant_id = excluded.winner_participant_id
            """,
            (
                game_id,
                self.session_id,
                match_id,
                int(self.game_state.game_number or 1),
                started_at,
                ended_at,
                duration_seconds,
                self._turns_completed(),
                player_turns,
                opponent_turns,
                outcome,
                reason,
                winner_participant_id,
                REPLAY_VERSION,
                self._capture_json(),
            ),
        )

    def _upsert_participant_analytics(
        self, conn: sqlite3.Connection, participants: List[Dict[str, Any]]
    ) -> None:
        """Persist player/opponent participant rows."""
        for participant in participants:
            conn.execute(
                """
                INSERT INTO participants (
                    id,
                    game_id,
                    seat_id,
                    role,
                    display_name,
                    deck_name,
                    deck_id,
                    deck_archetype,
                    deck_size,
                    deck_size_source,
                    opening_hand_size,
                    mulligans,
                    starting_life,
                    ending_life,
                    went_first
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    seat_id = excluded.seat_id,
                    display_name = excluded.display_name,
                    deck_name = excluded.deck_name,
                    deck_id = excluded.deck_id,
                    deck_ai_original = CASE WHEN excluded.deck_archetype IS NULL
                        THEN participants.deck_ai_original END,
                    deck_archetype = COALESCE(excluded.deck_archetype, participants.deck_archetype),
                    deck_size = excluded.deck_size,
                    deck_size_source = excluded.deck_size_source,
                    opening_hand_size = excluded.opening_hand_size,
                    mulligans = excluded.mulligans,
                    starting_life = excluded.starting_life,
                    ending_life = excluded.ending_life,
                    went_first = excluded.went_first
                """,
                (
                    participant["id"],
                    participant["game_id"],
                    participant["seat_id"],
                    participant["role"],
                    participant["display_name"],
                    participant["deck_name"],
                    participant["deck_id"],
                    participant["deck_archetype"],
                    participant["deck_size"],
                    participant["deck_size_source"],
                    participant["opening_hand_size"],
                    participant["mulligans"],
                    participant["starting_life"],
                    participant["ending_life"],
                    participant["went_first"],
                ),
            )

    def _opponent_archetype(self, game_id: str) -> Optional[str]:
        """Cached AI archetype for a game, if the background lookup finished.

        Never calls the API — _start_opponent_archetype_lookup does that on a
        daemon thread so a slow provider can't hold up live tracking.
        """
        cache = getattr(self, "_archetype_cache", None) or {}
        return cache.get(game_id)

    def _opponent_card_events(self) -> list:
        """One event per distinct opponent card seen this game: played cards
        in observed order, then cards revealed by mills, discards and exiles."""
        events = []
        seen = set()
        revealed = (getattr(self.game_state, "revealed_card_events", {}) or {}).get(
            self.game_state.opponent_seat_id, []
        )
        for event in list(getattr(self, "opponent_cards", []) or []) + list(revealed or []):
            name = str(getattr(event, "card_name", "") or "").strip()
            if name and name not in seen:
                seen.add(name)
                events.append(event)
        return events

    def _opponent_card_names(self) -> List[str]:
        """Distinct opponent card names seen this game (see _opponent_card_events)."""
        return [str(event.card_name).strip() for event in self._opponent_card_events()]

    def _card_colors_by_name(self, events) -> Dict[str, Optional[str]]:
        """Card name -> deck color evidence for the AI prompt (None = unknown).
        Never raises: a failed lookup only leaves that card unknown."""
        colors: Dict[str, Optional[str]] = {}
        for event in events:
            try:
                identity = self._live_card_evidence(event)
            except Exception:
                identity = None
            colors[str(event.card_name).strip()] = identity
        return colors

    def _start_opponent_archetype_lookup(self, game_id: str) -> None:
        """Fire one background AI deck-identification call for a finished game.

        Fire-and-forget: tracking never waits on the provider. When the call
        succeeds the worker caches the name and updates the persisted opponent
        row (with brief retries in case persistence is still in flight); the
        dashboard's Game Detail page surfaces it. At most one call per game.
        """
        try:
            if not is_deck_llm_enabled() or self._is_untracked_match():
                return
        except Exception:
            return
        cache = getattr(self, "_archetype_cache", None)
        if cache is None:
            cache = {}
            self._archetype_cache = cache
        if game_id in cache:
            return
        events = self._opponent_card_events()
        card_names = [str(event.card_name).strip() for event in events]
        if len(card_names) < 3:
            return
        cache[game_id] = None  # mark attempted so no second call ever fires
        db_path = getattr(self._analytics_store(), "path", None)
        raw_format = getattr(self.game_state, "format_str", None)

        def _worker() -> None:
            from . import ai_usage, deck_llm

            with deck_llm.request_slot(deck_llm._get_provider()) as local:
                if ai_usage.spending_pause(db_path, local=local):
                    return
                requests: list = []
                try:
                    # Colors tell the model which colors it may name, and the
                    # format's deck types what it may call the deck; both looked
                    # up here, off the tracking thread (Arena's DB may be queried,
                    # the deck-names file read).
                    archetype = identify_deck(
                        card_names,
                        self._card_colors_by_name(events),
                        _deck_ai_types(raw_format),
                        on_usage=requests.append,
                    )
                except Exception:
                    archetype = None
                try:
                    if archetype:
                        _store_archetype(archetype)
                finally:
                    # The usage log comes after the name, on this same thread, so
                    # a slow or failing write never costs or delays the name.
                    for completion in requests:
                        _log_deck_ai_usage(db_path, completion)

        def _store_archetype(archetype: str) -> None:
            cache[game_id] = archetype
            if db_path is not None:
                # Persistence may still be finishing on the main thread —
                # retry briefly until the opponent row exists to update.
                for attempt in range(5):
                    try:
                        conn = sqlite3.connect(str(db_path), timeout=5)
                        try:
                            with conn:
                                cursor = conn.execute(
                                    "UPDATE participants SET deck_archetype = ?, deck_ai_original = NULL "
                                    "WHERE game_id = ? AND role = 'opponent'",
                                    (archetype, game_id),
                                )
                                if cursor.rowcount:
                                    from .match_archetype import reconcile

                                    reconcile(conn, game_id)
                            if cursor.rowcount > 0:
                                break
                        finally:
                            conn.close()
                    except sqlite3.Error:
                        pass
                    time.sleep(2 * (attempt + 1))
            # No console output: the result arrives after "Ready for next
            # game..." and a late line looks out of place. The dashboard's
            # Game Detail page shows the identified archetype instead.

        threading.Thread(target=_worker, name="deck-ai-lookup", daemon=True).start()

    def _persist_game_detail_analytics(
        self,
        conn: sqlite3.Connection,
        game_id: str,
        player_participant_id: str,
        opponent_participant_id: str,
    ) -> None:
        """Persist per-participant stats, cards, opening hand, commanders, and session aggregates."""
        # Conditional sweepers cast on the final turn still need a verdict.
        try:
            self._settle_threshold_wipes(force=True)
        except Exception:
            pass
        self._persist_participant_stats(
            conn,
            game_id,
            player_participant_id,
            self.game_state.player_seat_id,
            # cards_played counts every play, a stolen card's too; the card
            # lists (and game_card_summary) hold only each seat's own cards.
            len(self._cards_played(player=True)),
        )
        self._persist_participant_stats(
            conn,
            game_id,
            opponent_participant_id,
            self.game_state.opponent_seat_id,
            len(self._cards_played(player=False)),
        )
        drawn_cards_by_seat = getattr(self.game_state, "drawn_card_events", {}) or {}
        persist_card_summary(
            conn,
            game_id,
            player_participant_id,
            self.player_cards,
            refresh_display_name=self._refresh_fallback_name_text,
            drawn_events=drawn_cards_by_seat.get(self.game_state.player_seat_id, []),
        )
        persist_card_summary(
            conn,
            game_id,
            opponent_participant_id,
            self.opponent_cards,
            refresh_display_name=self._refresh_fallback_name_text,
            drawn_events=drawn_cards_by_seat.get(self.game_state.opponent_seat_id, []),
            # Opponent only: see revealed_cards.py for why the player's
            # own mills/discards stay out of the summary.
            revealed_events=(getattr(self.game_state, "revealed_card_events", {}) or {}).get(
                self.game_state.opponent_seat_id, []
            ),
        )
        if self.game_state.submitted_deck_cards:
            persist_submitted_deck(
                conn,
                game_id,
                player_participant_id,
                deck_cards=self.game_state.submitted_deck_cards,
                sideboard_cards=self.game_state.submitted_sideboard_cards,
                resolve_name=self.card_db.get_card_name,
                resolve_type_category=self.card_db.get_card_type_category,
            )
        persist_opening_hand(
            conn,
            game_id,
            player_participant_id,
            starting_hand_events=self.game_state.starting_hand_events,
            starting_hand=self.game_state.starting_hand,
            refresh_display_name=self._refresh_fallback_name_text,
        )
        persist_mulligan_hands(
            conn,
            game_id,
            player_participant_id,
            self.game_state.mulligan_hand_history,
            refresh_display_name=self._refresh_fallback_name_text,
        )
        persist_drawn_cards(
            conn,
            game_id,
            player_participant_id,
            drawn_cards_by_seat.get(self.game_state.player_seat_id, []),
            refresh_display_name=self._refresh_fallback_name_text,
        )
        persist_drawn_cards(
            conn,
            game_id,
            opponent_participant_id,
            drawn_cards_by_seat.get(self.game_state.opponent_seat_id, []),
            refresh_display_name=self._refresh_fallback_name_text,
        )
        persist_commanders(
            conn,
            player_participant_id,
            self.game_state.player_commanders,
            refresh_display_name=self._refresh_fallback_name_text,
        )
        persist_commanders(
            conn,
            opponent_participant_id,
            self.game_state.opponent_commanders,
            refresh_display_name=self._refresh_fallback_name_text,
        )
        try:
            self._backfill_card_metadata(conn)
        except (AttributeError, sqlite3.Error, OSError, TypeError, ValueError):
            pass
        try:
            # Import-and-queue-immediately games arrive from Arena named
            # "Imported Deck"; once the SAME exact maindeck shows up under
            # the real name (usually the very next game), retitle them now
            # instead of waiting for the next tracker restart.
            AnalyticsStore.canonicalize_imported_deck_names(conn)
        except sqlite3.Error:
            pass
        try:
            # Game boundary: allow one re-scan for a newer Arena card DB
            # (set-release day drops a new Raw_CardDatabase mid-session).
            self.card_db.allow_db_recheck()
        except AttributeError:
            pass
        self._refresh_session_participant_stats(conn)

    def _persist_turn_timings(self, conn: sqlite3.Connection, game_id: str) -> None:
        """Persist one timing row for each observed turn in the completed game."""
        conn.execute("DELETE FROM game_turns WHERE game_id = ?", (game_id,))
        turns_by_number: Dict[int, Dict[str, Any]] = {}
        for turn in self.game_state.completed_turns:
            turn_number = int(turn.get("turn_number", 0))
            existing = turns_by_number.get(turn_number)
            if existing is None:
                turns_by_number[turn_number] = dict(turn)
                continue
            started_at = turn.get("started_at")
            ended_at = turn.get("ended_at")
            if isinstance(started_at, datetime) and (
                not isinstance(existing.get("started_at"), datetime)
                or started_at < existing["started_at"]
            ):
                existing["started_at"] = started_at
            if isinstance(ended_at, datetime) and (
                not isinstance(existing.get("ended_at"), datetime)
                or ended_at > existing["ended_at"]
            ):
                existing["ended_at"] = ended_at
            existing["duration_seconds"] = int(existing.get("duration_seconds", 0)) + int(
                turn.get("duration_seconds", 0)
            )

        for turn_number in sorted(turns_by_number):
            turn = turns_by_number[turn_number]
            started_at = turn.get("started_at")
            ended_at = turn.get("ended_at")
            conn.execute(
                """
                INSERT INTO game_turns (
                    game_id, turn_number, seat_id, started_at, ended_at, duration_seconds,
                    timing_source
                ) VALUES (?, ?, ?, ?, ?, ?, 'live')
                """,
                (
                    game_id,
                    turn_number,
                    turn.get("seat_id"),
                    started_at.isoformat() if isinstance(started_at, datetime) else None,
                    ended_at.isoformat() if isinstance(ended_at, datetime) else None,
                    int(turn.get("duration_seconds", 0)),
                ),
            )

    def _persist_turn_timings_with_recovery(self, conn: sqlite3.Connection, game_id: str) -> None:
        """Persist live timings and recover immediately if the write is incomplete."""
        self._persist_turn_timings(conn, game_id)
        observed_turns = len(
            {
                int(turn.get("turn_number", 0))
                for turn in self.game_state.completed_turns
                if int(turn.get("turn_number", 0)) > 0
            }
        )
        total_turns = self._turns_completed()
        persisted_turns = int(
            conn.execute(
                "SELECT COUNT(*) FROM game_turns WHERE game_id = ?", (game_id,)
            ).fetchone()[0]
        )
        if persisted_turns < total_turns:
            AnalyticsStore.backfill_recovered_game_turn_times(conn, game_id)
            persisted_turns = int(
                conn.execute(
                    "SELECT COUNT(*) FROM game_turns WHERE game_id = ?", (game_id,)
                ).fetchone()[0]
            )
        if persisted_turns < observed_turns:
            raise sqlite3.IntegrityError(
                f"saved {persisted_turns} of {observed_turns} observed turn timing rows"
            )

    def _persist_game_analytics(self, outcome: str, reason: str) -> bool:
        """Persist dashboard-ready summary data for a completed game.

        Returns True once the core game row is saved (the replay link is only
        worth printing then)."""
        # The stored-values pass must not read this game between its core
        # row and its card rows (see game_derived.WRITE_LOCK).
        with game_derived.WRITE_LOCK:
            saved = self._persist_game_analytics_locked(outcome, reason)
        if getattr(self, "_game_derived_refill_needed", False):
            # A card's colour or cost was learned: older games that used it
            # lost their stored rows. Refill them off this thread.
            self._game_derived_refill_needed = False
            self._start_game_derived_backfill()
        if saved:
            self._tell_dashboard_game_finished()
        return saved

    def _tell_dashboard_game_finished(self) -> None:
        """Let the dashboard rebuild, off this thread, the slow pages someone
        opened lately, so they are ready when next looked at (a very long
        history; nothing happens otherwise). Never blocks tracking."""
        try:
            from . import dashboard  # lazy: dashboard is heavy

            dashboard.note_game_finished(self._analytics_store().path)
        except Exception:
            return

    def _start_game_derived_backfill(self, *, at_launch: bool = False) -> None:
        """Compute stored per-game values for games that have none, on a
        background thread. Never blocks tracking. ``at_launch`` then lets
        the dashboard get its Overview ready (a very long history only)."""
        try:
            path = self._analytics_store().path
            game_derived.start_backfill(
                path, (lambda: self._tell_dashboard_values_ready(path)) if at_launch else None
            )
        except Exception:
            return

    def _start_deck_name_work(self) -> None:
        """Name the opponent decks of games recorded before deck names existed,
        and name the current period's games again when a new deck-names file
        is downloaded, both on background threads. Never blocks tracking."""
        try:
            path = self._analytics_store().path
            # Games played before a deck was renamed in Arena take its newest
            # name, once over the history (own_deck_names, its own thread).
            own_deck_names.start_history(path)
        except Exception:
            pass
        try:
            path = self._analytics_store().path
            deck_names_games.start_history(path)
            deck_names_file.start_updates(lambda: deck_names_games.start_rematch(path))
        except Exception:
            return
        try:
            # AI model prices, at most daily, on their own thread; nothing is
            # fetched while Settings → AI is off, a local model is chosen or
            # the provider has no key.
            from . import ai_prices

            ai_prices.start_daily()
        except Exception:
            return

    @staticmethod
    def _tell_dashboard_values_ready(path: Any) -> None:
        try:
            from . import dashboard  # lazy: dashboard is heavy

            dashboard.warm_overview(path)
        except Exception:
            return

    def _persist_game_analytics_locked(self, outcome: str, reason: str) -> bool:
        if self._is_untracked_match():
            return False
        # A "game" with no turns, no opening hand, and no draws is a ghost:
        # typically a post-concede message tail misread as a new game. BUT a
        # concede during the mulligan decision is a REAL game with a real
        # result (an opponent scooping to your opener is a win Arena scores)
        # — the opening mulligan prompt is the tell, because re-sent final
        # states never carry one.
        took_any_turn = any(self.game_state.turns_taken_by_seat.get(seat) for seat in (1, 2))
        pregame_concede = (
            self.game_state.opening_mulligan_prompt_seen
            or bool(self.game_state._hand_before_mulligan)
        ) and outcome in ("win", "loss")
        if (
            not took_any_turn
            and not self.game_state.starting_hand
            and not self.game_state.drawn_card_events.get(self.game_state.player_seat_id)
            and not pregame_concede
        ):
            self._print_line("👻 Skipping ghost game record (no turns or cards observed).")
            self._purge_ghost_game_breadcrumbs()
            return False
        # Pre-keep concede: the hand shown during the mulligan decision IS
        # the opening hand — adopt it so the game record shows those cards.
        if not self.game_state.starting_hand and self.game_state._hand_before_mulligan:
            self._finalize_starting_hand(
                list(self.game_state._hand_before_mulligan),
                list(self.game_state._hand_before_mulligan_ids),
                list(self.game_state._hand_before_mulligan_events),
            )
        self._record_game_end_fact(outcome, reason)
        conn = self._analytics_connect()
        if conn is None:
            return False
        saved = False
        try:
            match_id = self._current_match_id()
            game_id = self._current_game_id()
            player_participant_id = self._participant_id_for_role(game_id, "player")
            opponent_participant_id = self._participant_id_for_role(game_id, "opponent")
            winner_participant_id = None
            if outcome == "win":
                winner_participant_id = player_participant_id
            elif outcome == "loss":
                winner_participant_id = opponent_participant_id
            started_at = (
                self.game_state.game_start_time.isoformat()
                if self.game_state.game_start_time
                else None
            )
            ended_at = (self.game_state.game_end_time or datetime.now()).isoformat()
            duration_seconds = None
            if self.game_state.game_start_time:
                duration_seconds = max(
                    0,
                    int(
                        (
                            (self.game_state.game_end_time or datetime.now())
                            - self.game_state.game_start_time
                        ).total_seconds()
                    ),
                )
            player = self._participant_snapshot(game_id, "player", self.game_state.player_seat_id)
            opponent = self._participant_snapshot(
                game_id, "opponent", self.game_state.opponent_seat_id
            )

            # Keep the dashboard's core game record independent from optional
            # card/stat detail. One malformed detail row must not erase a
            # completed game from Recent Games.
            def persist_core() -> None:
                self._upsert_session_row(conn)
                self._upsert_match_analytics(
                    conn, match_id, started_at, ended_at, winner_participant_id
                )
                self._upsert_game_analytics(
                    conn,
                    game_id,
                    match_id,
                    started_at,
                    ended_at,
                    duration_seconds,
                    outcome,
                    reason,
                    winner_participant_id,
                )
                self._upsert_participant_analytics(conn, [player, opponent])

            def on_retry():
                self._capture_issue("retries")

            initial_quality = self._capture_json()
            self._run_analytics_write(conn, persist_core, on_retry=on_retry)
            saved = True

            try:

                def persist_details() -> None:
                    self._persist_game_detail_analytics(
                        conn,
                        game_id,
                        player_participant_id,
                        opponent_participant_id,
                    )

                self._run_analytics_write(conn, persist_details, on_retry=on_retry)
            except sqlite3.Error as exc:
                self._report_analytics_persistence_error("game details", game_id, exc)

            # Everything the dashboard derives from this game is final now:
            # store it once, with the functions the dashboard computes with.
            try:
                self._run_analytics_write(
                    conn, lambda: game_derived.store(conn, [player_participant_id])
                )
            except Exception as exc:  # noqa: BLE001 - an optimisation must never cost a game
                self._report_analytics_persistence_error("derived values", game_id, exc)

            # The opponent's deck name, from every game of the match so far.
            try:
                self._run_analytics_write(
                    conn,
                    lambda: deck_names_games.name_game(conn, game_id, deck_names_file.current()),
                )
            except Exception as exc:  # noqa: BLE001 - a name must never cost a game
                self._report_analytics_persistence_error("deck name", game_id, exc)

            # A deck renamed in Arena keeps its id: its earlier games take the
            # name this game was played under (own_deck_names).
            self._follow_own_deck_name(conn, game_id, player_participant_id)

            try:
                self._run_analytics_write(
                    conn, lambda: self._persist_turn_timings_with_recovery(conn, game_id)
                )
            except sqlite3.Error as exc:
                self._report_analytics_persistence_error("turn timings", game_id, exc)
                try:
                    self._run_analytics_write(
                        conn,
                        lambda: AnalyticsStore.backfill_recovered_game_turn_times(conn, game_id),
                    )
                except sqlite3.Error as recovery_exc:
                    self._report_analytics_persistence_error(
                        "turn timing recovery", game_id, recovery_exc
                    )
            # Arena's match result if it came before this row existed, and the
            # earlier matches now certainly over (never costs the game).
            self._after_game_saved_match_results(conn)
        except sqlite3.Error as exc:
            game_id = locals().get("game_id", "unknown")
            self._report_analytics_persistence_error("core game", game_id, exc)
        if saved and self._capture_json() != initial_quality:
            try:
                with conn:
                    conn.execute(
                        "UPDATE games SET capture_json=? WHERE id=?",
                        (self._capture_json(), game_id),
                    )
            except sqlite3.Error as exc:
                self._report_analytics_persistence_error("capture quality", game_id, exc)
        return saved

    def _follow_own_deck_name(
        self, conn: sqlite3.Connection, game_id: Any, player_participant_id: Any
    ) -> None:
        """The deck id's older names become this game's (``WRITE_LOCK`` held).
        A failure is reported and never costs the game."""
        try:
            followed: List[Any] = []
            self._run_analytics_write(
                conn,
                lambda: followed.append(own_deck_names.follow_at_save(conn, player_participant_id)),
            )
            if followed and followed[-1].renamed:
                own_deck_names.note_renamed()
        except Exception as exc:  # noqa: BLE001 - a name must never cost a game
            self._report_analytics_persistence_error("deck renames", game_id, exc)

    @replay_safe()
    def _record_game_end_fact(self, outcome: str, reason: str) -> None:
        """Silent ``game_end`` row, written before the game row exists."""
        winner_seat = None
        if outcome == "win":
            winner_seat = self.game_state.player_seat_id
        elif outcome == "loss":
            winner_seat = self.game_state.opponent_seat_id
        self._record_silent_event(
            ReplayFact(
                "game_end",
                seat_id=winner_seat if winner_seat in (1, 2) else None,
                payload={"reason": str(reason or outcome or "unknown")},
            ),
            at=self.game_state.game_end_time,
        )
        self._replay_flush()

    def _report_analytics_persistence_error(
        self, stage: str, game_id: str, error: sqlite3.Error
    ) -> None:
        """Write persistence failures without recursively writing to SQLite."""
        self._capture_issue("write_errors")
        output_stream = getattr(self, "output_stream", sys.stdout)
        output_stream.write(
            self._style(
                f"Analytics warning: could not save {stage} for {game_id}: {error}",
                "warning",
            )
            + "\n"
        )
        output_stream.flush()
