"""Opponent deck names stored per game: the evidence and the write.

``name_match`` gathers what the opponent showed over every game of a match
(the nonland cards of ``game_card_summary``, their colours and types from
``cards``), asks ``deck_names.match`` for a name and writes it to the
opponent's row of each of those games (``participants.deck_match``,
``deck_match_source``, ``deck_match_period``; migration 40), so a Bo3 match
has one name. ``deck_match_source`` is ``none`` when the match was tried and
nothing was found, and stays NULL for a match never tried (no file, a format
with no deck pool, or a database without the columns).

The tracker calls ``name_game`` at game end, after the game's card rows are
saved, inside its own write transaction. Nothing here commits: the caller owns
the transaction. It only reads and updates rows that exist, so it is safe for a
match whose later games are still being played.

A stored name is never replaced by a weaker one (user > list > rule > role >
makeup > none): when the new result ranks below the best already stored on the
match, that one is kept and written to every game of the match. A ``user``
name (the player's, ``deck_name_edits``) therefore survives every pass.

Older games are named by ``fill_history`` on a daemon thread
(``start_history``, after "Now ready to track"); a new deck-names file names
again the matches of each format's open period that no list named
(``rematch_current``): a download through ``start_rematch``, a newer file at
launch (a newer bundled copy) on the history pass's thread once it is done
(``launch_work``; the last re-matched ``built`` date is kept in
``maintenance_state``). Both work in batches, one transaction each, under
``game_derived.WRITE_LOCK``, and a match whose naming raises is reported, marked
``none`` and passed over, so one bad match never stops a pass.
"""

import re
import sqlite3
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Collection, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from . import deck_names, deck_names_file
from .analytics import AnalyticsStore
from .colors import deck_color_evidence, normalize_colors
from .deck_names import CardInfo, DeckFile, Match
from .format_normalizer import deck_pool
from .game_derived import WRITE_LOCK, _chunks

COLUMNS = ("deck_match", "deck_match_source", "deck_match_period")
NOTHING_FOUND = "none"

_WUBRG = "WUBRG"
_UNKNOWN_CARD_RE = re.compile(r"card #\d+\b", re.IGNORECASE)
_LAND_SUFFIX_RE = re.compile(r"\(\s*land\s*\)\s*$", re.IGNORECASE)
#: Normalized names per statement when looking cards up by name (two LIKE
#: patterns each).
_NAME_CHUNK = 200
#: How a source ranks: a stored name is only replaced by an equal or better one.
#: NULL (never tried) and any unknown value rank lowest. A name the player set
#: (``user``) outranks every name the matcher gives, so it is never replaced.
_SOURCE_RANK = {"user": 5, "list": 4, "rule": 3, "role": 2, "makeup": 1, NOTHING_FOUND: 0}
#: Matches named per transaction by the history pass and the re-match. The
#: game-end save waits on ``WRITE_LOCK`` while a batch holds it: about 0.8 ms
#: a match on a warm 1,300-game copy (a 200-match batch held it 150-170 ms;
#: 50 hold it 40-46 ms), several times that with a cold disk cache.
BATCH = 50
#: Seconds between batches, so the tracker thread takes the lock (and the GIL).
_PAUSE = 0.01
#: Tries to start one batch while another writer holds the database (each waits
#: on the connection's busy timeout, 10 s for the passes' own connection) before
#: the pass gives up; what is left is named at the next launch.
BUSY_TRIES = 3


class _Card:
    """What the ``cards`` table says of one card name."""

    __slots__ = ("is_land", "colours", "info")

    def __init__(self, is_land: bool, colours: str, info: CardInfo) -> None:
        self.is_land = is_land
        self.colours = colours
        self.info = info


def columns_ready(conn: sqlite3.Connection) -> bool:
    """True when ``participants`` has the three deck-match columns. A database
    an older build made lacks them until the tracker next opens it."""
    try:
        present = {row[1] for row in conn.execute("PRAGMA table_info(participants)")}
    except sqlite3.Error:
        return False
    return all(column in present for column in COLUMNS)


#: Matched names shown before the AI name, and those it comes before.
_FIXED_SOURCES = ("list", "rule")
_LOOSE_SOURCES = ("role", "makeup")
AI_SOURCE = "ai"
#: A name the player set for one match (``deck_name_edits``): shown before every
#: other, never replaced by the matcher or a pass, never renamed.
USER_SOURCE = "user"
#: The source of a shown name that a rename rule gave.
RENAMED_SOURCE = "renamed"
#: The player's rename rules (migration 41): every shown name other than a
#: ``user`` one whose text matches a ``from_name`` (without regard to ASCII
#: case, as SQLite's NOCASE compares) is shown as its ``to_name``.
RENAMES_TABLE = "deck_name_renames"

_ASCII_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")


def fold(name: str) -> str:
    """``name`` as a rename rule's key: ASCII letters lower-cased and nothing
    else changed, exactly as SQLite's NOCASE compares, so the Python and SQL
    rules always pick the same rule."""
    return str(name).translate(_ASCII_LOWER)


def renames(conn: sqlite3.Connection) -> Dict[str, str]:
    """The rename rules, ``fold(from_name)`` to ``to_name``; ``{}`` without the
    table (a database the tracker has not opened since the update) or when it
    cannot be read. Read once per request."""
    try:
        rows = conn.execute(f"SELECT from_name, to_name FROM {RENAMES_TABLE}").fetchall()
    except sqlite3.Error:
        return {}
    return {fold(from_name): str(to_name) for from_name, to_name in rows if from_name and to_name}


def name_sql_flags(conn: sqlite3.Connection) -> Tuple[bool, bool]:
    """``(has_columns, has_renames)`` for ``shown_name_sql``: whether the
    deck-match columns exist, and whether any rename rule does (with none the
    SQL never reads the rules table)."""
    return columns_ready(conn), bool(renames(conn))


def renamed(name: Optional[str], rules: Optional[Dict[str, str]]) -> Optional[str]:
    """The name a rule shows ``name`` as, or None when no rule matches."""
    if not rules or not _has_text(name):
        return None
    return rules.get(fold(str(name)))


def shown_name(
    deck_match: Optional[str],
    deck_match_source: Optional[str],
    deck_archetype: Optional[str],
    renames: Optional[Dict[str, str]] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """The opponent deck name every reader shows, with where it came from.

    A name the player set (source ``user``) first. Then a ``list`` or ``rule``
    name, then the AI name (source ``ai``), then a ``role`` or ``makeup`` name;
    ``(None, None)`` when there is none, and the reader shows the colour name.
    An empty name is no name, and so is a matched name whose source is
    ``none``, NULL or unknown. A name other than a ``user`` one that matches a
    rule of ``renames`` (``deck_names_games.renames``) is shown as the rule's
    name, with source ``renamed``. ``shown_name_sql`` is the same rule in SQL.
    """
    if deck_match_source == USER_SOURCE and _has_text(deck_match):
        return deck_match, USER_SOURCE
    name, source = automatic_name(deck_match, deck_match_source, deck_archetype)
    target = renamed(name, renames)
    if target is not None:
        return target, RENAMED_SOURCE
    return name, source


def automatic_name(
    deck_match: Optional[str], deck_match_source: Optional[str], deck_archetype: Optional[str]
) -> Tuple[Optional[str], Optional[str]]:
    """``shown_name`` without the player's names and rules: the name the
    tracker gave (what a rule renames, and what "Renamed from" names)."""
    matched = deck_match if _has_text(deck_match) else None
    if matched is not None and deck_match_source in _FIXED_SOURCES:
        return matched, deck_match_source
    if _has_text(deck_archetype):
        return deck_archetype, AI_SOURCE
    if matched is not None and deck_match_source in _LOOSE_SOURCES:
        return matched, deck_match_source
    return None, None


def shown_name_sql(alias: str, has_columns: bool, has_renames: bool = False) -> str:
    """``shown_name``'s name as one SQL expression over the participants row
    ``alias``, NULL when there is none; usable in SELECT and GROUP BY. Without
    the deck-match columns (``columns_ready`` false) it is the AI name. Only
    with ``has_renames`` does it read the rules table (one indexed lookup a
    row)."""
    automatic = automatic_name_sql(alias, has_columns)
    if not has_renames:
        return _with_user(alias, has_columns, f"{alias}.deck_match", automatic)
    rule = f"(SELECT r.to_name FROM {RENAMES_TABLE} r WHERE r.from_name = ({automatic}))"
    return _with_user(alias, has_columns, f"{alias}.deck_match", f"COALESCE({rule}, {automatic})")


def shown_source_sql(alias: str, has_columns: bool, has_renames: bool = False) -> str:
    """``shown_name``'s source as one SQL expression, beside ``shown_name_sql``:
    ``'user'``, ``'renamed'``, ``'list'``, ``'rule'``, ``'ai'``, ``'role'``,
    ``'makeup'``, or NULL when there is no name."""
    automatic = _shown_case(alias, has_columns, f"{alias}.deck_match_source", f"'{AI_SOURCE}'")
    if has_renames:
        name = automatic_name_sql(alias, has_columns)
        automatic = (
            f"CASE WHEN EXISTS (SELECT 1 FROM {RENAMES_TABLE} r WHERE r.from_name = ({name})) "
            f"THEN '{RENAMED_SOURCE}' ELSE {automatic} END"
        )
    return _with_user(alias, has_columns, f"'{USER_SOURCE}'", automatic)


def automatic_name_sql(alias: str, has_columns: bool) -> str:
    """``automatic_name``'s name as one SQL expression (the name a rule
    matches), NULL when there is none."""
    return _shown_case(alias, has_columns, f"{alias}.deck_match", f"{alias}.deck_archetype")


def _with_user(alias: str, has_columns: bool, user_value: str, otherwise: str) -> str:
    """``otherwise``, after a name the player set (``user_value`` for it)."""
    if not has_columns:
        return otherwise
    return (
        f"CASE WHEN {alias}.deck_match_source = '{USER_SOURCE}' "
        f"AND TRIM({alias}.deck_match) != '' THEN {user_value} ELSE {otherwise} END"
    )


def _shown_case(alias: str, has_columns: bool, matched_value: str, ai_value: str) -> str:
    """``automatic_name``'s rule as a CASE over the participants row ``alias``,
    giving ``matched_value`` for a matched name and ``ai_value`` for the AI name."""
    has_ai = f"TRIM({alias}.deck_archetype) != ''"
    if not has_columns:
        return f"CASE WHEN {has_ai} THEN {ai_value} END"
    source = f"{alias}.deck_match_source"
    has_match = f"TRIM({alias}.deck_match) != ''"
    fixed = ", ".join(f"'{name}'" for name in _FIXED_SOURCES)
    loose = ", ".join(f"'{name}'" for name in _LOOSE_SOURCES)
    return (
        f"CASE WHEN {source} IN ({fixed}) AND {has_match} THEN {matched_value} "
        f"WHEN {has_ai} THEN {ai_value} "
        f"WHEN {source} IN ({loose}) AND {has_match} THEN {matched_value} END"
    )


def _has_text(value: Optional[str]) -> bool:
    # Spaces only, as SQLite's TRIM does, so both rules agree.
    return isinstance(value, str) and bool(value.strip(" "))


#: What a name is made from: the normalized nonland card names seen, their
#: colour letters in WUBRG order and each card's ``CardInfo``.
Evidence = Tuple[Set[str], str, Dict[str, CardInfo]]


def evidence(conn: sqlite3.Connection, opponent_participant_ids: Sequence[Any]) -> Evidence:
    """The opponent's nonland cards seen, their colours and what is known of them,
    from their ``game_card_summary`` rows (``_evidence_from_rows``)."""
    rows: List[Tuple[Any, Optional[str], Optional[int]]] = []
    for placeholders, chunk in _chunks(dict.fromkeys(opponent_participant_ids)):
        rows.extend(
            conn.execute(
                "SELECT display_name, type_category, card_id FROM game_card_summary "
                f"WHERE participant_id IN ({placeholders})",
                chunk,
            )
        )
    return _evidence_from_rows(conn, rows)


def evidence_from_names(conn: sqlite3.Connection, names: Iterable[Any]) -> Evidence:
    """``evidence`` for card names alone (the live row's console labels, "Shock
    (Instant)"): the same rules, with no summary type or card id to go on."""
    return _evidence_from_rows(conn, ((name, None, None) for name in names))


def _evidence_from_rows(
    conn: sqlite3.Connection, rows: Iterable[Tuple[Any, Optional[str], Optional[int]]]
) -> Evidence:
    """The evidence rules, over (name, summary type, card id) rows.

    Returns the normalized names (each once), the colour letters of those cards
    in WUBRG order and each card's ``CardInfo``. "Card #N" rows are dropped, and
    so are lands: a summary row typed Land, a " (Land)" suffix, or a card the
    ``cards`` table types Land. A card the ``cards`` table does not hold adds no
    colour and has no ``CardInfo``.
    """
    candidates: Dict[str, Optional[int]] = {}
    for display_name, type_category, card_id in rows:
        name = str(display_name or "").strip()
        if not name or _UNKNOWN_CARD_RE.match(name):
            continue
        if _is_land_type(type_category) or _LAND_SUFFIX_RE.search(name):
            continue
        key = deck_names.normalize_card(name)
        if not key:
            continue
        if candidates.get(key) is None:
            candidates[key] = card_id
    known = _cards_by_name(conn, candidates)
    seen = {key for key in candidates if not (key in known and known[key].is_land)}
    colours = _letters(known[key].colours for key in seen if key in known)
    info = {key: known[key].info for key in seen if key in known}
    return seen, colours, info


def name_from_evidence(
    deck_file: DeckFile,
    pool: str,
    found: Evidence,
    commander_colours: str,
    started_at: Optional[str],
) -> Optional[Match]:
    """``deck_names.match`` over the evidence. In Brawl the colours are the
    commanders' (``commander_colours``), or the seen cards' when that is empty;
    elsewhere ``commander_colours`` is ignored. ``started_at`` is an aware ISO
    time (``game_start``)."""
    seen, colours, info = found
    if pool == "brawl":
        colours = commander_colours or colours
    return deck_names.match(deck_file, pool, seen, colours, started_at, info)


def game_start(stored: Optional[str]) -> Optional[str]:
    """A stored game start as an aware ISO time, or None.

    The tracker stores the log's wall-clock time with no zone: local time on
    this machine, so it is given this machine's zone (``deck_names`` would
    read a bare time as UTC and put a game near a period change in the wrong
    period). A time that carries a zone keeps it. None, empty or unreadable
    input gives None; this never raises.
    """
    if not isinstance(stored, str) or not stored.strip():
        return None
    text = stored.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        moment = datetime.fromisoformat(text)
        if moment.tzinfo is None:
            moment = moment.astimezone()
        return moment.isoformat()
    except (ValueError, OverflowError, OSError):
        return None


def find_match(
    conn: sqlite3.Connection, match_id: Any, deck_file: Optional[DeckFile]
) -> Optional[Match]:
    """The name ``name_match`` would give the match, without writing anything
    (and without the stored-name rules). None when the match cannot be named
    (no file, a format with no pool or no data for it, no game or opponent) or
    nothing is found. Works on a database without the deck-match columns."""
    found = _find(conn, match_id, deck_file, with_stored=False)
    return found[0] if found is not None else None


def _find(
    conn: sqlite3.Connection, match_id: Any, deck_file: Optional[DeckFile], with_stored: bool
) -> Optional[Tuple[Optional[Match], List[Tuple[Any, ...]]]]:
    """The match's name (None when nothing is found) and its opponent rows in
    game order: ``(id,)``, or with ``with_stored`` ``(id, deck_match,
    deck_match_source, deck_match_period)``. None when the match cannot be
    named, so it stays untried."""
    if deck_file is None or match_id is None:
        return None
    row = conn.execute("SELECT format FROM matches WHERE id = ?", (match_id,)).fetchone()
    pool = deck_pool(row[0]) if row else None
    if pool is None or not has_data(deck_file, pool):
        return None
    first = conn.execute(
        "SELECT started_at FROM games WHERE match_id = ? ORDER BY started_at, id LIMIT 1",
        (match_id,),
    ).fetchone()
    if first is None:
        return None
    columns = (
        "p.id, p.deck_match, p.deck_match_source, p.deck_match_period" if with_stored else "p.id"
    )
    rows = conn.execute(
        f"SELECT {columns} "
        "FROM participants p JOIN games g ON g.id = p.game_id "
        "WHERE g.match_id = ? AND p.role = 'opponent' ORDER BY g.started_at, g.id",
        (match_id,),
    ).fetchall()
    if not rows:
        return None
    opponents = [str(row[0]) for row in rows]
    commander_colours = _commander_colours(conn, opponents) if pool == "brawl" else ""
    result = name_from_evidence(
        deck_file, pool, evidence(conn, opponents), commander_colours, game_start(first[0])
    )
    return result, rows


def name_match(
    conn: sqlite3.Connection, match_id: Any, deck_file: Optional[DeckFile]
) -> Optional[Match]:
    """Name the opponent's deck from every game of the match and store it.

    The pool comes from ``matches.format`` and the period from the start of the
    match's first game (local time, see ``game_start``). In Brawl the colours
    are the opponent commanders' colour identity (the cards seen when none is
    recorded). The result goes to the
    opponent's row of every game of the match, ``none`` when nothing is found.
    Does nothing and returns None when ``deck_file`` is None, the format has no
    pool, the file has no data for that pool (``has_data``) or the database
    lacks the columns: the rows stay untried for a later file. The name is
    ``find_match``'s.
    """
    if deck_file is None or match_id is None or not columns_ready(conn):
        return None
    found = _find(conn, match_id, deck_file, with_stored=True)
    if found is None:
        return None
    result, rows = found
    opponents = [str(row[0]) for row in rows]
    values = (result.name, result.source, result.period) if result else (None, NOTHING_FOUND, None)
    # Never a weaker name over a stronger one: keep the best stored (the
    # first game's on a tie) and give it to every game of the match.
    kept = max(rows, key=lambda row: _rank(row[2]))
    if _rank(kept[2]) > _rank(values[1]) and kept[1] is not None:
        values = (kept[1], kept[2], kept[3])
        result = Match(kept[1], kept[2], kept[3])
    for placeholders, chunk in _chunks(opponents):
        conn.execute(
            "UPDATE participants SET deck_match = ?, deck_match_source = ?, "
            f"deck_match_period = ? WHERE id IN ({placeholders})",
            (*values, *chunk),
        )
    return result


def has_data(deck_file: DeckFile, pool: str) -> bool:
    """True when the file can name a deck of ``pool``: it holds the pool with
    rules, roles, a makeup or periods. Without data a game is left untried
    (never ``none``), so a later file with that pool still names it."""
    fmt = deck_file.formats.get(pool)
    return fmt is not None and bool(fmt.rules or fmt.roles or fmt.makeup or fmt.periods)


def name_game(
    conn: sqlite3.Connection, game_id: Any, deck_file: Optional[DeckFile]
) -> Optional[Match]:
    """Keep an earlier manual correction, otherwise name the match normally."""
    row = conn.execute(
        "SELECT match_id, game_number FROM games WHERE id = ?", (game_id,)
    ).fetchone()
    if row is None:
        return None
    if (row[1] or 1) > 1:
        from .match_archetype import reconcile

        reconcile(conn, game_id)
    # The player can now name the deck between games. Carry that choice
    # forward even when the local deck file has no data for this format.
    if (row[1] or 1) > 1 and columns_ready(conn):
        manual = conn.execute(
            "SELECT p.deck_match FROM games g JOIN participants p ON p.game_id = g.id "
            "WHERE g.match_id = ? AND p.role = 'opponent' AND p.deck_match_source = ? "
            "AND TRIM(p.deck_match) != '' ORDER BY g.game_number LIMIT 1",
            (row[0], USER_SOURCE),
        ).fetchone()
        if manual:
            conn.execute(
                "UPDATE participants SET deck_match = ?, deck_match_source = ?, "
                "deck_match_period = NULL WHERE game_id = ? AND role = 'opponent'",
                (manual[0], USER_SOURCE, game_id),
            )
            return Match(manual[0], USER_SOURCE, None)
    return name_match(conn, row[0], deck_file)


def pending(
    conn: sqlite3.Connection, limit: int, pools: Optional[Collection[str]] = None
) -> List[Any]:
    """Matches with an opponent row never tried (``deck_match_source`` NULL),
    the match with the newest such game first.

    Matches whose format has no deck pool (limited, an unknown queue) can never
    be named and are left out, so they are not read again at every launch; with
    ``pools``, so are matches of a pool not in it (the file has no data for it
    yet). Empty when the database lacks the columns.
    """
    if not columns_ready(conn):
        return []
    formats = [raw for raw, pool in _format_pools(conn) if pools is None or pool in pools]
    found: List[Tuple[str, Any]] = []
    for placeholders, chunk in _chunks(formats):
        found.extend(
            (newest or "", match_id)
            for match_id, newest in conn.execute(
                "SELECT g.match_id, MAX(COALESCE(g.started_at, g.ended_at)) "
                "FROM participants p JOIN games g ON g.id = p.game_id "
                "JOIN matches m ON m.id = g.match_id "
                "WHERE p.role = 'opponent' AND p.deck_match_source IS NULL "
                f"AND m.format IN ({placeholders}) "
                "GROUP BY g.match_id",
                chunk,
            )
        )
    found.sort(key=lambda entry: entry[0], reverse=True)
    return [match_id for _newest, match_id in found[: int(limit)]]


def fill_history(
    conn: sqlite3.Connection,
    deck_file: Optional[DeckFile],
    stop: Optional[threading.Event] = None,
    batch: int = BATCH,
) -> int:
    """Name every match never tried, newest first, ``batch`` matches a
    transaction under ``WRITE_LOCK``. Returns the matches named or marked
    ``none``. Safe to stop between batches: what is left is found again on the
    next run."""
    if deck_file is None or not columns_ready(conn):
        return 0
    # One look for everything outstanding, then batches: asking again before
    # every batch would read the whole history each time.
    pools = [pool for pool in deck_file.formats if has_data(deck_file, pool)]
    outstanding = pending(conn, 1_000_000_000, pools)
    return _in_batches(conn, deck_file, outstanding, stop, batch)


def rematch_current(
    conn: sqlite3.Connection,
    deck_file: Optional[DeckFile],
    stop: Optional[threading.Event] = None,
) -> int:
    """Name again, with a new file, the matches of each format's open period
    (``end`` null) that no list named: a match whose first game started at or
    after that period's start. Older periods and list names are left alone.
    Returns the matches named again; stops between batches once ``stop`` is
    set."""
    if deck_file is None or not columns_ready(conn):
        return 0
    formats: Dict[str, List[str]] = {}
    for raw, pool in _format_pools(conn):
        formats.setdefault(pool, []).append(raw)
    outstanding: List[Any] = []
    for pool, fmt in deck_file.formats.items():
        opened = [period for period in fmt.periods if period.end is None]
        if not opened or pool not in formats:
            continue
        since = min(_moment(period.start) for period in opened)
        if since is None:
            continue
        for placeholders, chunk in _chunks(formats[pool]):
            for match_id, first in conn.execute(
                "SELECT g.match_id, MIN(g.started_at) FROM games g "
                "JOIN matches m ON m.id = g.match_id "
                "JOIN participants p ON p.game_id = g.id AND p.role = 'opponent' "
                f"WHERE m.format IN ({placeholders}) GROUP BY g.match_id "
                "HAVING MAX(p.deck_match_source IS NULL OR p.deck_match_source != 'list') = 1 "
                # A name the player set is never named again.
                "AND MAX(p.deck_match_source = 'user') IS NOT 1",
                chunk,
            ):
                started = _moment(game_start(first))
                if started is not None and started >= since:
                    outstanding.append(match_id)
    return _in_batches(conn, deck_file, outstanding, stop, BATCH)


#: ``maintenance_state`` row holding the ``built`` date of the file the last
#: completed re-match used.
REMATCH_STATE = "deck_names_rematch"
REMATCH_STATE_VERSION = 1


def rematched_built(conn: sqlite3.Connection) -> Optional[str]:
    """The ``built`` date of the file the last completed re-match used, or None."""
    return AnalyticsStore.maintenance_watermark(conn, REMATCH_STATE, REMATCH_STATE_VERSION)


def _record_rematch(conn: sqlite3.Connection, built: str) -> None:
    """Remember ``built`` as re-matched, never moving the stored date back (a
    download's re-match and the launch's can finish in either order)."""
    with WRITE_LOCK, conn:
        stored = rematched_built(conn)
        if stored is None or built > stored:
            AnalyticsStore.set_maintenance_watermark(
                conn, REMATCH_STATE, REMATCH_STATE_VERSION, built
            )


def rematch_and_record(
    conn: sqlite3.Connection, deck_file: Optional[DeckFile], stop: Optional[threading.Event] = None
) -> int:
    """``rematch_current``, then remember the file's ``built`` date unless the
    re-match was stopped (a stopped one runs again at the next launch)."""
    if deck_file is None or not columns_ready(conn):
        return 0
    named = rematch_current(conn, deck_file, stop)
    if stop is None or not stop.is_set():
        _record_rematch(conn, deck_file.built)
    return named


def launch_work(
    conn: sqlite3.Connection, deck_file: Optional[DeckFile], stop: threading.Event
) -> None:
    """The launch's work, one pass after the other on one thread: ``fill_history``,
    the type-alias pass (``deck_names_aliases``), the one-time colour-word pass
    (``deck_names_colour_words``), then the re-match
    when the file in use is newer (``built``) than the one the last completed
    re-match used, so a newer bundled file names the open period
    again as a download does. With nothing recorded (the first launch with deck
    names) the history pass has just named every match with this file, so the
    file is recorded with no re-match."""
    if deck_file is None or not columns_ready(conn):
        return
    fill_history(conn, deck_file, stop)
    if stop.is_set():
        return
    # Names stored before a type alias existed take its type, once.
    from .deck_names_aliases import apply_type_aliases

    apply_type_aliases(conn, stop)
    if stop.is_set():
        return
    # Names stored before every name had a colour word get one, once.
    from .deck_names_colour_words import add_colour_words

    add_colour_words(conn, deck_file, stop)
    if stop.is_set():
        return
    used = rematched_built(conn)
    if used is None:
        _record_rematch(conn, deck_file.built)
    elif deck_file.built > used:
        rematch_and_record(conn, deck_file, stop)


def _format_pools(conn: sqlite3.Connection) -> List[Tuple[str, str]]:
    """Each stored match format that has a deck pool, with that pool (a few
    dozen distinct formats however long the history)."""
    found = []
    for (raw,) in conn.execute("SELECT DISTINCT format FROM matches WHERE format IS NOT NULL"):
        pool = deck_pool(raw)
        if pool is not None:
            found.append((raw, pool))
    return found


def _in_batches(
    conn: sqlite3.Connection,
    deck_file: DeckFile,
    match_ids: Sequence[Any],
    stop: Optional[threading.Event],
    batch: int,
) -> int:
    named = 0
    size = max(1, int(batch))
    start = 0
    busy = 0
    while start < len(match_ids):
        if stop is not None and stop.is_set():
            break
        chunk = match_ids[start : start + size]
        with WRITE_LOCK:
            began = _begin_immediate(conn)
            if began:
                with conn:
                    for match_id in chunk:
                        _name_one(conn, match_id, deck_file)
        if not began:
            # Another writer held the database past the busy timeout: try this
            # batch again after the pause, a bounded number of times.
            busy += 1
            if busy >= BUSY_TRIES:
                raise sqlite3.OperationalError(
                    f"database is locked: {busy} tries to start a batch, none got the lock"
                )
            time.sleep(_PAUSE)
            continue
        busy = 0
        named += len(chunk)
        start += size
        # Let the tracker thread take the lock (and the GIL) between batches.
        time.sleep(_PAUSE)
    return named


def _begin_immediate(conn: sqlite3.Connection) -> bool:
    """Open the batch's transaction with the write lock taken up front, waiting on
    the connection's busy timeout. A deferred begin would read the evidence on a
    WAL snapshot that the tracker's own commits (``live_status`` on every console
    line, outside ``WRITE_LOCK``) can make stale, and the batch's first write would
    then fail at once. False when the database stayed busy; a transaction the
    caller already opened is used as it is."""
    if conn.in_transaction:
        return True
    try:
        conn.execute("BEGIN IMMEDIATE")
    except sqlite3.OperationalError as exc:
        message = str(exc).lower()
        if "locked" in message or "busy" in message:
            return False
        raise
    return True


def _name_one(conn: sqlite3.Connection, match_id: Any, deck_file: DeckFile) -> None:
    """``name_match`` for one match of a batch, inside a savepoint: a match whose
    naming raises loses only its own writes, is reported once and has its untried
    opponent rows marked ``none`` (so no launch reads it again; a stored name is
    left as it is), and the batch goes on with the next match."""
    conn.execute("SAVEPOINT deck_name_match")
    try:
        name_match(conn, match_id, deck_file)
    except Exception as exc:  # noqa: BLE001 - one bad match must not stop the pass
        conn.execute("ROLLBACK TO deck_name_match")
        conn.execute("RELEASE deck_name_match")
        print(
            f"Deck names: could not name match {match_id} ({type(exc).__name__}: {exc})",
            file=sys.stderr,
        )
        conn.execute(
            "UPDATE participants SET deck_match_source = ? "
            "WHERE role = 'opponent' AND deck_match_source IS NULL "
            "AND game_id IN (SELECT id FROM games WHERE match_id = ?)",
            (NOTHING_FOUND, match_id),
        )
    else:
        conn.execute("RELEASE deck_name_match")


def _moment(text: Optional[str]) -> Optional[datetime]:
    """An aware time from an ISO string with a zone, or None."""
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo is not None else None


def _rank(source: Optional[str]) -> int:
    return _SOURCE_RANK.get(source, -1) if source is not None else -1


# --- background threads ------------------------------------------------------

_threads: Dict[str, threading.Thread] = {}
#: Set by ``stop_work`` (the tracker stopping) and cleared only by the next
#: launch's ``start_history``: the download thread outlives the tracker, and a
#: new file must not start a re-match, or resume a stopped pass, meanwhile.
_stop = threading.Event()
_guard = threading.Lock()


def start_history(db_path: Optional[Path]) -> bool:
    """Run ``launch_work`` (``fill_history``, then the re-match when the file is
    newer than the last one re-matched) on a daemon thread with its own
    connection. False
    when there is no deck-names file, the database lacks the columns or a
    history pass is already running, or when a pass stopped with the last
    tracker is still finishing. This is the tracker's launch: it lifts the stop
    ``stop_work`` set. Loads the file now, so the first game end does not pay
    for reading it."""
    return _start("history", db_path, lambda conn, deck_file: launch_work(conn, deck_file, _stop))


def start_rematch(db_path: Optional[Path]) -> bool:
    """Run ``rematch_and_record`` on a daemon thread with its own connection (the
    tracker calls it when a new deck-names file has been downloaded). False
    when there is no file, the database lacks the columns, a re-match is
    already running or the tracker has stopped (``stop_work``)."""
    return _start(
        "rematch", db_path, lambda conn, deck_file: rematch_and_record(conn, deck_file, _stop)
    )


def stop_work(timeout: float = 5.0) -> None:
    """Ask both passes to stop after their current batch and wait for them.
    Nothing starts again until the next ``start_history``."""
    with _guard:
        _stop.set()
        threads = list(_threads.values())
    for thread in threads:
        if thread.is_alive():
            thread.join(timeout)


def _start(
    kind: str, db_path: Optional[Path], work: Callable[[sqlite3.Connection, DeckFile], int]
) -> bool:
    if db_path is None:
        return False
    with _guard:
        if kind == "history":
            # A launch. A pass still alive is either this one already running
            # or one stopped with the last tracker and finishing its batch:
            # never lift the stop under it.
            if any(thread.is_alive() for thread in _threads.values()):
                return False
            _stop.clear()
        elif _stop.is_set():
            return False
        running = _threads.get(kind)
        if running is not None and running.is_alive():
            return False
        deck_file = deck_names_file.current()
        if deck_file is None or not _columns_ready_at(Path(db_path)):
            return False
        thread = threading.Thread(
            target=_run,
            args=(kind, Path(db_path), deck_file, work),
            name=f"deck-names-{kind}",
            daemon=True,
        )
        _threads[kind] = thread
        thread.start()
        return True


def _run(
    kind: str,
    db_path: Path,
    deck_file: DeckFile,
    work: Callable[[sqlite3.Connection, DeckFile], int],
) -> None:
    try:
        conn = sqlite3.connect(db_path, timeout=10.0)
        try:
            conn.execute("PRAGMA busy_timeout = 10000")
            work(conn, deck_file)
        finally:
            conn.close()
    except Exception as exc:  # noqa: BLE001 - names are extra: never take the tracker down
        print(f"Deck names: the {kind} pass failed ({exc})", file=sys.stderr)


def _columns_ready_at(db_path: Path) -> bool:
    try:
        conn = sqlite3.connect(db_path, timeout=10.0)
    except sqlite3.Error:
        return False
    try:
        return columns_ready(conn)
    finally:
        conn.close()


def _commander_colours(conn: sqlite3.Connection, opponent_ids: Sequence[str]) -> str:
    """The colour identity of the opponents' recorded commanders, or ""."""
    rows: List[Tuple[Any, Optional[int]]] = []
    for placeholders, chunk in _chunks(opponent_ids):
        rows.extend(
            conn.execute(
                "SELECT card_name, card_id FROM participant_commanders "
                f"WHERE participant_id IN ({placeholders})",
                chunk,
            )
        )
    return _colours_of(conn, rows)


def commander_colours_by_name(conn: sqlite3.Connection, names: Iterable[Any]) -> str:
    """The colour identity of the named commanders (the live row's), or ""."""
    return _colours_of(conn, ((name, None) for name in names))


def _colours_of(conn: sqlite3.Connection, cards: Iterable[Tuple[Any, Optional[int]]]) -> str:
    """The joined colour identity of (name, card id) cards, or ""."""
    names: Dict[str, Optional[int]] = {}
    for card_name, card_id in cards:
        key = deck_names.normalize_card(card_name)
        if key and names.get(key) is None:
            names[key] = card_id
    known = _cards_by_name(conn, names, commander=True)
    return _letters(card.colours for card in known.values())


def _cards_by_name(
    conn: sqlite3.Connection, wanted: Dict[str, Optional[int]], *, commander: bool = False
) -> Dict[str, "_Card"]:
    """The ``cards`` row for each normalized name: the row the summary linked
    (``card_id``) when it has that name, else every row whose name normalizes
    to it (another case, or both faces of a two-part card), colours joined."""
    if not wanted:
        return {}
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)")}
    cost = "mana_cost" if not commander and "mana_cost" in columns else "NULL"
    fields = f"id, name, primary_type, color_identity, mana_value, {cost}"
    found: Dict[str, List[Tuple[Any, ...]]] = {}
    linked: Dict[str, Tuple[Any, ...]] = {}
    ids = {card_id: key for key, card_id in wanted.items() if card_id is not None}
    for placeholders, chunk in _chunks(ids):
        for card in conn.execute(
            f"SELECT {fields} FROM cards " f"WHERE id IN ({placeholders})",
            chunk,
        ):
            key = ids.get(card[0])
            if key is not None and deck_names.normalize_card(card[1]) == key:
                linked[key] = card
    keys = list(wanted)
    for start in range(0, len(keys), _NAME_CHUNK):
        chunk_keys = keys[start : start + _NAME_CHUNK]
        patterns: List[str] = []
        for key in chunk_keys:
            escaped = _escape_like(key)
            patterns.extend((escaped, escaped + " // %"))
        clause = " OR ".join("name LIKE ? ESCAPE '\\'" for _ in patterns)
        for card in conn.execute(
            f"SELECT {fields} FROM cards WHERE {clause}",
            patterns,
        ):
            key = deck_names.normalize_card(card[1])
            if key in wanted:
                found.setdefault(key, []).append(card)
    result: Dict[str, _Card] = {}
    for key in wanted:
        rows = [linked[key]] if key in linked else found.get(key, [])
        if rows:
            result[key] = _card(rows)
    return result


def _card(rows: Iterable[Tuple[Any, ...]]) -> "_Card":
    rows = list(rows)
    is_land = any(_is_land_type(row[2]) for row in rows)
    colours = _letters(deck_color_evidence(row[3], row[5]) or "" for row in rows)
    best = max(rows, key=lambda row: (row[2] is not None, row[4] is not None))
    mana_value = float(best[4]) if best[4] is not None else None
    return _Card(is_land, colours, CardInfo(str(best[2] or ""), mana_value))


def _is_land_type(type_name: Optional[str]) -> bool:
    return str(type_name or "").strip().lower() == "land"


def _letters(identities: Iterable[str]) -> str:
    """The WUBRG letters of the joined identities, in order (no colourless mark)."""
    letters = normalize_colors("".join(identities))
    return "".join(letter for letter in letters if letter in _WUBRG)


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _reset_for_tests() -> None:
    """Stop and forget the threads and lift the stop (tests only)."""
    stop_work()
    with _guard:
        _threads.clear()
        _stop.clear()
