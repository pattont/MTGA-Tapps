"""The pass that writes stored deck names' types under their one name.

``deck_names.TYPE_ALIASES`` says which types are another type under another
name ("Lifedrain" is "Lifegain"). Names made from now on already follow it:
the deck-names file is read through ``deck_names.canonical_name`` and so are
Deck AI's replies. Names stored before an alias existed are written over once
by ``apply_type_aliases``, after launch on the deck-names thread
(``deck_names_games.launch_work``): the matcher's names (``list``, ``rule``,
``role``, ``makeup``) and Deck AI's names, in every period, Brawl included.
Names the player set (``user``) are never touched. A rename rule on an old
name moves to the new one (``deck_name_edits.merge_rules``' terms: a rule
already on the new name wins, and a rule left onto its own name goes).

Resumable like the other passes: ``maintenance_state`` keeps the highest
opponent row (``participants.rowid``) covered, at a version worked out from
``TYPE_ALIASES``, so a later launch reads only rows written since, and an
alias added later makes the next launch read every row once more. One short
transaction under ``game_derived.WRITE_LOCK``: a few distinct names, each an
UPDATE by name.
"""

import json
import sqlite3
import threading
import time
import zlib
from typing import List, Optional, Tuple

from . import deck_names, deck_names_games
from .analytics import AnalyticsStore
from .game_derived import WRITE_LOCK

STATE = "deck_names_type_aliases"
#: The matcher's sources: the matched names this pass reads (with the AI's).
_SOURCES = ("list", "rule", "role", "makeup")


def aliases_version() -> int:
    """The watermark's version: moves whenever ``TYPE_ALIASES`` changes."""
    text = json.dumps(sorted(deck_names.TYPE_ALIASES.items()))
    return zlib.crc32(text.encode("utf-8"))


def apply_type_aliases(conn: sqlite3.Connection, stop: Optional[threading.Event] = None) -> int:
    """Write every stored matcher and Deck AI name whose type has an alias
    under the alias's type, and move rename rules on those names with them.
    Returns the opponent rows changed. Nothing happens on a database without
    the deck-match columns, or when no row is past the watermark."""
    if not deck_names_games.columns_ready(conn):
        return 0
    version = aliases_version()
    stored = AnalyticsStore.maintenance_watermark(conn, STATE, version)
    since = int(stored) if stored is not None and stored.isdigit() else 0
    top = int(conn.execute("SELECT MAX(rowid) FROM participants").fetchone()[0] or 0)
    if top <= since:
        return 0
    matched, ai = _changes(conn, since, top)
    busy = 0
    while True:
        if stop is not None and stop.is_set():
            return 0
        with WRITE_LOCK:
            if deck_names_games._begin_immediate(conn):
                with conn:
                    changed = _write(conn, since, top, matched, ai)
                    moved = _move_rules(conn)
                    AnalyticsStore.set_maintenance_watermark(conn, STATE, version, top)
                break
        busy += 1
        if busy >= deck_names_games.BUSY_TRIES:
            raise sqlite3.OperationalError(
                f"database is locked: {busy} tries to start the type-alias pass"
            )
        time.sleep(deck_names_games._PAUSE)
    if moved:
        from .deck_name_edits import note_renames_changed

        note_renames_changed()
    return changed


def _changes(
    conn: sqlite3.Connection, since: int, top: int
) -> Tuple[List[Tuple[str, str, str]], List[Tuple[str, str]]]:
    """The names to write over among the opponent rows past ``since``: matched
    names as (new, old, source), Deck AI names as (new, old). Two grouped reads."""
    sources = ", ".join("?" for _ in _SOURCES)
    matched = []
    for name, source in conn.execute(
        "SELECT DISTINCT deck_match, deck_match_source FROM participants "
        "WHERE role = 'opponent' AND rowid > ? AND rowid <= ? "
        f"AND deck_match_source IN ({sources}) AND TRIM(deck_match) != ''",
        (since, top, *_SOURCES),
    ):
        new = deck_names.canonical_name(str(name), str(source))
        if new != name:
            matched.append((new, str(name), str(source)))
    ai = []
    for (name,) in conn.execute(
        "SELECT DISTINCT deck_archetype FROM participants "
        "WHERE role = 'opponent' AND rowid > ? AND rowid <= ? AND TRIM(deck_archetype) != ''",
        (since, top),
    ):
        new = deck_names.canonical_name(str(name))
        if new != name:
            ai.append((new, str(name)))
    return matched, ai


def _write(
    conn: sqlite3.Connection,
    since: int,
    top: int,
    matched: List[Tuple[str, str, str]],
    ai: List[Tuple[str, str]],
) -> int:
    changed = 0
    for new, old, source in matched:
        changed += conn.execute(
            "UPDATE participants SET deck_match = ? WHERE role = 'opponent' "
            "AND rowid > ? AND rowid <= ? AND deck_match = ? AND deck_match_source = ?",
            (new, since, top, old, source),
        ).rowcount
    for new, old in ai:
        changed += conn.execute(
            "UPDATE participants SET deck_archetype = ? WHERE role = 'opponent' "
            "AND rowid > ? AND rowid <= ? AND deck_archetype = ?",
            (new, since, top, old),
        ).rowcount
    return changed


def _move_rules(conn: sqlite3.Connection) -> int:
    """Move each rename rule on a name whose type has an alias onto the new
    name; returns the rules moved or dropped."""
    from .deck_name_edits import _add_rule, _rules, table_ready

    if not table_ready(conn):
        return 0
    moved = 0
    for from_name, to_name in _rules(conn):
        new = deck_names.canonical_name(from_name, "list")
        if new == from_name:
            continue
        conn.execute(
            f"DELETE FROM {deck_names_games.RENAMES_TABLE} WHERE from_name = ?", (from_name,)
        )
        if deck_names_games.fold(new) != deck_names_games.fold(to_name):
            _add_rule(conn, new, to_name, replace=False)
        moved += 1
    return moved
