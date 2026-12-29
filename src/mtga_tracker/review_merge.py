"""Merge review lists by outcome. An older backup may have one shared catalog."""

from __future__ import annotations

import sqlite3
from typing import Tuple

from . import review_edits as edits
from . import review_sides as rows
from .review_store import BUILTIN_SIDES, SIDES, catalog, fold


def merge_catalog(conn: sqlite3.Connection, schema: str) -> Tuple[int, int]:
    """Local names and switches win. Map incoming picks using their game's
    outcome, including when two backups renamed the same built-in differently.
    """
    local = {(side, code) for side, code, *_ in rows.builtin_rows(conn)}
    incoming = list(rows.builtin_rows(conn, schema))
    names = {(r.side, fold(r.label)) for r in catalog(conn)}
    reserved = {(side, fold(code)) for code, sides in BUILTIN_SIDES.items() for side in sides}
    for side, code, label, hidden, deleted, _ in incoming:
        if side not in BUILTIN_SIDES.get(code, ()) or (side, code) in local:
            continue
        if deleted:
            if conn.execute(
                f"SELECT 1 FROM game_reasons WHERE {edits._PICK} LIMIT 1", (code, side)
            ).fetchone():
                continue
            edits._save_edit(conn, side, code, code, False, True)
            edits._add_rule(conn, side, code, None)
            continue
        key = (side, fold(label))
        if fold(label) != fold(code) and (key in names or key in reserved):
            label = code
        if label != code:
            edits._move_picks(conn, side, code, label)
            edits._add_rule(conn, side, code, label)
        edits._save_edit(conn, side, code, label, bool(hidden))
        names.add((side, fold(label)))

    living = {(r.side, fold(r.label)): r.label for r in catalog(conn)}
    rules = {side: edits.renames(conn, side) for side in SIDES}
    aliases = {}
    for side, code, label, _, deleted, _ in incoming:
        if not deleted and (side, fold(code)) in reserved:
            aliases[side, fold(label)] = rules[side].get(fold(code), code)

    def destination(side, label):
        key = fold(label)
        target = aliases.get((side, key), rules[side].get(key, label))
        return living.get((side, fold(target)), target) if target else None

    for side, key, old, target, at in rows.rule_rows(conn, schema):
        if key in rules[side] or (side, key) in living or (side, key) in reserved:
            continue
        target = destination(side, target) if target else None
        if target and fold(target) == key:
            continue
        conn.execute(
            "INSERT INTO review_reason_renames(side,from_key,from_label,to_label,created_at) "
            "VALUES (?,?,?,?,?)",
            (side, key, old, target, at),
        )
        rules[side][key] = target

    added = 0
    for side, label, hidden, at, origin in rows.own_rows(conn, schema):
        key = (side, fold(label))
        if key in reserved or key in living or key[1] in rules[side]:
            continue
        conn.execute(
            "INSERT INTO review_reasons(side,label,hidden,created_at,origin) VALUES (?,?,?,?,?)",
            (side, label, hidden, at, origin),
        )
        living[key] = label
        added += 1

    # One pass over the attached picks, even for a long rename history.
    picks = conn.execute(
        f"SELECT g.outcome,r.game_id,r.reason,r.created_at FROM {schema}.game_reasons r "
        "JOIN main.games g ON g.id=r.game_id WHERE g.outcome IN ('loss','win')"
    )
    # A global pre-54 rename can point at a reason that was only used
    # on the other side until this backup brought back an older game.
    # Keep that side hidden unless the player explicitly shows it.
    recovered = {}

    def mapped_picks():
        for side, game_id, label, at in picks:
            target = destination(side, label)
            if target is None:
                continue
            key = (side, fold(target))
            if key not in living and key not in reserved and fold(label) in rules[side]:
                recovered[key] = (side, target, at)
                living[key] = target
            yield game_id, target, at

    copied = conn.executemany(
        "INSERT OR IGNORE INTO game_reasons(game_id,reason,created_at) VALUES (?,?,?)",
        mapped_picks(),
    ).rowcount
    conn.executemany(
        "INSERT INTO review_reasons(side,label,created_at,hidden) VALUES (?,?,?,1)",
        recovered.values(),
    )
    return added + len(recovered), copied
