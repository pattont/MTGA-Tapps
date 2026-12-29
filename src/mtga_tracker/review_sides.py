"""Migration 54 and the same interpretation of pre-54 review lists in backups."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from typing import Iterator, Optional, Tuple

from . import review_store as store

OWN_SQL = """
CREATE TABLE IF NOT EXISTS review_reasons (
    id INTEGER PRIMARY KEY,
    side TEXT NOT NULL CHECK(side IN ('loss','win')),
    label TEXT NOT NULL COLLATE NOCASE,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    origin TEXT,
    UNIQUE(side, label)
)
"""
EDITS_SQL = """
CREATE TABLE review_builtin_reasons (
    side TEXT NOT NULL CHECK(side IN ('loss','win')),
    builtin TEXT NOT NULL COLLATE NOCASE,
    label TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(side, builtin)
)
"""
RULES_SQL = """
CREATE TABLE review_reason_renames (
    side TEXT NOT NULL CHECK(side IN ('loss','win')),
    from_key TEXT NOT NULL,
    from_label TEXT NOT NULL,
    to_label TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY(side, from_key)
)
"""


def own_rows(
    conn: sqlite3.Connection, schema: str = "main"
) -> Iterator[Tuple[str, str, int, str, Optional[str]]]:
    """One row for each side that offered the name or has games using it.

    The previous schema used hidden for both 'never added' and 'switched off'.
    A completely hidden, unused name has no reliable history after v51 rewrote
    its side to loss. Keep it hidden on both lists in that ambiguous case.
    """
    columns = store._table_columns(conn, store.OWN_TABLE, schema)
    if not columns:
        return
    if store.independent(conn, schema):
        yield from conn.execute(
            f"SELECT side,label,hidden,created_at,origin FROM {schema}.review_reasons ORDER BY id"
        )
        return
    used = defaultdict(set)
    for label, outcome in conn.execute(
        f"SELECT DISTINCT r.reason, g.outcome FROM {schema}.game_reasons r "
        f"JOIN {schema}.games g ON g.id=r.game_id WHERE g.outcome IN ('win','loss')"
    ):
        used[store.fold(label)].add(outcome)
    per_side = "hidden_loss" in columns
    switches = "hidden_loss,hidden_win" if per_side else "hidden,hidden"
    origin = "origin" if "origin" in columns else "NULL"
    stored = "side" if "side" in columns else "'loss'"
    for label, at, side, loss, win, source in conn.execute(
        f"SELECT label,created_at,{stored},{switches},{origin} FROM {schema}.review_reasons ORDER BY id"
    ):
        sides = used[store.fold(label)].copy()
        if per_side:
            if not loss:
                sides.add(store.LOSS)
            if not win:
                sides.add(store.WIN)
            if side == store.BOTH:
                sides.update(store.SIDES)
            elif not sides:
                # v51 reset an ambiguous hidden entry to loss. A surviving
                # win value still tells us where that entry belonged.
                sides.update((store.WIN,) if side == store.WIN else store.SIDES)
        else:
            sides.update(store.SIDES if side == store.BOTH else (side,))
        for outcome, hidden in ((store.LOSS, loss), (store.WIN, win)):
            if outcome in sides:
                yield outcome, label, int(hidden), at, source


def builtin_rows(
    conn: sqlite3.Connection, schema: str = "main"
) -> Iterator[Tuple[str, str, str, int, int, str]]:
    """Expand an old shared rename/delete, keeping each side's visibility."""
    if store.independent(conn, schema):
        yield from conn.execute(
            f"SELECT side,builtin,label,hidden,deleted,updated_at FROM {schema}.review_builtin_reasons"
        )
    elif store.edits_ready(conn, schema):
        for code, label, loss, win, deleted, at in conn.execute(
            f"SELECT builtin,label,hidden_loss,hidden_win,deleted,updated_at FROM {schema}.review_builtin_reasons"
        ):
            for side in store.BUILTIN_SIDES.get(code, store.SIDES):
                hidden = loss if side == store.LOSS else win
                if label != code or hidden or deleted:
                    yield side, code, label, hidden, deleted, at


def rule_rows(
    conn: sqlite3.Connection, schema: str = "main"
) -> Iterator[Tuple[str, str, str, Optional[str], str]]:
    if not store.edits_ready(conn, schema):
        return
    fields = "from_key,from_label,to_label,created_at"
    if store.independent(conn, schema):
        yield from conn.execute(f"SELECT side,{fields} FROM {schema}.review_reason_renames")
        return
    # Old rules applied globally. Keep both histories, so an older snapshot
    # cannot resurrect a deleted spelling on either side.
    for row in conn.execute(f"SELECT {fields} FROM {schema}.review_reason_renames"):
        for side in store.SIDES:
            yield (side, *row)


def migrate(conn: sqlite3.Connection) -> None:
    """Rebuild only the three small catalog tables inside the migration transaction.
    Game picks and their timestamps stay in place. The game supplies the side.
    """
    if store.independent(conn):
        return
    own, edits, rules = list(own_rows(conn)), list(builtin_rows(conn)), list(rule_rows(conn))
    for table in (store.OWN_TABLE, store.EDITS_TABLE, store.RENAMES_TABLE):
        conn.execute(f"DROP TABLE {table}")
    for statement in (OWN_SQL, EDITS_SQL, RULES_SQL):
        conn.execute(statement)
    conn.executemany(
        "INSERT INTO review_reasons(side,label,hidden,created_at,origin) VALUES (?,?,?,?,?)", own
    )
    conn.executemany("INSERT INTO review_builtin_reasons VALUES (?,?,?,?,?,?)", edits)
    conn.executemany("INSERT INTO review_reason_renames VALUES (?,?,?,?,?)", rules)
