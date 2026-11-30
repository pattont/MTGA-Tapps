"""Recount a recorded game's damage figures from its replay rows (migration 42).

Before migration 42 the tracker added damage from life totals as well as from
Arena's DamageDealt annotations, so a combat hit, whose new life total arrives
in the same message, was usually counted twice; damage to creatures and
planeswalkers counted as damage dealt; and life a player paid (a shock land,
Phyrexian Arena) counted as damage that player dealt to themself.

A game recorded with replay rows (``games.replay_version``) keeps one silent
``damage`` row per DamageDealt annotation to a player (``payload.target_seat``,
``controller_seat`` = the source's controller, ``amount``) and one row per
damaged permanent, so its damage figures can be counted again exactly, the
way the tracker counts them now (``tracker_combat._record_damage_dealt``):

- ``damage_dealt``: damage to the opposing player;
- ``damage_taken``: damage from the opposing seat;
- ``self_damage``: damage from the seat's own source to its own player;
- ``damage_to_permanents``: damage to creatures, planeswalkers and battles.

``life_paid`` (life lost without damage from the seat's own source) needs the
source of each such loss, which the rows keep only when the tracker knew it
(``payload.source_object_id`` on a life row). Per message (rows of one
``event_time``) a seat's life lost beyond the damage it took is life lost
without damage. When there is none, ``life_paid`` is 0; when there is and every
part of it names its source, it is counted; otherwise it stays NULL (not
known for that game), and the damage figures are still exact.

A game is left as it was when a damage row has no controller (the figure
cannot be attributed): that is what the migration reports as not recounted.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Dict, Iterable, List, Optional, Tuple

#: Columns this module writes, all on game_participant_stats.
RECOUNTED_COLUMNS = (
    "damage_dealt",
    "damage_taken",
    "self_damage",
    "damage_to_permanents",
    "life_paid",
)

_CHUNK = 900


def _chunks(values: List[Any]) -> Iterable[Tuple[str, List[Any]]]:
    for start in range(0, len(values), _CHUNK):
        chunk = values[start : start + _CHUNK]
        yield ",".join("?" * len(chunk)), chunk


def recount_games(
    conn: sqlite3.Connection, game_ids: Optional[List[str]] = None
) -> Tuple[Dict[str, Dict[str, Optional[int]]], Dict[str, str]]:
    """Recount recorded games.

    Returns ``(figures by participant id, reason by game id for games left
    as they were)``. With ``game_ids`` None, every game with
    ``replay_version`` is considered.
    """
    if game_ids is None:
        game_ids = [
            str(row[0])
            for row in conn.execute("SELECT id FROM games WHERE replay_version IS NOT NULL")
        ]
    seats: Dict[str, Dict[int, str]] = {}
    rows: Dict[str, List[tuple]] = {}
    controllers: Dict[Tuple[str, int], int] = {}
    for marks, chunk in _chunks(list(game_ids)):
        for game_id, participant_id, seat_id in conn.execute(
            f"""
            SELECT p.game_id, p.id, p.seat_id
            FROM participants p
            JOIN game_participant_stats s ON s.participant_id = p.id
            WHERE p.game_id IN ({marks}) AND p.role IN ('player', 'opponent')
            """,
            chunk,
        ):
            if seat_id is not None:
                seats.setdefault(str(game_id), {})[int(seat_id)] = str(participant_id)
        for row in conn.execute(
            f"""
            SELECT game_id, event_time, event_type, event_subtype, seat_id,
                   controller_seat, amount, payload_json
            FROM game_events
            WHERE game_id IN ({marks}) AND event_subtype IN ('damage', 'life')
            ORDER BY id
            """,
            chunk,
        ):
            rows.setdefault(str(row[0]), []).append(row[1:])
        # Who controls each object a life row may name as its source.
        for game_id, object_id, controller in conn.execute(
            f"""
            SELECT game_id, object_id, MAX(controller_seat)
            FROM game_events
            WHERE game_id IN ({marks}) AND object_id IS NOT NULL
              AND controller_seat IS NOT NULL
            GROUP BY game_id, object_id
            """,
            chunk,
        ):
            controllers[(str(game_id), int(object_id))] = int(controller)

    figures: Dict[str, Dict[str, Optional[int]]] = {}
    skipped: Dict[str, str] = {}
    for game_id in game_ids:
        game_seats = seats.get(str(game_id), {})
        if len(game_seats) != 2:
            skipped[str(game_id)] = "no stats row for both players"
            continue
        result = _recount_one(str(game_id), game_seats, rows.get(str(game_id), []), controllers)
        if isinstance(result, str):
            skipped[str(game_id)] = result
            continue
        figures.update(result)
    return figures, skipped


def _recount_one(
    game_id: str,
    seats: Dict[int, str],
    rows: List[tuple],
    controllers: Dict[Tuple[str, int], int],
):
    counts = {
        seat: {
            "damage_dealt": 0,
            "damage_taken": 0,
            "self_damage": 0,
            "damage_to_permanents": 0,
            "life_paid": 0,
        }
        for seat in seats
    }
    # Per message (event_time) and seat: damage taken, life lost, and the
    # life lost whose source is named.
    groups: Dict[Tuple[str, int], Dict[str, Any]] = {}
    for event_time, event_type, subtype, seat_id, controller, amount, payload_json in rows:
        try:
            payload = json.loads(payload_json) if payload_json else {}
        except (TypeError, ValueError):
            payload = {}
        if not isinstance(payload, dict):
            payload = {}
        amount = int(amount or 0)
        if subtype == "damage":
            if amount <= 0:
                continue
            if controller is None or int(controller) not in counts:
                return "a damage row without its source's controller"
            source = int(controller)
            target = payload.get("target_seat")
            if target is None:
                counts[source]["damage_to_permanents"] += amount
                continue
            target = int(target)
            group = groups.setdefault(
                (str(event_time), target), {"damage": 0, "lost": 0, "named": []}
            )
            group["damage"] += amount
            if target == source:
                counts[source]["self_damage"] += amount
            elif target in counts:
                counts[source]["damage_dealt"] += amount
                counts[target]["damage_taken"] += amount
        elif subtype == "life" and event_type == "life_loss" and amount < 0:
            if seat_id is None:
                continue
            group = groups.setdefault(
                (str(event_time), int(seat_id)), {"damage": 0, "lost": 0, "named": []}
            )
            group["lost"] += -amount
            source_object = payload.get("source_object_id")
            if source_object is not None:
                group["named"].append((-amount, controllers.get((game_id, int(source_object)))))
    unknown_paid = set()
    for (_time, seat), group in groups.items():
        if seat not in counts:
            continue
        not_damage = group["lost"] - group["damage"]
        if not_damage <= 0:
            continue
        named = sum(lost for lost, controller in group["named"] if controller is not None)
        if named < not_damage:
            unknown_paid.add(seat)
            continue
        # Every loss in the group names its source: the seat's own is life paid.
        left = not_damage
        for lost, controller in group["named"]:
            part = min(left, lost)
            if controller == seat:
                counts[seat]["life_paid"] += part
            left -= part
            if left <= 0:
                break
    out: Dict[str, Dict[str, Optional[int]]] = {}
    for seat, participant_id in seats.items():
        figures: Dict[str, Optional[int]] = dict(counts[seat])
        if seat in unknown_paid:
            figures["life_paid"] = None
        out[participant_id] = figures
    return out


def apply_recount(conn: sqlite3.Connection, figures: Dict[str, Dict[str, Optional[int]]]) -> int:
    """Write recounted figures; returns the number of stats rows rewritten."""
    written = 0
    for participant_id, values in figures.items():
        conn.execute(
            """
            UPDATE game_participant_stats
            SET damage_dealt = ?, damage_taken = ?, self_damage = ?,
                damage_to_permanents = ?, life_paid = ?
            WHERE participant_id = ?
            """,
            (
                values["damage_dealt"],
                values["damage_taken"],
                values["self_damage"],
                values["damage_to_permanents"],
                values["life_paid"],
                participant_id,
            ),
        )
        written += 1
    return written
