"""The one-time pass that puts a colour word in front of stored deck names.

A deck name is colours and a type ("Mono-White Lifegain"). ``deck_names.match``
puts the match's colour word in front of a name that has none ("Lifegain") and
writes "4c" for four colours outside the ladder lists, but names stored by
earlier builds can lack one. ``add_colour_words`` corrects them once, after
launch, on the deck-names thread (``deck_names_games.launch_work``): the colours
are the match's evidence (the ladder list's own colours for a list name, the
commanders' in Brawl), as the matcher's would be. A name written by our own
matcher with a named four-colour word ("Yore Midrange" from the role or makeup
step) has that word written "4c". Only the matcher's sources are read
(``list``, ``rule``, ``role``, ``makeup``): names the player set (``user``) and
the AI's names are never touched, and a name with no colour known is left as it is.

Batched like the other naming passes (one transaction a batch under
``game_derived.WRITE_LOCK``) and resumable: ``maintenance_state`` keeps the
highest opponent row (``participants.rowid``) the pass has covered, so a later
launch reads only rows written since, and writes nothing when there are none.
"""

import sqlite3
import sys
import threading
import time
from typing import Any, List, Optional, Sequence, Tuple

from . import deck_names, deck_names_games
from .analytics import AnalyticsStore
from .colors import color_combo_label
from .deck_names import DeckFile
from .format_normalizer import deck_pool
from .game_derived import WRITE_LOCK

STATE = "deck_names_colour_words"
STATE_VERSION = 1
#: The matcher's sources: the only names this pass reads.
_SOURCES = ("list", "rule", "role", "makeup")
#: The sources whose names our own matcher always built as colour word + role.
_ROLE_SOURCES = ("role", "makeup")

#: (match id, highest opponent rowid of the name, name, source, period, raw format)
_Row = Tuple[Any, int, str, str, Optional[int], Optional[str]]


def add_colour_words(
    conn: sqlite3.Connection,
    deck_file: Optional[DeckFile],
    stop: Optional[threading.Event] = None,
    batch: int = deck_names_games.BATCH,
) -> int:
    """Put a colour word in front of every stored matcher name that has none, a
    match at a time, ``batch`` matches a transaction. Returns the matches
    corrected. Safe to stop between batches: the next run carries on from the
    watermark. Nothing happens on a database without the deck-match columns."""
    if not deck_names_games.columns_ready(conn):
        return 0
    stored = AnalyticsStore.maintenance_watermark(conn, STATE, STATE_VERSION)
    since = int(stored) if stored is not None and stored.isdigit() else 0
    top = int(conn.execute("SELECT MAX(rowid) FROM participants").fetchone()[0] or 0)
    if top <= since:
        return 0
    todo = [row for row in _named_rows(conn, since, top) if _lacks_colour_word(row[2], row[3])]
    todo.sort(key=lambda row: row[1])
    fixed = 0
    size = max(1, int(batch))
    start = 0
    busy = 0
    while start < len(todo):
        if stop is not None and stop.is_set():
            return fixed
        chunk = todo[start : start + size]
        with WRITE_LOCK:
            began = deck_names_games._begin_immediate(conn)
            if began:
                with conn:
                    fixed += sum(_fix_one(conn, row, deck_file) for row in chunk)
                    AnalyticsStore.set_maintenance_watermark(
                        conn, STATE, STATE_VERSION, chunk[-1][1]
                    )
        if not began:
            busy += 1
            if busy >= deck_names_games.BUSY_TRIES:
                raise sqlite3.OperationalError(
                    f"database is locked: {busy} tries to start a batch, none got the lock"
                )
            time.sleep(deck_names_games._PAUSE)
            continue
        busy = 0
        start += size
        # Let the tracker thread take the lock (and the GIL) between batches.
        time.sleep(deck_names_games._PAUSE)
    if stop is not None and stop.is_set():
        return fixed
    with WRITE_LOCK, conn:
        AnalyticsStore.set_maintenance_watermark(conn, STATE, STATE_VERSION, top)
    return fixed


def _named_rows(conn: sqlite3.Connection, since: int, top: int) -> List[_Row]:
    """Each stored matcher name of the opponent rows past ``since`` (up to
    ``top``), once per match, with its highest such row. One statement."""
    sources = ", ".join("?" for _ in _SOURCES)
    rows = conn.execute(
        "SELECT g.match_id, MAX(p.rowid), p.deck_match, p.deck_match_source, "
        "MAX(p.deck_match_period), m.format "
        "FROM participants p JOIN games g ON g.id = p.game_id "
        "JOIN matches m ON m.id = g.match_id "
        "WHERE p.role = 'opponent' AND p.rowid > ? AND p.rowid <= ? "
        f"AND p.deck_match_source IN ({sources}) AND TRIM(p.deck_match) != '' "
        "GROUP BY g.match_id, p.deck_match, p.deck_match_source",
        (since, top, *_SOURCES),
    ).fetchall()
    return [tuple(row) for row in rows]  # type: ignore[misc]


def _lacks_colour_word(name: str, source: str) -> bool:
    return deck_names.split_name(name, source)[0] is None


def _fix_one(conn: sqlite3.Connection, row: _Row, deck_file: Optional[DeckFile]) -> bool:
    """Correct one match's name inside a savepoint; True when it was changed. A
    match that raises is reported and left as it is."""
    match_id, _rowid, name, source, period, raw_format = row
    conn.execute("SAVEPOINT deck_name_colour_word")
    try:
        fixed = _with_colour_word(conn, match_id, name, source, period, raw_format, deck_file)
        if fixed is not None and fixed != name:
            conn.execute(
                "UPDATE participants SET deck_match = ? "
                "WHERE role = 'opponent' AND deck_match = ? AND deck_match_source = ? "
                "AND game_id IN (SELECT id FROM games WHERE match_id = ?)",
                (fixed, name, source, match_id),
            )
    except Exception as exc:  # noqa: BLE001 - one bad match must not stop the pass
        conn.execute("ROLLBACK TO deck_name_colour_word")
        conn.execute("RELEASE deck_name_colour_word")
        print(
            f"Deck names: could not add colours to match {match_id} "
            f"({type(exc).__name__}: {exc})",
            file=sys.stderr,
        )
        return False
    conn.execute("RELEASE deck_name_colour_word")
    return fixed is not None and fixed != name


def _with_colour_word(
    conn: sqlite3.Connection,
    match_id: Any,
    name: str,
    source: str,
    period: Optional[int],
    raw_format: Optional[str],
    deck_file: Optional[DeckFile],
) -> Optional[str]:
    """The name with the match's colour word in front, or None when no colour
    is known. A leading named four-colour word our matcher wrote becomes "4c":
    any on a role or makeup name, and on a rule name only where an earlier
    matcher could have put it there (``_coloured_rule_name``)."""
    opponents = [
        str(found[0])
        for found in conn.execute(
            "SELECT p.id FROM participants p JOIN games g ON g.id = p.game_id "
            "WHERE g.match_id = ? AND p.role = 'opponent'",
            (match_id,),
        )
    ]
    pool = deck_pool(raw_format)
    _seen, colours, _info = deck_names_games.evidence(conn, opponents)
    if pool == "brawl":
        colours = deck_names_games._commander_colours(conn, opponents) or colours
    if source == "list":
        colours = _list_colours(deck_file, pool, period, name) or colours
    words = name.split()
    head = words[0].casefold()
    if head in deck_names.LIST_ONLY_COLOUR_WORDS and len(words) > 1:
        rest = " ".join(words[1:])
        ours = source in _ROLE_SOURCES or (
            head == (color_combo_label(colours) or "").casefold()
            and _coloured_rule_name(deck_file, pool, name, rest)
        )
        if ours:
            return " ".join(["4c", *words[1:]])
    if not colours:
        return None
    return f"{deck_names.colour_word(colours)} {name}"


def _coloured_rule_name(
    deck_file: Optional[DeckFile], pool: Optional[str], name: str, rest: str
) -> bool:
    """Whether an earlier matcher could have written the rule name ``name`` as a
    four-colour word in front of ``rest``: the pool has a rule called ``rest``
    that takes colours (``Rule.color``) and none called ``name`` itself ("Dune
    Chanter Ramp" is a rule's own name, not "Dune" + "Chanter Ramp"). Without
    the file's rules for the pool this cannot be told, and the word is taken as
    the matcher's, as the colours match."""
    fmt = deck_file.formats.get(pool) if deck_file is not None and pool else None
    if fmt is None or not fmt.rules:
        return True
    names = {rule.name.casefold() for rule in fmt.rules}
    if name.casefold() in names:
        return False
    return any(rule.color and rule.name.casefold() == rest.casefold() for rule in fmt.rules)


def _list_colours(
    deck_file: Optional[DeckFile], pool: Optional[str], period: Optional[int], name: str
) -> str:
    """The colours of the ladder list ``name`` in ``period`` of the file, or ""."""
    fmt = deck_file.formats.get(pool) if deck_file is not None and pool else None
    if fmt is None:
        return ""
    periods: Sequence[deck_names.Period] = [p for p in fmt.periods if p.id == period]
    for found in periods:
        for deck in found.decks:
            if deck.name == name and deck.colours:
                return "".join(letter for letter in "WUBRG" if letter in deck.colours)
    return ""
