"""Game lifecycle and result CardTracker mixin methods."""

from __future__ import annotations

import json
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from .log_parser import tail_lines
from .opening_hand import state_has_opening_hand_zone
from .state import GameStarted, GameState

#: Hours without a game after which a new match starts a new tracker session.
SESSION_BREAK_HOURS = 4


class TrackerLifecycleMixin:
    """Game start/end, winner, and match lifecycle helpers used by CardTracker."""

    def _start_session(self, started_at: datetime) -> None:
        """Begin a session: a new id and zeroed totals."""
        self.session_start_time = started_at
        self.session_games_played = 0
        self.session_wins = 0
        self.session_losses = 0
        self.session_draws = 0
        self.session_unknown = 0
        self.session_player_cards_played = 0
        self.session_opponent_cards_played = 0
        self.session_total_mulligans = 0
        self.session_game_runtime_seconds = 0
        self.session_player_went_first = 0
        self.session_opponent_went_first = 0
        self.session_first_unknown = 0
        self.session_deck_records: Dict[str, Dict[str, Any]] = {}
        self.session_id = datetime.now().strftime("%Y%m%dT%H%M%S%f")
        self._session_last_game_end: Optional[datetime] = None
        # Match ordinals are per session (they are part of the match id).
        self._arena_match_ordinal_by_id: Dict[str, int] = {}
        # Set once this session's tracker_sessions row is committed.
        self._session_row_written = False

    def _start_session_after_reset(self) -> None:
        """The dashboard reset the database under a running tracker: begin a
        new session with zeroed totals, and forget the frozen scoreboard so
        the heartbeat stops writing the pre-reset game back to live_status."""
        self._start_session(datetime.now())
        self._last_in_game_live_row = None
        self._last_in_game_live_json = None

    def _start_new_session_after_break(self) -> bool:
        """Start a new session when a new match begins after a long break.

        The break is `SESSION_BREAK_HOURS`, so an app left running for days
        does not pile every night's games into one session. Sessions are
        internal (game ids, the frozen last game, the console's end-of-run
        summary); what the dashboard shows counts calendar days. Called only
        for a brand-new match,
        never for game 2+ of a Bo3, so a match always stays in one session.
        The break is measured in log time from the last finished game, or from
        the launch before any game.
        """
        now = self._now()
        last_activity = getattr(self, "_session_last_game_end", None) or self.session_start_time
        if now - last_activity < timedelta(hours=SESSION_BREAK_HOURS):
            return False
        self._start_session(now)
        return True

    def _reset_game_state(self):
        """Reset game state for a new game."""
        self.game_state = GameState()
        self.player_cards = []
        self.opponent_cards = []
        self._session_stats_recorded_this_game = False

    def _find_nested(self, data: Any, key: str) -> Any:
        """The first non-null value of `key` in a nested structure, in
        pre-order (a dict's own keys before its children, children in order).

        A GRE message is asked this a dozen times, mostly for keys it does
        not have, and each miss used to walk the whole message: 32 million
        recursive calls over ten games. One walk now indexes every key's
        first value, kept for the handful of objects one log line is asked
        about (each is a whole GRE batch, so the cache stays small).
        """
        if not isinstance(data, (dict, list)):
            return None
        cache = self.__dict__.setdefault("_nested_index_cache", {})
        entry = cache.get(id(data))
        if entry is None or entry[0] is not data:
            if len(cache) >= 4:
                cache.clear()
            entry = (data, self._index_nested(data))
            cache[id(data)] = entry
        return entry[1].get(key)

    @staticmethod
    def _index_nested(data: Any) -> Dict[str, Any]:
        """Every key's first non-null value, in the order the recursive search
        walked: a dict's own keys, then its children in order. A dict that
        has the key (even as null) ends the search inside it, exactly as the
        recursion returned there instead of descending, so such a key is
        blocked for that dict's children."""
        index: Dict[str, Any] = {}
        stack: List[Tuple[Any, frozenset]] = [(data, frozenset())]
        while stack:
            node, blocked = stack.pop()
            if isinstance(node, dict):
                children = []
                for key, value in node.items():
                    if value is not None and key not in index and key not in blocked:
                        index[key] = value
                    if isinstance(value, (dict, list)):
                        children.append(value)
                if children:
                    child_blocked = blocked.union(node) if not blocked.issuperset(node) else blocked
                    stack.extend((child, child_blocked) for child in reversed(children))
            elif isinstance(node, list):
                stack.extend(
                    (item, blocked) for item in reversed(node) if isinstance(item, (dict, list))
                )
        return index

    @staticmethod
    def _normalize_seat_id(value: Any) -> Optional[int]:
        """Convert seat/team IDs to 1/2 when possible."""
        try:
            seat = int(value)
        except (TypeError, ValueError):
            return None
        return seat if seat in (1, 2) else None

    def _set_winner_seat(self, seat_id: Any, *, reason: str, priority: int) -> bool:
        """Set winner seat if source priority is strong enough.

        Priority guide:
          4: Structured game-over JSON (authoritative)
          3: LossOfGame annotation / local client concede request
          2: Seat-specific concede / generic JSON hints
          1: Text heuristics (left/disconnect/concede phrases)
        """
        seat = self._normalize_seat_id(seat_id)
        if seat is None:
            return False

        current = self.game_state.winner_seat
        current_priority = getattr(self.game_state, "winner_priority", 0)

        # Never let weaker evidence override stronger evidence.
        if current is not None and priority < current_priority:
            return False

        # Avoid flip-flopping on same-priority contradictory hints.
        if current is not None and priority == current_priority:
            return False

        self.game_state.winner_seat = seat
        self.game_state.winner_priority = priority
        self.game_state.winner_reason = reason

        return True

    def _explicit_winner_from_json(self, data: Optional[Dict[str, Any]]) -> Optional[int]:
        """Read a winner or loser seat explicitly identified by Arena."""
        if not data or not isinstance(data, dict):
            return None

        latest_result = self._extract_latest_game_result(data)
        if latest_result is not None:
            seat = self._normalize_seat_id(
                latest_result.get("winningTeamId")
                or latest_result.get("winningteamid")
                or latest_result.get("winnerSeatId")
                or latest_result.get("winningSeatId")
            )
            if seat is not None:
                return seat

        # Loser seat → winner is the other seat
        loser = self._find_nested(data, "loserSeatId") or self._find_nested(data, "loserSeat")
        loser_seat = self._normalize_seat_id(loser)
        if loser_seat is not None:
            return 2 if loser_seat == 1 else 1

        # Winning team/seat fallback (MTGA may use different keys outside structured result arrays).
        for key in (
            "winningTeamId",
            "winningteamid",
            "winnerSeatId",
            "winnerSeat",
            "winningSeatId",
            "winner",
        ):
            v = self._find_nested(data, key)
            seat = self._normalize_seat_id(v)
            if seat is not None:
                return seat

        return None

    def _try_parse_winner_from_json(self, data: Optional[Dict[str, Any]]) -> Optional[int]:
        """Read an explicit winner, with terminal PendingLoss status as fallback."""
        winner = self._explicit_winner_from_json(data)
        if winner is not None or not isinstance(data, dict):
            return winner

        # Player lists in diffs are partial. A lone InGame player during play
        # is not the winner; require a terminal state and an explicit loser.
        game_info = self._find_nested(data, "gameInfo")
        if not isinstance(game_info, dict) or not (
            game_info.get("stage") == "GameStage_GameOver"
            or game_info.get("matchState") in {
                "MatchState_GameComplete", "MatchState_MatchComplete"
            }
        ):
            return None

        players = self._find_nested(data, "players")
        if isinstance(players, list):
            pending_loss_seats: List[int] = []
            for player in players:
                if not isinstance(player, dict):
                    continue
                seat = self._normalize_seat_id(player.get("systemSeatNumber"))
                if seat is None:
                    continue
                status = str(player.get("status", ""))
                if "PendingLoss" in status:
                    pending_loss_seats.append(seat)
            if len(pending_loss_seats) == 1:
                return 2 if pending_loss_seats[0] == 1 else 1

        # Fallback: infer from team statuses.
        teams = self._find_nested(data, "teams")
        if isinstance(teams, list):
            pending_loss_teams: List[int] = []
            for team in teams:
                if not isinstance(team, dict):
                    continue
                team_id = self._normalize_seat_id(team.get("id"))
                if team_id is None:
                    continue
                if "PendingLoss" in str(team.get("status", "")):
                    pending_loss_teams.append(team_id)
            if len(pending_loss_teams) == 1:
                return 2 if pending_loss_teams[0] == 1 else 1

        return None

    def _extract_latest_game_result(self, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Return the newest structured WinLoss game result, falling back to match scope."""
        return self._extract_latest_structured_result(data, "WinLoss")

    def _extract_latest_draw_result(self, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Return the newest structured draw result, falling back to match scope."""
        return self._extract_latest_structured_result(data, "Draw")

    def _extract_latest_structured_result(
        self,
        data: Dict[str, Any],
        result_name: str,
    ) -> Optional[Dict[str, Any]]:
        """Return newest result matching `result_name`, preferring game scope."""
        result_groups: List[List[Dict[str, Any]]] = []
        game_info = self._find_nested(data, "gameInfo")
        if isinstance(game_info, dict) and isinstance(game_info.get("results"), list):
            result_groups.append([r for r in game_info["results"] if isinstance(r, dict)])
        final_match = self._find_nested(data, "finalMatchResult")
        if isinstance(final_match, dict) and isinstance(final_match.get("resultList"), list):
            result_groups.append([r for r in final_match["resultList"] if isinstance(r, dict)])
        intermission = self._find_nested(data, "intermissionReq")
        if isinstance(intermission, dict) and isinstance(intermission.get("result"), dict):
            result_groups.append([intermission["result"]])

        match_scope_fallback: Optional[Dict[str, Any]] = None
        unscoped_fallback: Optional[Dict[str, Any]] = None
        for results in result_groups:
            for result in reversed(results):
                result_type = str(result.get("result", ""))
                if result_name not in result_type:
                    continue
                scope = str(result.get("scope", ""))
                if "MatchScope_Game" in scope:
                    return result
                if match_scope_fallback is None and "MatchScope_Match" in scope:
                    match_scope_fallback = result
                elif match_scope_fallback is None and unscoped_fallback is None:
                    unscoped_fallback = result
        return match_scope_fallback or unscoped_fallback

    def _check_if_mid_game(self):
        """Recover only an identified opening from the pinned startup snapshot."""
        from .tracker_startup import startup_position

        try:
            offset, active, game = startup_position(self.parser)
        except (OSError, AttributeError, KeyError, TypeError, ValueError, RecursionError):
            # A malformed tail must never prevent the live reader from starting.
            return
        if offset is not None:
            self.parser.last_position = offset
            if active:
                self._print_line("   Found the current game's opening in Player.log.")
        elif active:
            self.waiting_for_next_game = True
            self._print_line("   Joined a game in progress. Waiting for the next game.")
            return game

    def _check_reader_gaps(self):
        total = getattr(self.parser, "incomplete_reads", 0)
        previous = getattr(self, "_last_incomplete", 0)
        if isinstance(total, int) and total > previous:
            self._capture_issue("incomplete", total - previous)
            self._last_incomplete = total

    def _process_new_events(self):
        """Process new events from the log file."""
        read_entries = getattr(self.parser, "read_new_entries", None)
        if callable(read_entries):
            for entry in read_entries():
                self._check_reader_gaps()
                # Deck preservation is independent of tracked-match eligibility.
                # Keep the GRE loop cheap: only full deck requests open this path.
                if "==> DeckUpsertDeckV3" in entry.body or "==> EventSetDeckV3" in entry.body:
                    try:
                        from .deck_capture import DeckCapture

                        conn = self.analytics.connect()
                        if conn is not None:
                            DeckCapture(conn, self.card_db.get_card_name).consume(entry)
                    except Exception:
                        # A failed optional archive must never stop live tracking.
                        self._append_parser_diagnostic_log("Deck Manager could not archive a submitted deck.")
                routed = (
                    self.parser.route_entry(entry) if hasattr(self.parser, "route_entry") else None
                )
                if routed is not None:
                    category = getattr(routed, "category", None)
                    if (
                        getattr(routed, "malformed_json", False)
                        and "gretoclient" in entry.body.lower()
                    ):
                        self._capture_issue("incomplete")
                    if category == "unknown":
                        self._append_parser_diagnostic_log(entry.body)
                    if (
                        category == "unknown"
                        or getattr(routed, "malformed_json", False)
                        or category
                        in {
                            "connection_state",
                            "tcp_connection_close",
                            "websocket_closed",
                            "connection_error",
                        }
                    ):
                        self._record_raw_payload_snapshot(str(category or "unknown"), entry.body)
                line = self.parser._entry_to_legacy_line(entry)
                self._process_line(line, timestamp=getattr(entry, "timestamp", None))
        else:
            for line in self.parser.read_new_lines():
                self._process_line(line)
        self._check_reader_gaps()
        # Defer game summary until after all lines processed (so ConcedeReq can set winner before we print)
        if self.game_state.match_complete and self._pending_game_summary:
            # An outgoing ConcedeReq can precede a final cast and the result in
            # the next poll. A disconnected client may never get that reply.
            if time.monotonic() < getattr(self.game_state, "concede_deadline", 0):
                return
            self._print_game_summary()
            self._pending_game_summary = False

    def _process_line(self, line: str, timestamp: Optional[datetime] = None):
        """Process a single line from the log file.

        Args:
            line: A line from the MTGA log file.
        """
        prior_event_time = getattr(self, "_current_event_time", None)
        self._current_event_time = timestamp
        # Every game_events row this line produces is written in one
        # transaction when the line is done (replay_capture batching).
        self._replay_begin()
        try:
            # Arena restamps its Detailed Logs state whenever it relaunches.
            # Only announce CHANGES: the startup banner already reported the
            # current state, and re-printing it for every restamp cluttered
            # the output right after the banner.
            if "DETAILED LOGS: DISABLED" in line:
                if getattr(self, "_detailed_logs_last_state", None) is not False:
                    self._print_detailed_logs_warning()
                self._detailed_logs_last_state = False
            elif "DETAILED LOGS: ENABLED" in line:
                if getattr(self, "_detailed_logs_last_state", None) is False:
                    self._print_line("✅ Detailed Logs are enabled in Arena — ready to track.")
                self._detailed_logs_last_state = True
            if "Message summarized because" in line:
                self._note_summarized_message()
                self._note_summarized_reply()
            self._process_rank_progress(line)
            self._process_inventory(line)
            # Always try to pick up match metadata (format, player name) from any line
            self._parse_match_metadata(line)
            # Arena's final match result, whatever the game state (a player can
            # leave a Bo3 during sideboarding, with no game on).
            self._capture_match_result(line)
            for message in self._extract_gre_messages(line):
                self._capture_submitted_deck_message(message)
                self._capture_casting_time_options_requests(message)
            for payload in self._extract_client_gre_payloads(line):
                self._handle_client_gre_payload(payload)

            # Skip processing if we're waiting for the next game (launched mid-game)
            if self.waiting_for_next_game:
                self._release_waiting_for_next_game_if_detected(line)
                if self.waiting_for_next_game:
                    return

            # Try to detect player seat if not yet detected
            if self.game_state.player_seat_id is None:
                self._try_detect_player_seat(line)

            # Check for game start. A completed game keeps in_match=True until the next
            # game's first state packet arrives, so completed matches must still listen.
            if not self.game_state.in_match or self.game_state.match_complete:
                self._check_game_start(line)

            # Check for game end (always call when in_match so ConcedeReq can set winner even after MatchCompleted)
            if self.game_state.in_match:
                self._check_game_end(line)
                # Recent MTGA logs include DeclareBlockersReq; use it for snapshots only (not definitive block output).
                self._process_blocker_requests_from_line(line)

            # Late messages after a saved game must not seed the next game's stack.
            if not self.game_state.in_match and getattr(
                self, "_require_explicit_game_start", False
            ):
                return
            # Look for card-related events in GRE message order.
            for event in self._extract_game_state_events(line):
                self._handle_event(event)
        finally:
            self._replay_end()
            self._current_event_time = prior_event_time

    def _line_indicates_live_mulligan_start(self, line: str) -> bool:
        """Return True when a mulligan marker line represents a live game start, not a game-over payload."""
        line_lower = line.lower()
        # "mulliganCount" appears in ordinary player state diffs (including
        # the Bo3 sideboard SubmitDeckReq batch, which still carries the
        # PREVIOUS game's turnInfo) — it is bookkeeping, not a mulligan
        # prompt, so it must never read as a game-start marker.
        mulligan_markers = line_lower.replace("mulligancount", "")
        if not (
            "mulligantype" in mulligan_markers
            or (
                "mulligan" in mulligan_markers
                and ("gretolient" in mulligan_markers or "gretoclient" in mulligan_markers)
            )
            or "mulliganreq" in mulligan_markers
        ):
            return False

        json_data = self.parser.parse_json_from_line(line)
        if isinstance(json_data, dict):
            game_info = self._find_nested(json_data, "gameInfo")
            if isinstance(game_info, dict):
                stage = str(game_info.get("stage", ""))
                match_state = str(game_info.get("matchState", ""))
                if (
                    "GameStage_GameOver" in stage
                    or "MatchState_GameComplete" in match_state
                    or "MatchState_MatchComplete" in match_state
                ):
                    return False
        return True

    def _print_new_game_detected(self) -> None:
        """Print the marker used when a new game starts after a completed game."""
        self._print_line("\n" + "=" * 75)
        self._print_line("✅ NEW GAME DETECTED - Starting to track!")
        self._print_line("=" * 75 + "\n")

    def _line_has_state_game_start(self, line: str, *, new_game: bool) -> bool:
        """Separate a new opener from hand updates still arriving after concession."""
        pending = self._pending_game_summary and bool(
            getattr(self.game_state, "concede_deadline", 0)
        )
        hand = later_turn = False
        for event in self._extract_game_state_events(line):
            if event.get("type") != "game_state":
                continue
            data = event.get("data", {})
            turn = (data.get("turnInfo") or {}).get("turnNumber")
            if turn == 1 and (new_game or not pending or self.game_state.turn_number > 1):
                return True
            later_turn |= isinstance(turn, int) and turn > 1
            hand |= state_has_opening_hand_zone(data)
        # A hand diff can omit turnInfo even when another state in the batch
        # names the finishing turn. During concession it can arrive alone.
        return hand and (new_game or not (pending or later_turn))

    def _capture_arena_game_info(self, data: Dict[str, Any]) -> None:
        """Harvest Arena's own match identity from a gameStateMessage's gameInfo.

        Arena stamps game-state packets with the match UUID, the game number
        within the match, and the win condition. That is the authoritative
        signal for grouping Bo3 games — far more reliable than the event-name
        heuristics, which stay as a fallback for logs without gameInfo.
        """
        if self.game_state.match_complete:
            # A completed game's state is frozen; the game-start boundary in
            # _check_game_start owns the transition to the next game/match.
            return
        game_info = data.get("gameInfo")
        if not isinstance(game_info, dict):
            return
        stage = str(game_info.get("stage", ""))
        match_state = str(game_info.get("matchState", ""))
        if not self.game_state.in_match and (
            "GameStage_GameOver" in stage
            or "MatchState_GameComplete" in match_state
            or "MatchState_MatchComplete" in match_state
        ):
            # Arena re-sends a match's final GameOver state even after the
            # summary reset. Adopting identity from a dying packet outside a
            # match would poison the NEXT game with the previous game's match
            # UUID — its persist would then overwrite the finished game's row.
            return
        match_id = game_info.get("matchID")
        if isinstance(match_id, str) and match_id and self.game_state.arena_match_id is None:
            self.game_state.arena_match_id = match_id
        win_condition = str(game_info.get("matchWinCondition") or "")
        if "Best2of3" in win_condition:
            self.game_state.match_type = "best_of_3"
        try:
            game_number = int(game_info.get("gameNumber"))
        except (TypeError, ValueError):
            game_number = 0
        if game_number >= 1:
            self.game_state.game_number = game_number
            if game_number > 1:
                self.game_state.match_type = "best_of_3"

    def _line_arena_game_info(self, line: str) -> Dict[str, Any]:
        """Return Arena gameInfo identity fields present on a log line."""
        info: Dict[str, Any] = {}
        if "matchid" not in line.lower() and "gamenumber" not in line.lower():
            return info
        for event in self._extract_game_state_events(line):
            if event.get("type") != "game_state":
                continue
            game_info = (event.get("data") or {}).get("gameInfo")
            if not isinstance(game_info, dict):
                continue
            match_id = game_info.get("matchID")
            if isinstance(match_id, str) and match_id:
                info["match_id"] = match_id
            try:
                game_number = int(game_info.get("gameNumber"))
            except (TypeError, ValueError):
                game_number = 0
            if game_number >= 1:
                info["game_number"] = game_number
            if info:
                break
        return info

    def _line_has_game_over_payload(self, line: str) -> bool:
        """Return True when a line's gameInfo marks a game or match as over."""
        json_data = self.parser.parse_json_from_line(line)
        if not isinstance(json_data, dict):
            return False
        game_info = self._find_nested(json_data, "gameInfo")
        if not isinstance(game_info, dict):
            return False
        stage = str(game_info.get("stage", ""))
        match_state = str(game_info.get("matchState", ""))
        return (
            "GameStage_GameOver" in stage
            or "MatchState_GameComplete" in match_state
            or "MatchState_MatchComplete" in match_state
        )

    def _release_waiting_for_next_game_if_detected(self, line: str) -> None:
        """Clear waiting mode when a new game's first marker appears."""
        if not self.waiting_for_next_game:
            return
        # A repeated turn-one diff or mulligan can belong to the game we
        # joined. Only an actual new start releases that startup guard.
        if "GameStage_Start" in line and any(
            (event["data"].get("gameInfo") or {}).get("stage") == "GameStage_Start"
            for event in self._extract_game_state_events(line)
            if event.get("type") == "game_state"
        ):
            self.waiting_for_next_game = False
            self._print_new_game_detected()

    def _bo3_match_continues(self) -> bool:
        """Return True when the just-completed game leaves its Bo3 match undecided.

        Requires Arena's match UUID: without it we cannot safely match the next
        game start to this match, so legacy logs keep the old reset behavior.
        """
        if self.game_state.match_type != "best_of_3":
            return False
        if not self.game_state.arena_match_id:
            return False
        if self.game_state.arena_match_over:
            return False
        wins = {1: 0, 2: 0}
        for game in self.match_games:
            winner = game.get("winner")
            if winner in (1, 2):
                wins[winner] += 1
        if self.game_state.winner_seat in (1, 2):
            wins[self.game_state.winner_seat] += 1
        return wins[1] < 2 and wins[2] < 2

    def _confirmed_continuation_seat(self, line: str) -> Optional[int]:
        """A rotated log can lack the room when the next game ends before the deal."""
        g = self.game_state
        if g.player_seat_id not in (1, 2) or not g.arena_match_id:
            return None
        for message in self._extract_gre_messages(line):
            state = message.get("gameStateMessage")
            if not isinstance(state, dict) or state.get("type") != "GameStateType_Full":
                continue
            info = state.get("gameInfo") or {}
            if (
                isinstance(info, dict)
                and info.get("stage") == "GameStage_Start"
                and info.get("matchID") == g.arena_match_id
                and info.get("gameNumber") == (g.game_number or 1) + 1
            ):
                seats = message.get("systemSeatIds")
                if seats == [g.player_seat_id] and type(seats[0]) is int:
                    return g.player_seat_id
                return None
        return None

    def _prepare_next_match_game(self, *, confirmed_seat: Optional[int] = None) -> None:
        """Reset state when another game starts in the same match."""
        was_best_of_three = self.game_state.match_type == "best_of_3"
        next_game_number = int(self.game_state.game_number or 1) + 1
        completed_game = {
            "game_number": self.game_state.game_number,
            "winner": self.game_state.winner_seat,
            "player_cards": self.player_cards.copy(),
            "opponent_cards": self.opponent_cards.copy(),
            "player_life": self.game_state.player_life,
            "opponent_life": self.game_state.opponent_life,
        }
        # Carry match-scoped identity across the per-game reset: the next game
        # belongs to the same Arena match, and game 2+ log lines rarely restate
        # the format, opponent, or deck. Built BEFORE the summary flush below,
        # which may reset game_state. Applied in _reset_new_game_tracking after
        # its metadata backfill, so freshly detected data still wins.
        continuation = {
            "game_number": next_game_number,
            "confirmed_seat": confirmed_seat,
            "format_str": self.game_state.format_str,
            "authoritative_event_id": self.game_state.authoritative_event_id,
            "opponent_display_name": self.game_state.opponent_display_name,
            "arena_match_id": self.game_state.arena_match_id,
            "player_deck_event_name": self.game_state.player_deck_event_name,
            "player_deck_name": self.game_state.player_deck_name,
            "player_deck_id": self.game_state.player_deck_id,
        }
        if self._pending_game_summary:
            self._print_game_summary()
            self._pending_game_summary = False
        if not was_best_of_three:
            return

        self.match_games.append(completed_game)
        self._pending_bo3_continuation = continuation

        self._print_line("\n" + "=" * 75)
        self._print_line(f"🔄 GAME {next_game_number} STARTING (Best-of-3 Match)")
        self._print_line("=" * 75 + "\n")
        self.game_state.reset()
        self.game_state.match_type = "best_of_3"
        self.game_state.game_number = next_game_number
        self.game_state.arena_match_id = continuation["arena_match_id"]
        self.player_cards = []
        self.opponent_cards = []
        self._session_stats_recorded_this_game = False
        self._active_deck_candidate_key = None

    def _finish_completed_best_of_one_before_new_start(self) -> None:
        """Flush a completed BO1 game before processing the next match start."""
        if self._pending_game_summary:
            self._print_game_summary()
            self._pending_game_summary = False
        else:
            self.game_state.reset()
        self.player_cards = []
        self.opponent_cards = []
        self._session_stats_recorded_this_game = False
        self._active_deck_candidate_key = None
        self._require_explicit_game_start = False

    def _reset_new_game_tracking(self, *, opening_mulligan_prompt_seen: bool) -> None:
        """Initialize tracking fields for a newly detected game."""
        self._leave_sideboarding()
        continuing = getattr(self, "_pending_bo3_continuation", None)
        self._notify_desktop_review(GameStarted())
        self._left_review_screen = False
        if not continuing:
            self._start_new_session_after_break()
        self.game_state.format_str = "Unknown"
        self.game_state.match_type = "best_of_1"
        # A stale Arena match UUID here is poison: this game's rows would be
        # written under the PREVIOUS match's pinned ordinal, overwriting it.
        # The current start line (or a Bo3 continuation below) re-supplies it.
        self.game_state.arena_match_id = None
        self.game_state.arena_match_over = False
        self._format_from_backfill = False
        self.game_state.game_start_time = self._now()
        self.game_state.in_match = True
        self.game_state.match_complete = False
        self.game_state.mid_game_attach = False
        self.game_state.starting_hand = []
        self.game_state.starting_hand_events = []
        self.game_state.initial_hand_size = 7
        self.game_state.mulligan_count = 0
        self.game_state._hand_before_mulligan = []
        self.game_state._hand_before_mulligan_ids = []
        self.game_state._hand_before_mulligan_instance_ids = []
        self.game_state._hand_before_mulligan_events = []
        self.game_state.opening_hand_capture_closed = False
        self.game_state.opening_mulligan_prompt_seen = opening_mulligan_prompt_seen
        self.game_state.explicit_mulligan_count = 0
        self.game_state.opening_keep_confirmed = False
        self.game_state.opening_select_n_ids = []
        self.game_state.submitted_deck_cards = list(
            getattr(self, "_pending_submitted_deck_cards", [])
        )
        self.game_state.submitted_sideboard_cards = list(
            getattr(self, "_pending_submitted_sideboard_cards", [])
        )
        # A missing ConnectResp must not reuse another game's deck. Bo3
        # intermission submissions populate these again for the next start.
        self._pending_submitted_deck_cards = []
        self._pending_submitted_sideboard_cards = []
        self.game_state.player_seat_id = None
        self.game_state.opponent_seat_id = None
        self.game_state.opponent_display_name = None
        self.game_state._reserved_players = []
        self.game_state.seat_line_announced = False
        self.player_cards = []
        self.opponent_cards = []
        self._session_stats_recorded_this_game = False
        self._deck_candidates = {}
        self._active_deck_candidate_key = None
        self.game_state.player_deck_name = None
        self.game_state.player_deck_id = None
        self.game_state.player_deck_event_name = None
        self.game_state.player_deck_last_played = None
        self._backfill_recent_match_metadata(
            max_lines=1800, force=True, trust_match_room_format=False
        )
        if not self._refresh_current_match_room_metadata():
            self.game_state.format_str = "Unknown"
            self.game_state.match_type = "best_of_1"
            self._format_from_backfill = False
        self._pending_event_format = None
        self._require_explicit_game_start = False

        continuation = getattr(self, "_pending_bo3_continuation", None)
        self._pending_bo3_continuation = None
        if not continuation:
            # A brand-new match: completed games of the previous match must not
            # leak into this match's Bo3 status or win counting.
            self.match_games = []
        if continuation:
            # This start is game 2+ of the same Arena match: restore the
            # match-scoped identity the per-game reset and metadata backfill
            # could not re-derive. Freshly detected values keep priority.
            self.game_state.match_type = "best_of_3"
            self.game_state.game_number = int(continuation.get("game_number") or 1)
            carried_format = continuation.get("format_str")
            if carried_format and carried_format != "Unknown" and (
                self.game_state.format_str in (None, "", "Unknown")
            ):
                self.game_state.format_str = carried_format
            if not self.game_state.authoritative_event_id:
                self.game_state.authoritative_event_id = continuation.get(
                    "authoritative_event_id"
                )
            if self.game_state.arena_match_id is None:
                self.game_state.arena_match_id = continuation.get("arena_match_id")
            confirmed = continuation.get("confirmed_seat")
            if (
                confirmed is not None
                and self.game_state.player_seat_id is None
                and not self.game_state._reserved_players
                and self.game_state.arena_match_id == continuation.get("arena_match_id")
            ):
                self.game_state.player_seat_id = confirmed
                self.game_state.opponent_seat_id = 3 - confirmed
            if not self.game_state.opponent_display_name:
                self.game_state.opponent_display_name = continuation.get(
                    "opponent_display_name"
                )
            if not self.game_state.player_deck_event_name:
                self.game_state.player_deck_event_name = continuation.get(
                    "player_deck_event_name"
                )
            if not self.game_state.player_deck_name:
                self.game_state.player_deck_name = continuation.get("player_deck_name")
                self.game_state.player_deck_id = continuation.get("player_deck_id")

    def _hydrate_start_line_state(self, line: str) -> None:
        """Apply state metadata bundled on the same line as a start marker."""
        for state_event in self._extract_game_state_events(line):
            event_data = state_event.get("data", {})
            if isinstance(event_data, dict):
                self._capture_arena_game_info(event_data)
                self._update_format_from_game_state(event_data)
                self._remove_deleted_instances(event_data.get("diffDeletedInstanceIds"))
                self._snapshot_game_objects(event_data.get("gameObjects", []))
                self._update_commanders_from_game_state(event_data)
                self._capture_opening_hand(event_data)

    def _print_game_started_banner(self, *, verbose: bool) -> None:
        """Print the game-start banner."""
        self._print_line("\n" + "=" * 75)
        if verbose:
            self._print_line("🟡 🔵 ⚫ 🔴 🟢 GAME STARTED 🟡 🔵 ⚫ 🔴 🟢")
        else:
            format_display = self._friendly_format_label(self.game_state.format_str)
            game_num_display = (
                f" (Game {self.game_state.game_number})"
                if self.game_state.match_type == "best_of_3"
                else ""
            )
            self._print_line(
                f"🟡 🔵 ⚫ 🔴 🟢 GAME STARTED - {format_display}{game_num_display} 🟡 🔵 ⚫ 🔴 🟢"
            )
        self._print_line("=" * 75)
        self._print_match_started_block()

    def _check_game_start(self, line: str):
        """Check if a game is starting."""
        explicit_start_required = (
            self._require_explicit_game_start and not self.waiting_for_next_game
        )

        self._release_waiting_for_next_game_if_detected(line)
        if self.waiting_for_next_game:
            return

        if self.game_state.in_match and self.game_state.match_complete:
            incoming = self._line_arena_game_info(line)
            incoming_match_id = incoming.get("match_id")
            incoming_game_number = int(incoming.get("game_number") or 0)
            previous_match_id = self.game_state.arena_match_id
            new_game = bool(
                incoming_match_id and previous_match_id and incoming_match_id != previous_match_id
            ) or incoming_game_number > int(self.game_state.game_number or 1)
            if not (
                self._line_indicates_live_mulligan_start(line)
                or self._line_has_state_game_start(line, new_game=new_game)
            ):
                return
            if self._line_has_game_over_payload(line):
                # The completed game's own tail: its final full snapshot
                # carries hand zones that read as an "opening hand" and its
                # old turnInfo. Treating it as the next game's start builds a
                # ghost game 2 from game 1's dying state.
                return
            if (
                incoming_match_id
                and previous_match_id
                and incoming_match_id == previous_match_id
                and incoming_game_number
                and incoming_game_number <= int(self.game_state.game_number or 1)
            ):
                # Same match, same (or older) game number: more tail packets
                # of the game that just ended — not a new game starting.
                return
            if incoming_match_id and previous_match_id:
                # Arena's own match UUID is authoritative: the same UUID means
                # this start is the next game of the same Bo3 match; a
                # different UUID means a brand-new match — regardless of what
                # the event-name heuristics concluded about the match type.
                if incoming_match_id == previous_match_id:
                    self.game_state.match_type = "best_of_3"
                    self._prepare_next_match_game(
                        confirmed_seat=self._confirmed_continuation_seat(line)
                    )
                else:
                    self._finish_completed_best_of_one_before_new_start()
            elif self.game_state.match_type == "best_of_3":
                self._prepare_next_match_game()
            else:
                self._finish_completed_best_of_one_before_new_start()

        if self.game_state.in_match:
            return

        if self._line_indicates_live_mulligan_start(line):
            if self.waiting_for_next_game:
                self.waiting_for_next_game = False
                self._print_new_game_detected()
            self._reset_new_game_tracking(opening_mulligan_prompt_seen=True)
            self._hydrate_start_line_state(line)
            self._print_game_started_banner(verbose=True)
            return

        for event in self._extract_game_state_events(line):
            if event.get("type") != "game_state":
                continue
            data = event.get("data", {})

            if "turnInfo" in data:
                turn_info = data["turnInfo"]
                turn_num = turn_info.get("turnNumber", 0)
                if turn_num >= 1:
                    if explicit_start_required and turn_num != 1:
                        return
                    if self.waiting_for_next_game:
                        self.waiting_for_next_game = False
                        self._print_new_game_detected()
                    self._reset_new_game_tracking(opening_mulligan_prompt_seen=False)
                    # Arena's gameInfo rides the same packet; capture it now so
                    # the start banner already knows Bo3 / the game number.
                    self._capture_arena_game_info(data)
                    if turn_num > 1:
                        # The game's start was never observed (truncated log or
                        # tracker launched mid-game): partial data would poison
                        # draw, opener, and timing stats, so show it live only.
                        self.game_state.mid_game_attach = True
                    self._print_game_started_banner(verbose=False)
                    if self.game_state.mid_game_attach:
                        self._print_line(
                            f"⏱️  Joined mid-game at turn {turn_num} — this game is shown live "
                            "but won't be saved. Tracking resumes with the next game."
                        )
                    return

            if explicit_start_required:
                break

            if state_has_opening_hand_zone(data) and not self.game_state.in_match:
                if self.waiting_for_next_game:
                    self.waiting_for_next_game = False
                    self._print_new_game_detected()
                self._reset_new_game_tracking(
                    opening_mulligan_prompt_seen=self._has_mulligan_prompt_in_state(data)
                )
                self._capture_arena_game_info(data)
                self._capture_opening_hand(data)
                self._print_game_started_banner(verbose=False)
                return

            self._capture_opening_hand(data)

    def _mark_match_complete_now(self) -> bool:
        """Mark the current match complete and queue summary printing."""
        if self.game_state.match_complete:
            return False
        self.game_state.match_complete = True
        self.game_state.game_end_time = self._now()
        self._pending_game_summary = True
        return True

    def _parse_line_winner_hint(self, line: str) -> tuple[Optional[Dict[str, Any]], bool]:
        """Parse a line for structured winner hints and return payload plus game-over flag."""
        json_data = self.parser.parse_json_from_line(line)
        structured_match_complete = False
        if not isinstance(json_data, dict):
            return json_data, False
        event = json_data.get("greToClientEvent", json_data)
        messages = event.get("greToClientMessages") if isinstance(event, dict) else None
        payloads = messages if isinstance(messages, list) else [json_data]
        # A GRE batch can begin with a normal diff and end with the result or
        # loss annotation. Apply every message in order, not just its first keys.
        for payload in payloads:
            if not isinstance(payload, dict):
                continue
            authoritative_result = False
            game_info = self._find_nested(payload, "gameInfo")
            if isinstance(game_info, dict):
                stage = str(game_info.get("stage", ""))
                match_state = str(game_info.get("matchState", ""))
                if "GameStage_GameOver" in stage and "MatchState_GameComplete" in match_state:
                    structured_match_complete = True
                authoritative_result = (
                    "GameStage_GameOver" in stage
                    or "MatchState_GameComplete" in match_state
                    or "MatchState_MatchComplete" in match_state
                )
                if "MatchState_MatchComplete" in match_state:
                    self.game_state.arena_match_over = True
            if isinstance(self._find_nested(payload, "finalMatchResult"), dict):
                self.game_state.arena_match_over = True
                authoritative_result = True
                structured_match_complete = True
            intermission = self._find_nested(payload, "intermissionReq")
            if isinstance(intermission, dict):
                authoritative_result = True
                if isinstance(intermission.get("result"), dict):
                    structured_match_complete = True
            winner = self._explicit_winner_from_json(payload)
            # PendingLoss is a fallback hint, even in a terminal message.
            # An explicit result or LossOfGame annotation must supersede it.
            if winner is None:
                winner = self._try_parse_winner_from_json(payload)
                authoritative_result = False
            if winner is not None:
                winner_priority = 4 if authoritative_result else 2
                winner_reason = (
                    "structured_game_over_json" if authoritative_result else "json_winner_hint"
                )
                self._set_winner_seat(winner, reason=winner_reason, priority=winner_priority)
            winloss_result = self._extract_latest_game_result(payload)
            if winloss_result is not None and winloss_result.get("reason"):
                self.game_state.win_result_reason = str(winloss_result.get("reason"))
            if self._capture_loss_of_game_annotation(payload):
                structured_match_complete = True
            draw_result = self._extract_latest_draw_result(payload)
            if draw_result is not None:
                self.game_state.result_type = str(draw_result.get("result") or "ResultType_Draw")
                self.game_state.result_reason = str(
                    draw_result.get("reason") or "ResultReason_Draw"
                )
                structured_match_complete = True
        return json_data, structured_match_complete

    def _capture_loss_of_game_annotation(self, data: Optional[Dict[str, Any]]) -> bool:
        """Record the SBA reason from an AnnotationType_LossOfGame annotation.

        At game over, Arena tags the losing seat with the state-based action
        that killed it — SBA_LifeTotal, SBA_DrawEmptyLibrary (decked),
        SBA_Poisoned — which is the only way to tell those endings apart,
        since life totals stay positive for deckouts and poison.
        """
        if not isinstance(data, dict):
            return False
        losses = {}
        annotation_lists = []
        for key in ("annotations", "persistentAnnotations"):
            found = self._find_nested(data, key)
            if isinstance(found, list):
                annotation_lists.append(found)
        for annotations in annotation_lists:
            for annotation in annotations:
                if not isinstance(annotation, dict):
                    continue
                types = annotation.get("type")
                if not isinstance(types, list) or not any(
                    "LossOfGame" in str(entry) for entry in types
                ):
                    continue
                affected = annotation.get("affectedIds")
                seat = (
                    self._normalize_seat_id(affected[0])
                    if isinstance(affected, list) and affected
                    else None
                )
                reason = None
                for detail in annotation.get("details") or []:
                    if isinstance(detail, dict) and detail.get("key") == "reason":
                        values = detail.get("valueString")
                        if isinstance(values, list) and values:
                            reason = str(values[0])
                        break
                if reason and seat is not None:
                    losses[seat] = reason
        if len(losses) == 1:
            seat, reason = next(iter(losses.items()))
            self.game_state.loss_reason_code = reason
            self.game_state.loss_reason_seat = seat
            self._set_winner_seat(3 - seat, reason="loss_of_game_annotation", priority=3)
        elif losses:
            # Multiple losing seats need a structured draw/result; don't pick
            # a winner from whichever annotation happened to appear last.
            self.game_state.loss_reason_code = None
            self.game_state.loss_reason_seat = None
        return bool(losses)

    def _handle_concede_end_line(
        self, line: str, line_lower: str, json_data: Optional[Dict[str, Any]]
    ) -> bool:
        """Handle explicit concede request lines."""
        if "concedereq" not in line_lower and "clientmessagetype_concedereq" not in line_lower:
            return False
        seat_id = self._find_nested(json_data, "systemSeatId") if json_data else None
        if seat_id is not None:
            if seat_id == self.game_state.player_seat_id:
                self._set_winner_seat(
                    self.game_state.opponent_seat_id,
                    reason="concede_req:player_conceded",
                    priority=2,
                )
            elif seat_id == self.game_state.opponent_seat_id:
                self._set_winner_seat(
                    self.game_state.player_seat_id,
                    reason="concede_req:opponent_conceded",
                    priority=2,
                )
        elif "clienttogremessage" in line_lower or "clientmessagetype_concedereq" in line_lower:
            # This log stream is from the local client, so an outgoing concede request is ours.
            self._set_winner_seat(
                self.game_state.opponent_seat_id,
                reason="concede_req:local_player_conceded",
                priority=3,
            )
        return self.game_state.winner_seat is not None and self._mark_match_complete_now()

    @staticmethod
    def _line_indicates_local_player_loss(line_lower: str) -> bool:
        """Return True for text patterns showing the local player left or lost."""
        local_loss = any(
            pattern in line_lower
            for pattern in [
                "youleft",
                "you left",
                "i left",
                "i concede",
                "you concede",
                "conceded the match",
                "quit the match",
                "defeat",
                "you were defeated",
                "you disconnected",
                "i disconnected",
                "forfeit",
                "you forfeit",
                "i forfeit",
                "forfeited",
            ]
        )
        opponent_left = any(
            pattern in line_lower
            for pattern in [
                "opponentleft",
                "opponent left",
                "opponent quit",
            ]
        )
        return local_loss and not opponent_left

    def _handle_game_completion_pattern(self, line: str, line_lower: str) -> bool:
        """Handle explicit game-completion payload patterns."""
        if not any(
            pattern in line_lower
            for pattern in [
                "gamecompletedtype",
                "finalresults",
                "matchendscene",
                "on sceneloaded for matchendscene",
            ]
        ):
            return False
        json_data = self.parser.parse_json_from_line(line)
        if not json_data or self.game_state.match_complete:
            return False
        self.game_state.match_complete = True
        self.game_state.game_end_time = self._now()
        winner_team = self._find_nested(json_data, "winningTeamId") or self._find_nested(
            json_data, "winningteamid"
        )
        if winner_team is not None and winner_team in (1, 2):
            self._set_winner_seat(
                winner_team, reason="game_complete_pattern:winner_team", priority=4
            )
        self._pending_game_summary = True
        return True

    def _handle_playing_to_completed_transition(self, line: str, line_lower: str) -> bool:
        """Handle state transition from Playing to MatchCompleted."""
        if '"old":"playing"' not in line_lower or '"new":"matchcompleted"' not in line_lower:
            return False
        if self.game_state.match_complete:
            return False
        self.game_state.match_complete = True
        self.game_state.game_end_time = self._now()
        json_data = self.parser.parse_json_from_line(line)
        if json_data:
            winner_team = self._find_nested(json_data, "winningTeamId") or self._find_nested(
                json_data, "winningteamid"
            )
            if winner_team is not None and winner_team in (1, 2):
                self._set_winner_seat(
                    winner_team, reason="state_transition:winner_team", priority=4
                )
        self._pending_game_summary = True
        return True

    def _check_game_end(self, line: str):
        """Check if the game has ended."""
        if not self.game_state.in_match:
            return
        line_lower = line.lower()
        json_data, structured_match_complete = self._parse_line_winner_hint(line)
        if self.game_state.arena_match_over:
            self._leave_sideboarding()

        if structured_match_complete:
            self.game_state.concede_deadline = 0
        if self._handle_concede_end_line(line, line_lower, json_data):
            if not structured_match_complete:
                self.game_state.concede_deadline = time.monotonic() + 2
            return

        # Structured end-of-game records from current MTGA logs.
        if structured_match_complete and self._mark_match_complete_now():
            return

        if json_data is None and self._line_indicates_local_player_loss(line_lower):
            self._set_winner_seat(
                self.game_state.opponent_seat_id,
                reason="text:player_left_or_forfeited",
                priority=1,
            )
            self._mark_match_complete_now()
            return

        # Check for match completion state changes - be very specific
        # Only set match_complete here; do NOT set winner_seat (we don't know who won from this line).
        if '"old":"matchcompleted"' in line_lower or '"old":"MatchCompleted"' in line:
            if (
                '"new":"matchcompleted"' in line_lower
                or '"new":"MatchCompleted"' in line
                or '"new":"disconnected"' in line_lower
            ):
                if self._mark_match_complete_now():
                    return

        if self._handle_game_completion_pattern(line, line_lower):
            return

        if self._handle_playing_to_completed_transition(line, line_lower):
            return

    def _handle_event(self, event: Dict[str, Any]):
        """Handle a card event.

        Args:
            event: Event data extracted from the log.
        """
        event_type = event.get("type")
        event_data = event.get("data", {})

        if event_type != "game_state":
            return

        self._replay_begin()
        try:
            # An activation whose reply Arena only summarized, shown by this
            # message: before its life totals, so the cost prints on its own.
            self._reveal_hidden_activation(event_data)
            # Process turn and print header FIRST so "Turn 1 - YOUR TURN" appears before
            # card plays and life changes from this message.
            self._update_game_state(event_data)
            self._capture_opening_hand(event_data)

            # Then process annotations (card plays, etc.) so they appear under the turn header.
            self._process_game_events(event_data)
        finally:
            self._replay_end()

    def _resolve_game_outcome(self) -> tuple:
        """Resolve game outcome as ('win'|'loss'|'draw'|'unknown', reason)."""
        if str(getattr(self.game_state, "result_type", "")) == "ResultType_Draw":
            return "draw", self._draw_reason_text(getattr(self.game_state, "result_reason", None))

        pl, ol = self.game_state.player_life, self.game_state.opponent_life

        # The LossOfGame annotation names the exact state-based action, which
        # is the only way to distinguish deckouts and poison from concessions
        # (life stays positive in all three).
        sba_reason = self._loss_annotation_reason_text()
        if self.game_state.winner_seat is not None and self.game_state.player_seat_id in (1, 2):
            if self.game_state.winner_seat not in (
                self.game_state.player_seat_id, self.game_state.opponent_seat_id
            ):
                return "unknown", f"Winning seat: {self.game_state.winner_seat}"
            won = self.game_state.winner_seat == self.game_state.player_seat_id
            outcome = "win" if won else "loss"
            subject = "Opponent" if won else "You"
            if sba_reason is not None and sba_reason[0] == outcome:
                return sba_reason
            win_reason = str(getattr(self.game_state, "win_result_reason", "") or "")
            if "Timeout" in win_reason:
                return outcome, f"{subject} timed out"
            if "Concede" in win_reason or "concede" in self.game_state.winner_reason.lower():
                return outcome, f"{subject} conceded"
            # Life totals can be stale, or a player can legally survive at
            # zero life. They must never invert Arena's identified winner.
            if (ol if won else pl) <= 0:
                return outcome, f"{subject} reached 0 life"
            return outcome, f"Arena reported a {'win' if won else 'loss'}"

        if self.game_state.winner_seat is not None:
            return "unknown", f"Winning seat: {self.game_state.winner_seat}"

        if sba_reason is not None:
            return sba_reason
        if pl <= 0:
            return "loss", "You reached 0 life"
        if ol <= 0:
            return "win", "Opponent reached 0 life"

        return "unknown", f"Life totals: You {pl} - {ol} Opponent"

    def _loss_annotation_reason_text(self) -> Optional[tuple]:
        """Outcome + reason from the captured LossOfGame SBA, if any."""
        code = str(getattr(self.game_state, "loss_reason_code", "") or "")
        loser_seat = getattr(self.game_state, "loss_reason_seat", None)
        if not code or loser_seat not in (1, 2):
            return None
        if self.game_state.player_seat_id not in (1, 2):
            return None
        player_lost = loser_seat == self.game_state.player_seat_id
        outcome = "loss" if player_lost else "win"
        subject = "You" if player_lost else "Opponent"
        if "LifeTotal" in code:
            return outcome, f"{subject} reached 0 life"
        if "DrawFromEmptyLib" in code or "Library" in code or "Deck" in code or "Mill" in code:
            return outcome, f"{subject} got decked (drew from an empty library)"
        if "Poison" in code:
            return outcome, f"{subject} got poisoned (10 counters)"
        # Unknown SBA code: keep it visible rather than mislabeling as a concede.
        humanized = code.replace("SBA_", "").replace("_", " ")
        return outcome, f"{subject} lost to {humanized}"

    @staticmethod
    def _draw_reason_text(result_reason: Optional[str]) -> str:
        """Return a user-facing reason for a structured draw result."""
        if result_reason == "ResultReason_Force":
            return "Match ended in a forced draw"
        if result_reason:
            return str(result_reason).replace("ResultReason_", "").replace("_", " ")
        return "Match ended in a draw"

    def _record_session_outcome(self, outcome: str) -> None:
        """Record one game result in session totals exactly once."""
        if self._session_stats_recorded_this_game or self._is_untracked_match():
            return

        self.session_games_played += 1
        self.session_game_runtime_seconds += self._current_game_duration_seconds()
        if (
            self.game_state.first_player_seat in (1, 2)
            and self.game_state.player_seat_id in (1, 2)
            and self.game_state.first_player_seat == self.game_state.player_seat_id
        ):
            self.session_player_went_first = getattr(self, "session_player_went_first", 0) + 1
        elif (
            self.game_state.first_player_seat in (1, 2)
            and self.game_state.opponent_seat_id in (1, 2)
            and self.game_state.first_player_seat == self.game_state.opponent_seat_id
        ):
            self.session_opponent_went_first = getattr(self, "session_opponent_went_first", 0) + 1
        else:
            self.session_first_unknown = getattr(self, "session_first_unknown", 0) + 1
        if outcome == "win":
            self.session_wins += 1
        elif outcome == "loss":
            self.session_losses += 1
        elif outcome == "draw":
            self.session_draws = getattr(self, "session_draws", 0) + 1
        else:
            self.session_unknown += 1
        self._record_session_deck_outcome(outcome)
        self._session_stats_recorded_this_game = True
        self._session_last_game_end = self.game_state.game_end_time or self._now()

    def _try_resolve_winner_from_log_tail(self) -> None:
        """Last-chance winner lookup from recent structured log payloads."""
        if self.game_state.winner_seat is not None:
            return
        try:
            tail = tail_lines(
                self.parser.log_path, 100, end=getattr(self.parser, "entry_end", None)
            )
            for line in reversed(tail):
                data = self.parser.parse_json_from_line(line)
                if not data:
                    continue
                # Short games can share a 100-line window with an earlier
                # result. Require independent identity before using a hint.
                match_id = self.game_state.arena_match_id
                info = self._find_nested(data, "gameInfo")
                final = self._find_nested(data, "finalMatchResult")
                if not match_id:
                    return
                number = int(self.game_state.game_number or 1)
                if isinstance(info, dict):
                    if (
                        info.get("matchID") != match_id
                        or int(info.get("gameNumber") or 1) != number
                    ):
                        continue
                    if info.get("stage") != "GameStage_GameOver" and info.get("matchState") not in (
                        "MatchState_GameComplete",
                        "MatchState_MatchComplete",
                    ):
                        continue
                    winner = self._try_parse_winner_from_json({"gameInfo": info})
                elif isinstance(final, dict) and final.get("matchId") == match_id:
                    results = [
                        item
                        for item in final.get("resultList") or []
                        if isinstance(item, dict) and item.get("scope") == "MatchScope_Game"
                    ]
                    if len(results) < number:
                        continue
                    winner = self._normalize_seat_id(results[number - 1].get("winningTeamId"))
                else:
                    continue
                if winner is not None:
                    self._set_winner_seat(
                        winner, reason="summary_tail:json_winner_hint", priority=2
                    )
                    return
        except Exception:
            return

    def _game_duration_display(self) -> str:
        """Return the current game duration label."""
        if not (self.game_state.game_start_time and self.game_state.game_end_time):
            return "Unknown"
        duration = self.game_state.game_end_time - self.game_state.game_start_time
        minutes = int(duration.total_seconds() // 60)
        seconds = int(duration.total_seconds() % 60)
        return f"{minutes}m {seconds}s"
