"""What a game's shared report needs beyond the game payload (``GET /api/game/share``).

The report (``ui/src/share/pdf``) is drawn from ``/api/game`` plus this small
payload, so the game page's own payload stays as it is:

- ``player_deck_colors``: the colours of the decklist submitted to this game
  (``game_derived``, computed when a game has no stored row); None when the
  game submitted no list.
- ``ended_turn``: the last turn the game reached (the newest printed event's
  turn, else ``games.total_turns``).
- ``outcome_reason``: the reason exactly as stored. The game payload merges
  the old "conceded/disconnected" reasons into "conceded"; the report says
  what was recorded.
- ``cards``: image urls for the opening hand and the two backdrop cards, by
  card name: ``image_url`` (the whole card) and ``art_url`` (its art crop)
  are cards.scryfall.io images of the printing the tracker knows, from the
  local id cache (``card_art.card_images``); ``print`` is the printing's
  Scryfall ``set/number`` for the page's own lookup when they are None.
- ``art``: the card behind each side of the dark report's header: a Brawl
  commander, else the side's most played nonland card (ties: higher mana
  value, then name); None when the side played none.
- ``match_result``: the stored result of the game's match (``match_results``:
  ``win`` / ``loss`` / ``draw``), for the whole-match report's summary; None
  while the match has none, or on a database without the columns.
- ``facts``: the structured replay fields of printed events, by event id, for
  games recorded with them (``games.replay_version``): ``reason`` (how a card
  moved: draw, discard, mill, exile...), ``name`` (the card) and
  ``target_roles`` (players a spell targeted). Empty for older games, whose
  report reads the printed text.

Read only, local only: no network request is made here.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import card_art
from . import dashboard as db
from . import match_results

#: Event types whose replay payload the report reads.
_FACT_EVENT_TYPES = ("cast", "land", "zone", "draw", "counter", "stack_fail")


def _ids_for(conn: sqlite3.Connection, game_id: str) -> Dict[str, Dict[str, Any]]:
    rows = db._dict_rows(
        conn.execute(
            "SELECT id, role, seat_id FROM participants WHERE game_id = ?",
            (game_id,),
        )
    )
    return {str(row["role"]): row for row in rows if row.get("role") in ("player", "opponent")}


def _clean(name: Any) -> Optional[str]:
    cleaned = db._clean_card_name(str(name or "").strip())
    return cleaned or None


def _art_picks(
    conn: sqlite3.Connection, game_id: str, people: Dict[str, Dict[str, Any]]
) -> Dict[str, Optional[Dict[str, Any]]]:
    """Each side's backdrop card as ``{"name", "arena_id"}``."""
    picks: Dict[str, Optional[Dict[str, Any]]] = {"player": None, "opponent": None}
    role_of = {str(row["id"]): role for role, row in people.items()}
    if not role_of:
        return picks
    marks = ",".join("?" * len(role_of))
    if db._table_exists(conn, "participant_commanders"):
        for participant_id, name, arena_id in conn.execute(
            f"""
            SELECT pc.participant_id, pc.card_name,
                   COALESCE(
                     (SELECT c.arena_id FROM cards c WHERE c.id = pc.card_id),
                     (SELECT c.arena_id FROM cards c WHERE c.name = pc.card_name)
                   )
            FROM participant_commanders pc
            WHERE pc.participant_id IN ({marks})
            ORDER BY pc.id
            """,
            list(role_of),
        ):
            role = role_of.get(str(participant_id))
            clean = _clean(name)
            if role and clean and picks[role] is None:
                picks[role] = {"name": clean, "arena_id": arena_id}
    mana_value = "c.mana_value" if "mana_value" in db._table_columns(conn, "cards") else "NULL"
    for participant_id, name, arena_id in conn.execute(
        f"""
        SELECT s.participant_id, s.display_name, c.arena_id
        FROM game_card_summary s
        LEFT JOIN cards c ON c.id = s.card_id
        WHERE s.game_id = ? AND s.played_count > 0
          AND COALESCE(s.type_category, '') <> 'Land'
        ORDER BY s.played_count DESC, COALESCE({mana_value}, 0) DESC, s.display_name
        """,
        (game_id,),
    ):
        role = role_of.get(str(participant_id))
        clean = _clean(name)
        if role and clean and picks[role] is None:
            picks[role] = {"name": clean, "arena_id": arena_id}
    return picks


def _facts(
    conn: sqlite3.Connection, game_id: str, people: Dict[str, Dict[str, Any]]
) -> Dict[str, Dict[str, Any]]:
    columns = db._table_columns(conn, "game_events")
    if "payload_json" not in columns:
        return {}
    role_by_seat = {
        int(row["seat_id"]): role for role, row in people.items() if row.get("seat_id") is not None
    }
    marks = ",".join("?" * len(_FACT_EVENT_TYPES))
    facts: Dict[str, Dict[str, Any]] = {}
    for event_id, payload in conn.execute(
        f"""
        SELECT id, payload_json FROM game_events
        WHERE game_id = ? AND payload_json IS NOT NULL
          AND event_type IN ({marks}){db._visible_events_clause(conn)}
        """,
        (game_id, *_FACT_EVENT_TYPES),
    ):
        try:
            data = json.loads(payload)
        except (TypeError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        fact: Dict[str, Any] = {}
        if isinstance(data.get("reason"), str):
            fact["reason"] = data["reason"]
        if isinstance(data.get("name"), str) and data["name"].strip():
            fact["name"] = data["name"].strip()
        seats = data.get("target_seats")
        if isinstance(seats, list):
            roles = [role_by_seat.get(seat) for seat in seats if isinstance(seat, int)]
            if roles and all(roles):
                fact["target_roles"] = roles
        if fact:
            facts[str(event_id)] = fact
    return facts


def game_share(db_path: Path, game_id: str) -> Dict[str, Any]:
    """The report extras for one game. Raises LookupError for an unknown id."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        stored_result = (
            "(SELECT m.match_result FROM matches m WHERE m.id = g.match_id)"
            if match_results.columns_ready(conn)
            else "NULL"
        )
        game = conn.execute(
            f"SELECT g.total_turns, g.outcome_reason, {stored_result} FROM games g WHERE g.id = ?",
            (game_id,),
        ).fetchone()
        if game is None:
            raise LookupError(f"No recorded game for id: {game_id}")
        total_turns, outcome_reason, match_result = game
        if match_result not in match_results.RESULTS:
            match_result = None
        people = _ids_for(conn, game_id)
        player = people.get("player")

        colors: Optional[str] = None
        if player:
            colors = db._participant_deck_color_map(conn, [player["id"]]).get(str(player["id"]))

        last_turn = conn.execute(
            f"""
            SELECT MAX(turn_number) FROM game_events
            WHERE game_id = ? AND turn_number > 0{db._visible_events_clause(conn)}
            """,
            (game_id,),
        ).fetchone()[0]
        ended_turn = last_turn if last_turn is not None else total_turns

        wanted: Dict[str, Optional[int]] = {}
        if player:
            for name, arena_id in conn.execute(
                """
                SELECT h.display_name, c.arena_id
                FROM game_opening_hand_cards h
                LEFT JOIN cards c ON c.id = h.card_id
                WHERE h.game_id = ? AND h.participant_id = ?
                ORDER BY h.hand_position
                """,
                (game_id, player["id"]),
            ):
                clean = _clean(name)
                if clean and wanted.get(clean) is None:
                    wanted[clean] = arena_id
        picks = _art_picks(conn, game_id, people)
        for pick in picks.values():
            if pick and wanted.get(pick["name"]) is None:
                wanted[pick["name"]] = pick["arena_id"]
        facts = _facts(conn, game_id, people)

    cards: Dict[str, Dict[str, Optional[str]]] = {}
    for name, arena_id in wanted.items():
        try:
            cards[name] = card_art.card_images(
                int(arena_id) if isinstance(arena_id, int) else None, name
            )
        except Exception:  # noqa: BLE001 - images are best effort
            cards[name] = {"image_url": None, "art_url": None, "print": None}
    return {
        "game_id": game_id,
        "player_deck_colors": colors,
        "ended_turn": ended_turn,
        "outcome_reason": outcome_reason,
        "match_result": match_result,
        "cards": cards,
        "art": {role: (pick["name"] if pick else None) for role, pick in picks.items()},
        "facts": facts,
    }
