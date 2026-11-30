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
source of each such loss. The rows keep it when the tracker knew it
(``payload.source_object_id`` on a life row), and a shock land shows it by
position: its payment row is followed at once by the same seat's land play
(``_life_paid``). Per second (rows of one ``event_time``; the rows keep no
message boundary) a seat's life lost beyond the damage it took is life lost
without damage. When there is none, ``life_paid`` is 0; when every such loss
has a known source, it is counted; otherwise it stays NULL (not known for that
game), and the damage figures are still exact.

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
            SELECT game_id, id, event_time, event_type, event_subtype, seat_id,
                   controller_seat, amount, payload_json, object_id
            FROM game_events
            WHERE game_id IN ({marks})
              AND (event_subtype IN ('damage', 'life')
                   OR (event_type = 'land' AND event_subtype = 'move'))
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
    # Land plays by row id: a shock land's payment row is the row right
    # before the land's own row (see _life_paid).
    land_plays: Dict[int, Optional[int]] = {}
    # Per event_time and seat: the damage the seat took (with its source
    # object) and its life-loss rows. Rows keep no message boundary, so a
    # group is one second; matching below never depends on row order.
    groups: Dict[Tuple[str, int], Dict[str, list]] = {}
    for (
        row_id,
        event_time,
        event_type,
        subtype,
        seat_id,
        controller,
        amount,
        payload_json,
        obj,
    ) in rows:
        try:
            payload = json.loads(payload_json) if payload_json else {}
        except (TypeError, ValueError):
            payload = {}
        if not isinstance(payload, dict):
            payload = {}
        amount = int(amount or 0)
        if event_type == "land" and subtype == "move":
            if payload.get("reason") == "play_land":
                seat = controller if controller is not None else seat_id
                land_plays[int(row_id)] = int(seat) if seat is not None else None
            continue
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
            group = groups.setdefault((str(event_time), target), {"damage": [], "losses": []})
            group["damage"].append([amount, obj])
            if target == source:
                counts[source]["self_damage"] += amount
            elif target in counts:
                counts[source]["damage_dealt"] += amount
                counts[target]["damage_taken"] += amount
        elif subtype == "life" and event_type == "life_loss" and amount < 0:
            if seat_id is None:
                continue
            group = groups.setdefault((str(event_time), int(seat_id)), {"damage": [], "losses": []})
            group["losses"].append((int(row_id), -amount, payload.get("source_object_id")))
    unknown_paid = set()
    for (_time, seat), group in groups.items():
        if seat not in counts:
            continue
        paid, known = _life_paid(game_id, seat, group, land_plays, controllers)
        counts[seat]["life_paid"] += paid
        if not known:
            unknown_paid.add(seat)
    out: Dict[str, Dict[str, Optional[int]]] = {}
    for seat, participant_id in seats.items():
        figures: Dict[str, Any] = dict(counts[seat])
        if seat in unknown_paid:
            figures["life_paid"] = None
        figures["game_id"] = game_id
        out[participant_id] = figures
    return out


def _life_paid(
    game_id: str,
    seat: int,
    group: Dict[str, list],
    land_plays: Dict[int, Optional[int]],
    controllers: Dict[Tuple[str, int], int],
) -> Tuple[int, bool]:
    """(life paid, whether every loss without damage in the group has a known source).

    1. A life row that names its source takes damage from that source first.
    2. Every other life row takes the group's remaining damage, rows that are
       not shock-land payments first.
    3. What a row has left is life lost without damage. A row naming its
       source is paid when the seat controls the source, a drain otherwise.
       An unnamed row is paid when the next row of the game is that seat's
       own land play (a shock land: Arena moves the life total in the same
       message, and the tracker prints the life line just before the land).
       Any other unnamed loss leaves the group's life paid unknown.
    """
    damage = [list(entry) for entry in group["damage"]]
    named = [loss for loss in group["losses"] if loss[2] is not None]
    unnamed = [loss for loss in group["losses"] if loss[2] is None]
    left: Dict[int, int] = {}
    for row_id, lost, source in named:
        remaining = lost
        for entry in damage:
            if remaining and entry[1] is not None and int(entry[1]) == int(source):
                take = min(remaining, entry[0])
                entry[0] -= take
                remaining -= take
        left[row_id] = remaining

    def shock(row_id: int) -> bool:
        return land_plays.get(row_id + 1, -1) == seat

    pool = sum(entry[0] for entry in damage)
    for row_id, lost, _source in sorted(unnamed, key=lambda loss: shock(loss[0])):
        take = min(pool, lost)
        pool -= take
        left[row_id] = lost - take
    paid = 0
    known = True
    for row_id, lost, source in group["losses"]:
        remaining = left.get(row_id, 0)
        if remaining <= 0:
            continue
        if source is not None:
            controller = controllers.get((game_id, int(source)))
            if controller is None:
                known = False
            elif controller == seat:
                paid += remaining
        elif shock(row_id):
            paid += remaining
        else:
            known = False
    return paid, known


#: The recount's write: by (game_id, participant_id), so the table's unique
#: index on that pair finds each row (participant_id alone has no index of
#: its own that leads the lookup on every database, and a scan per row took
#: 27 s at 13,520 recorded games).
UPDATE_SQL = """
    UPDATE game_participant_stats
    SET damage_dealt = ?, damage_taken = ?, self_damage = ?,
        damage_to_permanents = ?, life_paid = ?
    WHERE game_id = ? AND participant_id = ?
"""


def apply_recount(conn: sqlite3.Connection, figures: Dict[str, Dict[str, Optional[int]]]) -> int:
    """Write recounted figures (each carries its ``game_id``); returns the rows rewritten."""
    conn.executemany(
        UPDATE_SQL,
        [
            (
                values["damage_dealt"],
                values["damage_taken"],
                values["self_damage"],
                values["damage_to_permanents"],
                values["life_paid"],
                values["game_id"],
                participant_id,
            )
            for participant_id, values in figures.items()
        ],
    )
    return len(figures)
