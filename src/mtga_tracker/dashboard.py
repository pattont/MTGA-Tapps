"""Dependency-free local dashboard for the MTGA tracker SQLite DB."""

from __future__ import annotations

import argparse
from bisect import bisect_right
import collections
import functools
import hashlib
import html
import json
import math
import mimetypes
import os
import re
import sqlite3
import threading
import time
from email.utils import formatdate, parsedate_to_datetime
import traceback
import sys
from contextlib import closing
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import (
    Any,
    Callable,
    Dict,
    Iterable,
    Iterator,
    List,
    NamedTuple,
    Optional,
    Sequence,
    Set,
    Tuple,
    Union,
)
from urllib.parse import parse_qs, quote, unquote, urlencode, urlparse
from .combat_history import observed as _combat_observed, payload as _capture_payload

from .draw_quality import (
    deck_land_stats,
    draw_quality_metrics,
    hypergeom_tail_at_least,
    hypergeom_tail_at_most,
    is_land_row,
)
from .colors import (
    _MANA_PIP_RE,
    color_combo_label,
    colors_from_label,
    colors_in_name,
    deck_color_evidence,
    normalize_colors,
)
from .colors import score_deck_colors as _score_deck_colors
from . import (
    deck_names_file,
    deck_names_games,
    game_delete,
    game_derived,
    replay_bookmarks,
    review_store,
)
from .deck_names import deck_types as _deck_types
from .deck_names import deck_types_by_color
from .deck_names import group_of as _deck_group
from . import match_results as match_rules
from .deck_names import split_name as _split_deck_name
from .format_normalizer import (
    deck_pool,
    format_label,
    is_midweek_format,
    is_momir_format,
    is_welcome_deck_format,
    normalize_match_format,
)
from .settings import TRACKED_MODE_DEFAULTS, tracked_modes
from .paths import DATA_DIR


DEFAULT_DB_PATH = DATA_DIR / "mtga_tracker.sqlite3"
_CONSTRUCTED_RANK_ORDER = {
    "Bronze": 0,
    "Silver": 1,
    "Gold": 2,
    "Platinum": 3,
    "Diamond": 4,
    "Mythic": 5,
}


def _default_static_dir() -> Path:
    override = os.getenv("MTGA_TRACKER_UI_DIR")
    if override:
        return Path(override).expanduser()
    bundle_root = getattr(sys, "_MEIPASS", None)
    if bundle_root:
        return Path(bundle_root) / "ui" / "dist"
    return DATA_DIR.parent / "ui" / "dist"


DEFAULT_STATIC_DIR = _default_static_dir()


def _dict_rows(cursor: sqlite3.Cursor) -> List[Dict[str, Any]]:
    columns = [column[0] for column in cursor.description or []]
    return [dict(zip(columns, row)) for row in cursor.fetchall()]


#: Ids bound into one ``IN (...)`` list. SQLite refuses a statement with more
#: bound parameters than its compiled limit: 32,766 in the Windows build's
#: SQLite, 500,000 in the macOS one. A long history holds more games than
#: that, so a query that binds one id per game, deck or participant must go
#: through ``_in_chunks`` or it fails with "too many SQL variables" on Windows
#: while passing every test on a Mac.
_SQL_IN_CHUNK = 900


def _in_chunks(values: Iterable[Any]) -> Iterator[Tuple[str, List[Any]]]:
    """``(placeholders, ids)`` for each slice of an id list, for ``IN (...)``.

    Each id lands in exactly one slice, so a per-id ``GROUP BY`` or a per-id
    list built from the rows is the same as from one statement.
    """
    items = list(values)
    for start in range(0, len(items), _SQL_IN_CHUNK):
        chunk = items[start : start + _SQL_IN_CHUNK]
        yield ",".join("?" * len(chunk)), chunk


#: Opponents the Overview's People view holds, most faced first. The All
#: Opponents page lists everyone.
_TOP_OPPONENTS_LIMIT = 50


#: With at least this many games recorded, a page runs its independent
#: statements side by side (``_PageReads``). The whole history counts, not
#: the games in view: a filtered Overview still reads every deck's cards.
#: Below it the page is built exactly as it always was.
_SIDE_BY_SIDE_MIN_GAMES = 2000
#: Statements of one page running at once, the request's own thread included.
#: Four took the Overview at 38,000 games from 2.7 s to about 0.85 s; five
#: and six were no faster (the thread that takes rows into Python sets the
#: pace by then).
_SIDE_BY_SIDE_READS = 4
#: Page cache of each connection of a side-by-side page, in KiB. Every
#: statement reads the games in view again, and with SQLite's default 2 MB a
#: long history's statements push those pages out for each other.
_SIDE_BY_SIDE_CACHE_KIB = 32 * 1024


#: ``on`` is set on a thread whose page build nobody is waiting for (a rebuild
#: after a game, a page made ready at launch).
_unhurried = threading.local()


def _side_by_side_reads(games: int) -> int:
    """How many of a page's statements run at once in a history of ``games``
    games: one (in line, as written) for a normal history, for a machine
    with one or two cores, and for a build nobody is waiting for, which
    should not take four cores from a game that is being played."""
    if games < _SIDE_BY_SIDE_MIN_GAMES or getattr(_unhurried, "on", False):
        return 1
    return max(1, min(_SIDE_BY_SIDE_READS, (os.cpu_count() or 1) - 1))


class _Read:
    """One read handed to ``_PageReads``: ``result()`` is what it returned,
    or raises what it raised."""

    __slots__ = ("_reads", "_fn", "_args", "_done", "_value", "_error")

    def __init__(self, reads: "_PageReads", fn: Callable[..., Any], args: Tuple[Any, ...]) -> None:
        self._reads = reads
        self._fn = fn
        self._args = args
        self._done = threading.Event()
        self._value: Any = None
        self._error: Optional[BaseException] = None

    def _run(self, conn: sqlite3.Connection) -> None:
        try:
            self._value = self._fn(conn, *self._args)
        except BaseException as error:  # handed to whoever asks for the result
            self._error = error
        self._done.set()

    def _fail(self, error: BaseException) -> None:
        self._error = error
        self._done.set()

    def result(self) -> Any:
        # The asking thread works through the queue instead of only waiting.
        while not self._done.is_set():
            waiting = self._reads._take()
            if waiting is None:
                self._done.wait()
                break
            waiting._run(self._reads._conn)
        if self._error is not None:
            raise self._error
        return self._value


class _PageReads:
    """Runs the independent reads of one page, side by side on a long history.

    A page is dozens of statements that each read the games in view and do
    not depend on one another. SQLite runs a statement without holding the
    interpreter, so on several read-only connections they overlap: the same
    statements and the same rows, in a fraction of the time.

    ``call(fn, *args)`` runs ``fn(conn, *args)`` and ``rows`` / ``row`` run
    one statement; each returns a ``_Read`` at once. Until ``expect`` is told
    of a long history the work is done right there on the caller's
    connection, in the order it is written, and raises there. After it, a
    read is queued for the other threads, each with a connection of its own,
    and for the calling thread whenever it waits in ``result()``;
    ``first=True`` puts a read known to be long at the head of the queue.

    A function handed over runs on another thread and another connection:
    it must read only the database and the values passed to it, never state
    of the calling thread (``_games_filter`` reports "last N days" windows
    per thread, so build the filter before, not inside).
    """

    def __init__(self, db_uri: str, conn: sqlite3.Connection) -> None:
        self._uri = db_uri
        self._conn = conn
        self._queue: "collections.deque[_Read]" = collections.deque()
        self._wake = threading.Condition()
        self._closed = False
        self._worker_conns: List[sqlite3.Connection] = []
        self._threads: List[threading.Thread] = []

    def __enter__(self) -> "_PageReads":
        return self

    def expect(self, games: int) -> None:
        """Tell it how many games the history holds, before the first read:
        enough of them and the reads from here on run side by side."""
        if self._threads:
            return
        reads = _side_by_side_reads(games)
        if reads < 2:
            return
        self._conn.execute(f"PRAGMA cache_size = -{_SIDE_BY_SIDE_CACHE_KIB}")
        self._threads = [
            threading.Thread(target=self._work, name=f"dashboard-read-{number}", daemon=True)
            for number in range(reads - 1)
        ]
        for thread in self._threads:
            thread.start()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        with self._wake:
            self._closed = True
            abandoned = list(self._queue)
            self._queue.clear()
            if exc_type is not None:
                # The page failed: stop what the other threads are reading.
                for conn in self._worker_conns:
                    conn.interrupt()
            self._wake.notify_all()
        for read in abandoned:
            read._fail(RuntimeError("the page was finished before this read ran"))
        for thread in self._threads:
            thread.join()

    def call(self, fn: Callable[..., Any], *args: Any, first: bool = False) -> _Read:
        read = _Read(self, fn, args)
        if not self._threads:
            read._run(self._conn)
            if read._error is not None:
                raise read._error
            return read
        with self._wake:
            if first:
                self._queue.appendleft(read)
            else:
                self._queue.append(read)
            self._wake.notify()
        return read

    def rows(self, sql: str, params: Iterable[Any] = (), *, first: bool = False) -> _Read:
        """The statement's rows as dicts (``_dict_rows``)."""
        return self.call(_read_dict_rows, sql, tuple(params), first=first)

    def row(self, sql: str, params: Iterable[Any] = (), *, first: bool = False) -> _Read:
        """The statement's first row."""
        return self.call(_read_first_row, sql, tuple(params), first=first)

    def _take(self) -> Optional[_Read]:
        with self._wake:
            return self._queue.popleft() if self._queue else None

    def _work(self) -> None:
        conn: Optional[sqlite3.Connection] = None
        try:
            while True:
                with self._wake:
                    while not self._queue and not self._closed:
                        self._wake.wait()
                    if self._closed:
                        return
                    read = self._queue.popleft()
                if conn is None:
                    try:
                        conn = sqlite3.connect(self._uri, uri=True)
                        conn.execute("PRAGMA query_only = ON")
                        conn.execute(f"PRAGMA cache_size = -{_SIDE_BY_SIDE_CACHE_KIB}")
                    except BaseException as error:
                        if conn is not None:
                            conn.close()
                            conn = None
                        read._fail(error)
                        continue
                    with self._wake:
                        self._worker_conns.append(conn)
                read._run(conn)
        finally:
            if conn is not None:
                with self._wake:
                    if conn in self._worker_conns:
                        self._worker_conns.remove(conn)
                conn.close()


def _read_dict_rows(
    conn: sqlite3.Connection, sql: str, params: Tuple[Any, ...]
) -> List[Dict[str, Any]]:
    return _dict_rows(conn.execute(sql, params))


def _read_first_row(conn: sqlite3.Connection, sql: str, params: Tuple[Any, ...]) -> Any:
    return conn.execute(sql, params).fetchone()


def _deck_name_filters(
    deck_names: Optional[Iterable[Any]], *, missing_as_unknown: bool = False
) -> List[Tuple[str, List[Any]]]:
    """``(" AND p.deck_name IN (...)", names)`` per slice of deck names, to
    limit a per-deck query to the decks a page shows. ``None`` means every
    deck: one empty fragment. No names means no query at all.

    A deck's rows all match one slice, so per-deck grouping and ranking are
    the same as over every deck. ``missing_as_unknown`` also matches a NULL
    name for "(unknown)", the label such games are shown under.
    """
    if deck_names is None:
        return [("", [])]
    names = sorted({str(name) for name in deck_names if name is not None})
    filters: List[Tuple[str, List[Any]]] = []
    for placeholders, chunk in _in_chunks(names):
        clause = f"p.deck_name IN ({placeholders})"
        if missing_as_unknown and "(unknown)" in chunk:
            clause = f"({clause} OR p.deck_name IS NULL)"
        filters.append((f" AND {clause}", chunk))
    return filters


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            (table_name,),
        ).fetchone()
        is not None
    )


def _table_columns(conn: sqlite3.Connection, table_name: str) -> Set[str]:
    return {str(row[1]) for row in conn.execute(f"PRAGMA table_info({table_name})")}


def _visible_events_clause(conn: sqlite3.Connection, alias: str = "") -> str:
    """``AND visible = 1`` once the replay columns exist; empty on older DBs.

    Silent replay-only rows (``visible = 0``) never reach printed history:
    the Game Detail timeline, the life curve and the live feed.
    """
    prefix = f"{alias}." if alias else ""
    return f" AND {prefix}visible = 1" if "visible" in _table_columns(conn, "game_events") else ""


_REPLAY_UNAVAILABLE = {"state": "unavailable", "reason": "no events"}


def _replay_availability(
    conn: sqlite3.Connection, game_ids: Iterable[Any]
) -> Dict[str, Dict[str, Optional[str]]]:
    """``{game_id: {"state", "reason"}}`` for a whole result set.

    Set-based on purpose: one ``IN`` lookup per slice of ids against the covering
    ``idx_game_events_game_time`` index plus one for ``replay_version`` —
    never a correlated subquery per row (about 1 ms for 1,100 games).
    """
    ids = list(dict.fromkeys(str(game_id) for game_id in game_ids if game_id))
    with_events: Set[str] = set()
    recorded: Set[str] = set()
    has_version = "replay_version" in _table_columns(conn, "games")
    for marks, chunk in _in_chunks(ids):
        with_events.update(
            str(row[0])
            for row in conn.execute(
                f"SELECT DISTINCT game_id FROM game_events WHERE game_id IN ({marks})", chunk
            )
        )
        if has_version:
            recorded.update(
                str(row[0])
                for row in conn.execute(
                    f"SELECT id FROM games WHERE id IN ({marks}) AND replay_version IS NOT NULL",
                    chunk,
                )
            )
    result: Dict[str, Dict[str, Optional[str]]] = {}
    for game_id in ids:
        if game_id not in with_events:
            result[game_id] = dict(_REPLAY_UNAVAILABLE)
        elif game_id in recorded:
            result[game_id] = {"state": "recorded", "reason": None}
        else:
            result[game_id] = {"state": "reconstructed", "reason": None}
    return result


def _attach_replay_availability(
    conn: sqlite3.Connection, rows: List[Dict[str, Any]], key: str = "game_id"
) -> None:
    availability = _replay_availability(conn, (row.get(key) for row in rows))
    for row in rows:
        row["replay"] = availability.get(str(row.get(key)), dict(_REPLAY_UNAVAILABLE))


_TYPE_SUFFIX_RE = re.compile(r"\s*\([^()]*\)\s*$")
_BRACKET_CONTENT_RE = re.compile(r"\[([^\]\n]+)\]")


@functools.lru_cache(maxsize=65536)
def _clean_card_name(display_name: Optional[str]) -> Optional[str]:
    """Strip the trailing '(Type)' suffix tracker display names carry.
    Remembered: a deck page asks for the same few hundred names half a
    million times."""
    if not display_name:
        return display_name
    cleaned = _TYPE_SUFFIX_RE.sub("", display_name).strip()
    return cleaned or display_name


def _card_name_aliases(display_name: Optional[str]) -> Set[str]:
    """Return a card name plus either face name for split/double-faced cards."""
    clean_name = _clean_card_name(display_name)
    if not clean_name:
        return set()
    aliases = {clean_name}
    if " // " in clean_name:
        aliases.update(part.strip() for part in clean_name.split(" // ") if part.strip())
    return aliases


# _clean_card_name strips leading whitespace too. Include these prefixes in
# the index lookup so even padded names from old summaries can be linked.
_LEADING_SPACE = tuple(chr(i) for i in range(0x3001) if chr(i).isspace())


def _timeline_cards(
    conn: sqlite3.Connection, rows: List[Dict[str, Any]], cache_scope: Optional[str] = None
) -> Dict[str, Optional[str]]:
    """Resolve bracketed names, including cards known only from other games."""
    wanted = {
        name
        for row in rows
        for match in _BRACKET_CONTENT_RE.finditer(str(row.get("text") or ""))
        if (name := _clean_card_name(match.group(1)))
    }
    if not wanted:
        return {}
    if game_derived.index_exists(conn, "idx_card_summary_name_nocase"):
        # One covering index range per prefix, including "(Type)" variants.
        # Fetch the table row only for the first occurrence of each spelling.
        # A missing type may have been filled on a later copy: in that case
        # fall through to the original scan, preserving its exact tie break.
        first: Dict[str, Tuple[int, Optional[str]]] = {}
        for _, chunk in _in_chunks(sorted(wanted.union(_LEADING_SPACE))):
            values = ",".join(["(?)"] * len(chunk))
            for rid, raw, category in conn.execute(
                f"""
                WITH prefixes(name) AS (VALUES {values})
                SELECT rowid, display_name, type_category FROM game_card_summary
                WHERE rowid IN (
                    SELECT MIN(s.rowid) FROM prefixes p
                    CROSS JOIN game_card_summary s
                    WHERE s.display_name COLLATE NOCASE >= p.name
                      AND s.display_name COLLATE NOCASE < p.name || char(0x10ffff)
                    GROUP BY s.display_name
                )
                """,
                chunk,
            ):
                name = _clean_card_name(raw)
                if name and name in wanted and (name not in first or rid < first[name][0]):
                    first[name] = (rid, category)
        if all(category for _, category in first.values()):
            return {name: category for name, (_, category) in first.items()}

    from .live_api import _linkable_cards

    return _linkable_cards(conn, cache_scope)


def _timeline_fact_column(conn):
    return ", payload_json" if "payload_json" in _table_columns(conn, "game_events") else ""


def _timeline_row_segments(row, linkable):
    """A first sighting can link its own visible name before the game is saved."""
    from .combat_history import payload

    data = payload(row.pop("payload_json", None))
    name = data.get("name")
    text = str(row.get("text") or "")
    if isinstance(name, str) and name and not data.get("face_down"):
        return _timeline_text_segments(text, linkable, current=(name, data.get("type")))
    return _timeline_text_segments(text, linkable)


def _timeline_text_segments(
    text: str, linkable_cards: Set[str] | Dict[str, Optional[str]], *, current=None
) -> List[Dict[str, str]]:
    """Split timeline text into plain text and validated card-name segments."""
    # Both a set and a dict answer `in`; copying 20k names into a set for
    # every timeline row was most of the live feed's first-load cost.
    linkable_card_names = linkable_cards
    segments: List[Dict[str, str]] = []
    cursor = 0
    for match in _BRACKET_CONTENT_RE.finditer(text):
        bracket_content = match.group(1)
        card_name = _clean_card_name(bracket_content)
        observed = current and card_name == current[0]
        if not card_name or (not observed and card_name not in linkable_card_names):
            continue
        card_offset = bracket_content.find(card_name)
        if card_offset < 0:
            continue
        card_start = match.start(1) + card_offset
        if card_start > cursor:
            segments.append({"kind": "text", "text": text[cursor:card_start]})
        card_segment = {"kind": "card", "text": card_name, "card_name": card_name}
        if observed and current[1]:
            card_segment["card_type"] = str(current[1])
        elif isinstance(linkable_cards, dict) and linkable_cards.get(card_name):
            card_segment["card_type"] = str(linkable_cards[card_name])
        segments.append(card_segment)
        cursor = card_start + len(card_name)
    if cursor < len(text):
        segments.append({"kind": "text", "text": text[cursor:]})
    return segments or [{"kind": "text", "text": text}]


_EVENT_TIMESTAMP_RE = re.compile(r"\d+:\d{2}")


def _timeline_card_turns(
    timeline: List[Dict[str, Any]],
) -> Tuple[Dict[Tuple[str, str], List[int]], Dict[str, List[int]]]:
    """Extract per-card turn numbers from a game's timeline events.

    Returns (played_turns, opponent_seen_turns). played_turns maps
    (actor_role, clean card name) -> the turn of every cast/land event, one
    entry per cast so recasts list each turn. opponent_seen_turns maps clean
    card name -> every turn an opponent card surfaced in a cast, land play,
    zone change, or transform, for first-revealed-turn display. Only the
    event's primary card (the first bracketed name after the timestamp) is
    attributed, so removal targets aren't credited to the wrong side.
    """
    played: Dict[Tuple[str, str], List[int]] = {}
    opponent_seen: Dict[str, List[int]] = {}
    for event in timeline:
        turn = event.get("turn_number")
        role = event.get("actor_role")
        event_type = event.get("event_type")
        if turn is None or role not in ("player", "opponent"):
            continue
        if event_type not in ("cast", "land", "zone", "ability"):
            continue
        text = str(event.get("text") or "")
        name: Optional[str] = None
        for match in _BRACKET_CONTENT_RE.finditer(text):
            candidate = match.group(1).strip()
            if _EVENT_TIMESTAMP_RE.fullmatch(candidate):
                continue
            name = _clean_card_name(candidate)
            break
        if not name:
            continue
        turn_value = int(turn)
        if event_type in ("cast", "land"):
            played.setdefault((str(role), name), []).append(turn_value)
        if role == "opponent":
            opponent_seen.setdefault(name, []).append(turn_value)
    return played, opponent_seen


def _is_land_row(row: Dict[str, Any]) -> bool:
    return is_land_row(row)


def _draw_quality_metrics(
    opening_hand: List[Dict[str, Any]],
    drawn: List[Dict[str, Any]],
    recorded_draws: int,
    deck_size: int,
    deck_lands: Optional[int] = None,
) -> Dict[str, Any]:
    """Calculate the shared draw-quality and flood metrics for one game."""
    return draw_quality_metrics(
        opening_hand,
        drawn,
        recorded_draws,
        deck_size,
        deck_lands=deck_lands,
    )


def _game_draw_quality(
    conn: sqlite3.Connection,
    game_id: str,
    participant_id: Optional[str],
    deck_size: Optional[int],
) -> Dict[str, Any]:
    """Load one game's visible cards and calculate its shared flood metrics."""
    opening_hand = _dict_rows(
        conn.execute(
            """
            SELECT display_name, COALESCE(type_category, 'Other') AS type_category
            FROM game_opening_hand_cards
            WHERE game_id = ? AND participant_id = ?
            ORDER BY hand_position, copy_number
            """,
            (game_id, participant_id),
        )
    )
    drawn = _dict_rows(
        conn.execute(
            """
            SELECT display_name, COALESCE(type_category, 'Other') AS type_category,
                   draw_position, source
            FROM game_drawn_cards
            WHERE game_id = ? AND participant_id = ?
            ORDER BY draw_position
            """,
            (game_id, participant_id),
        )
    )
    stats_drawn_row = conn.execute(
        """
        SELECT cards_drawn
        FROM game_participant_stats
        WHERE game_id = ? AND participant_id = ?
        """,
        (game_id, participant_id),
    ).fetchone()
    recorded_draws = int(stats_drawn_row[0] or 0) if stats_drawn_row else 0
    decklist = deck_land_stats(conn, game_id, participant_id)
    land_rate_source: Optional[str] = None
    if decklist is None:
        # No decklist was captured for this game: borrow the nearest submitted
        # decklist for the same deck so Expected Lands reflects the real deck
        # instead of the generic 40% heuristic.
        decklist = _nearest_deck_land_stats(conn, participant_id)
        if decklist is not None:
            land_rate_source = "deck_history"
    deck_lands = None
    if decklist is not None:
        deck_size, deck_lands = decklist
    quality = _draw_quality_metrics(
        opening_hand,
        drawn,
        recorded_draws,
        int(deck_size or 60),
        deck_lands,
    )
    if land_rate_source is not None:
        quality["land_rate_source"] = land_rate_source
    return quality


def _nearest_deck_land_stats(
    conn: sqlite3.Connection, participant_id: Optional[str]
) -> Optional[tuple[int, int]]:
    """(deck_size, lands) from the closest game that submitted a decklist for
    the same deck: the latest one played at or before this game, else the
    earliest one after it."""
    if not participant_id:
        return None
    row = conn.execute(
        """
        SELECT p.deck_name, COALESCE(g.started_at, g.ended_at)
        FROM participants p
        JOIN games g ON g.id = p.game_id
        WHERE p.id = ?
        """,
        (participant_id,),
    ).fetchone()
    if row is None or not row[0]:
        return None
    deck_name, played_at = row
    played_at = played_at or ""
    match = conn.execute(
        """
        SELECT p.game_id, p.id
        FROM participants p
        JOIN games g ON g.id = p.game_id
        WHERE p.role = 'player' AND p.deck_name = ? AND p.id != ?
          AND EXISTS (
              SELECT 1 FROM game_deck_cards d
              WHERE d.game_id = p.game_id AND d.participant_id = p.id
                AND d.deck_zone = 'deck'
          )
        ORDER BY
            CASE WHEN COALESCE(g.started_at, g.ended_at, '') <= ? THEN 0 ELSE 1 END,
            CASE WHEN COALESCE(g.started_at, g.ended_at, '') <= ?
                 THEN COALESCE(g.started_at, g.ended_at, '') END DESC,
            COALESCE(g.started_at, g.ended_at, '') ASC
        LIMIT 1
        """,
        (deck_name, participant_id, played_at, played_at),
    ).fetchone()
    if match is None:
        return None
    return deck_land_stats(conn, str(match[0]), str(match[1]))


def _draw_quality_batch(
    conn: sqlite3.Connection,
    participants: List[Tuple[str, Optional[int]]],
) -> Dict[str, Dict[str, Any]]:
    """participant_id -> draw-quality metrics for many games at once.

    A finished game's metrics are read from ``game_derived`` when it has a
    current row with its own land rate; every other game (one recorded since
    the last background pass, or one that borrows another game's decklist)
    is computed by ``_compute_draw_quality_batch``. Both give the same dict.
    """
    ids = [pid for pid, _ in participants if pid]
    if not ids:
        return {}
    stored = game_derived.load_by_participant(conn, ids, draw_quality=True)
    found = {pid: row.draw_quality for pid, row in stored.items() if row.draw_quality is not None}
    if len(found) < len(ids):
        found.update(
            _compute_draw_quality_batch(
                conn, [(pid, size) for pid, size in participants if pid and pid not in found]
            )
        )
    return {pid: found[pid] for pid in ids if pid in found}


def _draw_summary_batch(
    conn: sqlite3.Connection,
    participants: List[Tuple[str, Optional[int]]],
) -> Tuple[Dict[str, game_derived.DrawSummary], Dict[str, Dict[str, Any]]]:
    """participant_id -> the draw-quality numbers a list of games shows
    (cards and lands seen, flood / screw / land streak), for many games.

    The same answers as ``_draw_quality_batch`` gives, without decoding a
    stored game's whole dict to read them. Also returns the full dicts of the
    games that had to be computed, keyed the same way.
    """
    ids = [pid for pid, _ in participants if pid]
    if not ids:
        return {}, {}
    summaries = game_derived.load_draw_summaries(conn, ids)
    computed: Dict[str, Dict[str, Any]] = {}
    if len(summaries) < len(ids):
        computed = _compute_draw_quality_batch(
            conn, [(pid, size) for pid, size in participants if pid and pid not in summaries]
        )
        for pid, quality in computed.items():
            summaries[pid] = game_derived.draw_summary(quality)
    return summaries, computed


#: A player's opening hand as the Overview counts it. Both statements name the
#: player's participant ``p``; ``game_derived`` stores what they return.
_OPENING_CARDS_SQL = (
    "(SELECT COUNT(*) FROM game_opening_hand_cards oh WHERE oh.participant_id = p.id)"
)
_OPENING_LANDS_SQL = """(
    SELECT COUNT(*) FROM game_opening_hand_cards oh
    WHERE oh.participant_id = p.id
      AND (oh.type_category = 'Land' OR oh.display_name LIKE '%(Land)')
)"""


def _derived_join(conn: sqlite3.Connection) -> str:
    """``LEFT JOIN`` of each player's current stored row as ``gd`` for a
    statement that names the player's participant ``p``; empty when this
    database has no stored summaries to join (see ``_stored_or``)."""
    if not game_derived.columns_ready(conn):
        return ""
    return (
        f"LEFT JOIN {game_derived.TABLE} gd ON gd.participant_id = p.id "
        f"AND gd.rules_version = {int(game_derived.RULES_VERSION)}"
    )


def _stored_or(join: str, column: str, live_sql: str) -> str:
    """The stored column where the game has a current row, else the live
    expression: one statement gives the same number either way."""
    return f"COALESCE(gd.{column}, {live_sql})" if join else live_sql


def _compute_opening_lands(
    conn: sqlite3.Connection, participant_ids: Iterable[Any]
) -> Dict[str, Tuple[int, int]]:
    """participant_id -> (cards, lands) in the opening hand, computed."""
    result: Dict[str, Tuple[int, int]] = {}
    for placeholders, chunk in _in_chunks(participant_ids):
        for pid, cards, lands in conn.execute(
            f"SELECT p.id, {_OPENING_CARDS_SQL}, {_OPENING_LANDS_SQL} "
            f"FROM participants p WHERE p.id IN ({placeholders})",
            chunk,
        ):
            result[str(pid)] = (int(cards or 0), int(lands or 0))
    return result


def _compute_land_draw_turns(
    conn: sqlite3.Connection, participant_ids: Iterable[Any]
) -> Dict[str, List[Optional[int]]]:
    """participant_id -> the turn of each land the player visibly drew (None
    for a draw whose turn was not captured), computed. A player who drew no
    land is absent."""
    turns: Dict[str, List[Optional[int]]] = {}
    for placeholders, chunk in _in_chunks(participant_ids):
        for pid, turn in conn.execute(
            f"""
            SELECT participant_id, turn_number
            FROM game_drawn_cards
            WHERE participant_id IN ({placeholders})
              AND (type_category = 'Land' OR display_name LIKE '%(Land)')
            """,
            chunk,
        ):
            turns.setdefault(str(pid), []).append(turn)
    return turns


def _compute_draw_quality_batch(
    conn: sqlite3.Connection,
    participants: List[Tuple[str, Optional[int]]],
) -> Dict[str, Dict[str, Any]]:
    """participant_id -> draw-quality metrics for many games at once, computed.

    Same rules as _game_draw_quality (this game's decklist, else the nearest
    same-deck decklist, else the size heuristic) but in a handful of set
    queries instead of three per game — the difference between the overview
    loading in a blink and in a second once the history reaches ~1000 games.
    """
    if not participants:
        return {}
    ids = [pid for pid, _ in participants if pid]
    fallback_size = {pid: size for pid, size in participants if pid}
    if not ids:
        return {}
    opener: Dict[str, List[Dict[str, Any]]] = {}
    drawn: Dict[str, List[Dict[str, Any]]] = {}
    recorded: Dict[str, int] = {}
    decklists: Dict[str, Tuple[int, int]] = {}
    # One slice of games at a time: a whole history is more ids than SQLite
    # binds in one statement (see _in_chunks). A game's rows all arrive in
    # its own slice, so each per-game list keeps the statement's order.
    for placeholders, chunk in _in_chunks(ids):
        for record in _dict_rows(
            conn.execute(
                f"""
                SELECT participant_id, display_name,
                       COALESCE(type_category, 'Other') AS type_category
                FROM game_opening_hand_cards
                WHERE participant_id IN ({placeholders})
                ORDER BY hand_position, copy_number
                """,
                chunk,
            )
        ):
            opener.setdefault(record["participant_id"], []).append(record)
        for record in _dict_rows(
            conn.execute(
                f"""
                SELECT participant_id, display_name,
                       COALESCE(type_category, 'Other') AS type_category,
                       draw_position, source
                FROM game_drawn_cards
                WHERE participant_id IN ({placeholders})
                ORDER BY draw_position
                """,
                chunk,
            )
        ):
            drawn.setdefault(record["participant_id"], []).append(record)
        for pid, cards_drawn in conn.execute(
            f"SELECT participant_id, cards_drawn FROM game_participant_stats "
            f"WHERE participant_id IN ({placeholders})",
            chunk,
        ):
            recorded[pid] = int(cards_drawn or 0)
        for pid, size, lands in conn.execute(
            f"""
            SELECT participant_id, SUM(quantity),
                   SUM(CASE WHEN type_category = 'Land' THEN quantity ELSE 0 END)
            FROM game_deck_cards
            WHERE deck_zone = 'deck' AND participant_id IN ({placeholders})
            GROUP BY participant_id
            """,
            chunk,
        ):
            if int(size or 0) > 0:
                decklists[pid] = (int(size), int(lands or 0))

    # Nearest same-deck decklist for games that submitted none.
    missing = [pid for pid in ids if pid not in decklists]
    borrowed: Dict[str, Tuple[int, int]] = {}
    if missing:
        deck_of: Dict[str, Tuple[str, str]] = {}
        for placeholders, chunk in _in_chunks(missing):
            for pid, deck_name, played_at in conn.execute(
                f"""
                SELECT p.id, p.deck_name, COALESCE(g.started_at, g.ended_at, '')
                FROM participants p
                JOIN games g ON g.id = p.game_id
                WHERE p.id IN ({placeholders})
                """,
                chunk,
            ):
                if deck_name:
                    deck_of[pid] = (str(deck_name), str(played_at or ""))
        deck_names = sorted({name for name, _ in deck_of.values()})
        history: Dict[str, List[Tuple[str, str]]] = {}
        if deck_names:
            for placeholders, chunk in _in_chunks(deck_names):
                for pid, deck_name, played_at in conn.execute(
                    f"""
                    SELECT p.id, p.deck_name, COALESCE(g.started_at, g.ended_at, '')
                    FROM participants p
                    JOIN games g ON g.id = p.game_id
                    WHERE p.role = 'player'
                      AND p.deck_name IN ({placeholders})
                      AND EXISTS (
                          SELECT 1 FROM game_deck_cards d
                          WHERE d.participant_id = p.id AND d.deck_zone = 'deck'
                      )
                    """,
                    chunk,
                ):
                    history.setdefault(str(deck_name), []).append((str(played_at or ""), pid))
            history_ids = [pid for entries in history.values() for _, pid in entries]
            history_stats: Dict[str, Tuple[int, int]] = {}
            for placeholders, chunk in _in_chunks(history_ids):
                for pid, size, lands in conn.execute(
                    f"""
                    SELECT participant_id, SUM(quantity),
                           SUM(CASE WHEN type_category = 'Land' THEN quantity ELSE 0 END)
                    FROM game_deck_cards
                    WHERE deck_zone = 'deck'
                      AND participant_id IN ({placeholders})
                    GROUP BY participant_id
                    """,
                    chunk,
                ):
                    if int(size or 0) > 0:
                        history_stats[pid] = (int(size), int(lands or 0))
            # Sort each deck once. Scanning its entire history for every
            # missing list made a frequently played deck quadratic. Only
            # positive-size lists qualify, so a missing pid cannot pick itself.
            times: Dict[str, List[str]] = {}
            for name, entries in history.items():
                entries = sorted(entry for entry in entries if entry[1] in history_stats)
                history[name] = entries
                times[name] = [at for at, _ in entries]
            for pid, (deck_name, played_at) in deck_of.items():
                if times.get(deck_name):
                    # Last at or before, otherwise first after. Sorting tuples
                    # preserves the participant-id tie break in both directions.
                    index = max(0, bisect_right(times[deck_name], played_at) - 1)
                    borrowed[pid] = history_stats[history[deck_name][index][1]]

    result: Dict[str, Dict[str, Any]] = {}
    for pid in ids:
        source: Optional[str] = None
        decklist = decklists.get(pid)
        if decklist is None:
            decklist = borrowed.get(pid)
            if decklist is not None:
                source = "deck_history"
        deck_size = fallback_size.get(pid)
        deck_lands = None
        if decklist is not None:
            deck_size, deck_lands = decklist
        quality = draw_quality_metrics(
            opener.get(pid, []),
            drawn.get(pid, []),
            recorded.get(pid, 0),
            int(deck_size or 60),
            deck_lands=deck_lands,
        )
        if source is not None:
            quality["land_rate_source"] = source
        result[pid] = quality
    return result


def _opponent_letters(
    conn: sqlite3.Connection, game_ids: Iterable[Any]
) -> Dict[str, Tuple[str, str]]:
    """game_id -> (revealed-card colour letters, commander colour letters) of
    the opponent, for ``_display_opponent_colors``: read from ``game_derived``
    where a game has a current row, computed otherwise. A game with neither
    may be absent."""
    ids = list(dict.fromkeys(str(value) for value in game_ids if value))
    if not ids:
        return {}
    stored = game_derived.load_by_game(conn, ids)
    result = {game_id: (row.opp_revealed, row.opp_commander) for game_id, row in stored.items()}
    missing = [game_id for game_id in ids if game_id not in stored]
    if missing:
        result.update(_compute_opponent_letters(conn, missing))
    return result


def _compute_opponent_letters(
    conn: sqlite3.Connection, game_ids: Iterable[Any]
) -> Dict[str, Tuple[str, str]]:
    """Opponent colour letters per game from the cards the opponent revealed
    and, for Brawl, their recorded commanders. One grouped pass per slice of
    games (a correlated subquery per row costs far more over a history)."""
    revealed: Dict[str, List[str]] = collections.defaultdict(list)
    commander: Dict[str, str] = {}
    try:
        cost = "c.mana_cost" if "mana_cost" in _table_columns(conn, "cards") else "NULL"
        for placeholders, chunk in _in_chunks(game_ids):
            for game_id, identity, mana_cost in conn.execute(
                f"""
                SELECT s.game_id, c.color_identity, {cost}
                FROM game_card_summary s
                JOIN participants po ON po.id = s.participant_id AND po.role = 'opponent'
                JOIN cards c ON c.id = s.card_id
                WHERE s.game_id IN ({placeholders})
                """,
                chunk,
            ):
                evidence = deck_color_evidence(identity, mana_cost)
                if evidence is not None:
                    revealed[str(game_id)].append(evidence + "C")
            for game_id, letters in conn.execute(
                f"""
                SELECT po.game_id,
                       GROUP_CONCAT(CASE WHEN c.color_identity IS NOT NULL THEN c.color_identity || 'C' END, '')
                FROM participant_commanders pc
                JOIN participants po ON po.id = pc.participant_id AND po.role = 'opponent'
                JOIN cards c ON c.name = pc.card_name
                WHERE po.game_id IN ({placeholders})
                GROUP BY po.game_id
                """,
                chunk,
            ):
                commander[str(game_id)] = str(letters or "")
    except sqlite3.OperationalError:
        return {}
    return {
        game_id: ("".join(revealed.get(game_id, ())), commander.get(game_id, ""))
        for game_id in set(revealed) | set(commander)
    }


def _display_opponent_colors(
    raw_format: Optional[str], revealed_letters: Optional[str], commander_letters: Optional[str]
) -> str:
    """Brawl's known commander identity is more complete than revealed cards."""
    if normalize_match_format(raw_format).is_brawl and commander_letters:
        return normalize_colors(commander_letters)
    return normalize_colors(revealed_letters)


def _opponent_color_letters(
    conn: sqlite3.Connection, game_id: str, participant_id: str, raw_format: Optional[str] = None
) -> str:
    """Opponent colors for one game, using Brawl commander identity when known."""
    try:
        commander_letters = None
        if normalize_match_format(raw_format).is_brawl:
            commander_letters = conn.execute(
                """
                SELECT GROUP_CONCAT(CASE WHEN c.color_identity IS NOT NULL
                                         THEN c.color_identity || 'C' END, '')
                FROM participant_commanders pc
                JOIN cards c ON c.name = pc.card_name
                WHERE pc.participant_id = ?
                """,
                (participant_id,),
            ).fetchone()[0]
        cost = "c.mana_cost" if "mana_cost" in _table_columns(conn, "cards") else "NULL"
        rows = conn.execute(
            f"""
            SELECT c.color_identity, {cost}
            FROM game_card_summary s
            JOIN cards c ON c.id = s.card_id
            WHERE s.game_id = ? AND s.participant_id = ?
              AND c.color_identity IS NOT NULL
            """,
            (game_id, participant_id),
        ).fetchall()
    except sqlite3.OperationalError:
        return ""
    revealed_letters = "".join(
        letters + "C"
        for identity, cost in rows
        if (letters := deck_color_evidence(identity, cost)) is not None
    )
    return _display_opponent_colors(raw_format, revealed_letters, commander_letters)


def _dominant_player_name(conn: sqlite3.Connection) -> Optional[str]:
    """The player name seen in the most games (newest wins ties).

    Multiple Arena accounts can share one computer; the dashboard greets
    whichever name owns the bulk of the tracked history.
    """
    try:
        row = conn.execute(
            """
            SELECT p.display_name
            FROM participants p
            JOIN games g ON g.id = p.game_id
            WHERE p.role = 'player' AND COALESCE(p.display_name, '') != ''
            GROUP BY p.display_name
            ORDER BY COUNT(*) DESC, MAX(g.started_at) DESC
            LIMIT 1
            """
        ).fetchone()
    except sqlite3.OperationalError:
        return None
    if not row or not row[0]:
        return None
    # Arena names can carry a "#12345" discriminator; the greeting doesn't need it.
    return str(row[0]).split("#", 1)[0].strip() or None


def _split_name_variants(conn: sqlite3.Connection, clean_name: str) -> List[str]:
    """All base names that refer to the same physical card as clean_name.

    Split/room/adventure cards resolve each half as its own game object, so
    stats can exist under "Unholy Annex", "Ritual Chamber", and the full
    "Unholy Annex // Ritual Chamber". Given any one of those, return them all.
    """
    variants = {clean_name}
    full_base: Optional[str] = None
    if " // " in clean_name:
        full_base = clean_name
    else:
        for (name,) in conn.execute("SELECT name FROM cards WHERE name LIKE '% // %'"):
            base = _clean_card_name(name) or str(name)
            halves = [half.strip() for half in base.split(" // ")]
            if clean_name in halves:
                full_base = base
                break
    if full_base:
        variants.add(full_base)
        variants.update(half.strip() for half in full_base.split(" // ") if half.strip())
    return sorted(variants)


def _card_name_clause(alias: str, variants: List[str]) -> str:
    """SQL fragment matching a display-name column against every variant:
    the exact name, or the name followed by a "(Type)" suffix.

    Both halves are written so the ``display_name COLLATE NOCASE`` indexes
    (``CARD_NAME_INDEXES``) can serve them: LIKE is case-insensitive, and the
    exact half asks the index for the name in any case and then keeps only the
    exact spelling. Without the indexes the same rows come from a scan."""
    column = f"{alias}.display_name" if alias else "display_name"
    one = f"({column} = ? COLLATE NOCASE AND {column} = ?) OR {column} LIKE ?"
    return "(" + " OR ".join([one] * len(variants)) + ")"


def _card_name_params(variants: List[str]) -> Tuple[str, ...]:
    return tuple(param for variant in variants for param in (variant, variant, f"{variant} (%"))


def _card_image_url(arena_id: Optional[int], card_name: Optional[str]) -> Optional[str]:
    """Best-effort Scryfall art-crop URL for a card; None when unresolvable."""
    if arena_id:
        return f"https://api.scryfall.com/cards/arena/{arena_id}?format=image&version=art_crop"
    if card_name:
        front_face = card_name.split(" // ")[0].strip()
        if front_face:
            return f"https://api.scryfall.com/cards/named?fuzzy={quote(front_face)}&format=image&version=art_crop"
    return None


def _opening_hand_images(
    conn: sqlite3.Connection, game_id: str, participant_id: Any
) -> Dict[str, str]:
    """The kept hand's card pictures, by the hand's display name.

    Local cards.scryfall.io urls from the id cache (``card_art.card_images``):
    no request is made, and a card the cache does not know is left out, so the
    page looks that one up itself. Best effort: any failure is no pictures.
    """
    try:
        rows = conn.execute(
            """
            SELECT h.display_name, c.arena_id
            FROM game_opening_hand_cards h
            LEFT JOIN cards c ON c.id = h.card_id
            WHERE h.game_id = ? AND h.participant_id = ?
            ORDER BY h.hand_position
            """,
            (game_id, participant_id),
        ).fetchall()
    except Exception:  # noqa: BLE001 - pictures never cost the game page
        return {}
    return _local_card_images(rows)


def _local_card_images(rows: Iterable[Tuple[Any, Any]]) -> Dict[str, str]:
    """Local cards.scryfall.io picture urls by display name, from
    ``(display_name, arena_id)`` pairs: the id cache only, no request. A card
    the cache does not know is left out; any failure is no pictures."""
    images: Dict[str, str] = {}
    try:
        from . import card_art

        for name, arena_id in rows:
            if not name or name in images:
                continue
            url = card_art.card_images(
                int(arena_id) if isinstance(arena_id, int) else None,
                _clean_card_name(str(name).strip()),
            ).get("image_url")
            if url:
                images[name] = url
    except Exception:  # noqa: BLE001 - pictures never cost the game page
        return {}
    return images


_DECK_ZONE_ORDER = {"commander": 0, "deck": 1, "sideboard": 2}


def _commander_card(conn: sqlite3.Connection, name: Any) -> Optional[Dict[str, Any]]:
    """A Brawl commander as a deck card (``deck_zone`` "commander"): Arena's
    submitted main deck leaves it out. Its type is the card table's primary
    type, a creature when that is not known (a commander is a legendary
    creature or a planeswalker). Carries ``arena_id`` (None when not known);
    None for an empty name."""
    clean = _clean_card_name(str(name or "").strip())
    if not clean:
        return None
    card_row = conn.execute(
        "SELECT primary_type, arena_id FROM cards WHERE name = ?", (clean,)
    ).fetchone()
    primary = str(card_row[0] or "") if card_row else ""
    return {
        "display_name": clean,
        "quantity": 1,
        "type_category": primary if primary and primary != "Other" else "Creature",
        "deck_zone": "commander",
        "arena_id": card_row[1] if card_row else None,
    }


def _place_other_types(cards: Iterable[Dict[str, Any]], arena_ids: Dict[str, Any]) -> None:
    """Give the cards a deck list stored as "Other" a type heading of their own.

    The tracker stores a type only for a card with one card type, so an artifact
    creature, an enchantment creature and a Kindred Artifact are all "Other" in
    ``game_deck_cards``. Arena's local card DB places them the way Deck Manager's
    lists do (``deck_manager_api.list_types``: an artifact creature with the
    creatures, a Kindred Artifact with the artifacts), by Arena id and then by
    name. A card it does not know stays "Other"; without Arena's DB nothing changes.
    """
    untyped = [card for card in cards if card.get("type_category") in (None, "", "Other")]
    if not untyped:
        return
    from . import deck_manager_api

    by_id, by_name = deck_manager_api.list_types()
    if not by_id and not by_name:
        return
    for card in untyped:
        name = str(card.get("display_name") or "")
        try:
            kind = by_id.get(int(arena_ids.get(name) or 0))
        except (TypeError, ValueError):
            kind = None
        kind = kind or by_name.get(name) or by_name.get(deck_manager_api._front_face(name))
        if kind:
            card["type_category"] = kind


def _game_deck_cards(
    conn: sqlite3.Connection, game_id: str, participant_id: Any, commanders: List[str]
) -> Tuple[List[Dict[str, Any]], Dict[str, str]]:
    """The player's deck for one game, as Your Deck on the game page shows it.

    The submitted main deck and sideboard (``game_deck_cards``), a card's
    "(Type)" names and printings merged, plus the Brawl commanders (not in
    Arena's submitted main deck) as ``deck_zone`` "commander". Ordered by zone,
    then name. Empty when the game saved no decklist. Also the local pictures
    of those cards by name (``_local_card_images``).
    """
    if not participant_id:
        return [], {}
    try:
        rows = conn.execute(
            """
            SELECT d.display_name, d.type_category, d.deck_zone, d.quantity, d.arena_id
            FROM game_deck_cards d
            WHERE d.game_id = ? AND d.participant_id = ?
              AND d.deck_zone IN ('deck', 'sideboard')
            ORDER BY d.deck_zone, d.display_name, d.arena_id
            """,
            (game_id, participant_id),
        ).fetchall()
    except sqlite3.OperationalError:
        return [], {}
    if not rows:
        return [], {}
    cards: Dict[Tuple[str, str], Dict[str, Any]] = {}
    arena_ids: Dict[str, Any] = {}
    for name, type_category, zone, quantity, arena_id in rows:
        clean = _clean_card_name(str(name or "").strip())
        if not clean:
            continue
        key = (str(zone), clean)
        entry = cards.get(key)
        if entry is None:
            entry = cards[key] = {
                "display_name": clean,
                "quantity": 0,
                "type_category": str(type_category or "Other"),
                "deck_zone": str(zone),
            }
        elif entry["type_category"] == "Other" and type_category:
            entry["type_category"] = str(type_category)
        entry["quantity"] += int(quantity or 0)
        arena_ids.setdefault(clean, arena_id)
    for name in commanders:
        commander = _commander_card(conn, name)
        if commander is None or ("commander", commander["display_name"]) in cards:
            continue
        clean = commander["display_name"]
        cards[("commander", clean)] = commander
        arena_ids.setdefault(clean, commander.pop("arena_id"))
    _place_other_types(cards.values(), arena_ids)
    ordered = sorted(
        (entry for entry in cards.values() if entry["quantity"] > 0),
        key=lambda entry: (
            _DECK_ZONE_ORDER.get(entry["deck_zone"], 3),
            entry["display_name"].casefold(),
            entry["display_name"],
        ),
    )
    images = _local_card_images(
        (entry["display_name"], arena_ids.get(entry["display_name"])) for entry in ordered
    )
    return ordered, images


def _is_registered_list_game(game_number: Any) -> bool:
    """Whether a game's submitted main deck is the deck's registered list.

    Game 2 or 3 of a match (``games.game_number`` above 1) is a post-board
    game: its main deck holds that match's sideboard swaps, which are not
    changes to the deck. Game 1, a game with no number and Bo1 games submit
    the registered list. ``_REGISTERED_LIST_SQL`` is the same rule in SQL.
    """
    if game_number is None:
        return True
    try:
        return int(game_number) <= 1
    except (TypeError, ValueError):
        return True


#: ``_is_registered_list_game`` for a statement that names the game ``g``.
_REGISTERED_LIST_SQL = "COALESCE(g.game_number, 1) <= 1"


def _deck_decklist_analysis(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """Decklist-derived analytics for one deck's filtered games.

    Returns (composition_rows, version_rows, sideboard_summary):
    - composition: per card actually submitted in maindecks — copies, games in
      deck, seen/drawn counts, hypergeometric expected draws, and win rates
      when seen vs not seen (the dead-weight report). ``copies`` is the
      quantity in the newest registered list; a card that was only ever
      boarded in after game 1 carries ``post_board_only``.
    - versions: distinct registered lists over time with W/L and the diff
      against the previous version. A post-board game counts under the
      version of its match's game 1 (else the newest version so far).
    - sideboard: Bo3 game-1 vs post-board record plus most-boarded cards.

    With no registered list in view, every submitted list stands in for one.
    """
    games = _dict_rows(
        conn.execute(
            f"""
            SELECT
              g.id AS game_id,
              COALESCE(g.started_at, g.ended_at) AS started_at,
              g.game_number,
              g.match_id,
              g.outcome,
              p.id AS participant_id
            FROM games g
            JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            WHERE {where}
            ORDER BY COALESCE(g.started_at, g.ended_at), g.id
            """,
            params,
        )
    )
    if not games:
        return [], [], None
    participant_ids = {row["participant_id"] for row in games}
    game_by_participant = {row["participant_id"]: row for row in games}

    deck_rows_by_game: Dict[str, List[Dict[str, Any]]] = {}
    sideboard_by_game: Dict[str, Dict[str, int]] = {}
    # Sorted slices: SQLite walks an IN list in ascending order, so the rows
    # come back in the order one statement over every id would give.
    id_slices = list(_in_chunks(sorted(participant_ids)))
    for placeholders, chunk in id_slices:
        for row in _dict_rows(
            conn.execute(
                f"""
                SELECT participant_id, display_name, type_category, deck_zone, quantity
                FROM game_deck_cards
                WHERE participant_id IN ({placeholders})
                """,
                chunk,
            )
        ):
            game = game_by_participant.get(row["participant_id"])
            if game is None:
                continue
            game_id = game["game_id"]
            if row["deck_zone"] == "deck":
                deck_rows_by_game.setdefault(game_id, []).append(row)
            else:
                sideboard_by_game.setdefault(game_id, {})[_clean_card_name(row["display_name"])] = (
                    int(row["quantity"] or 0)
                )

    seen_by_game: Dict[str, Dict[str, int]] = {}
    seen_totals_by_game: Dict[str, int] = {}
    for table in ("game_opening_hand_cards", "game_drawn_cards"):
        for placeholders, chunk in id_slices:
            for row in _dict_rows(
                conn.execute(
                    f"""
                    SELECT participant_id, display_name, COUNT(*) AS copies
                    FROM {table}
                    WHERE participant_id IN ({placeholders})
                    GROUP BY participant_id, display_name
                    """,
                    chunk,
                )
            ):
                game = game_by_participant.get(row["participant_id"])
                if game is None:
                    continue
                game_id = game["game_id"]
                clean = _clean_card_name(row["display_name"])
                bucket = seen_by_game.setdefault(game_id, {})
                bucket[clean] = bucket.get(clean, 0) + int(row["copies"] or 0)
                seen_totals_by_game[game_id] = seen_totals_by_game.get(game_id, 0) + int(
                    row["copies"] or 0
                )

    # --- Composition / dead-weight rows ---
    composition: Dict[str, Dict[str, Any]] = {}
    listed_games = [game for game in games if deck_rows_by_game.get(game["game_id"])]
    registered_ids = {
        game["game_id"]
        for game in listed_games
        if _is_registered_list_game(game.get("game_number"))
    }
    if not registered_ids:
        # Only post-board lists in view: they stand in for the deck's list.
        registered_ids = {game["game_id"] for game in listed_games}
    latest_game_with_deck = None
    for game in listed_games:
        if game["game_id"] in registered_ids:
            latest_game_with_deck = game["game_id"]
    in_registered_list: Set[str] = set()
    for game in games:
        game_id = game["game_id"]
        deck_cards = deck_rows_by_game.get(game_id)
        if not deck_cards:
            continue
        deck_size = sum(int(row["quantity"] or 0) for row in deck_cards)
        seen_cards = seen_by_game.get(game_id, {})
        seen_total = seen_totals_by_game.get(game_id, 0)
        outcome = game.get("outcome")
        for row in deck_cards:
            clean = _clean_card_name(row["display_name"])
            entry = composition.setdefault(
                clean,
                {
                    "display_name": clean,
                    "type_category": str(row.get("type_category") or "Other"),
                    "copies": 0,
                    "games_in_deck": 0,
                    "games_seen": 0,
                    "games_seen_multiple": 0,
                    "times_seen": 0,
                    "expected_seen": 0.0,
                    "wins_when_seen": 0,
                    "losses_when_seen": 0,
                    "wins_when_not_seen": 0,
                    "losses_when_not_seen": 0,
                },
            )
            quantity = int(row["quantity"] or 0)
            entry["games_in_deck"] += 1
            if game_id in registered_ids:
                in_registered_list.add(clean)
            if game_id == latest_game_with_deck:
                entry["copies"] = quantity
            copies_seen = seen_cards.get(clean, 0)
            if deck_size:
                entry["expected_seen"] += seen_total * quantity / deck_size
            if copies_seen:
                entry["games_seen"] += 1
                entry["times_seen"] += copies_seen
                if copies_seen >= 2:
                    entry["games_seen_multiple"] += 1
                if outcome == "win":
                    entry["wins_when_seen"] += 1
                elif outcome == "loss":
                    entry["losses_when_seen"] += 1
            else:
                if outcome == "win":
                    entry["wins_when_not_seen"] += 1
                elif outcome == "loss":
                    entry["losses_when_not_seen"] += 1

    composition_rows: List[Dict[str, Any]] = []
    for entry in composition.values():
        if not entry["copies"]:
            # Card only in older versions; report the most common quantity seen.
            entry["copies"] = 0
        if entry["display_name"] not in in_registered_list:
            # Boarded in after game 1 only: a sideboard card, never cut from
            # the deck. Set only when true, so other rows keep their shape.
            entry["post_board_only"] = True
        decided_seen = entry["wins_when_seen"] + entry["losses_when_seen"]
        decided_not = entry["wins_when_not_seen"] + entry["losses_when_not_seen"]
        entry["seen_pct"] = (
            round(100.0 * entry["games_seen"] / entry["games_in_deck"], 1)
            if entry["games_in_deck"]
            else None
        )
        entry["multiple_pct"] = (
            round(100.0 * entry["games_seen_multiple"] / entry["games_in_deck"], 1)
            if entry["games_in_deck"]
            else None
        )
        entry["expected_seen"] = round(entry["expected_seen"], 1)
        entry["seen_delta"] = round(entry["times_seen"] - entry["expected_seen"], 1)
        entry["win_rate_when_seen"] = (
            round(100.0 * entry["wins_when_seen"] / decided_seen, 1) if decided_seen else None
        )
        entry["win_rate_when_not_seen"] = (
            round(100.0 * entry["wins_when_not_seen"] / decided_not, 1) if decided_not else None
        )
        composition_rows.append(entry)
    composition_rows.sort(
        key=lambda row: (-row["games_in_deck"], -row["times_seen"], row["display_name"].casefold())
    )

    # --- Deck versions ---
    signature_by_game: Dict[str, Tuple] = {}
    for game in games:
        deck_cards = deck_rows_by_game.get(game["game_id"])
        if not deck_cards:
            continue
        signature = tuple(
            sorted(
                (_clean_card_name(row["display_name"]), int(row["quantity"] or 0))
                for row in deck_cards
            )
        )
        signature_by_game[game["game_id"]] = signature

    # Each match's game 1: its lowest-numbered game with a registered list.
    match_base: Dict[Any, Tuple] = {}
    match_base_key: Dict[Any, Tuple[int, int]] = {}
    for position, game in enumerate(listed_games):
        match_id = game.get("match_id")
        if match_id is None or game["game_id"] not in registered_ids:
            continue
        key = (int(game.get("game_number") or 1), position)
        if match_id not in match_base_key or key < match_base_key[match_id]:
            match_base_key[match_id] = key
            match_base[match_id] = signature_by_game[game["game_id"]]

    version_rows: List[Dict[str, Any]] = []
    version_index: Dict[Tuple, Dict[str, Any]] = {}
    # Post-board games, with how many versions existed when each was played.
    post_board_games: List[Tuple[Dict[str, Any], int]] = []
    for game in games:
        signature = signature_by_game.get(game["game_id"])
        if signature is None:
            continue
        if game["game_id"] not in registered_ids:
            post_board_games.append((game, len(version_rows)))
            continue
        version = version_index.get(signature)
        if version is None:
            version = {
                "version": len(version_rows) + 1,
                "first_played": game.get("started_at"),
                "last_played": game.get("started_at"),
                "games": 0,
                "wins": 0,
                "losses": 0,
                "added": [],
                "removed": [],
                "_signature": signature,
            }
            previous = version_rows[-1] if version_rows else None
            if previous is not None:
                before = dict(previous["_signature"])
                after = dict(signature)
                for name in sorted(set(after) - set(before)):
                    version["added"].append(f"{after[name]}x {name}")
                for name in sorted(set(before) - set(after)):
                    version["removed"].append(f"{before[name]}x {name}")
                for name in sorted(set(before) & set(after)):
                    if after[name] != before[name]:
                        delta = after[name] - before[name]
                        target = version["added"] if delta > 0 else version["removed"]
                        target.append(f"{abs(delta)}x {name}")
            version_index[signature] = version
            version_rows.append(version)
        version["last_played"] = game.get("started_at")
        version["games"] += 1
        if game.get("outcome") == "win":
            version["wins"] += 1
        elif game.get("outcome") == "loss":
            version["losses"] += 1
    for game, versions_so_far in post_board_games:
        base = match_base.get(game.get("match_id"))
        version = version_index.get(base) if base is not None else None
        if version is None:
            if not versions_so_far:
                continue
            version = version_rows[versions_so_far - 1]
        started_at = game.get("started_at")
        if started_at and (not version["last_played"] or started_at > version["last_played"]):
            version["last_played"] = started_at
        version["games"] += 1
        if game.get("outcome") == "win":
            version["wins"] += 1
        elif game.get("outcome") == "loss":
            version["losses"] += 1
    for version in version_rows:
        decided = version["wins"] + version["losses"]
        version["win_rate"] = round(100.0 * version["wins"] / decided, 1) if decided else None
        version.pop("_signature", None)

    # --- Bo3 sideboard summary ---
    matches: Dict[str, List[Dict[str, Any]]] = {}
    for game in games:
        matches.setdefault(str(game.get("match_id")), []).append(game)
    game_one = {"wins": 0, "losses": 0}
    post_board = {"wins": 0, "losses": 0}
    boarded_in: Dict[str, int] = {}
    # Per-card swap aggregation: each post-board game is diffed against the
    # PREVIOUS game's submitted maindeck, so game-3 re-boarding counts too.
    swap_stats: Dict[str, Dict[str, Any]] = {}
    swap_game_ids: set = set()
    multi_game_matches = 0

    def _swap_bucket(name: str) -> Dict[str, Any]:
        return swap_stats.setdefault(
            name,
            {
                "display_name": name,
                "boarded_in": 0,
                "boarded_out": 0,
                "games_in": 0,
                "wins_in": 0,
                "losses_in": 0,
                "vs_in": {},
                "vs_out": {},
            },
        )

    swap_events: List[Dict[str, Any]] = []
    for match_games in matches.values():
        if len(match_games) < 2:
            continue
        multi_game_matches += 1
        ordered = sorted(match_games, key=lambda row: (row.get("game_number") or 0))
        base_signature = signature_by_game.get(ordered[0]["game_id"])
        for index, game in enumerate(ordered):
            bucket = game_one if index == 0 else post_board
            if game.get("outcome") == "win":
                bucket["wins"] += 1
            elif game.get("outcome") == "loss":
                bucket["losses"] += 1
            if index > 0:
                previous_signature = signature_by_game.get(ordered[index - 1]["game_id"])
                signature = signature_by_game.get(game["game_id"])
                if previous_signature is None or signature is None:
                    continue
                before = dict(previous_signature)
                after = dict(signature)
                for name in set(before) | set(after):
                    delta = after.get(name, 0) - before.get(name, 0)
                    if delta == 0:
                        continue
                    if delta > 0:
                        boarded_in[name] = boarded_in.get(name, 0) + delta
                    swap_events.append(
                        {
                            "name": name,
                            "delta": delta,
                            "game_id": game["game_id"],
                            "outcome": game.get("outcome"),
                        }
                    )
                    swap_game_ids.add(game["game_id"])

    # Opponent color combo per post-board game with at least one swap.
    combo_by_game: Dict[str, Optional[str]] = {}
    for game_id in swap_game_ids:
        participant_row = conn.execute(
            "SELECT id FROM participants WHERE game_id = ? AND role = 'opponent'",
            (game_id,),
        ).fetchone()
        letters = (
            _opponent_color_letters(conn, game_id, str(participant_row[0]))
            if participant_row
            else ""
        )
        combo_by_game[game_id] = color_combo_label(letters)

    for event in swap_events:
        stats = _swap_bucket(event["name"])
        combo = combo_by_game.get(event["game_id"])
        if event["delta"] > 0:
            stats["boarded_in"] += event["delta"]
            stats["games_in"] += 1
            if event["outcome"] == "win":
                stats["wins_in"] += 1
            elif event["outcome"] == "loss":
                stats["losses_in"] += 1
            if combo:
                stats["vs_in"][combo] = stats["vs_in"].get(combo, 0) + 1
        else:
            stats["boarded_out"] += -event["delta"]
            if combo:
                stats["vs_out"][combo] = stats["vs_out"].get(combo, 0) + 1

    def _top_combos(counter: Dict[str, int]) -> str:
        ranked = sorted(counter.items(), key=lambda item: (-item[1], item[0]))[:2]
        return " · ".join(f"{label} ×{count}" if count > 1 else label for label, count in ranked)

    swap_rows = []
    for stats in swap_stats.values():
        decided = stats["wins_in"] + stats["losses_in"]
        swap_rows.append(
            {
                "display_name": stats["display_name"],
                "boarded_in": stats["boarded_in"],
                "boarded_out": stats["boarded_out"],
                "games_in": stats["games_in"],
                "wins_in": stats["wins_in"],
                "losses_in": stats["losses_in"],
                "win_rate_in": round(100.0 * stats["wins_in"] / decided, 1) if decided else None,
                "vs_in": _top_combos(stats["vs_in"]),
                "vs_out": _top_combos(stats["vs_out"]),
            }
        )
    swap_rows.sort(
        key=lambda row: (
            -(row["boarded_in"] + row["boarded_out"]),
            row["display_name"].casefold(),
        )
    )

    sideboard_summary = None
    if multi_game_matches:
        decided_one = game_one["wins"] + game_one["losses"]
        decided_post = post_board["wins"] + post_board["losses"]
        sideboard_summary = {
            "matches": multi_game_matches,
            "game_one": {
                **game_one,
                "win_rate": (
                    round(100.0 * game_one["wins"] / decided_one, 1) if decided_one else None
                ),
            },
            "post_board": {
                **post_board,
                "win_rate": (
                    round(100.0 * post_board["wins"] / decided_post, 1) if decided_post else None
                ),
            },
            "boarded_in": [
                {"display_name": name, "copies": copies}
                for name, copies in sorted(
                    boarded_in.items(), key=lambda item: (-item[1], item[0].casefold())
                )[:15]
            ],
            "swaps": swap_rows[:20],
        }

    return composition_rows, version_rows, sideboard_summary


def _opponent_threat_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """Opponent-side cards ranked by how often they appear in your losses."""
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              s.display_name,
              COALESCE(s.type_category, 'Other') AS type_category,
              COUNT(DISTINCT g.rowid) AS games,
              COALESCE(SUM(s.played_count), 0) AS plays,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(g.outcome = 'loss') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS loss_rate
            FROM games g
            CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'opponent'
            CROSS JOIN game_card_summary s ON s.participant_id = p.id AND s.game_id = g.id
            WHERE {where} AND s.played_count > 0
            GROUP BY s.display_name
            HAVING COUNT(DISTINCT g.rowid) >= 2
            ORDER BY loss_rate DESC, games DESC, s.display_name COLLATE NOCASE
            LIMIT 30
            """,
            params,
        )
    )
    for row in rows:
        row["display_name"] = _clean_card_name(row.get("display_name"))
    return rows


#: A matchup row's counts of every game.
_MATCHUP_TOTALS = ("games", "wins", "losses")
#: Its wins and losses in game 1 and in games 2-3 of Bo3 matches.
_MATCHUP_BO3_SPLIT = ("g1_wins", "g1_losses", "later_wins", "later_losses")
#: A matchup row's keys, in the order the payload lists them.
_MATCHUP_ROW_KEYS = (
    "deck_name",
    "opponent_deck",
    "games",
    "wins",
    "losses",
    "win_rate",
    "g1_wins",
    "g1_losses",
    "later_wins",
    "later_losses",
)


def _matchup_rows(conn: sqlite3.Connection, where: str, params: List[Any]) -> List[Dict[str, Any]]:
    """Your decks against each opponent deck, by the name every page shows
    (``deck_names_games.shown_name``); ``opponent_deck`` None is the deck's
    "Not named" row (the opponent has only a colour name).

    Only constructed games count: a game whose format has no deck pool
    (limited, Midweek Magic...) or the Brawl pool is left out. ``g1_*`` and
    ``later_*`` split the games of Bo3 matches by Arena's own game number
    (``games.game_number``), so a filter that leaves out game 1, or a game 1
    never saved, never makes game 2 the first. A game without a number
    counts in neither half.
    """
    has_columns, has_renames = deck_names_games.name_sql_flags(conn)
    deck_sql = "COALESCE(pp.deck_name, '(unknown)')"
    opponent_sql = deck_names_games.shown_name_sql("po", has_columns, has_renames)
    rows = conn.execute(
        f"""
        SELECT
          {deck_sql},
          {opponent_sql},
          m.format,
          COALESCE(m.best_of, 1),
          COUNT(*),
          SUM(g.outcome = 'win'),
          SUM(g.outcome = 'loss'),
          SUM(g.outcome = 'win' AND g.game_number = 1),
          SUM(g.outcome = 'loss' AND g.game_number = 1),
          SUM(g.outcome = 'win' AND g.game_number > 1),
          SUM(g.outcome = 'loss' AND g.game_number > 1)
        FROM games g
        CROSS JOIN matches m ON m.id = g.match_id
        CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
        CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        WHERE {where}
        GROUP BY {deck_sql}, {opponent_sql}, m.format, COALESCE(m.best_of, 1)
        """,
        params,
    ).fetchall()
    merged: Dict[Tuple[str, Optional[str]], Dict[str, Any]] = {}
    totals_width = len(_MATCHUP_TOTALS)
    for deck_name, opponent_deck, raw_format, best_of, *counts in rows:
        pool = deck_pool(raw_format)
        if pool is None or pool == "brawl":
            continue
        row = merged.setdefault(
            (deck_name, opponent_deck),
            {
                "deck_name": deck_name,
                "opponent_deck": opponent_deck,
                **{name: 0 for name in _MATCHUP_TOTALS + _MATCHUP_BO3_SPLIT},
            },
        )
        for name, count in zip(_MATCHUP_TOTALS, counts[:totals_width]):
            row[name] += int(count or 0)
        if normalize_match_format(raw_format, default_best_of=int(best_of)).best_of == 3:
            for name, count in zip(_MATCHUP_BO3_SPLIT, counts[totals_width:]):
                row[name] += int(count or 0)
    result = []
    for row in merged.values():
        row["win_rate"] = _win_rate(row["wins"], row["losses"])
        result.append({key: row[key] for key in _MATCHUP_ROW_KEYS})
    result.sort(
        key=lambda row: (
            row["deck_name"].casefold(),
            -row["games"],
            row["opponent_deck"] is None,
            (row["opponent_deck"] or "").casefold(),
        )
    )
    return result


#: Where a shown name comes from, strongest first: a tie goes to the first.
_MATCHUP_SOURCES = (
    deck_names_games.USER_SOURCE,
    deck_names_games.RENAMED_SOURCE,
    "list",
    "rule",
    deck_names_games.AI_SOURCE,
    "role",
    "makeup",
)


#: Colour words that state no colour: a name starting with one ("Colorless
#: Eldrazi", which the player can set) shows the colourless pip, whatever was seen.
_COLOURLESS_WORDS = frozenset(("colorless", "no-color"))


def _matchup_deck_info(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """Each opponent deck name of the Matchups rows (named decks only, the
    same constructed games as ``_matchup_rows``) with its colours and where
    the name came from, sorted by name.

    The colours are those the name states (``colors_in_name``; "C" for a
    "Colorless" or "No-Color" name); otherwise
    each colour seen in at least half of the name's games that showed any
    colour, or the single most seen when none reaches half (a tie goes to the
    first in WUBRG), and "C" only when nothing but colourless cards was seen.
    The source is the one most of the name's games gave (a tie goes to the
    stronger, ``_MATCHUP_SOURCES``). ``type`` is the name without its colour
    word and ``group`` the archetype it is grouped under (``deck_names.split_name``
    and ``group_of`` with that source); names whose groups differ only in case
    share one spelling, that of the name with the most games."""
    has_columns, has_renames = deck_names_games.name_sql_flags(conn)
    tallies = _opponent_color_tallies(
        conn,
        where,
        params,
        (
            deck_names_games.shown_name_sql("po", has_columns, has_renames),
            deck_names_games.shown_source_sql("po", has_columns, has_renames),
        ),
    )
    if tallies is None:
        return []
    constructed: Dict[Any, bool] = {}
    decks: Dict[str, Dict[str, Any]] = {}
    for (raw_format, letters, commander_letters, _outcome, name, source), count in tallies.items():
        if name is None:
            continue
        if raw_format not in constructed:
            pool = deck_pool(raw_format)
            constructed[raw_format] = pool is not None and pool != "brawl"
        if not constructed[raw_format]:
            continue
        deck = decks.setdefault(name, {"sources": {}, "letters": {}, "coloured": 0})
        deck["sources"][source] = deck["sources"].get(source, 0) + count
        colors = _display_opponent_colors(raw_format, letters, commander_letters)
        if colors:
            deck["coloured"] += count
            for letter in colors:
                deck["letters"][letter] = deck["letters"].get(letter, 0) + count
    rank = {source: number for number, source in enumerate(_MATCHUP_SOURCES)}
    result = []
    for name in sorted(decks, key=lambda name: (name.casefold(), name)):
        deck = decks[name]
        source = min(
            deck["sources"],
            key=lambda source: (-deck["sources"][source], rank.get(source, len(rank))),
        )
        colour, _kind = _split_deck_name(name, source)
        if colour is not None and colour.casefold() in _COLOURLESS_WORDS:
            colors = "C"
        else:
            colors = colors_in_name(name) or _colors_seen(deck["letters"], deck["coloured"])
        result.append(
            {
                "opponent_deck": name,
                "colors": colors,
                "source": source,
                "type": _split_deck_name(name, source)[1],
                "group": _deck_group(name, source),
            }
        )
    # One spelling per group, the most-faced name's (a tie to the first by name).
    games = {name: sum(deck["sources"].values()) for name, deck in decks.items()}
    spelling: Dict[str, str] = {}
    for entry in sorted(result, key=lambda entry: -games[entry["opponent_deck"]]):
        spelling.setdefault(entry["group"].casefold(), entry["group"])
    for entry in result:
        entry["group"] = spelling[entry["group"].casefold()]
    return result


def _colors_seen(letters: Dict[str, int], games: int) -> str:
    """The colours of ``_matchup_deck_info``, from the games each letter was
    seen in out of ``games`` that showed any colour."""
    colored = [letter for letter in "WUBRG" if letters.get(letter)]
    if not colored:
        return "C" if letters.get("C") else ""
    half = "".join(letter for letter in colored if letters[letter] * 2 >= games)
    if half:
        return half
    most = max(letters[letter] for letter in colored)
    return next(letter for letter in colored if letters[letter] == most)


def _opponent_color_tallies(
    conn: sqlite3.Connection, where: str, params: List[Any], group_sql: Sequence[str] = ()
) -> Optional[Dict[Tuple[Any, ...], int]]:
    """Games per (raw format, opponent's revealed letters, their commander
    letters, outcome); None when the games cannot be read.

    Each expression of ``group_sql`` adds its value to the key, after the
    outcome. They may use ``g``, ``m``, ``po`` and ``pp``, the player's row,
    which is joined (LEFT, so no game drops out) only for them.

    The games with a current ``game_derived`` row are counted by SQLite from
    the stored letters, in one statement that returns a few hundred rows.
    Only the games without one come back a row each, to have their letters
    computed (``_opponent_letters``), as every game once did: 38,000 rows
    into Python for a page that shows a dozen."""
    group_sql = tuple(group_sql)
    extra = "".join(f", {expression}" for expression in group_sql)
    player_join = (
        "LEFT JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'" if group_sql else ""
    )
    stored_row = f"gd.game_id = g.id AND gd.rules_version = {int(game_derived.RULES_VERSION)}"
    unstored = f" AND NOT EXISTS (SELECT 1 FROM {game_derived.TABLE} gd WHERE {stored_row})"

    def games_sql(only_unstored: bool) -> str:
        # One f-string pass only: a brace in a group expression stays as written.
        return f"""
        SELECT g.id, g.outcome, m.format{extra}
        FROM games g
        CROSS JOIN matches m ON m.id = g.match_id
        CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        {player_join}
        WHERE {where}{unstored if only_unstored else ""}
        """

    group_by = ", ".join(str(number) for number in range(1, 5 + len(group_sql)))
    tallies: Dict[Tuple[Any, ...], int] = {}
    games: Optional[List[Any]] = None
    try:
        if game_derived.table_exists(conn):
            counted = conn.execute(
                f"""
                SELECT m.format, COALESCE(gd.opp_revealed, ''), COALESCE(gd.opp_commander, ''),
                       g.outcome{extra}, COUNT(*)
                FROM games g
                CROSS JOIN matches m ON m.id = g.match_id
                CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                CROSS JOIN {game_derived.TABLE} gd ON {stored_row}
                {player_join}
                WHERE {where}
                GROUP BY {group_by}
                """,
                params,
            ).fetchall()
            games = conn.execute(games_sql(True), params).fetchall()
            for raw_format, letters, commander_letters, outcome, *rest in counted:
                key = (raw_format, str(letters), str(commander_letters), outcome, *rest[:-1])
                tallies[key] = int(rest[-1])
    except sqlite3.Error:
        # Stored rows that cannot be read are no rows: every game is computed.
        tallies, games = {}, None
    if games is None:
        try:
            games = conn.execute(games_sql(False), params).fetchall()
        except sqlite3.OperationalError:
            return None
    opp_letters = _opponent_letters(conn, (row[0] for row in games))
    for game_id, outcome, raw_format, *groups in games:
        letters, commander_letters = opp_letters.get(str(game_id), ("", ""))
        key = (raw_format, letters, commander_letters, outcome, *groups)
        tallies[key] = tallies.get(key, 0) + 1
    return tallies


#: The player's deck as the colour and matchup tables name it.
_PLAYER_DECK_SQL = "COALESCE(pp.deck_name, '(unknown)')"


def _opponent_color_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """Win/loss record grouped by the opponent's known color combination."""
    return _color_rows(_opponent_color_tallies(conn, where, params))


def _color_rows(tallies: Optional[Dict[Tuple[Any, ...], int]]) -> List[Dict[str, Any]]:
    """``_opponent_color_rows`` from tallies, whatever groups their keys add."""
    # Count the games of each distinct (format, letters, outcome) first: a
    # history has a few hundred of those, and the colours and their label
    # depend on nothing else. Their order does not reach the result: a label
    # names one set of colours, and the rows are sorted at the end.
    if tallies is None:
        return []
    buckets: Dict[str, Dict[str, Any]] = {}
    for (raw_format, letters, commander_letters, outcome, *_groups), count in tallies.items():
        colors = _display_opponent_colors(raw_format, letters, commander_letters)
        label = color_combo_label(colors)
        if not label:
            # No known commander identity or revealed cards to bucket.
            continue
        entry = buckets.setdefault(
            label, {"color_label": label, "colors": colors, "games": 0, "wins": 0, "losses": 0}
        )
        entry["games"] += count
        if outcome == "win":
            entry["wins"] += count
        elif outcome == "loss":
            entry["losses"] += count
    total_games = sum(entry["games"] for entry in buckets.values())
    result = []
    for entry in buckets.values():
        entry["win_rate"] = _win_rate(entry["wins"], entry["losses"])
        entry["pct_of_games"] = (
            round(100.0 * entry["games"] / total_games, 1) if total_games else None
        )
        result.append(entry)
    result.sort(key=lambda item: (-item["games"], item["color_label"]))
    return result


def _opponent_color_deck_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """``_opponent_color_rows``' counts split by the player's deck."""
    return _color_deck_rows(_opponent_color_tallies(conn, where, params, (_PLAYER_DECK_SQL,)))


def _color_deck_rows(tallies: Optional[Dict[Tuple[Any, ...], int]]) -> List[Dict[str, Any]]:
    """``_opponent_color_deck_rows`` from tallies whose first added group is
    the player's deck (``_PLAYER_DECK_SQL``)."""
    if tallies is None:
        return []
    buckets: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for (raw_format, letters, commander_letters, outcome, deck_name, *_), count in tallies.items():
        colors = _display_opponent_colors(raw_format, letters, commander_letters)
        label = color_combo_label(colors)
        if not label:
            continue
        entry = buckets.setdefault(
            (label, deck_name),
            {
                "color_label": label,
                "colors": colors,
                "deck_name": deck_name,
                "games": 0,
                "wins": 0,
                "losses": 0,
            },
        )
        entry["games"] += count
        if outcome == "win":
            entry["wins"] += count
        elif outcome == "loss":
            entry["losses"] += count
    return sorted(
        buckets.values(),
        key=lambda item: (item["color_label"], -item["games"], item["deck_name"].casefold()),
    )


def _brawl_summary(conn: sqlite3.Connection, where: str, params: List[Any]) -> Dict[str, Any]:
    """Overall Brawl record plus a per-queue split.

    Brawl-only players should get a headline record, not just commander
    tables. Games are classified through the format normalizer so every
    Brawl queue (Historic, Ranked, Standard) counts regardless of the raw
    identifier Arena used.
    """
    try:
        # Counted per (format, outcome) by SQLite: a handful of rows, where a
        # row per game was 38,000 for a page that shows one record.
        rows = conn.execute(
            f"""
            SELECT m.format, g.outcome, COUNT(*)
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            WHERE {where}
            GROUP BY m.format, g.outcome
            """,
            params,
        ).fetchall()
    except sqlite3.OperationalError:
        return {"games": 0, "wins": 0, "losses": 0, "win_rate": None, "queues": []}
    total = {"games": 0, "wins": 0, "losses": 0}
    queues: Dict[str, Dict[str, Any]] = {}
    for raw_format, outcome, count in rows:
        normalized = normalize_match_format(str(raw_format or ""))
        if not normalized.is_brawl:
            continue
        total["games"] += count
        entry = queues.setdefault(
            normalized.label, {"format_label": normalized.label, "games": 0, "wins": 0, "losses": 0}
        )
        entry["games"] += count
        if outcome == "win":
            total["wins"] += count
            entry["wins"] += count
        elif outcome == "loss":
            total["losses"] += count
            entry["losses"] += count
    queue_rows = list(queues.values())
    for entry in queue_rows:
        entry["win_rate"] = _win_rate(entry["wins"], entry["losses"])
    queue_rows.sort(key=lambda item: (-item["games"], item["format_label"]))
    return {
        "games": total["games"],
        "wins": total["wins"],
        "losses": total["losses"],
        "win_rate": _win_rate(total["wins"], total["losses"]),
        "queues": queue_rows,
    }


def _commander_rows(
    conn: sqlite3.Connection, where: str, params: List[Any], role: str
) -> List[Dict[str, Any]]:
    """Win/loss record grouped by commander (Brawl games).

    role='player' → the user's commanders; role='opponent' → commanders
    faced. A game with partner commanders counts under each partner. Colors
    come from the commander card's color identity when the cards table
    knows it.
    """
    try:
        rows = conn.execute(
            f"""
            SELECT
              g.outcome,
              pc.card_name,
              (
                SELECT c.color_identity FROM cards c WHERE c.name = pc.card_name
              ) AS colors
            FROM games g
            JOIN participants p ON p.game_id = g.id AND p.role = ?
            JOIN participant_commanders pc ON pc.participant_id = p.id
            WHERE {where}
            """,
            [role, *params],
        ).fetchall()
    except sqlite3.OperationalError:
        return []
    return _bucket_commander_outcomes(rows)


def _bucket_commander_outcomes(rows) -> List[Dict[str, Any]]:
    """(outcome, commander, colors) rows -> per-commander record rows."""
    buckets: Dict[str, Dict[str, Any]] = {}
    for outcome, card_name, colors in rows:
        name = str(card_name or "").strip()
        if not name:
            continue
        entry = buckets.setdefault(
            name,
            {
                "commander": name,
                "colors": normalize_colors(str(colors or "")),
                "games": 0,
                "wins": 0,
                "losses": 0,
            },
        )
        entry["games"] += 1
        if outcome == "win":
            entry["wins"] += 1
        elif outcome == "loss":
            entry["losses"] += 1
    result = list(buckets.values())
    for entry in result:
        entry["win_rate"] = _win_rate(entry["wins"], entry["losses"])
    result.sort(key=lambda item: (-item["games"], item["commander"]))
    return result


def _schedule_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Dict[str, List[Dict[str, Any]]]:
    """Win rate by weekday and by time-of-day bucket."""
    from .habits import TIME_BUCKET, WEEKDAY

    weekday_rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              {WEEKDAY} AS weekday,
              COUNT(*) AS games,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
            FROM games g
            WHERE {where} AND COALESCE(g.started_at, g.ended_at) IS NOT NULL
            GROUP BY weekday
            ORDER BY weekday
            """,
            params,
        )
    )
    weekday_names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    for row in weekday_rows:
        index = row.get("weekday")
        row["label"] = weekday_names[int(index)] if index is not None else "Unknown"

    hour_rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              {TIME_BUCKET} AS bucket,
              COUNT(*) AS games,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
            FROM games g
            WHERE {where} AND COALESCE(g.started_at, g.ended_at) IS NOT NULL
            GROUP BY bucket
            ORDER BY bucket
            """,
            params,
        )
    )
    bucket_labels = {
        0: "Morning (5am–noon)",
        1: "Afternoon (noon–5pm)",
        2: "Evening (5pm–10pm)",
        3: "Late Night (10pm–5am)",
    }
    for row in hour_rows:
        row["label"] = bucket_labels.get(int(row.get("bucket") or 0), "Unknown")
    return {"by_weekday": weekday_rows, "by_time_of_day": hour_rows}


#: Days table: a game starting this long after the previous one ended
#: begins a new sitting (a separate stretch of play that day).
SITTING_GAP_MINUTES = 60


def _fatigue_rows(conn: sqlite3.Connection, where: str, params: List[Any]) -> List[Dict[str, Any]]:
    """Win rate by Nth game of the day (local calendar day, by start time)."""
    rows = _dict_rows(
        conn.execute(
            f"""
            WITH ordered AS (
              SELECT
                g.outcome,
                ROW_NUMBER() OVER (
                  PARTITION BY date(COALESCE(g.started_at, g.ended_at))
                  ORDER BY COALESCE(g.started_at, g.ended_at), g.id
                ) AS nth
              FROM games g
              WHERE {where}
            )
            SELECT
              CASE
                WHEN nth <= 4 THEN 0
                WHEN nth <= 9 THEN 1
                WHEN nth <= 14 THEN 2
                WHEN nth <= 19 THEN 3
                ELSE 4
              END AS bucket,
              COUNT(*) AS games,
              SUM(outcome = 'win') AS wins,
              SUM(outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(outcome = 'win') / NULLIF(SUM(outcome IN ('win', 'loss')), 0), 1) AS win_rate
            FROM ordered
            GROUP BY bucket
            ORDER BY bucket
            """,
            params,
        )
    )
    # Fresh baseline is games 1–4; fatigue only plausibly sets in from game 5,
    # and marathon 20+ game days are common enough to earn their own tier.
    labels = {
        0: "Games 1–4",
        1: "Games 5–9",
        2: "Games 10–14",
        3: "Games 15–19",
        4: "Games 20+",
    }
    for row in rows:
        row["label"] = labels.get(int(row.get("bucket") or 0), "Unknown")
    return rows


def _streak_summary(conn: sqlite3.Connection, where: str, params: List[Any]) -> Dict[str, Any]:
    """Current and longest win/loss streaks over the filtered games."""
    outcomes = [
        row[0]
        for row in conn.execute(
            f"""
            SELECT g.outcome
            FROM games g
            WHERE {where} AND g.outcome IN ('win', 'loss')
            ORDER BY COALESCE(g.started_at, g.ended_at), g.id
            """,
            params,
        )
    ]
    longest_win = longest_loss = 0
    current_run = 0
    current_kind: Optional[str] = None
    for outcome in outcomes:
        if outcome == current_kind:
            current_run += 1
        else:
            current_kind = outcome
            current_run = 1
        if outcome == "win":
            longest_win = max(longest_win, current_run)
        else:
            longest_loss = max(longest_loss, current_run)
    current = {"kind": current_kind, "length": current_run} if current_kind else None
    return {
        "games": len(outcomes),
        "current": current,
        "longest_win": longest_win,
        "longest_loss": longest_loss,
    }


def _match_level_results(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """One row per match (Bo1 games are their own match), ordered by start.

    A Bo3 that went 2-1 is a single result here — only the match outcome
    matters on the ladder, so Bo3 games are never counted individually.
    Matches with no decided games (or tied abandoned ones) get outcome None.
    A match's stored result (``match_results``: Arena's, or settled) comes
    first; without one the match is decided by its games, as before.
    """
    has_results = match_rules.columns_ready(conn)
    stored = (
        ", MAX(CASE WHEN COALESCE(m.best_of, 1) >= 3 THEN m.match_result END) AS stored_result"
        if has_results
        else ""
    )
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              CASE
                WHEN COALESCE(m.best_of, 1) >= 3 THEN COALESCE(g.match_id, g.id)
                ELSE g.id
              END AS match_key,
              MIN(COALESCE(m.format, '(unknown)')) AS raw_format,
              MAX(COALESCE(m.best_of, 1)) AS best_of,
              MIN(COALESCE(g.started_at, g.ended_at)) AS started_at,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses{stored}
            FROM games g
            LEFT JOIN matches m ON m.id = g.match_id
            WHERE {where}
            GROUP BY match_key
            ORDER BY MIN(COALESCE(g.started_at, g.ended_at)), match_key
            """,
            params,
        )
    )
    for row in rows:
        wins = int(row.get("wins") or 0)
        losses = int(row.get("losses") or 0)
        stored_result = row.pop("stored_result", None)
        if stored_result in ("win", "loss"):
            row["outcome"] = stored_result
        elif stored_result == "draw":
            row["outcome"] = None
        else:
            row["outcome"] = "win" if wins > losses else "loss" if losses > wins else None
    return rows


def _summarize_match_results(results: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Match-level record and streaks over pre-ordered match results."""
    wins = losses = 0
    longest_win = longest_loss = 0
    current_run = 0
    current_kind: Optional[str] = None
    for result in results:
        outcome = result.get("outcome")
        if outcome not in ("win", "loss"):
            continue
        if outcome == "win":
            wins += 1
        else:
            losses += 1
        if outcome == current_kind:
            current_run += 1
        else:
            current_kind = outcome
            current_run = 1
        if outcome == "win":
            longest_win = max(longest_win, current_run)
        else:
            longest_loss = max(longest_loss, current_run)
    decided = wins + losses
    return {
        "matches": decided,
        "wins": wins,
        "losses": losses,
        "win_rate": round(100.0 * wins / decided, 1) if decided else None,
        "longest_win": longest_win,
        "longest_loss": longest_loss,
    }


def _is_constructed_ranked_format(raw_format: Any) -> bool:
    """True for ladder queues that move the constructed rank, including ranked Brawl."""
    normalized = normalize_match_format(str(raw_format or ""))
    return "(Ranked)" in normalized.label


def _constructed_season_window(
    conn: sqlite3.Connection, season: Optional[int]
) -> Optional[Tuple[int, Optional[str], Optional[str]]]:
    """(season_ordinal, window_start, window_end) for one constructed season.

    Seasons are bounded by rank-snapshot data: a season's window runs from
    the previous season's last capture (exclusive) to the start time of the
    next season's first ranked game (exclusive) — the game's own start, not
    its snapshot, since a game always starts before its rank update lands.
    None boundaries mean unbounded. Returns None with no rank data.
    """
    rows = conn.execute(
        """
        SELECT
          r.season_ordinal,
          MAX(r.captured_at) AS last_capture,
          (
            SELECT COALESCE(g.started_at, r2.captured_at)
            FROM rank_snapshots r2
            LEFT JOIN games g ON g.id = r2.game_id
            WHERE r2.rank_format = 'constructed'
              AND r2.season_ordinal = r.season_ordinal
            ORDER BY r2.captured_at
            LIMIT 1
          ) AS first_game_start
        FROM rank_snapshots r
        WHERE r.rank_format = 'constructed'
        GROUP BY r.season_ordinal
        ORDER BY r.season_ordinal
        """
    ).fetchall()
    if not rows:
        return None
    target = int(season) if season is not None else int(rows[-1][0])
    for index, (ordinal, _last_capture, _first_game_start) in enumerate(rows):
        if int(ordinal) == target:
            start = str(rows[index - 1][1]) if index > 0 else None
            end = str(rows[index + 1][2]) if index + 1 < len(rows) else None
            return target, start, end
    return None


# Older tracker versions stored longer concede labels; fold them into the
# current wording so history and new games group as one reason.
_LEGACY_OUTCOME_REASONS = {
    "Opponent conceded/disconnected": "Opponent conceded",
    "You conceded/left the game": "You conceded",
}


def _normalize_outcome_reason(reason: Any) -> str:
    text = str(reason or "").strip() or "unknown"
    return _LEGACY_OUTCOME_REASONS.get(text, text)


def _outcome_reason_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """How wins and losses actually end (concession, damage, timeout...)."""
    raw_rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              COALESCE(NULLIF(TRIM(g.outcome_reason), ''), 'unknown') AS reason,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              COUNT(*) AS games
            FROM games g
            WHERE {where} AND g.outcome IN ('win', 'loss')
            GROUP BY reason
            ORDER BY games DESC
            """,
            params,
        )
    )
    merged: Dict[str, Dict[str, Any]] = {}
    for row in raw_rows:
        reason = _normalize_outcome_reason(row.get("reason"))
        entry = merged.setdefault(reason, {"reason": reason, "wins": 0, "losses": 0, "games": 0})
        entry["wins"] += int(row.get("wins") or 0)
        entry["losses"] += int(row.get("losses") or 0)
        entry["games"] += int(row.get("games") or 0)
    return sorted(merged.values(), key=lambda entry: -entry["games"])


def _opener_land_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """Win rate by number of lands in the kept opening hand."""
    stored = _derived_join(conn)
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              MIN(opener_lands, 4) AS lands,
              COUNT(*) AS games,
              SUM(outcome = 'win') AS wins,
              SUM(outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(outcome = 'win') / NULLIF(SUM(outcome IN ('win', 'loss')), 0), 1) AS win_rate,
              ROUND(AVG(mulligans), 2) AS avg_mulligans
            FROM (
              SELECT
                g.outcome,
                COALESCE(p.mulligans, 0) AS mulligans,
                {_stored_or(stored, "opening_lands", _OPENING_LANDS_SQL)} AS opener_lands,
                {_stored_or(stored, "opening_cards", _OPENING_CARDS_SQL)} AS opener_cards
              FROM games g
              CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
              {stored}
              WHERE {where} AND g.outcome IN ('win', 'loss')
            )
            WHERE opener_cards > 0
            GROUP BY MIN(opener_lands, 4)
            ORDER BY lands
            """,
            params,
        )
    )
    for row in rows:
        lands = int(row.get("lands") or 0)
        row["label"] = "4+ lands" if lands >= 4 else f"{lands} {'land' if lands == 1 else 'lands'}"
    return rows


def _mana_readiness_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Tuple[List[Dict[str, Any]], Set[str]]:
    """Land availability on curve: had N lands by (global) turn N, with win rates.

    Uses opening-hand lands plus visible drawn lands with a known turn number.
    Return the qualifying player ids alongside the rows so the distribution
    uses the exact same games, including when some land draws lack turns.
    """
    stored = _derived_join(conn)
    games = conn.execute(
        f"""
        SELECT
          g.outcome,
          p.id,
          {_stored_or(stored, "opening_cards", _OPENING_CARDS_SQL)},
          {_stored_or(stored, "opening_lands", _OPENING_LANDS_SQL)},
          {"gd.land_draw_turns" if stored else "NULL"}
        FROM games g
        CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        {stored}
        WHERE {where} AND g.outcome IN ('win', 'loss')
        """,
        params,
    ).fetchall()
    if not games:
        return [], set()
    # Land draws of the games with no stored turns are read from their rows.
    land_draws = _compute_land_draw_turns(conn, (row[1] for row in games if row[4] is None))
    thresholds = (2, 3, 4, 5)
    participants: Set[str] = set()
    # Per threshold: [on-time wins, on-time losses, behind wins, behind losses].
    counts = [[0, 0, 0, 0] for _ in thresholds]
    for outcome, participant_id, opening_cards, opening_lands, stored_turns in games:
        if not int(opening_cards or 0):
            continue
        draws = (
            game_derived.decode_turns(stored_turns)
            if stored_turns is not None
            else land_draws.get(str(participant_id), [])
        )
        if any(turn is None for turn in draws):
            continue
        participants.add(participant_id)
        lost = 0 if outcome == "win" else 1
        opening_lands = int(opening_lands or 0)
        for index, threshold in enumerate(thresholds):
            lands_by_turn = opening_lands + sum(1 for turn in draws if int(turn) <= threshold)
            counts[index][(0 if lands_by_turn >= threshold else 2) + lost] += 1

    eligible = len(participants)
    rows: List[Dict[str, Any]] = []
    for threshold, tally in zip(thresholds, counts):
        on_time = {"wins": tally[0], "losses": tally[1]}
        behind = {"wins": tally[2], "losses": tally[3]}
        if not eligible:
            continue
        on_time_games = on_time["wins"] + on_time["losses"]
        behind_games = behind["wins"] + behind["losses"]
        rows.append(
            {
                "threshold": threshold,
                "label": f"{threshold} lands by turn {threshold}",
                "games": eligible,
                "on_time_games": on_time_games,
                "on_time_pct": round(100.0 * on_time_games / eligible, 1),
                "on_time_win_rate": (
                    round(100.0 * on_time["wins"] / on_time_games, 1) if on_time_games else None
                ),
                "behind_games": behind_games,
                "behind_win_rate": (
                    round(100.0 * behind["wins"] / behind_games, 1) if behind_games else None
                ),
            }
        )
    return rows, participants


#: Damage to the opposing player per own turn. The second Aggro threshold
#: applies through 5.5 turns, the second Control threshold through 20% attacks.
PROFILE_CUTOFFS = (1.4, 1.25, 1.0, 1.15)


def _damage_marker(columns: Set[str], alias: str = "s") -> str:
    """SQL true for a game counted the new way; false on a database the
    tracker has not migrated (the dashboard never migrates)."""
    if "damage_to_permanents" in columns:
        return f"{alias}.damage_to_permanents IS NOT NULL"
    return "0"


def _damage_averages_sql(marker: str) -> str:
    """Only event-based games contribute to damage and its pace denominators.

    Keep damage_basis for clients that also read older server responses.
    A sample of zero means unknown damage, even if the stored totals are zero.
    """
    permanents = "s.damage_to_permanents" if marker != "0" else "NULL"
    return f"""
              'new' AS damage_basis,
              COUNT(CASE WHEN {marker} THEN 1 END) AS damage_games,
              ROUND(AVG(CASE WHEN {marker} THEN s.damage_dealt END), 1) AS avg_damage_dealt,
              ROUND(AVG(CASE WHEN {marker} THEN s.damage_taken END), 1) AS avg_damage_taken,
              ROUND(AVG({permanents}), 1) AS avg_damage_to_permanents"""


def _set_aggression_profile(row: Dict[str, Any]) -> None:
    # Aggression is judged by damage pace (damage dealt per one of your
    # turns), not attack frequency: decks that close games through burn or
    # a few big swings attack on well under half their turns but are still
    # aggressive, while grindy decks can attack often and slowly.
    turns = row.pop("damage_player_turns") or 0
    attacks = row.pop("damage_attack_steps") or 0
    damage = row["avg_damage_dealt"]
    damage_per_turn = damage / turns if turns and damage is not None else None
    attacks_per_turn = attacks / turns if turns else 0
    row["damage_per_turn"] = round(damage_per_turn, 2) if damage_per_turn is not None else None
    aggro, aggro_short, control, control_passive = PROFILE_CUTOFFS
    if damage_per_turn is None:
        row["aggression_profile"] = None
    elif damage_per_turn >= aggro or (damage_per_turn >= aggro_short and turns <= 5.5):
        row["aggression_profile"] = "Aggro"
    elif damage_per_turn <= control or (
        attacks_per_turn <= 0.2 and damage_per_turn <= control_passive
    ):
        row["aggression_profile"] = "Control"
    else:
        row["aggression_profile"] = "Midrange"


def _combat_deck_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """Per-deck combat/aggression profile from game_participant_stats.

    No row cap: the Decks table joins these by name, and a cap (this used to
    stop at 40 decks) silently blanked the Profile and combat columns for
    every deck past it — a player with many small decks saw dashes on rows
    with plenty of games. Only the damage figures and profile
    exclude games without reliable damage events.
    """
    marker = _damage_marker(_table_columns(conn, "game_participant_stats"))
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              COALESCE(p.deck_name, '(unknown)') AS deck_name,
              COUNT(*) AS games,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate,
              {_damage_averages_sql(marker)},
              ROUND(AVG(CASE WHEN {marker} THEN s.attack_steps END), 1) AS damage_attack_steps,
              ROUND(AVG(CASE WHEN {marker} THEN g.player_turns END), 1) AS damage_player_turns,
              ROUND(AVG(s.attack_steps), 1) AS avg_attack_steps,
              ROUND(1.0 * SUM(s.attacking_creatures) / NULLIF(SUM(s.attack_steps), 0), 2) AS attackers_per_attack,
              SUM({_combat_observed("attackers_lost", _table_columns(conn, "game_participant_stats"))}) AS attackers_lost,
              SUM({_combat_observed("blockers_lost", _table_columns(conn, "game_participant_stats"))}) AS blockers_lost,
              ROUND(AVG(s.life_gained), 1) AS avg_life_gained,
              ROUND(AVG(g.player_turns), 1) AS avg_player_turns
            FROM games g
            CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            CROSS JOIN game_participant_stats s ON s.participant_id = p.id AND s.game_id = g.id
            WHERE {where}
            GROUP BY COALESCE(p.deck_name, '(unknown)')
            HAVING COUNT(*) > 0
            ORDER BY games DESC, deck_name COLLATE NOCASE
            """,
            params,
        )
    )
    for row in rows:
        _set_aggression_profile(row)
        attackers_lost = int(row.get("attackers_lost") or 0)
        blockers_lost = int(row.get("blockers_lost") or 0)
        row["trade_ratio"] = round(blockers_lost / attackers_lost, 2) if attackers_lost else None
    return rows


#: Interaction stat columns averaged per side on the deck page. Mirrors every
#: row of the game page's Combat & Resources section.
_INTERACTION_STAT_COLUMNS = (
    "attack_steps",
    "attacking_creatures",
    "attackers_lost",
    "blocking_creatures",
    "blockers_lost",
    "damage_dealt",
    "damage_taken",
    "damage_to_permanents",
    "life_lost",
    "self_damage",
    "life_paid",
    "life_gained",
    "poison_added",
    "cards_played",
    "cards_drawn",
    "cards_discarded",
    "cards_milled",
    "cards_exiled",
    "library_remaining",
    "removal_played",
    "removal_drawn",
    "wipes_played",
    "wipes_drawn",
    "bounces_played",
    "bounces_drawn",
    "counters_played",
    "counters_drawn",
    "creatures_removed",
    "noncreatures_removed",
    "creatures_bounced",
    "noncreatures_bounced",
    "lands_lost",
    "lands_replaced",
    "tokens_created",
    "tokens_destroyed",
    "tokens_sacrificed",
    "tokens_exiled",
    "scries",
    "scry_cards",
    "scry_top",
    "scry_bottom",
)


#: Only these values require Arena's damage events. Life lost and life gained
#: are measured independently from life totals across the entire history.
_DAMAGE_STAT_COLUMNS = (
    "damage_dealt",
    "damage_taken",
    "self_damage",
    "damage_to_permanents",
    "life_paid",
)


def _interaction_deck_profile(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Optional[Dict[str, Any]]:
    """Per-game interaction averages for both seats, mirroring the game page.

    SQLite's AVG ignores NULLs, so games recorded before each stat existed
    simply don't dilute the averages. A side's "counters landed" is the OTHER
    side's spells_countered (their spells that this side's counters stopped);
    opponent drawn columns stay NULL — their draws are hidden information.
    """
    select_parts = ["COUNT(s.removal_played) AS games_tracked", "COUNT(*) AS games"]
    # A column added by a migration the tracker has not run on this database
    # yet reads as NULL (a dash), never as an error.
    present = _table_columns(conn, "game_participant_stats")
    marker = _damage_marker(present)
    select_parts.append(f"COUNT(CASE WHEN {marker} THEN 1 END) AS damage_games")
    for prefix, alias in (("p", "s"), ("o", "os")):
        test = marker if alias == "s" else f"{marker} AND {_damage_marker(present, alias)}"
        for column in _INTERACTION_STAT_COLUMNS:
            value = f"{alias}.{column}" if column in present else "NULL"
            if column in ("attackers_lost", "blockers_lost", "blocking_creatures"):
                value = _combat_observed(column, present, alias)
            if column in _DAMAGE_STAT_COLUMNS:
                # Both seats are recounted together. Guard partial records too.
                value = f"CASE WHEN {test} THEN {value} END"
                if column in ("damage_to_permanents", "life_paid"):
                    select_parts.append(f"COUNT({value}) AS {prefix}_{column}_known")
            select_parts.append(f"ROUND(AVG({value}), 2) AS {prefix}_{column}")
        other = "os" if alias == "s" else "s"
        select_parts.append(f"ROUND(AVG({other}.spells_countered), 2) AS {prefix}_counters_landed")
        select_parts.append(
            f"""ROUND(AVG(CASE
              WHEN {alias}.counters_played IS NOT NULL
               AND {other}.spells_countered IS NOT NULL
              THEN MAX(0, {alias}.counters_played - {other}.spells_countered)
            END), 2) AS {prefix}_counters_failed"""
        )
        select_parts.append(
            f"""ROUND(AVG(CASE WHEN {alias}.lands_lost IS NOT NULL
              THEN MAX(0, {alias}.lands_lost - COALESCE({alias}.lands_replaced, 0))
            END), 2) AS {prefix}_lands_unreplaced"""
        )
        select_parts.append(
            f"ROUND(100.0 * SUM({alias}.lands_replaced) / NULLIF(SUM({alias}.lands_lost), 0), 0)"
            f" AS {prefix}_land_replacement_pct"
        )
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT {', '.join(select_parts)}
            FROM games g
            CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            CROSS JOIN game_participant_stats s ON s.participant_id = p.id AND s.game_id = g.id
            LEFT JOIN participants op ON op.game_id = g.id AND op.role = 'opponent'
            LEFT JOIN game_participant_stats os
              ON os.game_id = g.id AND os.participant_id = op.id
            WHERE {where}
            """,
            params,
        )
    )
    if not rows or not int(rows[0].get("games_tracked") or 0):
        return None
    row = rows[0]
    for prefix in ("p", "o"):
        for column in ("damage_to_permanents", "life_paid"):
            # Life paid can remain unknown even after a successful recount.
            if row[f"{prefix}_{column}_known"] < row["damage_games"]:
                row[f"{prefix}_{column}"] = None
    side_keys = list(_INTERACTION_STAT_COLUMNS) + [
        "counters_landed",
        "counters_failed",
        "lands_unreplaced",
        "land_replacement_pct",
    ]
    return {
        "games_tracked": row["games_tracked"],
        "damage_basis": "new",
        "damage_games": row["damage_games"],
        "games": int(row.get("games") or 0),
        "player": {key: row.get(f"p_{key}") for key in side_keys},
        "opponent": {key: row.get(f"o_{key}") for key in side_keys},
    }


def _game_library_events(conn: sqlite3.Connection, game_id: str) -> List[Dict[str, Any]]:
    """Every scry (later: surveil) of one game, in order, with the player's
    card names decoded; the opponent's rows carry counts only."""
    try:
        rows = _dict_rows(
            conn.execute(
                """
                SELECT le.id, p.role, le.turn_number, le.kind, le.looked, le.kept_top,
                       le.bottomed, le.to_graveyard, le.source_card,
                       le.top_names, le.bottom_names
                FROM game_library_events le
                LEFT JOIN participants p ON p.id = le.participant_id
                WHERE le.game_id = ?
                ORDER BY le.id
                """,
                (game_id,),
            )
        )
    except sqlite3.OperationalError:
        return []
    for row in rows:
        for key in ("top_names", "bottom_names"):
            raw = row.get(key)
            try:
                parsed = json.loads(raw) if raw else None
            except (TypeError, ValueError):
                parsed = None
            row[key] = parsed if isinstance(parsed, list) else None
    return rows


def _deck_mode_splits(match_rows: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Match-level records split by queue for a deck's matches.

    Standard constructed decks get Ranked/Unranked and Best-of-1/Best-of-3
    splits. Brawl decks get Competitive Brawl (the ranked Brawl queue) vs
    casual Brawl. Every other family — Historic, Explorer, Timeless, Alchemy,
    Draft, Sealed, events — contributes nothing, per design.
    """
    buckets: Dict[str, List[Dict[str, Any]]] = {
        "ranked": [],
        "unranked": [],
        "bo1": [],
        "bo3": [],
        "brawl_competitive": [],
        "brawl_casual": [],
    }
    for row in match_rows:
        normalized = normalize_match_format(
            str(row.get("raw_format") or ""), default_best_of=int(row.get("best_of") or 1)
        )
        if normalized.is_brawl:
            key = "brawl_competitive" if "(Ranked)" in normalized.label else "brawl_casual"
            buckets[key].append(row)
            continue
        if normalized.family != "standard":
            continue
        buckets["ranked" if "(Ranked)" in normalized.label else "unranked"].append(row)
        buckets["bo3" if int(normalized.best_of or 1) >= 3 else "bo1"].append(row)

    def summarize(key: str) -> Optional[Dict[str, Any]]:
        return _summarize_match_results(buckets[key]) if buckets[key] else None

    standard = {key: summarize(key) for key in ("ranked", "unranked", "bo1", "bo3")}
    brawl = {
        "competitive": summarize("brawl_competitive"),
        "casual": summarize("brawl_casual"),
    }
    splits: Dict[str, Any] = {}
    if any(standard.values()):
        splits["standard"] = standard
    if any(brawl.values()):
        splits["brawl"] = brawl
    return splits or None


def _combat_split_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """Combat aggregates split by game outcome (wins vs losses)."""
    marker = _damage_marker(_table_columns(conn, "game_participant_stats"))
    return _dict_rows(
        conn.execute(
            f"""
            SELECT
              CASE WHEN g.outcome = 'win' THEN 'Wins' ELSE 'Losses' END AS split,
              COUNT(*) AS games,
              {_damage_averages_sql(marker)},
              ROUND(AVG(s.attack_steps), 1) AS avg_attack_steps,
              ROUND(AVG(s.life_gained), 1) AS avg_life_gained,
              ROUND(AVG(s.cards_drawn), 1) AS avg_cards_drawn,
              ROUND(AVG(s.cards_discarded + s.cards_milled), 1) AS avg_cards_denied,
              ROUND(AVG(g.duration_seconds), 0) AS avg_duration_seconds
            FROM games g
            CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            CROSS JOIN game_participant_stats s ON s.participant_id = p.id AND s.game_id = g.id
            WHERE {where} AND g.outcome IN ('win', 'loss')
            GROUP BY split
            ORDER BY split = 'Wins' DESC
            """,
            params,
        )
    )


#: SQL tests for the matches of an optional game mode the dashboard hides
#: while Settings → Saved game modes leaves it off (legacy rows, from
#: before those games were left out, must not count). Ticked, its games are
#: history like any other.
_HIDDEN_MODE_SQL: Dict[str, Tuple[str, ...]] = {
    "jump_in": ("mj.format LIKE 'Jump!_In%' ESCAPE '!'",),
    "midweek_magic": (
        "mj.format LIKE 'MWM%'",
        "mj.format LIKE 'Midweek%'",
        "COALESCE(mj.queue, '') LIKE 'MWM%'",
        "COALESCE(mj.event_name, '') LIKE 'MWM%'",
    ),
}

#: Bumped by ``note_tracking_changed``; the saved modes are read again then,
#: and otherwise at most every ``_SAVED_MODES_TTL`` seconds (a hand edit).
_tracking_generation = 0
_SAVED_MODES_TTL = 30.0
_saved_modes_memo: Optional[Tuple[int, float, Dict[str, bool]]] = None


def note_tracking_changed() -> None:
    """Settings → Saved game modes changed: read it again on the next page."""
    global _tracking_generation, _saved_modes_memo
    _tracking_generation += 1
    _saved_modes_memo = None


def _saved_modes() -> Dict[str, bool]:
    """Which optional game modes are saved (``settings.tracked_modes``)."""
    global _saved_modes_memo
    memo = _saved_modes_memo
    now = time.monotonic()
    if memo is not None and memo[0] == _tracking_generation and memo[1] > now:
        return memo[2]
    try:
        modes = tracked_modes()
    except Exception:  # noqa: BLE001 - an unreadable settings file keeps the defaults
        modes = dict(TRACKED_MODE_DEFAULTS)
    _saved_modes_memo = (_tracking_generation, now + _SAVED_MODES_TTL, modes)
    return modes


def _hidden_mode_keys() -> Tuple[str, ...]:
    """The modes whose games pages hide right now, for the cache fingerprint."""
    saved = _saved_modes()
    return tuple(mode for mode in _HIDDEN_MODE_SQL if not saved.get(mode, False))


def _untracked_match_sql() -> Optional[str]:
    """A test on ``matches mj`` for the matches pages hide, or None for none."""
    tests = [test for mode in _hidden_mode_keys() for test in _HIDDEN_MODE_SQL[mode]]
    return "(" + " OR ".join(tests) + ")" if tests else None


def _format_mode_saved(*values: Any) -> bool:
    """True for a format of an optional mode that is switched on in every mode it belongs to.

    The UI keeps Midweek Magic, Momir and Welcome Deck Duels out of its
    format lists as a safeguard; a row marked ``saved_mode`` is shown anyway.
    """
    modes = [
        mode
        for mode, test in (
            ("midweek_magic", is_midweek_format),
            ("momir", is_momir_format),
            ("welcome_deck", is_welcome_deck_format),
        )
        if any(test(str(value or "")) for value in values)
    ]
    saved = _saved_modes()
    return bool(modes) and all(saved.get(mode, False) for mode in modes)


#: A Direct Challenge (friend) match, any variant, the way
#: ``format_normalizer.is_direct_challenge_format`` reads it: letters and
#: digits of the format, queue or event name, without case.
_DIRECT_CHALLENGE_TEXT_SQL = (
    "REPLACE(REPLACE(REPLACE(COALESCE(mc.format, '') || '|' || COALESCE(mc.queue, '')"
    " || '|' || COALESCE(mc.event_name, ''), '_', ''), ' ', ''), '-', '')"
)
_DIRECT_CHALLENGE_MATCH_SQL = (
    f"({_DIRECT_CHALLENGE_TEXT_SQL} LIKE '%directgame%'"
    f" OR {_DIRECT_CHALLENGE_TEXT_SQL} LIKE '%directchallenge%')"
)


def _has_untracked_matches(db_path: Path, match_sql: str) -> bool:
    """Whether any match of a hidden mode lingers in this database. True
    when it cannot be told."""
    try:
        db_uri = Path(db_path).expanduser().resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(db_uri, uri=True)) as conn:
            conn.execute("PRAGMA query_only = ON")
            return (
                conn.execute(f"SELECT 1 FROM matches mj WHERE {match_sql} LIMIT 1").fetchone()
                is not None
            )
    except (sqlite3.Error, OSError):
        return True


def _games_filter(
    deck: Optional[str],
    fmt: Optional[str],
    days: Optional[int],
    since: Optional[str] = None,
    until: Optional[str] = None,
    *,
    db_path: Optional[Path] = None,
) -> Tuple[str, List[Any]]:
    """WHERE fragment (referencing games alias `g`) plus bound params.

    Jump In and Midweek Magic games are hidden from every aggregate while
    Settings → Saved game modes leaves them off, even if legacy rows
    linger in the database. That test runs for every game in every statement
    of a page, so with ``db_path`` it is asked once up front and left out
    when the database holds no such match.
    """
    clauses: List[str] = []
    untracked_sql = _untracked_match_sql()
    if untracked_sql and (db_path is None or _has_untracked_matches(db_path, untracked_sql)):
        clauses.append(
            f"""NOT EXISTS (
          SELECT 1 FROM matches mj
          WHERE mj.id = g.match_id AND {untracked_sql}
        )"""
        )
    params: List[Any] = []
    if deck:
        # An id list read from the (role, deck_name) index, so a statement
        # starts from this deck's games instead of testing every game ever
        # recorded. "(unknown)" is the label of games with no deck name.
        name_test = (
            "(pf.deck_name = ? OR pf.deck_name IS NULL)"
            if deck == "(unknown)"
            else "pf.deck_name = ?"
        )
        clauses.append(
            f"""g.id IN (
              SELECT pf.game_id FROM participants pf
              WHERE pf.role = 'player' AND {name_test}
            )"""
        )
        params.append(deck)
    if fmt:
        clauses.append(
            """EXISTS (
              SELECT 1 FROM matches mf
              WHERE mf.id = g.match_id AND COALESCE(mf.format, '(unknown)') = ?
            )"""
        )
        params.append(fmt)
    if days:
        # The one place a page reads the clock; the response cache is told
        # (see _clock_valid_until), so add any other there too.
        _note_clock_window(days)
        clauses.append(f"{_GAME_TIME_SQL.format(alias='g.')} >= ?")
        params.append(_day_window_start(days, datetime.now()).isoformat(timespec="seconds"))
    if since:
        clauses.append("COALESCE(g.started_at, g.ended_at) >= ?")
        params.append(f"{since}T00:00:00" if len(since) == 10 else since)
    if until:
        clauses.append("COALESCE(g.started_at, g.ended_at) <= ?")
        params.append(f"{until}T23:59:59" if len(until) == 10 else until)
    return " AND ".join(clauses) or "1 = 1", params


def _win_rate(wins: int, losses: int) -> Optional[float]:
    decided = wins + losses
    return round(100.0 * wins / decided, 1) if decided else None


def _rank_score(rank_class: str, rank_level: int, rank_step: int, rank_steps: int) -> int:
    """Return a chartable score across Bronze through Mythic."""
    class_index = _CONSTRUCTED_RANK_ORDER.get(rank_class, 0)
    if rank_class == "Mythic":
        return class_index * 4 * rank_steps
    level_progress = max(0, min(3, 4 - rank_level))
    return class_index * 4 * rank_steps + level_progress * rank_steps + rank_step


def _grouped_format_rows(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Format performance grouped by display label.

    Midweek Magic events are omitted while Settings → Saved game modes leaves
    them off. The second return value remains an empty compatibility
    field for older dashboard clients.
    """
    hide_midweek = "midweek_magic" in _hidden_mode_keys()
    # Both pages need all queues for the shares. Only timed games count toward averages.
    raw_rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              COALESCE(m.format, '(unknown)') AS raw_format,
              COALESCE(m.best_of, 1) AS best_of,
              COUNT(*) AS games,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              SUM(g.duration_seconds) AS duration_seconds,
              COUNT(g.duration_seconds) AS timed_games
            FROM games g
            JOIN matches m ON m.id = g.match_id
            WHERE {where}
            GROUP BY m.format, m.best_of
            """,
            params,
        )
    )
    top: Dict[str, Dict[str, Any]] = {}

    def _accumulate(bucket: Dict[str, Dict[str, Any]], label: str, row: Dict[str, Any]) -> None:
        entry = bucket.setdefault(
            label,
            {"format_label": label, "games": 0, "wins": 0, "losses": 0, "raw_formats": []},
        )
        entry["games"] += int(row["games"] or 0)
        entry["wins"] += int(row["wins"] or 0)
        entry["losses"] += int(row["losses"] or 0)
        entry["timed_games"] = entry.get("timed_games", 0) + row["timed_games"]
        entry["duration_seconds"] = entry.get("duration_seconds", 0) + (
            row["duration_seconds"] or 0
        )
        if row["raw_format"] not in entry["raw_formats"]:
            entry["raw_formats"].append(row["raw_format"])

    for row in raw_rows:
        normalized = normalize_match_format(
            row["raw_format"], default_best_of=int(row["best_of"] or 1)
        )
        if normalized.is_midweek and hide_midweek:
            continue
        _accumulate(top, normalized.label, row)

    def _finish(bucket: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
        rows = []
        for entry in bucket.values():
            entry["win_rate"] = _win_rate(entry["wins"], entry["losses"])
            if not entry["timed_games"]:
                entry["duration_seconds"] = None
            if _format_mode_saved(entry["format_label"], *entry["raw_formats"]):
                entry["saved_mode"] = True
            entry["raw_formats"] = ", ".join(sorted(entry["raw_formats"]))
            rows.append(entry)
        rows.sort(key=lambda item: (-item["games"], item["format_label"]))
        return rows

    return _finish(top), []


def _deck_visuals(
    conn: sqlite3.Connection, deck_names: Optional[Iterable[Any]] = None
) -> Dict[str, Dict[str, Any]]:
    """The card that stands for each deck (its most-played nonland card).

    ``deck_names`` limits the work to the decks a page shows; a deck's card
    is judged from its whole history either way.

    Played cards outrank opening-hand and drawn cards, and nonlands outrank
    lands, so a deck that has played any nonland card is settled by its
    played cards alone. Only the decks that have not (no plays recorded, or
    only lands) read their openers and draws as well.
    """
    if deck_names is not None:
        deck_names = list(deck_names)
    rows: Dict[str, Dict[str, Any]] = {}
    for deck_filter, deck_params in _deck_name_filters(deck_names, missing_as_unknown=True):
        for row in _deck_visual_rows(conn, deck_filter, deck_params, played_only=True):
            if (row.get("type_category") or "Other") != "Land":
                rows[row["deck_name"]] = row
    if deck_names is None:
        every_deck = [
            str(row[0])
            for row in conn.execute(
                "SELECT DISTINCT COALESCE(deck_name, '(unknown)') FROM participants "
                "WHERE role = 'player'"
            )
        ]
    else:
        every_deck = [str(name) for name in deck_names if name is not None]
    unsettled = [name for name in every_deck if name not in rows]
    for deck_filter, deck_params in _deck_name_filters(unsettled, missing_as_unknown=True):
        for row in _deck_visual_rows(conn, deck_filter, deck_params):
            rows[row["deck_name"]] = row
    visuals: Dict[str, Dict[str, Any]] = {}
    for deck_name, row in rows.items():
        card_name = row.get("card_name") or _clean_card_name(row.get("display_name"))
        image_url = _card_image_url(row.get("arena_id"), card_name)
        # New sets often reach Scryfall before their Arena-ID mapping does;
        # the by-name URL is the client's fallback when the arena URL 404s.
        fallback_url = _card_image_url(None, card_name) if row.get("arena_id") else None
        visuals[deck_name] = {
            "card_id": row.get("card_id"),
            "card_name": card_name,
            "type_category": row.get("type_category") or "Other",
            "image_url": image_url,
            "image_fallback_url": fallback_url if fallback_url != image_url else None,
            "source": "local_metadata",
        }
    return visuals


#: (card table, alias, how often a card counts, source rank) per kind of
#: evidence for a deck's card, best first.
_DECK_VISUAL_SOURCES = (
    ("game_card_summary", "s", "SUM(COALESCE(s.played_count, 0))", 1),
    ("game_opening_hand_cards", "h", "COUNT(*)", 2),
    ("game_drawn_cards", "d", "COUNT(*)", 3),
)


def _deck_visual_rows(
    conn: sqlite3.Connection,
    deck_filter: str,
    deck_params: List[Any],
    *,
    played_only: bool = False,
) -> List[Dict[str, Any]]:
    """Each deck's best-ranked card: nonlands first, then played over opener
    over drawn, then the most often seen. ``played_only`` reads played
    nonland cards alone (the caller keeps no land from that pass), which
    leaves the lands, a third of the rows, out of the grouping."""
    sources = _DECK_VISUAL_SOURCES[:1] if played_only else _DECK_VISUAL_SOURCES
    nonland = "\n                AND COALESCE({alias}.type_category, 'Other') != 'Land'"
    candidates = "\n              UNION ALL\n".join(
        f"""              SELECT
                COALESCE(p.deck_name, '(unknown)') AS deck_name,
                {alias}.card_id,
                {alias}.display_name,
                COALESCE({alias}.type_category, 'Other') AS type_category,
                {activity} AS activity_count,
                {rank} AS source_rank
              FROM participants p
              JOIN {table} {alias} ON {alias}.participant_id = p.id
              WHERE p.role = 'player'{deck_filter}{nonland.format(alias=alias) if played_only else ""}
              GROUP BY p.deck_name, {alias}.card_id, {alias}.display_name, {alias}.type_category"""
        for table, alias, activity, rank in sources
    )
    return _dict_rows(
        conn.execute(
            f"""
            WITH candidate_cards AS (
{candidates}
            ),
            ranked AS (
              SELECT
                deck_name,
                card_id,
                display_name,
                type_category,
                activity_count,
                ROW_NUMBER() OVER (
                  PARTITION BY deck_name
                  ORDER BY
                    CASE WHEN type_category = 'Land' THEN 1 ELSE 0 END,
                    source_rank,
                    activity_count DESC,
                    display_name,
                    type_category,
                    COALESCE(card_id, -1)
                ) AS rank
              FROM candidate_cards
              WHERE display_name IS NOT NULL AND TRIM(display_name) != ''
            )
            SELECT
              r.deck_name,
              r.card_id,
              r.display_name,
              r.type_category,
              c.name AS card_name,
              c.arena_id
            FROM ranked r
            LEFT JOIN cards c ON c.id = r.card_id
            WHERE r.rank = 1
            """,
            deck_params * len(sources),
        )
    )


def _deck_color_map(
    conn: sqlite3.Connection, deck_names: Optional[Iterable[Any]] = None
) -> Dict[str, str]:
    """WUBRG colors per deck, judged lands-first from real casting requirements.

    Preferred evidence is the newest registered decklist (a game 2 or 3's
    sideboarded list only when the deck has nothing else); decks tracked before
    decklist capture existed fall back to the cards they were observed
    playing (max copies seen in any one game as the quantity). Both paths
    feed _score_deck_colors: land identities dominate, only strictly
    required pips count for spells, and single-card colors are ignored.

    ``deck_names`` limits the work to the decks a page shows. The observed
    cards are read only for decks the decklists left without colors, so a
    history recorded entirely with decklists never scans them.
    """
    if not _table_exists(conn, "cards"):
        return {}
    has_mana = "mana_cost" in {row[1] for row in conn.execute("PRAGMA table_info(cards)")}
    cost_column = 'c."mana_cost"' if has_mana else "NULL"
    result: Dict[str, str] = {}
    if deck_names is not None:
        deck_names = list(deck_names)
    deck_filters = _deck_name_filters(deck_names)
    if _table_exists(conn, "game_deck_cards"):
        latest: List[Any] = []
        try:
            for deck_filter, deck_params in deck_filters:
                latest.extend(
                    conn.execute(
                        f"""
                        SELECT deck_name, game_id FROM (
                          SELECT
                            p.deck_name AS deck_name,
                            p.game_id AS game_id,
                            ROW_NUMBER() OVER (
                              PARTITION BY p.deck_name
                              ORDER BY
                                CASE WHEN {_REGISTERED_LIST_SQL} THEN 0 ELSE 1 END,
                                COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
                            ) AS rn
                          FROM participants p
                          JOIN games g ON g.id = p.game_id
                          WHERE p.role = 'player' AND COALESCE(p.deck_name, '') != ''
                            {deck_filter}
                            AND EXISTS (
                              SELECT 1 FROM game_deck_cards dc
                              WHERE dc.participant_id = p.id AND dc.deck_zone = 'deck'
                            )
                        ) WHERE rn = 1
                        """,
                        deck_params,
                    ).fetchall()
                )
        except sqlite3.OperationalError:
            latest = []
        for deck_name, game_id in latest:
            card_rows = conn.execute(
                f"""
                SELECT dc.type_category, {cost_column}, c.color_identity, dc.quantity
                FROM game_deck_cards dc
                JOIN participants p ON p.id = dc.participant_id AND p.role = 'player'
                LEFT JOIN cards c ON c.id = dc.card_id
                WHERE dc.game_id = ? AND dc.deck_zone = 'deck'
                """,
                (game_id,),
            ).fetchall()
            result[str(deck_name)] = _score_deck_colors(card_rows)
    # Decks with no captured decklist (tracked before submitted-deck capture,
    # or scoring empty above): judge from the cards they were seen playing.
    observed: List[Any] = []
    try:
        if deck_names is None:
            candidates = [
                str(row[0])
                for row in conn.execute(
                    "SELECT DISTINCT deck_name FROM participants "
                    "WHERE role = 'player' AND COALESCE(deck_name, '') != ''"
                )
            ]
        else:
            candidates = [str(name) for name in deck_names if name]
        uncolored = [name for name in candidates if not result.get(name)]
        for deck_filter, deck_params in _deck_name_filters(uncolored):
            observed.extend(
                conn.execute(
                    f"""
                    SELECT
                      p.deck_name,
                      s.type_category,
                      {("MAX(c.mana_cost)" if has_mana else "NULL")} AS mana_cost,
                      MAX(c.color_identity) AS color_identity,
                      MAX(s.played_count) AS copies
                    FROM participants p
                    JOIN game_card_summary s ON s.participant_id = p.id
                    LEFT JOIN cards c ON c.id = s.card_id
                    WHERE p.role = 'player' AND COALESCE(p.deck_name, '') != ''
                      {deck_filter}
                      AND s.played_count > 0
                    GROUP BY p.deck_name, s.display_name, s.type_category
                    """,
                    deck_params,
                ).fetchall()
            )
    except sqlite3.OperationalError:
        observed = []
    observed_by_deck: Dict[str, List[Any]] = {}
    for deck_name, type_category, mana_cost, identity, copies in observed:
        observed_by_deck.setdefault(str(deck_name), []).append(
            (type_category, mana_cost, identity, int(copies or 1))
        )
    for deck_name, rows in observed_by_deck.items():
        if not result.get(deck_name):
            result[deck_name] = _score_deck_colors(rows)
    return result


def _participant_deck_color_map(
    conn: sqlite3.Connection, participant_ids: Iterable[Any]
) -> Dict[str, str]:
    """WUBRG colors from each game's submitted player deck snapshot: read
    from ``game_derived`` where a game has a current row, computed otherwise.
    A game that submitted no decklist is absent from the result either way.
    """
    ids = list(dict.fromkeys(str(value) for value in participant_ids if value))
    if not ids:
        return {}
    stored = game_derived.load_by_participant(conn, ids)
    result = {pid: row.deck_colors for pid, row in stored.items() if row.deck_colors is not None}
    missing = [pid for pid in ids if pid not in stored]
    if missing:
        result.update(_compute_participant_deck_color_map(conn, missing))
    return result


def _compute_participant_deck_color_map(
    conn: sqlite3.Connection, participant_ids: Iterable[Any]
) -> Dict[str, str]:
    """WUBRG colors from each game's submitted player deck snapshot.

    A deck name can represent several revisions, especially during a draft.
    Game-list rows therefore cannot use ``_deck_color_map``, which intentionally
    describes the newest revision of each named deck for deck-level pages.
    """
    participant_ids = list(dict.fromkeys(str(value) for value in participant_ids if value))
    if (
        not participant_ids
        or not _table_exists(conn, "cards")
        or not _table_exists(conn, "game_deck_cards")
    ):
        return {}
    has_mana = "mana_cost" in {row[1] for row in conn.execute("PRAGMA table_info(cards)")}
    cost_column = 'c."mana_cost"' if has_mana else "NULL"
    rows_by_participant: Dict[str, List[Any]] = {}
    # Stay below SQLite's variable limit when All Games contains a long history.
    for placeholders, chunk in _in_chunks(participant_ids):
        try:
            rows = conn.execute(
                f"""
                SELECT
                  dc.participant_id,
                  dc.type_category,
                  {cost_column},
                  c.color_identity,
                  dc.quantity
                FROM game_deck_cards dc
                LEFT JOIN cards c ON c.id = dc.card_id
                WHERE dc.deck_zone = 'deck'
                  AND dc.participant_id IN ({placeholders})
                """,
                chunk,
            ).fetchall()
        except sqlite3.OperationalError:
            return {}
        for participant_id, type_category, mana_cost, identity, copies in rows:
            rows_by_participant.setdefault(str(participant_id), []).append(
                (type_category, mana_cost, identity, copies)
            )
    return {
        participant_id: _score_deck_colors(rows)
        for participant_id, rows in rows_by_participant.items()
    }


def _decks_without_game_colors(
    rows: Iterable[Dict[str, Any]], game_deck_colors: Dict[str, str]
) -> Set[str]:
    """Deck names of the game rows whose own submitted decklist gave no
    colors: the only rows that fall back to the deck-level color map."""
    return {
        str(row.get("deck_name") or "")
        for row in rows
        if not game_deck_colors.get(str(row.get("player_participant_id")))
    }


def _empty_deck_visual(deck_name: str) -> Dict[str, Any]:
    return {
        "card_id": None,
        "card_name": deck_name,
        "type_category": "Other",
        "image_url": None,
        "image_fallback_url": None,
        "source": "deck_name",
    }


def _split_card_index(conn: sqlite3.Connection) -> Dict[str, str]:
    """face name (either half) -> full "Front // Back" name, from the card
    dimension. One small query instead of a LIKE scan per decklist row."""
    index: Dict[str, str] = {}
    try:
        rows = conn.execute(
            "SELECT name FROM cards WHERE name LIKE '% // %' ORDER BY LENGTH(name)"
        ).fetchall()
    except sqlite3.OperationalError:
        return index
    for (name,) in rows:
        full = str(name)
        for face in full.split(" // "):
            face = face.strip()
            if face:
                # Longest full name wins, matching the old ORDER BY LENGTH DESC.
                index[face] = full
    return index


def _arena_export_card_name(
    conn: sqlite3.Connection,
    display_name: str,
    split_index: Optional[Dict[str, str]] = None,
) -> str:
    """Prefer the full split-card name already known to the card dimension."""
    clean_name = _clean_card_name(display_name) or display_name
    if " // " in clean_name:
        return clean_name
    if split_index is None:
        split_index = _split_card_index(conn)
    return split_index.get(clean_name, clean_name)


def _deck_export_snapshot(
    conn: sqlite3.Connection,
    where: str,
    params: List[Any],
    deck_name: str,
) -> Dict[str, Any]:
    """Return an exact Arena export from the newest registered deck snapshot
    (a post-board game's only when no game in view registered a list)."""
    unavailable = {
        "available": False,
        "source_game_id": None,
        "main_deck": [],
        "sideboard": [],
        "text": None,
    }
    if not _table_exists(conn, "game_deck_cards"):
        return unavailable
    source = conn.execute(
        f"""
        SELECT g.id
        FROM games g
        JOIN matches m ON m.id = g.match_id
        WHERE {where}
          AND EXISTS (
            SELECT 1
            FROM game_deck_cards dc
            JOIN participants dp ON dp.id = dc.participant_id AND dp.role = 'player'
            WHERE dc.game_id = g.id
          )
        ORDER BY
          CASE WHEN {_REGISTERED_LIST_SQL} THEN 0 ELSE 1 END,
          COALESCE(m.started_at, g.started_at, g.ended_at) DESC,
          CASE WHEN g.game_number = 1 THEN 0 ELSE 1 END,
          COALESCE(g.started_at, g.ended_at) ASC
        LIMIT 1
        """,
        params,
    ).fetchone()
    if source is None:
        return unavailable

    source_game_id = str(source[0])
    grouped: Dict[str, Dict[str, Dict[str, Any]]] = {"deck": {}, "sideboard": {}}
    split_index = _split_card_index(conn)
    for row in _dict_rows(
        conn.execute(
            """
            SELECT
              dc.deck_zone,
              dc.display_name,
              COALESCE(dc.type_category, 'Other') AS type_category,
              dc.quantity
            FROM game_deck_cards dc
            JOIN participants p ON p.id = dc.participant_id AND p.role = 'player'
            WHERE dc.game_id = ?
            ORDER BY dc.id
            """,
            (source_game_id,),
        )
    ):
        deck_zone = str(row.get("deck_zone") or "")
        if deck_zone not in grouped:
            continue
        card_name = _arena_export_card_name(conn, str(row["display_name"]), split_index)
        card = grouped[deck_zone].setdefault(
            card_name,
            {
                "quantity": 0,
                "type_category": str(row.get("type_category") or "Other"),
            },
        )
        card["quantity"] += int(row.get("quantity") or 0)

    main_deck = [{"display_name": name, **card} for name, card in grouped["deck"].items()]
    sideboard = [{"display_name": name, **card} for name, card in grouped["sideboard"].items()]
    if not main_deck:
        return unavailable

    lines = ["About", f"Name {deck_name}", "", "Deck"]
    lines.extend(f"{row['quantity']} {row['display_name']}" for row in main_deck)
    if sideboard:
        lines.extend(["", "Sideboard"])
        lines.extend(f"{row['quantity']} {row['display_name']}" for row in sideboard)
    return {
        "available": True,
        "source_game_id": source_game_id,
        "main_deck": main_deck,
        "sideboard": sideboard,
        "text": "\n".join(lines),
    }


def _with_commander_block(text: Optional[str], commanders: List[Dict[str, Any]]) -> Optional[str]:
    """Insert an Arena-format Commander section into a Brawl deck export.

    Arena's submitted decklist omits the commander (it lives in the command
    zone), so without this an imported export recreates a 99-card deck.
    Set/collector codes aren't recorded for commanders; Arena's importer
    resolves plain names fine."""
    if not text or not commanders or "\nCommander\n" in text:
        return text
    marker = "\n\nDeck\n"
    if marker not in text:
        return text
    block = "Commander\n" + "\n".join(f"1 {entry['card_name']}" for entry in commanders)
    head, tail = text.split(marker, 1)
    return f"{head}\n\n{block}{marker}{tail}"


#: The 30 newest games in view, picked before their per-game columns are
#: read: sorting whole rows and then keeping 30 ran every correlated subquery
#: (opponent colours, commanders, turn times) once per game in view. Games
#: first, so an unfiltered view walks the ``started_at`` index and stops at 30.
_NEWEST_GAMES_CTE = """WITH newest AS (
                  SELECT g.id AS game_id, p.id AS participant_id
                  FROM games g
                  CROSS JOIN matches m ON m.id = g.match_id
                  CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                  WHERE {where}
                  ORDER BY g.started_at DESC
                  LIMIT 30
                )"""


def _trend_rows(
    conn: sqlite3.Connection, where: str, params: List[Any], limit: str
) -> List[Dict[str, Any]]:
    """The decided games the trend is drawn from, oldest first."""
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              g.id AS game_id,
              COALESCE(g.started_at, g.ended_at) AS started_at,
              g.outcome
            FROM games g
            WHERE {where} AND g.outcome IN ('win', 'loss')
            ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
            {limit}
            """,
            params,
        )
    )
    rows.reverse()
    return rows


def _overview_trend(
    conn: sqlite3.Connection,
    db_path: Path,
    deck: Optional[str],
    fmt: Optional[str],
    days: Optional[int],
    games: Optional[int],
    chart_context: bool,
) -> List[Dict[str, Any]]:
    """Keep the trend independent of the page period, retaining deck and format.

    Older clients expect 29 extra games for game counts and no extras for days.
    With chart context we can show up to 30 earlier points and need 29 more
    games to fill the first rolling window. The tracker owns the date boundary.
    """
    where, params = _games_filter(deck, fmt, None if games else days, db_path=db_path)
    if games:
        limit = games + (59 if chart_context else 29)
        rows = _trend_rows(conn, where, params, f"LIMIT {limit}")
        if not chart_context:
            return rows
        earlier, selected = rows[:-games], rows[-games:]
    else:
        selected = _trend_rows(conn, where, params, "")
        if not chart_context or not days or not selected:
            return selected
        # Every game tied at the first timestamp is already in the selection.
        where, params = _games_filter(deck, fmt, None, db_path=db_path)
        stamp = _GAME_TIME_SQL.format(alias="g.")
        earlier = _trend_rows(
            conn, f"{where} AND {stamp} < ?", [*params, selected[0]["started_at"]], "LIMIT 59"
        )
    for row in earlier:
        row["before_range"] = True
    return earlier + selected


def snapshot_trend(
    db_path: Path = DEFAULT_DB_PATH,
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    trend_days: Optional[int] = None,
    trend_games: Optional[int] = None,
    chart_context: bool = False,
) -> List[Dict[str, Any]]:
    """``dashboard_snapshot(...)["trend"]`` for a trend range, without the
    rest of the Overview (which a trend range does not change)."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        conn.execute("BEGIN")
        return _overview_trend(conn, db_path, deck, fmt, trend_days, trend_games, chart_context)


def dashboard_snapshot(
    db_path: Path = DEFAULT_DB_PATH,
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    season: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    trend_days: Optional[int] = None,
    trend_games: Optional[int] = None,
    chart_context: bool = False,
) -> Dict[str, Any]:
    """Return dashboard-friendly aggregate data from SQLite.

    Optional filters narrow aggregates: `deck` matches the player's deck name,
    `fmt` matches the raw queue/format string, and `days` keeps games started
    today or in the N - 1 days before it (whole calendar days, local time:
    `_day_window_start`). A trend range overrides the overview's
    days/since/until range. With chart_context, earlier games carry
    before_range and rank snapshots include the stored match result when available.
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, params = _games_filter(deck, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn, _PageReads(db_uri, conn) as reads:
        conn.execute("PRAGMA query_only = ON")
        summary = conn.execute(
            f"""
            SELECT
              COUNT(*) AS games,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              SUM(g.outcome = 'draw') AS draws,
              ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
            FROM games g
            WHERE {where}
            """,
            params,
        ).fetchone()
        # From here the statements are independent of one another; on a long
        # history they run side by side (``_PageReads``). ``*_read`` is a
        # statement on its way, collected at the end.
        reads.expect(int(conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] or 0))
        player_name_read = reads.call(_dominant_player_name)
        deck_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  COUNT(*) AS games,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate,
                  MAX(COALESCE(g.started_at, g.ended_at)) AS last_played
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where}
                GROUP BY p.deck_name
                ORDER BY games DESC, win_rate DESC
                """,
                params,
            )
        )
        format_rows_read = reads.call(_grouped_format_rows, where, params)
        play_draw_rows_read = reads.rows(
            f"""
                SELECT
                  CASE p.went_first WHEN 1 THEN 'On the play' WHEN 0 THEN 'On the draw' ELSE 'Unknown' END AS play_draw,
                  COUNT(*) AS games,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate,
                  ROUND(AVG(COALESCE(p.mulligans, 0)), 2) AS avg_mulligans
                FROM games g
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where}
                GROUP BY p.went_first
                ORDER BY play_draw
                """,
            params,
        )
        deck_play_draw_rows_read = reads.rows(
            f"""
                SELECT
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  CASE p.went_first WHEN 1 THEN 'On the play' WHEN 0 THEN 'On the draw' ELSE 'Unknown' END AS play_draw,
                  COUNT(*) AS games,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where}
                GROUP BY p.deck_name, p.went_first
                ORDER BY deck_name, play_draw
                """,
            params,
        )
        # The 100 newest games are picked first: joining every game's opener
        # and draws and then keeping 100 read the whole history's cards.
        draw_quality_rows_read = reads.rows(
            f"""
                WITH newest AS (
                  SELECT g.id
                  FROM games g
                  JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                  WHERE {where}
                  GROUP BY g.id
                  ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
                  LIMIT 100
                )
                SELECT
                  g.id AS game_id,
                  COALESCE(g.started_at, g.ended_at) AS started_at,
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  g.outcome,
                  COUNT(seen.display_name) AS cards_seen,
                  COALESCE(SUM(CASE
                    WHEN seen.type_category = 'Land' OR seen.display_name LIKE '%(Land)' THEN 1
                    ELSE 0
                  END), 0) AS lands_seen,
                  ROUND(
                    100.0 * COALESCE(SUM(CASE
                      WHEN seen.type_category = 'Land' OR seen.display_name LIKE '%(Land)' THEN 1
                      ELSE 0
                    END), 0) / NULLIF(COUNT(seen.display_name), 0),
                    1
                  ) AS land_seen_pct,
                  COALESCE(SUM(CASE WHEN seen.source = 'opening' THEN 1 ELSE 0 END), 0) AS opening_cards,
                  COALESCE(SUM(CASE WHEN seen.source = 'draw' THEN 1 ELSE 0 END), 0) AS known_draws
                FROM games g
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                LEFT JOIN (
                  SELECT game_id, participant_id, display_name, type_category, 'opening' AS source
                  FROM game_opening_hand_cards
                  WHERE game_id IN (SELECT id FROM newest)
                  UNION ALL
                  SELECT game_id, participant_id, display_name, type_category, 'draw' AS source
                  FROM game_drawn_cards
                  WHERE game_id IN (SELECT id FROM newest)
                ) seen ON seen.game_id = g.id AND seen.participant_id = p.id
                WHERE g.id IN (SELECT id FROM newest)
                GROUP BY g.id
                ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
                LIMIT 100
                """,
            params,
        )
        opponents_total_read = reads.row(
            f"""
                SELECT COUNT(DISTINCT o.display_name)
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                CROSS JOIN participants o ON o.game_id = g.id AND o.role = 'opponent'
                WHERE {where} AND o.display_name IS NOT NULL AND o.display_name NOT IN ('', 'Opponent')
                """,
            params,
        )
        # Match-level record: a Bo3 counts once (you faced them once), with
        # the match decided by its games — not three separate rows of record.
        # The most faced opponents in view: the People view pages them, and the
        # All Opponents page lists the rest.
        # A match's stored result (``match_results``) decides it when there is one.
        has_results = match_rules.columns_ready(conn)
        won = match_rules.won_sql("ms", "mw", "ml", has_results)
        lost = match_rules.lost_sql("ms", "mw", "ml", has_results)
        top_opponent_rows_read = reads.rows(
            f"""
                SELECT
                  opponent_name,
                  COUNT(*) AS games,
                  SUM({won}) AS wins,
                  SUM({lost}) AS losses,
                  ROUND(100.0 * SUM({won}) / NULLIF(SUM({won}) + SUM({lost}), 0), 1) AS win_rate,
                  MAX(last_started) AS last_played
                FROM (
                  SELECT
                    o.display_name AS opponent_name,
                    g.match_id,
                    SUM(g.outcome = 'win') AS mw,
                    SUM(g.outcome = 'loss') AS ml,
                    {match_rules.stored_max(has_results)} AS ms,
                    MAX(g.started_at) AS last_started
                  FROM games g
                  CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                  CROSS JOIN participants o ON o.game_id = g.id AND o.role = 'opponent'
                  {match_rules.stored_join('g', has_results)}
                  WHERE {where} AND o.display_name IS NOT NULL AND o.display_name NOT IN ('', 'Opponent')
                  GROUP BY o.display_name, g.match_id
                )
                GROUP BY opponent_name
                ORDER BY games DESC, opponent_name
                LIMIT {_TOP_OPPONENTS_LIMIT}
                """,
            params,
        )
        drawn_card_rows_read = reads.rows(
            f"""
                SELECT
                  d.display_name,
                  COALESCE(d.type_category, 'Other') AS type_category,
                  COUNT(*) AS times_drawn,
                  COUNT(DISTINCT g.rowid) AS games_seen
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                CROSS JOIN game_drawn_cards d ON d.participant_id = p.id AND d.game_id = g.id
                WHERE {where}
                GROUP BY d.display_name, d.type_category
                ORDER BY times_drawn DESC, d.display_name
                LIMIT 25
                """,
            params,
            first=True,
        )
        momentum_rows_read = reads.rows(
            f"""
                WITH ordered_games AS (
                  SELECT
                    g.id,
                    g.outcome,
                    p.went_first,
                    p.mulligans,
                    LAG(g.outcome) OVER (
                      ORDER BY COALESCE(g.started_at, g.ended_at), g.id
                    ) AS previous_outcome
                  FROM games g
                  JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                  WHERE {where}
                )
                SELECT
                  CASE previous_outcome WHEN 'win' THEN 'After a win' WHEN 'loss' THEN 'After a loss' END AS split,
                  COUNT(*) AS games,
                  SUM(outcome = 'win') AS wins,
                  SUM(outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(outcome = 'win') / NULLIF(SUM(outcome IN ('win', 'loss')), 0), 1) AS win_rate,
                  ROUND(AVG(COALESCE(mulligans, 0)), 2) AS avg_mulligans,
                  ROUND(100.0 * SUM(went_first = 1) / NULLIF(SUM(went_first IN (0, 1)), 0), 1) AS on_play_pct
                FROM ordered_games
                WHERE previous_outcome IN ('win', 'loss')
                GROUP BY previous_outcome
                ORDER BY split
                """,
            params,
        )
        recent_rows = _dict_rows(
            conn.execute(
                f"""
                {_NEWEST_GAMES_CTE.format(where=where)}
                SELECT
                  g.id AS game_id,
                  g.match_id,
                  g.game_number,
                  g.started_at,
                  g.outcome,
                  g.duration_seconds,
                  g.total_turns,
                  p.id AS player_participant_id,
                  p.deck_size,
                  m.format AS raw_format,
                  m.best_of,
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  p.mulligans,
                  p.went_first,
                  (
                    SELECT SUM(g2.outcome = 'win') FROM games g2
                    WHERE g2.match_id = g.match_id
                  ) AS match_wins,
                  (
                    SELECT SUM(g2.outcome = 'loss') FROM games g2
                    WHERE g2.match_id = g.match_id
                  ) AS match_losses{_match_result_column(conn)},
                  (
                    SELECT po.display_name FROM participants po
                    WHERE po.game_id = g.id AND po.role = 'opponent'
                  ) AS opponent_name,
                  (
                    SELECT GROUP_CONCAT(pc.card_name, ' & ')
                    FROM participant_commanders pc
                    WHERE pc.participant_id = p.id
                  ) AS player_commander,
                  (
                    SELECT GROUP_CONCAT(pc.card_name, ' & ')
                    FROM participant_commanders pc
                    JOIN participants po ON po.id = pc.participant_id
                    WHERE po.game_id = g.id AND po.role = 'opponent'
                  ) AS opponent_commander,
                  (
                    SELECT GROUP_CONCAT(CASE WHEN c.color_identity IS NOT NULL THEN c.color_identity || 'C' END, '')
                    FROM participant_commanders pc
                    JOIN cards c ON c.name = pc.card_name
                    WHERE pc.participant_id = p.id
                  ) AS player_commander_colors,
                  (
                    SELECT GROUP_CONCAT(CASE WHEN c.color_identity IS NOT NULL THEN c.color_identity || 'C' END, '')
                    FROM participant_commanders pc
                    JOIN participants po ON po.id = pc.participant_id
                    JOIN cards c ON c.name = pc.card_name
                    WHERE po.game_id = g.id AND po.role = 'opponent'
                  ) AS opponent_commander_colors
                FROM newest n
                CROSS JOIN games g ON g.id = n.game_id
                CROSS JOIN matches m ON m.id = g.match_id
                CROSS JOIN participants p ON p.id = n.participant_id
                ORDER BY g.started_at DESC
                """,
                params,
            )
        )
        # Only the decks this view lists (plus the recent games' decks, for
        # their colour fallback): a narrow period must not pay for every
        # deck ever played. The decks' cards and the opponents' cards are
        # the longest reads, so they go to the front.
        shown_decks = {row["deck_name"] for row in deck_rows} | {
            str(row.get("deck_name") or "") for row in recent_rows
        }
        opponent_threat_rows_read = reads.call(_opponent_threat_rows, where, params, first=True)
        deck_color_map_read = reads.call(_deck_color_map, shown_decks, first=True)
        deck_visuals_read = reads.call(
            _deck_visuals, {row["deck_name"] for row in deck_rows}, first=True
        )
        if trend_days is not None or trend_games is not None:
            trend_rows = _overview_trend(
                conn, db_path, deck, fmt, trend_days, trend_games, chart_context
            )
        else:
            trend_rows = _trend_rows(conn, where, params, "LIMIT 200")
        rank_progress_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  r.id,
                  r.captured_at,
                  r.season_ordinal,
                  r.rank_class,
                  r.rank_level,
                  r.rank_step,
                  r.rank_steps,
                  r.raw_step,
                  r.matches_won,
                  r.matches_lost,
                  r.mythic_percentile,
                  r.mythic_rank,
                  r.game_id,
                  g.outcome,
                  m.best_of,
                  p.deck_name{_match_result_column(conn) if chart_context else ""}
                FROM rank_snapshots r
                LEFT JOIN games g ON g.id = r.game_id
                LEFT JOIN matches m ON m.id = r.match_id
                LEFT JOIN participants p ON p.game_id = r.game_id AND p.role = 'player'
                WHERE r.rank_format = 'constructed'
                  AND r.season_ordinal = COALESCE(
                    ?,
                    (
                      SELECT MAX(season_ordinal)
                      FROM rank_snapshots
                      WHERE rank_format = 'constructed'
                    )
                  )
                ORDER BY r.captured_at, r.id
                """,
                (season,),
            )
        )
        rank_seasons = [
            int(row[0])
            for row in conn.execute(
                """
                SELECT DISTINCT season_ordinal FROM rank_snapshots
                WHERE rank_format = 'constructed'
                ORDER BY season_ordinal DESC
                """
            )
        ]
        # Arena's stored match result (match_results) comes first.
        stored_case = (
            "WHEN m.match_result IS NOT NULL THEN m.match_result"
            if match_rules.columns_ready(conn)
            else ""
        )
        match_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  m.id AS match_id,
                  COALESCE(m.started_at, MIN(COALESCE(g.started_at, g.ended_at))) AS started_at,
                  m.format AS raw_format,
                  m.best_of,
                  COALESCE(MAX(p.deck_name), '(unknown)') AS deck_name,
                  COUNT(g.id) AS games,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  CASE
                    {stored_case}
                    WHEN m.winner_participant_id IS NOT NULL
                      THEN CASE WHEN SUM(p.id = m.winner_participant_id) > 0 THEN 'win' ELSE 'loss' END
                    WHEN SUM(g.outcome = 'win') > SUM(g.outcome = 'loss') THEN 'win'
                    WHEN SUM(g.outcome = 'loss') > SUM(g.outcome = 'win') THEN 'loss'
                    WHEN SUM(g.outcome = 'draw') > 0 THEN 'draw'
                    ELSE NULL
                  END AS outcome
                FROM matches m
                JOIN games g ON g.match_id = m.id
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where} AND COALESCE(m.best_of, 1) >= 3
                GROUP BY m.id
                ORDER BY COALESCE(m.started_at, MIN(COALESCE(g.started_at, g.ended_at))) DESC, m.id DESC
                LIMIT 30
                """,
                params,
            )
        )
        # One row per local calendar day played, by each game's start time
        # (a game past midnight belongs to the day it started). A sitting is a
        # stretch of play: a game that starts SITTING_GAP_MINUTES or more after
        # the previous one ended begins a new one.
        day_rows = _dict_rows(
            conn.execute(
                f"""
                WITH day_games AS (
                  SELECT
                    g.id,
                    g.outcome,
                    g.duration_seconds,
                    p.went_first,
                    date(COALESCE(g.started_at, g.ended_at)) AS day,
                    COALESCE(g.started_at, g.ended_at) AS start_at,
                    COALESCE(g.ended_at, g.started_at) AS end_at
                  FROM games g
                  LEFT JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                  WHERE {where} AND COALESCE(g.started_at, g.ended_at) IS NOT NULL
                ),
                marked AS (
                  SELECT
                    *,
                    LAG(end_at) OVER (PARTITION BY day ORDER BY start_at, id) AS previous_end
                  FROM day_games
                )
                SELECT
                  day,
                  MIN(start_at) AS first_game_at,
                  MAX(end_at) AS last_game_at,
                  SUM(duration_seconds) AS duration_seconds,
                  SUM(
                    previous_end IS NULL
                    OR (julianday(start_at) - julianday(previous_end)) * 1440
                       >= {SITTING_GAP_MINUTES}
                  ) AS sittings,
                  COUNT(id) AS games,
                  SUM(outcome = 'win') AS wins,
                  SUM(outcome = 'loss') AS losses,
                  SUM(outcome = 'draw') AS draws,
                  SUM(went_first = 1) AS on_play,
                  SUM(went_first = 0) AS on_draw,
                  ROUND(100.0 * SUM(outcome = 'win') / NULLIF(SUM(outcome IN ('win', 'loss')), 0), 1) AS win_rate
                FROM marked
                GROUP BY day
                ORDER BY day DESC
                """,
                params,
            )
        )
        deck_options, format_options = _filter_option_lists(conn)
        combat_deck_rows_read = reads.call(_combat_deck_rows, where, params)
        combat_split_rows_read = reads.call(_combat_split_rows, where, params)
        schedule_read = reads.call(_schedule_rows, where, params)
        inventory = _latest_inventory(conn)
        fatigue_rows_read = reads.call(_fatigue_rows, where, params)
        outcome_reason_rows_read = reads.call(_outcome_reason_rows, where, params)
        opener_land_rows_read = reads.call(_opener_land_rows, where, params)
        matchup_rows_read = reads.call(_matchup_rows, where, params)
        your_commander_rows_read = reads.call(_commander_rows, where, params, "player")
        faced_commander_rows_read = reads.call(_commander_rows, where, params, "opponent")
        brawl_summary_read = reads.call(_brawl_summary, where, params)
        # The reads above are sums: SQLite does the work and hands back a few
        # rows. The ones below hand Python a row per game. Two threads doing
        # that at once wait on each other for the interpreter at every row
        # (as two chains the page took 1.5 s where this takes 0.85), so they
        # stay on this thread, one after another, while the sums run.
        mana_readiness_rows, land_profile = _land_statistics(conn, where, params)
        streaks = _streak_summary(conn, where, params)
        # (Opponent colours are a sum too once every game has its stored
        # row, but take a row per game for the games that have none.) One
        # tally split by your deck gives both colour tables.
        color_tallies = _opponent_color_tallies(conn, where, params, (_PLAYER_DECK_SQL,))
        opponent_color_rows = _color_rows(color_tallies)
        opponent_color_deck_rows = _color_deck_rows(color_tallies)
        matchup_decks = _matchup_deck_info(conn, where, params)
        match_results = _match_level_results(conn, where, params)
        match_summary = _summarize_match_results(match_results)
        ranked_results = [
            result
            for result in match_results
            if _is_constructed_ranked_format(result.get("raw_format"))
        ]
        ranked_summary = _summarize_match_results(ranked_results)
        ranked_season_summary = None
        season_window = _constructed_season_window(conn, season)
        if season_window is not None:
            season_ordinal, window_start, window_end = season_window
            seasonal_results = [
                result
                for result in ranked_results
                if (window_start is None or str(result.get("started_at") or "") > window_start)
                and (window_end is None or str(result.get("started_at") or "") < window_end)
            ]
            ranked_season_summary = _summarize_match_results(seasonal_results)
            ranked_season_summary["season_ordinal"] = season_ordinal
        format_rows, midweek_rows = format_rows_read.result()
        play_draw_rows = play_draw_rows_read.result()
        deck_play_draw_rows = deck_play_draw_rows_read.result()
        draw_quality_rows = draw_quality_rows_read.result()
        opponents_total = int(opponents_total_read.result()[0] or 0)
        top_opponent_rows = top_opponent_rows_read.result()
        drawn_card_rows = drawn_card_rows_read.result()
        momentum_rows = momentum_rows_read.result()
        combat_deck_rows = combat_deck_rows_read.result()
        combat_split_rows = combat_split_rows_read.result()
        schedule = schedule_read.result()
        fatigue_rows = fatigue_rows_read.result()
        outcome_reason_rows = outcome_reason_rows_read.result()
        opener_land_rows = opener_land_rows_read.result()
        opponent_threat_rows = opponent_threat_rows_read.result()
        matchup_rows = matchup_rows_read.result()
        your_commander_rows = your_commander_rows_read.result()
        faced_commander_rows = faced_commander_rows_read.result()
        brawl_summary = brawl_summary_read.result()
        player_name = player_name_read.result()
        deck_visuals = deck_visuals_read.result()
        deck_color_map = deck_color_map_read.result()
        for row in deck_rows:
            deck_name = row["deck_name"]
            row["deck_visual"] = deck_visuals.get(deck_name, _empty_deck_visual(deck_name))
            row["colors"] = deck_color_map.get(deck_name, "")
        recent_quality = _draw_quality_batch(
            conn, [(row.get("player_participant_id"), row.get("deck_size")) for row in recent_rows]
        )
        recent_deck_colors = _participant_deck_color_map(
            conn, (row.get("player_participant_id") for row in recent_rows)
        )
        recent_letters = _opponent_letters(conn, (row["game_id"] for row in recent_rows))
        _attach_replay_availability(conn, recent_rows)
        for row in recent_rows:
            participant_id = row.pop("player_participant_id", None)
            row.pop("deck_size", None)
            quality = recent_quality.get(participant_id) or draw_quality_metrics([], [], 0, 60)
            row["flood_reasons"] = quality["flood_reasons"]
            row["is_flood"] = quality["is_flood"]
            row["screw_reasons"] = quality["screw_reasons"]
            row["is_screw"] = quality["is_screw"]
            row["streak_reasons"] = quality["streak_reasons"]
            row["is_land_streak"] = quality["is_land_streak"]
            row["deck_colors"] = recent_deck_colors.get(str(participant_id)) or deck_color_map.get(
                str(row.get("deck_name") or ""), ""
            )

    summary_dict = {
        "games": int(summary[0] or 0),
        "wins": int(summary[1] or 0),
        "losses": int(summary[2] or 0),
        "draws": int(summary[3] or 0),
        "win_rate": summary[4],
        "player_name": player_name,
    }
    total_games = summary_dict["games"]
    for row in drawn_card_rows:
        games_seen = row.get("games_seen") or 0
        row["pct_of_games"] = round(100.0 * games_seen / total_games, 1) if total_games else None
    for row in recent_rows:
        row["format_label"] = format_label(
            row.get("raw_format"), default_best_of=int(row.get("best_of") or 1)
        )
        row["opp_colors"] = _display_opponent_colors(
            row.get("raw_format"),
            recent_letters.get(row["game_id"], ("", ""))[0],
            row.get("opponent_commander_colors"),
        )
        if "player_commander_colors" in row:
            row["player_commander_colors"] = normalize_colors(
                str(row.get("player_commander_colors") or "")
            )
        if "opponent_commander_colors" in row:
            row["opponent_commander_colors"] = normalize_colors(
                str(row.get("opponent_commander_colors") or "")
            )
    for row in match_rows:
        row["format_label"] = format_label(
            row.get("raw_format"), default_best_of=int(row.get("best_of") or 1)
        )
        row["record"] = f"{int(row.get('wins') or 0)}-{int(row.get('losses') or 0)}"
    for row in rank_progress_rows:
        rank_class = str(row.get("rank_class") or "Bronze")
        rank_level = int(row.get("rank_level") or 1)
        rank_step = int(
            row.get("raw_step") if row.get("raw_step") is not None else row.get("rank_step") or 0
        )
        rank_steps = int(row.get("rank_steps") or 6)
        row["rank_step"] = rank_step
        row["rank_score"] = _rank_score(rank_class, rank_level, rank_step, rank_steps)
        row["rank_label"] = (
            f"{rank_class} {rank_level} ({rank_step}/{rank_steps})"
            if rank_class != "Mythic"
            else f"Mythic #{row['mythic_rank']}" if row.get("mythic_rank") else "Mythic"
        )
    return {
        "summary": summary_dict,
        "decks": deck_rows,
        "formats": format_rows,
        "midweek_formats": midweek_rows,
        "play_draw": play_draw_rows,
        "deck_play_draw": deck_play_draw_rows,
        "draw_quality": draw_quality_rows,
        "drawn_cards": drawn_card_rows,
        "momentum": momentum_rows,
        "combat_decks": combat_deck_rows,
        "combat_split": combat_split_rows,
        "mana_readiness": mana_readiness_rows,
        "land_profile": land_profile,
        "inventory": inventory,
        "schedule": schedule,
        "fatigue": fatigue_rows,
        "streaks": streaks,
        "match_summary": match_summary,
        "ranked_summary": ranked_summary,
        "ranked_season_summary": ranked_season_summary,
        "outcome_reasons": outcome_reason_rows,
        "opener_lands": opener_land_rows,
        "opponent_threats": opponent_threat_rows,
        "opponent_colors": opponent_color_rows,
        "opponent_color_decks": opponent_color_deck_rows,
        "top_opponents": top_opponent_rows,
        "opponents_total": opponents_total,
        "brawl": brawl_summary,
        "your_commanders": your_commander_rows,
        "faced_commanders": faced_commander_rows,
        "matchups": matchup_rows,
        "matchup_decks": matchup_decks,
        "recent": recent_rows,
        "trend": trend_rows,
        "rank_progress": rank_progress_rows,
        "matches": match_rows,
        "days_played": day_rows,
        "filters": {
            "deck": deck,
            "format": fmt,
            "days": days,
            "season": season,
            "since": since,
            "until": until,
        },
        "filter_options": {
            "decks": deck_options,
            "formats": format_options,
            "rank_seasons": rank_seasons,
        },
    }


def _filter_option_lists(conn: sqlite3.Connection) -> Tuple[List[str], List[Dict[str, Any]]]:
    """The Deck and Format pickers' choices (the snapshot's ``filter_options``,
    and the Review page's): every deck the player has recorded, and every
    format the saved game modes let the pages show."""
    deck_options = [
        row[0]
        for row in conn.execute(
            """
            SELECT DISTINCT COALESCE(deck_name, '(unknown)') AS deck_name
            FROM participants
            WHERE role = 'player'
            ORDER BY deck_name COLLATE NOCASE
            """
        )
    ]
    format_options = []
    hidden_modes = _hidden_mode_keys()
    jump_in_test = (
        "WHERE COALESCE(format, '(unknown)') NOT LIKE 'Jump!_In%' ESCAPE '!'"
        if "jump_in" in hidden_modes
        else ""
    )
    for row in conn.execute(
        f"""
            SELECT COALESCE(format, '(unknown)') AS raw_format, MAX(COALESCE(best_of, 1))
            FROM matches
            {jump_in_test}
            GROUP BY raw_format
            ORDER BY raw_format COLLATE NOCASE
            """
    ):
        normalized = normalize_match_format(row[0], default_best_of=int(row[1] or 1))
        if normalized.is_midweek and "midweek_magic" in hidden_modes:
            continue
        option = {"raw_format": row[0], "format_label": normalized.label}
        if _format_mode_saved(row[0], normalized.label):
            option["saved_mode"] = True
        format_options.append(option)
    return deck_options, format_options


def _games_summary(conn: sqlite3.Connection, where: str, params: List[Any]) -> Dict[str, Any]:
    """Games, wins, losses, draws and win rate of the games in view: the deck
    page's summary, and the deck report's record (the two never disagree)."""
    row = conn.execute(
        f"""
        SELECT
          COUNT(*) AS games,
          SUM(g.outcome = 'win') AS wins,
          SUM(g.outcome = 'loss') AS losses,
          SUM(g.outcome = 'draw') AS draws,
          ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
        FROM games g
        WHERE {where}
        """,
        params,
    ).fetchone()
    return {
        "games": int(row[0] or 0),
        "wins": int(row[1] or 0),
        "losses": int(row[2] or 0),
        "draws": int(row[3] or 0),
        "win_rate": row[4],
    }


def _games_profile(conn: sqlite3.Connection, where: str, params: List[Any]) -> Dict[str, Any]:
    """Average length, turns and mulligans, and the share of games on the
    play, of the games in view (the deck page's profile)."""
    row = conn.execute(
        f"""
        SELECT
          ROUND(AVG(g.duration_seconds), 0) AS avg_duration_seconds,
          ROUND(AVG(g.total_turns), 1) AS avg_turns,
          ROUND(AVG(COALESCE(p.mulligans, 0)), 2) AS avg_mulligans,
          ROUND(100.0 * SUM(p.went_first = 1) / NULLIF(SUM(p.went_first IN (0, 1)), 0), 1) AS on_play_pct
        FROM games g
        JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        WHERE {where}
        """,
        params,
    ).fetchone()
    return {
        "avg_duration_seconds": row[0],
        "avg_turns": row[1],
        "avg_mulligans": row[2],
        "on_play_pct": row[3],
    }


def _deck_commanders(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> List[Dict[str, Any]]:
    """The Brawl commander(s) of the games in view, most recent first, with
    their colours. Empty outside Brawl (no ``participant_commanders`` rows) and
    on a database without the table."""
    try:
        rows = conn.execute(
            f"""
            SELECT
              pc.card_name,
              (SELECT c.color_identity FROM cards c WHERE c.name = pc.card_name) AS colors
            FROM games g
            JOIN matches m ON m.id = g.match_id
            JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            JOIN participant_commanders pc ON pc.participant_id = p.id
            WHERE {where}
            GROUP BY pc.card_name
            ORDER BY MAX(g.started_at) DESC, pc.card_name
            """,
            params,
        ).fetchall()
    except sqlite3.OperationalError:
        return []
    return [
        {"card_name": str(name), "colors": normalize_colors(str(colors or ""))}
        for name, colors in rows
        if name
    ]


def _play_draw_record(conn: sqlite3.Connection, where: str, params: List[Any]) -> Dict[str, Any]:
    """Games, wins and losses on the play and on the draw (``participants.went_first``)
    of the games in view; games with no known turn order are in neither. The deck
    page's Share post reads it."""
    row = conn.execute(
        f"""
        SELECT
          SUM(p.went_first = 1),
          SUM(p.went_first = 1 AND g.outcome = 'win'),
          SUM(p.went_first = 1 AND g.outcome = 'loss'),
          SUM(p.went_first = 0),
          SUM(p.went_first = 0 AND g.outcome = 'win'),
          SUM(p.went_first = 0 AND g.outcome = 'loss')
        FROM games g
        JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        WHERE {where}
        """,
        params,
    ).fetchone()
    values = [int(value or 0) for value in row]
    return {
        "play": {"games": values[0], "wins": values[1], "losses": values[2]},
        "draw": {"games": values[3], "wins": values[4], "losses": values[5]},
    }


def _deck_bottomed_cards(
    conn: sqlite3.Connection, where: str, params: Sequence[Any]
) -> Optional[Dict[str, Any]]:
    """Count individual copies put back after keeping, never whole rejected hands."""
    if not _table_exists(conn, "game_mulligan_hands"):
        return None
    counts: Dict[str, int] = {}
    games = set()
    for game_id, display_name in conn.execute(
        f"""
        SELECT g.id, m.display_name
        FROM games g
        CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        CROSS JOIN game_mulligan_hands m ON m.game_id = g.id AND m.participant_id = p.id
        WHERE {where} AND p.mulligans > 0 AND m.bottomed = 1
        """,
        params,
    ):
        name = _clean_card_name(display_name)
        if not name or name.startswith("Card #"):
            continue
        counts[name] = counts.get(name, 0) + 1
        games.add(game_id)
    if not counts:
        return None
    return {
        "games": len(games),
        "cards": [
            {"display_name": name, "copies": counts[name]}
            for name in sorted(counts, key=lambda n: (-counts[n], n.casefold(), n))
        ],
    }


def deck_detail(
    db_path: Path = DEFAULT_DB_PATH,
    deck_name: str = "(unknown)",
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
) -> Dict[str, Any]:
    """Return drill-down analytics for a single deck.

    Raises LookupError when the deck has no recorded games.
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, params = _games_filter(deck_name, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        summary = _games_summary(conn, where, params)
        if not summary["games"]:
            raise LookupError(f"No recorded games for deck: {deck_name}")
        # Last played ignores the page filters: it describes the deck itself.
        deck_where, deck_params = _games_filter(deck_name, None, None, db_path=db_path)
        last_played = conn.execute(
            f"SELECT MAX(COALESCE(g.started_at, g.ended_at)) FROM games g WHERE {deck_where}",
            deck_params,
        ).fetchone()[0]
        profile = _games_profile(conn, where, params)
        play_draw = _play_draw_record(conn, where, params)
        combat_rows = _combat_deck_rows(conn, where, params)
        combat_profile = combat_rows[0] if combat_rows else None
        interaction_profile = _interaction_deck_profile(conn, where, params)
        turn_timing = _deck_turn_timing(conn, where, params)
        played_mana = _deck_played_mana(conn, where, params)
        mode_splits = _deck_mode_splits(_match_level_results(conn, where, params))
        streaks = _streak_summary(conn, where, params)
        composition_rows, version_rows, sideboard_summary = _deck_decklist_analysis(
            conn, where, params
        )
        format_rows, midweek_rows = _grouped_format_rows(conn, where, params)
        matchup_rows = _matchup_rows(conn, where, params)
        matchup_decks = _matchup_deck_info(conn, where, params)
        submitted_cards_by_game: Dict[str, Set[str]] = {}
        if _table_exists(conn, "game_deck_cards"):
            split_index = _split_card_index(conn)
            for row in _dict_rows(
                conn.execute(
                    f"""
                    SELECT dc.game_id, dc.display_name
                    FROM games g
                    CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                    CROSS JOIN game_deck_cards dc ON dc.participant_id = p.id AND dc.game_id = g.id
                    WHERE {where}
                    """,
                    params,
                )
            ):
                canonical_name = _arena_export_card_name(
                    conn, str(row["display_name"]), split_index
                )
                submitted_cards_by_game.setdefault(row["game_id"], set()).update(
                    _card_name_aliases(canonical_name)
                )

        observed_deck_cards: Set[str] = set()
        for table_name in ("game_opening_hand_cards", "game_drawn_cards"):
            for row in _dict_rows(
                conn.execute(
                    f"""
                    SELECT owned.display_name
                    FROM games g
                    CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                    CROSS JOIN {table_name} owned ON owned.participant_id = p.id AND owned.game_id = g.id
                    WHERE {where}
                    """,
                    params,
                )
            ):
                observed_deck_cards.update(_card_name_aliases(row.get("display_name")))
        for names in submitted_cards_by_game.values():
            observed_deck_cards.update(names)

        def is_deck_member(game_id: str, display_name: Optional[str]) -> bool:
            aliases = _card_name_aliases(display_name)
            if not aliases:
                return False
            submitted_names = submitted_cards_by_game.get(game_id)
            if submitted_names is not None:
                return not aliases.isdisjoint(submitted_names)
            return not observed_deck_cards or not aliases.isdisjoint(observed_deck_cards)

        raw_card_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  s.game_id,
                  s.display_name,
                  COALESCE(s.type_category, 'Other') AS type_category,
                  COALESCE(s.played_count, 0) AS times_played,
                  g.outcome
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                CROSS JOIN game_card_summary s ON s.participant_id = p.id AND s.game_id = g.id
                WHERE {where}
                """,
                params,
            )
        )
        card_aggregates: Dict[Tuple[str, str], Dict[str, Any]] = {}
        for row in raw_card_rows:
            if not is_deck_member(row["game_id"], row.get("display_name")):
                continue
            clean_name = _clean_card_name(row.get("display_name"))
            if not clean_name:
                continue
            type_category = str(row.get("type_category") or "Other")
            key = (clean_name, type_category)
            aggregate = card_aggregates.setdefault(
                key,
                {
                    "display_name": clean_name,
                    "type_category": type_category,
                    "game_ids": set(),
                    "times_played": 0,
                    "win_game_ids": set(),
                    "loss_game_ids": set(),
                    "times_drawn": 0,
                },
            )
            aggregate["game_ids"].add(row["game_id"])
            aggregate["times_played"] += int(row.get("times_played") or 0)
            if row.get("outcome") == "win":
                aggregate["win_game_ids"].add(row["game_id"])
            elif row.get("outcome") == "loss":
                aggregate["loss_game_ids"].add(row["game_id"])

        # game_drawn_cards stays the authoritative per-draw source (summary
        # drawn_count is an aggregate maintained since schema migration 3).
        for row in _dict_rows(
            conn.execute(
                f"""
                SELECT d.game_id, d.display_name, COALESCE(d.type_category, 'Other') AS type_category
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                CROSS JOIN game_drawn_cards d ON d.participant_id = p.id AND d.game_id = g.id
                WHERE {where}
                """,
                params,
            )
        ):
            if not is_deck_member(row["game_id"], row.get("display_name")):
                continue
            clean_name = _clean_card_name(row.get("display_name"))
            type_category = str(row.get("type_category") or "Other")
            aggregate = card_aggregates.get((clean_name, type_category))
            if aggregate is None:
                aggregate = next(
                    (
                        item
                        for (name, _category), item in card_aggregates.items()
                        if name == clean_name
                    ),
                    None,
                )
            if aggregate is not None:
                aggregate["times_drawn"] += 1

        card_rows = []
        for aggregate in card_aggregates.values():
            wins = len(aggregate.pop("win_game_ids"))
            losses = len(aggregate.pop("loss_game_ids"))
            games_seen = len(aggregate.pop("game_ids"))
            aggregate.update(
                {
                    "games_seen": games_seen,
                    "wins_when_seen": wins,
                    "losses_when_seen": losses,
                    "win_rate_when_seen": _win_rate(wins, losses),
                }
            )
            card_rows.append(aggregate)
        card_rows.sort(key=lambda row: (-row["games_seen"], row["display_name"]))
        card_rows = card_rows[:100]
        opener_rows = _dict_rows(
            conn.execute(
                f"""
                WITH opener_games AS (
                  SELECT DISTINCT h.game_id, h.display_name, COALESCE(h.type_category, 'Other') AS type_category
                  FROM games g
                  CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                  CROSS JOIN game_opening_hand_cards h ON h.participant_id = p.id AND h.game_id = g.id
                  WHERE {where}
                )
                SELECT
                  og.display_name,
                  og.type_category,
                  COUNT(*) AS games_in_opener,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
                FROM opener_games og
                JOIN games g ON g.id = og.game_id
                GROUP BY og.display_name, og.type_category
                ORDER BY games_in_opener DESC, og.display_name
                LIMIT 60
                """,
                params,
            )
        )
        mulligan_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  COALESCE(p.mulligans, 0) AS mulligans,
                  COUNT(*) AS games,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
                FROM games g
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where}
                GROUP BY COALESCE(p.mulligans, 0)
                ORDER BY mulligans
                """,
                params,
            )
        )
        bottomed = (
            _deck_bottomed_cards(conn, where, params)
            if any(row["mulligans"] > 0 for row in mulligan_rows)
            else None
        )
        recent_rows = _dict_rows(
            conn.execute(
                f"""
                {_NEWEST_GAMES_CTE.format(where=where)}
                SELECT
                  g.id AS game_id,
                  g.started_at,
                  g.outcome,
                  g.duration_seconds,
                  g.total_turns,
                  (
                    SELECT ROUND(AVG(gt.duration_seconds), 1)
                    FROM game_turns gt
                    WHERE gt.game_id = g.id AND gt.seat_id = p.seat_id
                  ) AS player_avg_turn_seconds,
                  (
                    SELECT ROUND(AVG(gt.duration_seconds), 1)
                    FROM game_turns gt
                    JOIN participants timing_opponent
                      ON timing_opponent.game_id = gt.game_id
                     AND timing_opponent.role = 'opponent'
                     AND timing_opponent.seat_id = gt.seat_id
                    WHERE gt.game_id = g.id
                  ) AS opponent_avg_turn_seconds,
                  m.format AS raw_format,
                  m.best_of,
                  p.mulligans,
                  p.id AS player_participant_id,
                  p.deck_size,
                  CASE p.went_first WHEN 1 THEN 'On the play' WHEN 0 THEN 'On the draw' ELSE NULL END AS play_draw,
                  (
                    SELECT GROUP_CONCAT(pc.card_name, ' & ')
                    FROM participant_commanders pc
                    WHERE pc.participant_id = p.id
                  ) AS player_commander,
                  (
                    SELECT GROUP_CONCAT(pc.card_name, ' & ')
                    FROM participant_commanders pc
                    JOIN participants po ON po.id = pc.participant_id
                    WHERE po.game_id = g.id AND po.role = 'opponent'
                  ) AS opponent_commander,
                  (
                    SELECT GROUP_CONCAT(CASE WHEN c.color_identity IS NOT NULL THEN c.color_identity || 'C' END, '')
                    FROM participant_commanders pc
                    JOIN cards c ON c.name = pc.card_name
                    WHERE pc.participant_id = p.id
                  ) AS player_commander_colors,
                  (
                    SELECT GROUP_CONCAT(CASE WHEN c.color_identity IS NOT NULL THEN c.color_identity || 'C' END, '')
                    FROM participant_commanders pc
                    JOIN participants po ON po.id = pc.participant_id
                    JOIN cards c ON c.name = pc.card_name
                    WHERE po.game_id = g.id AND po.role = 'opponent'
                  ) AS opponent_commander_colors
                FROM newest n
                CROSS JOIN games g ON g.id = n.game_id
                CROSS JOIN matches m ON m.id = g.match_id
                CROSS JOIN participants p ON p.id = n.participant_id
                ORDER BY g.started_at DESC
                """,
                params,
            )
        )
        trend_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  g.id AS game_id,
                  COALESCE(g.started_at, g.ended_at) AS started_at,
                  g.outcome
                FROM games g
                WHERE {where} AND g.outcome IN ('win', 'loss')
                ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
                LIMIT 200
                """,
                params,
            )
        )
        trend_rows.reverse()
        deck_visuals = _deck_visuals(conn, [deck_name])
        deck_colors = _deck_color_map(conn, [deck_name]).get(deck_name, "")
        deck_export = _deck_export_snapshot(conn, where, params, deck_name)
        # Arena-derived mana costs for every card the page can show; the UI
        # falls back to Scryfall for names missing from this map.
        mana_names: Set[str] = {str(row["display_name"]) for row in card_rows}
        if deck_export.get("available"):
            for section in ("main_deck", "sideboard"):
                mana_names.update(
                    str(card.get("display_name") or "") for card in deck_export.get(section) or []
                )
        if played_mana:
            for seat in played_mana.values():
                mana_names.update(str(card["display_name"]) for card in seat["cards"])
        deck_card_mana = _card_mana_map(conn, mana_names)
        opponent_color_rows = _opponent_color_rows(conn, where, params)
        # Brawl: this deck's commander(s), most recent first, and the record
        # against each opponent commander faced with this deck. Both empty
        # outside Brawl (no participant_commanders rows).
        deck_commanders = _deck_commanders(conn, where, params)
        deck_faced_commanders: List[Dict[str, Any]] = []
        try:
            faced_outcome_rows = conn.execute(
                f"""
                SELECT
                  g.outcome,
                  pc.card_name,
                  (SELECT c.color_identity FROM cards c WHERE c.name = pc.card_name) AS colors
                FROM games g
                JOIN matches m ON m.id = g.match_id
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                JOIN participant_commanders pc ON pc.participant_id = po.id
                WHERE {where}
                """,
                params,
            ).fetchall()
            deck_faced_commanders = _bucket_commander_outcomes(faced_outcome_rows)
        except sqlite3.OperationalError:
            pass
        if deck_commanders and deck_export.get("available"):
            deck_export["text"] = _with_commander_block(deck_export.get("text"), deck_commanders)
        mana_readiness_rows, land_profile = _land_statistics(conn, where, params)
        account_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT p.display_name AS name, COUNT(*) AS games
                FROM games g
                JOIN matches m ON m.id = g.match_id
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where} AND COALESCE(p.display_name, '') != ''
                GROUP BY p.display_name
                ORDER BY games DESC
                """,
                params,
            )
        )
        recent_quality = _draw_quality_batch(
            conn, [(row.get("player_participant_id"), row.get("deck_size")) for row in recent_rows]
        )
        for row in recent_rows:
            participant_id = row.pop("player_participant_id", None)
            row.pop("deck_size", None)
            quality = recent_quality.get(participant_id) or draw_quality_metrics([], [], 0, 60)
            row["is_flood"] = quality["is_flood"]
            row["is_screw"] = quality["is_screw"]
            row["is_land_streak"] = quality["is_land_streak"]
        recent_letters = _opponent_letters(conn, (row["game_id"] for row in recent_rows))
        _attach_replay_availability(conn, recent_rows)

    for row in recent_rows:
        row["format_label"] = format_label(
            row.get("raw_format"), default_best_of=int(row.get("best_of") or 1)
        )
        row["opp_colors"] = _display_opponent_colors(
            row.get("raw_format"),
            recent_letters.get(row["game_id"], ("", ""))[0],
            row.get("opponent_commander_colors"),
        )
        if "player_commander_colors" in row:
            row["player_commander_colors"] = normalize_colors(
                str(row.get("player_commander_colors") or "")
            )
        if "opponent_commander_colors" in row:
            row["opponent_commander_colors"] = normalize_colors(
                str(row.get("opponent_commander_colors") or "")
            )
    for row in opener_rows:
        row["display_name"] = _clean_card_name(row.get("display_name"))
    return {
        "deck_name": deck_name,
        "deck_visual": deck_visuals.get(deck_name, _empty_deck_visual(deck_name)),
        "commanders": deck_commanders,
        "faced_commanders": deck_faced_commanders,
        "deck_colors": deck_colors,
        "last_played": last_played,
        "deck_export": deck_export,
        "summary": summary,
        "profile": profile,
        "play_draw": play_draw,
        "combat_profile": combat_profile,
        "interaction_profile": interaction_profile,
        "played_mana": played_mana,
        "turn_timing": turn_timing,
        "mode_splits": mode_splits,
        "streaks": streaks,
        "composition": composition_rows,
        "versions": version_rows,
        "opponent_colors": opponent_color_rows,
        "sideboard": sideboard_summary,
        "accounts": account_rows,
        "land_profile": land_profile,
        "mana_readiness": mana_readiness_rows,
        "formats": format_rows,
        "midweek_formats": midweek_rows,
        "matchups": matchup_rows,
        "matchup_decks": matchup_decks,
        "card_performance": card_rows,
        "card_mana": deck_card_mana,
        "opening_hands": opener_rows,
        "mulligans": mulligan_rows,
        **({"bottomed": bottomed} if bottomed else {}),
        "recent": recent_rows,
        "trend": trend_rows,
    }


#: Tables emptied by a dashboard-initiated reset, in FK-safe order. The cards
#: reference cache and schema_migrations survive — a reset starts tracking
#: history fresh, it does not un-migrate the schema.
RESET_TABLES = (
    "game_mulligan_hands",
    "game_opening_hand_cards",
    "game_drawn_cards",
    "game_card_summary",
    "game_participant_stats",
    "game_turns",
    "game_events",
    "game_library_events",
    "game_deck_cards",
    "game_annotations",
    "participant_commanders",
    "participants",
    "games",
    "matches",
    "session_participant_stats",
    "console_logs",
    "raw_game_payloads",
    "rank_snapshots",
    "tracker_sessions",
    "maintenance_state",
    "game_derived",
    "deck_name_renames",
    # Saved AI Coach answers: they describe games a reset deletes.
    "ai_reviews",
    # The Review page's reasons and nothing-to-learn flags, per game.
    "game_reasons",
    "game_review_state",
    # The player's replay bookmarks: they mark moments of games a reset deletes.
    "replay_bookmarks",
    # Tombstones of games the player deleted (game_delete.py): with every game
    # gone they keep nothing out.
    "deleted_games",
)

#: Tables a reset leaves alone, on purpose. Every table in the schema is in
#: exactly one of these two lists (a test checks it), so a new table has to
#: be sorted into one before it ships. live_status keeps its row, but the
#: reset clears its frozen previous-game scoreboard.
RESET_KEPT_TABLES = (
    "cards",
    "schema_migrations",
    "sqlite_sequence",
    "inventory_snapshots",
    "live_status",
    "managed_decks",
    "managed_deck_revisions",
    "managed_deck_cards",
    "managed_deck_bindings",
    "managed_deck_collections",
    "managed_deck_transfers",
    # The player's own sideboard plans: their writing, not tracked history.
    "sideboard_plans",
    "sideboard_plan_cards",
    # The AI usage log: money already spent, which a reset must not hide.
    "ai_usage",
    # The player's own review reasons: their words, offered on later losses.
    "review_reasons",
    # The player's edits to the built-in reasons, and the rename rules.
    "review_builtin_reasons",
    "review_reason_renames",
)


class GameInProgress(RuntimeError):
    """A reset was asked for while the tracker is recording a game."""


class ArenaRunning(RuntimeError):
    """A reset was asked for while MTG Arena is open (or could not be checked)."""


def _arena_blocks_reset(arena_probe: Callable[[], Optional[bool]]) -> Optional[str]:
    """Why Arena's state blocks a reset, or None. Unknown counts as open where
    a probe exists (macOS, Windows); elsewhere the in-game check stands alone."""
    from .paths import current_platform_key

    running = arena_probe()
    if running is True:
        return "Close MTG Arena before you reset."
    if running is None and current_platform_key() in ("darwin", "win32"):
        return "Couldn't tell whether MTG Arena is running. Close it and try again."
    return None


def reset_database(
    db_path: Path = DEFAULT_DB_PATH,
    *,
    arena_probe: Optional[Callable[[], Optional[bool]]] = None,
) -> Dict[str, Any]:
    """Wipe all tracked history after writing a timestamped backup.

    Uses SQLite's online backup API, then empties every stats table (keeping
    the cards cache, the Deck Manager library and applied schema_migrations)
    and VACUUMs. Refuses while MTG Arena is open, so no match can be half
    written, and while a running tracker reports a game in progress.
    A running tracker notices its session row is gone and starts a new
    session (`_upsert_session_row`), so the app needs no restart.
    Returns the backup path so the UI can tell the user where their old data went.
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    from .live_api import game_activity

    if arena_probe is None:
        from .paths import arena_process_running as arena_probe
    reason = _arena_blocks_reset(arena_probe)
    if reason:
        raise ArenaRunning(reason)
    if game_activity(db_path).get("tracker") == "live":
        raise GameInProgress("A game is in progress. Reset after it ends.")
    timestamp = datetime.now().strftime("%Y%m%d%H%M%S")
    backup_path = db_path.with_name(f"{db_path.name}.backup.{timestamp}.pre-reset")
    conn = sqlite3.connect(str(db_path), timeout=10)
    try:
        backup_conn = sqlite3.connect(str(backup_path))
        try:
            conn.backup(backup_conn)
        finally:
            backup_conn.close()
        existing = {
            row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        with conn:
            for table_name in RESET_TABLES:
                if table_name in existing:
                    conn.execute(f"DELETE FROM {table_name}")
            if "sqlite_sequence" in existing:
                conn.execute("DELETE FROM sqlite_sequence")
            if "live_status" in existing and "last_game_json" in {
                row[1] for row in conn.execute("PRAGMA table_info(live_status)")
            }:
                conn.execute("UPDATE live_status SET last_game_json = NULL")
        conn.execute("VACUUM")
        # Fold the (large) post-VACUUM WAL back into the main file so the
        # on-disk size visibly shrinks right away.
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        conn.close()
    return {"ok": True, "backup": str(backup_path)}


def _latest_inventory(conn: sqlite3.Connection) -> Optional[Dict[str, Any]]:
    """Newest player-inventory snapshot (wildcards, gold, gems, vault) or None
    when the tracker has never seen one (old database, or Arena's log never
    restated the inventory since the table existed)."""
    if not _table_exists(conn, "inventory_snapshots"):
        return None
    row = conn.execute(
        """
        SELECT captured_at, gems, gold, vault_progress,
               wc_common, wc_uncommon, wc_rare, wc_mythic
        FROM inventory_snapshots
        ORDER BY captured_at DESC, id DESC
        LIMIT 1
        """
    ).fetchone()
    if row is None:
        return None
    return {
        "captured_at": row[0],
        "gems": row[1],
        "gold": row[2],
        "vault_progress": row[3],
        "wc_common": row[4],
        "wc_uncommon": row[5],
        "wc_rare": row[6],
        "wc_mythic": row[7],
    }


def _land_statistics(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    rows, participants = _mana_readiness_rows(conn, where, params)
    return rows, _deck_land_profile(conn, where, params, turn_participants=participants)


def _deck_land_profile(
    conn: sqlite3.Connection,
    where: str,
    params: List[Any],
    *,
    turn_participants: Optional[Set[str]] = None,
) -> Dict[str, Any]:
    """Flood / screw / normal split across a deck's games, plus land count.

    Lands and deck size come from the newest registered decklist (see
    ``_is_registered_list_game``; any newest list when none is); the per-game
    classification reuses the shared draw-quality rules. Games with no visible
    cards (nothing to classify) are excluded from the split.
    """
    # A game's stored summary comes with its row (what ``load_draw_summaries``
    # reads, without asking again in slices of 900 games); ``has_summary`` is
    # false for a game that has none and is computed below.
    stored = _derived_join(conn)
    summary_columns = (
        "gd.cards_seen, gd.lands_seen, gd.total_draws, gd.land_draws, gd.land_flags, "
        "gd.draw_quality_json IS NOT NULL AND gd.cards_seen IS NOT NULL"
        if stored
        else "NULL, NULL, NULL, NULL, NULL, 0"
    )
    game_rows = conn.execute(
        f"""
        SELECT g.id, p.id AS participant_id, p.deck_size, {summary_columns},
               {_REGISTERED_LIST_SQL} AS registered
        FROM games g
        JOIN matches m ON m.id = g.match_id
        JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        {stored}
        WHERE {where}
        ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
        """,
        params,
    ).fetchall()
    deck_size: Optional[int] = None
    lands: Optional[int] = None
    counts = {"normal_games": 0, "flood_games": 0, "screw_games": 0}
    # Keep the full draw-quality averages and report counts independent of
    # Land Availability. Count its subset in this same pass over the summaries.
    with_turns = counts.copy()
    sum_cards_seen = sum_lands_seen = sum_draws = sum_land_draws = 0
    expected_land_pct: Optional[float] = None
    summaries, computed = _draw_summary_batch(
        conn, [(row[1], row[2]) for row in game_rows if not row[8]]
    )
    # The two games whose whole draw quality is read: the newest (rows are
    # newest-first) with its own registered list (else its own list of any
    # game), and the newest classified.
    newest_listed: Optional[Tuple[str, Optional[int]]] = None
    newest_any_listed: Optional[Tuple[str, Optional[int]]] = None
    newest_classified: Optional[Tuple[str, Optional[int]]] = None
    for (
        _game_id,
        participant_id,
        row_deck_size,
        cards_seen,
        lands_seen,
        total_draws,
        land_draws,
        land_flags,
        has_summary,
        registered,
    ) in game_rows:
        if has_summary:
            # A stored summary is always of a game with its own list.
            own_list = True
            is_flood = bool(int(land_flags or 0) & game_derived._FLOOD)
            is_screw = bool(int(land_flags or 0) & game_derived._SCREW)
        else:
            summary = summaries.get(participant_id)
            if summary is None:
                continue
            own_list = (
                participant_id not in computed
                or computed[participant_id].get("land_rate_source") == "decklist"
            )
            cards_seen, lands_seen = summary.cards_seen, summary.lands_seen
            total_draws, land_draws = summary.total_draws, summary.land_draws
            is_flood, is_screw = summary.is_flood, summary.is_screw
        if own_list:
            if newest_listed is None and registered:
                newest_listed = (participant_id, row_deck_size)
            if newest_any_listed is None:
                newest_any_listed = (participant_id, row_deck_size)
        if not cards_seen:
            continue
        sum_cards_seen += int(cards_seen or 0)
        sum_lands_seen += int(lands_seen or 0)
        sum_draws += int(total_draws or 0)
        sum_land_draws += int(land_draws or 0)
        if newest_classified is None:
            newest_classified = (participant_id, row_deck_size)
        key = "flood_games" if is_flood else "screw_games" if is_screw else "normal_games"
        counts[key] += 1
        if turn_participants is not None and participant_id in turn_participants:
            with_turns[key] += 1
    if newest_listed is None:
        newest_listed = newest_any_listed
    wanted = [entry for entry in (newest_listed, newest_classified) if entry is not None]
    details = {pid: computed[pid] for pid, _ in wanted if pid in computed}
    details.update(
        _draw_quality_batch(conn, [entry for entry in wanted if entry[0] not in details])
    )
    if newest_listed is not None and newest_listed[0] in details:
        listed = details[newest_listed[0]]
        deck_size = int(listed.get("deck_size") or 0) or None
        lands = listed.get("deck_lands")
    if newest_classified is not None and newest_classified[0] in details:
        expected_land_pct = details[newest_classified[0]].get("expected_land_rate")
    classified = sum(counts.values())
    # The deck's land ratio comes from its newest registered decklist (the same
    # numbers shown in Land Statistics); only decks with no decklist at all
    # fall back to the per-game estimate.
    if lands is not None and deck_size:
        expected_land_pct = round(100.0 * lands / deck_size, 1)
    avg_cards_seen = round(sum_cards_seen / classified, 1) if classified else None
    return {
        "deck_size": deck_size,
        "lands": lands,
        **counts,
        "classified_games": classified,
        **({"with_turns": with_turns} if turn_participants is not None else {}),
        # Deck-level draw-quality averages across the classified games.
        "avg_cards_seen": avg_cards_seen,
        "avg_lands_seen": round(sum_lands_seen / classified, 1) if classified else None,
        "lands_seen_pct": (
            round(100.0 * sum_lands_seen / sum_cards_seen, 1) if sum_cards_seen else None
        ),
        "avg_cards_drawn": round(sum_draws / classified, 1) if classified else None,
        "avg_lands_drawn": round(sum_land_draws / classified, 1) if classified else None,
        "lands_drawn_pct": (round(100.0 * sum_land_draws / sum_draws, 1) if sum_draws else None),
        "expected_land_pct": expected_land_pct,
        "expected_lands_seen": (
            round(avg_cards_seen * expected_land_pct / 100.0, 1)
            if avg_cards_seen is not None and expected_land_pct
            else None
        ),
    }


def _deck_turn_timing(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Optional[Dict[str, Any]]:
    """Average turn-time telemetry per seat across a deck's games."""
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              pt.role AS role,
              COUNT(*) AS turns,
              SUM(t.duration_seconds) AS total_seconds,
              COUNT(DISTINCT t.game_id) AS games
            FROM games g
            JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            JOIN game_turns t ON t.game_id = g.id
            JOIN participants pt ON pt.game_id = g.id AND pt.seat_id = t.seat_id
            WHERE {where} AND t.duration_seconds IS NOT NULL
            GROUP BY pt.role
            """,
            params,
        )
    )
    summary: Dict[str, Any] = {}
    for row in rows:
        role = str(row.get("role") or "")
        if role not in ("player", "opponent"):
            continue
        turns = int(row.get("turns") or 0)
        total = int(row.get("total_seconds") or 0)
        games = int(row.get("games") or 0)
        summary[role] = {
            "avg_total_seconds": round(total / games, 1) if games else None,
            "avg_turn_seconds": round(total / turns, 1) if turns else None,
            "turns_timed": turns,
            "games": games,
        }
    return summary or None


def _card_mana_map(conn: sqlite3.Connection, names: Iterable[str]) -> Dict[str, Dict[str, Any]]:
    """Map display names to Arena-derived mana costs from the cards table.

    Costs land in cards.mana_cost/mana_value via the Arena card-DB backfill
    (AnalyticsStore.backfill_card_mana). Names match through their aliases so
    "A // B" display names find the front face's row. Only names with a stored
    cost appear; the UI falls back to Scryfall for anything missing.
    """
    wanted = {str(name) for name in names if name}
    if not wanted or not _table_exists(conn, "cards"):
        return {}
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)")}
    if "mana_cost" not in columns:
        return {}
    by_name: Dict[str, Tuple[str, Any]] = {}
    for name, cost, value in conn.execute(
        "SELECT name, mana_cost, mana_value FROM cards WHERE mana_cost IS NOT NULL"
    ):
        clean_name = _clean_card_name(str(name or ""))
        if clean_name and clean_name not in by_name:
            by_name[clean_name] = (str(cost), value)
    result: Dict[str, Dict[str, Any]] = {}
    for name in wanted:
        # Front face, then the joined name, then the other faces. The cards
        # table can hold a cost under each ("Unholy Annex", "Unholy Annex //
        # Ritual Chamber" with both costs joined, "Ritual Chamber"), and a
        # set's order changes with every launch, so the cost shown did too.
        clean_name = _clean_card_name(name) or ""
        faces = [part.strip() for part in clean_name.split(" // ") if part.strip()]
        for alias in dict.fromkeys(faces[:1] + [clean_name] + faces[1:]):
            entry = by_name.get(alias)
            if entry is not None:
                result[name] = {"mana_cost": entry[0], "mana_value": entry[1]}
                break
    return result


def _deck_played_mana(
    conn: sqlite3.Connection, where: str, params: List[Any]
) -> Optional[Dict[str, Any]]:
    """Per-seat played-card totals and turn counts across a deck's games.

    The database never learns mana costs (MTGA's log doesn't state them), so
    this only ships the raw inputs — card names with play counts plus each
    seat's total turns taken — and the UI joins them against its client-side
    Scryfall mana-cost cache to derive average-mana-value stats.
    """
    if not _table_exists(conn, "game_card_summary"):
        return None
    turn_row = conn.execute(
        f"""
        SELECT SUM(g.player_turns), SUM(g.opponent_turns)
        FROM games g
        JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        WHERE {where}
        """,
        params,
    ).fetchone()
    seat_turns = {
        "player": int(turn_row[0]) if turn_row and turn_row[0] is not None else None,
        "opponent": int(turn_row[1]) if turn_row and turn_row[1] is not None else None,
    }
    seats: Dict[str, Any] = {}
    for role in ("player", "opponent"):
        rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  s.display_name,
                  COALESCE(s.type_category, 'Other') AS type_category,
                  SUM(s.played_count) AS times_played
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                CROSS JOIN participants pt ON pt.game_id = g.id AND pt.role = ?
                CROSS JOIN game_card_summary s ON s.game_id = g.id AND s.participant_id = pt.id
                WHERE s.played_count > 0 AND {where}
                GROUP BY s.display_name, COALESCE(s.type_category, 'Other')
                """,
                [role, *params],
            )
        )
        merged: Dict[Tuple[str, str], Dict[str, Any]] = {}
        for row in rows:
            clean_name = _clean_card_name(row.get("display_name"))
            if not clean_name:
                continue
            type_category = str(row.get("type_category") or "Other")
            entry = merged.setdefault(
                (clean_name, type_category),
                {"display_name": clean_name, "type_category": type_category, "times_played": 0},
            )
            entry["times_played"] += int(row.get("times_played") or 0)
        seats[role] = {
            "turns": seat_turns[role],
            "cards": sorted(
                merged.values(),
                key=lambda item: (-item["times_played"], item["display_name"]),
            ),
        }
    return seats


def game_detail(db_path: Path = DEFAULT_DB_PATH, game_id: str = "") -> Dict[str, Any]:
    """Return a detailed, game-scoped dashboard payload.

    Raises LookupError when the game id is unknown.
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        game_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  g.id AS game_id,
                  g.match_id,
                  g.game_number,
                  g.started_at,
                  g.ended_at,
                  g.duration_seconds,
                  g.total_turns,
                  g.player_turns,
                  g.opponent_turns,
                  g.outcome,
                  g.outcome_reason,
                  m.format AS raw_format,
                  m.best_of
                FROM games g
                JOIN matches m ON m.id = g.match_id
                WHERE g.id = ?
                """,
                (game_id,),
            )
        )
        if not game_rows:
            raise LookupError(f"No recorded game for id: {game_id}")
        game = game_rows[0]
        game["format_label"] = format_label(
            game.get("raw_format"), default_best_of=int(game.get("best_of") or 1)
        )
        if game.get("outcome_reason"):
            game["outcome_reason"] = _normalize_outcome_reason(game["outcome_reason"])

        # The matched deck name, once the tracker has added its columns (the
        # dashboard never migrates).
        has_deck_match = deck_names_games.columns_ready(conn)
        deck_match_select = (
            "deck_match, deck_match_source,"
            if has_deck_match
            else "NULL AS deck_match, NULL AS deck_match_source,"
        )
        name_rules = deck_names_games.renames(conn)
        participant_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  id,
                  role,
                  seat_id,
                  display_name,
                  deck_name,
                  deck_archetype,
                  {deck_match_select}
                  deck_size,
                  went_first,
                  mulligans,
                  opening_hand_size,
                  starting_life,
                  ending_life
                FROM participants
                WHERE game_id = ?
                ORDER BY CASE role WHEN 'player' THEN 0 WHEN 'opponent' THEN 1 ELSE 2 END
                """,
                (game_id,),
            )
        )
        player = next((row for row in participant_rows if row.get("role") == "player"), None)
        opponent = next((row for row in participant_rows if row.get("role") == "opponent"), None)
        player_participant_id = player.get("id") if player else None
        opponent_participant_id = opponent.get("id") if opponent else None

        def _participant_commanders(participant_id: Optional[str]) -> List[Dict[str, Any]]:
            """Brawl commanders for one seat (empty outside Brawl), with the
            commander card's color identity when the cards table knows it."""
            if not participant_id:
                return []
            try:
                rows = conn.execute(
                    """
                    SELECT
                      pc.card_name,
                      (SELECT c.color_identity FROM cards c WHERE c.name = pc.card_name) AS colors
                    FROM participant_commanders pc
                    WHERE pc.participant_id = ?
                    ORDER BY pc.card_name
                    """,
                    (participant_id,),
                ).fetchall()
            except sqlite3.OperationalError:
                return []
            return [
                {"card_name": str(name), "colors": normalize_colors(str(colors or ""))}
                for name, colors in rows
                if name
            ]

        if player is not None:
            player["commanders"] = _participant_commanders(player_participant_id)
            # Use the submitted list for this game, including any sideboard changes.
            player["colors"] = _participant_deck_color_map(conn, [player_participant_id]).get(
                str(player_participant_id), ""
            )
        if opponent is not None:
            opponent["commanders"] = _participant_commanders(opponent_participant_id)

        turn_timings = _dict_rows(
            conn.execute(
                """
                SELECT
                  turn_number,
                  seat_id,
                  started_at,
                  ended_at,
                  duration_seconds,
                  timing_source
                FROM game_turns
                WHERE game_id = ?
                ORDER BY turn_number
                """,
                (game_id,),
            )
        )
        player_seat_id = player.get("seat_id") if player else None
        opponent_seat_id = opponent.get("seat_id") if opponent else None
        for row in turn_timings:
            if player_seat_id is not None and row.get("seat_id") == player_seat_id:
                row["role"] = "player"
            elif opponent_seat_id is not None and row.get("seat_id") == opponent_seat_id:
                row["role"] = "opponent"
            else:
                row["role"] = "unknown"

        def timing_summary(role: str) -> Dict[str, Any]:
            durations = [
                int(row.get("duration_seconds") or 0)
                for row in turn_timings
                if row.get("role") == role
            ]
            if not durations:
                return {"total_seconds": None, "turns_timed": 0, "avg_seconds": None}
            return {
                "total_seconds": sum(durations),
                "turns_timed": len(durations),
                "avg_seconds": round(sum(durations) / len(durations), 1),
            }

        turn_timing_summary = {
            "player": timing_summary("player"),
            "opponent": timing_summary("opponent"),
        }

        opening_hand = _dict_rows(
            conn.execute(
                """
                SELECT display_name, COALESCE(type_category, 'Other') AS type_category, hand_position, copy_number
                FROM game_opening_hand_cards
                WHERE game_id = ? AND participant_id = ?
                ORDER BY hand_position, copy_number
                """,
                (game_id, player_participant_id),
            )
        )
        opening_hand_images = _opening_hand_images(conn, game_id, player_participant_id)
        deck_cards, deck_card_images = _game_deck_cards(
            conn,
            game_id,
            player_participant_id,
            [entry["card_name"] for entry in (player or {}).get("commanders") or []],
        )
        try:
            mulligan_hand_rows = _dict_rows(
                conn.execute(
                    """
                    SELECT m.hand_number, m.hand_position, m.display_name,
                           COALESCE(
                             m.type_category,
                             c.primary_type,
                             (
                               SELECT c2.primary_type FROM cards c2
                               WHERE (c2.name = m.display_name OR c2.name LIKE m.display_name || ' (%')
                                 AND COALESCE(c2.primary_type, 'Other') != 'Other'
                               LIMIT 1
                             ),
                             'Other'
                           ) AS type_category,
                           m.bottomed
                    FROM game_mulligan_hands m
                    LEFT JOIN cards c ON c.id = m.card_id
                    WHERE m.game_id = ? AND m.participant_id = ?
                    ORDER BY m.hand_number, m.hand_position
                    """,
                    (game_id, player_participant_id),
                )
            )
        except sqlite3.OperationalError:
            # Databases written before the mulligan-history feature lack this table.
            mulligan_hand_rows = []
        hands_by_number: Dict[int, Dict[str, Any]] = {}
        for row in mulligan_hand_rows:
            hand_number = int(row["hand_number"] or 0)
            entry = hands_by_number.setdefault(
                hand_number, {"hand_number": hand_number, "cards": []}
            )
            entry["cards"].append(
                {
                    "hand_position": row["hand_position"],
                    "display_name": row["display_name"],
                    "type_category": row["type_category"],
                    "bottomed": bool(row["bottomed"]),
                }
            )
        # Backfilled games may only know the final hand; return only hands
        # whose cards were actually recorded.
        mulligan_hands = [hands_by_number[key] for key in sorted(hands_by_number)]
        drawn = _dict_rows(
            conn.execute(
                """
                SELECT display_name, COALESCE(type_category, 'Other') AS type_category, turn_number, draw_position, copy_number, source
                FROM game_drawn_cards
                WHERE game_id = ? AND participant_id = ?
                ORDER BY draw_position
                """,
                (game_id, player_participant_id),
            )
        )
        deck_size = int((player or {}).get("deck_size") or 60)
        # Shared helper: same visible-card rules, plus the submitted decklist
        # (or the deck's nearest one) for the expected land rate.
        draw_quality = _game_draw_quality(conn, game_id, player_participant_id, deck_size)
        cards_played = _dict_rows(
            conn.execute(
                """
                SELECT display_name, COALESCE(type_category, 'Other') AS type_category, played_count
                FROM game_card_summary
                WHERE game_id = ? AND participant_id = ? AND played_count > 0
                ORDER BY played_count DESC, display_name
                """,
                (game_id, player_participant_id),
            )
        )
        for row in cards_played:
            row["display_name"] = _clean_card_name(row.get("display_name"))
        opponent_cards = _dict_rows(
            conn.execute(
                """
                SELECT
                  display_name,
                  COALESCE(type_category, 'Other') AS type_category,
                  played_count,
                  drawn_count,
                  discarded_count,
                  milled_count,
                  exiled_count
                FROM game_card_summary
                WHERE game_id = ?
                  AND participant_id = ?
                  AND (
                    played_count > 0
                    OR drawn_count > 0
                    OR discarded_count > 0
                    OR milled_count > 0
                    OR exiled_count > 0
                  )
                ORDER BY
                  played_count + drawn_count + discarded_count + milled_count + exiled_count DESC,
                  display_name
                """,
                (game_id, opponent_participant_id),
            )
        )
        for row in opponent_cards:
            row["display_name"] = _clean_card_name(row.get("display_name"))
        game_card_mana = _card_mana_map(
            conn,
            [str(row.get("display_name") or "") for row in cards_played]
            + [str(row.get("display_name") or "") for row in opponent_cards]
            + [str(row["display_name"]) for row in deck_cards],
        )

        timeline = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  id,
                  turn_number,
                  phase,
                  step,
                  event_type,
                  actor_role,
                  text,
                  player_life,
                  opponent_life{_timeline_fact_column(conn)}
                FROM game_events
                WHERE game_id = ?{_visible_events_clause(conn)}
                ORDER BY id
                LIMIT 10000
                """,
                (game_id,),
            )
        )
        from .gameplay_feed import public_details

        details = public_details(conn, game_id)
        played_turns, opponent_seen_turns = _timeline_card_turns(timeline)
        # Opponent draws revealed by name also count as a "seen" moment.
        for drawn_name, drawn_turn in conn.execute(
            """
            SELECT display_name, turn_number
            FROM game_drawn_cards
            WHERE game_id = ? AND participant_id = ? AND turn_number IS NOT NULL
            """,
            (game_id, opponent_participant_id),
        ):
            clean_drawn = _clean_card_name(drawn_name)
            if clean_drawn:
                opponent_seen_turns.setdefault(clean_drawn, []).append(int(drawn_turn))
        for row in cards_played:
            aliases = _card_name_aliases(row.get("display_name"))
            row["turns_played"] = sorted(
                turn for alias in aliases for turn in played_turns.get(("player", alias), [])
            )
        for row in opponent_cards:
            aliases = _card_name_aliases(row.get("display_name"))
            row["turns_played"] = sorted(
                turn for alias in aliases for turn in played_turns.get(("opponent", alias), [])
            )
            seen = [turn for alias in aliases for turn in opponent_seen_turns.get(alias, [])]
            row["first_seen_turn"] = min(seen) if seen else None
        linkable_cards = _timeline_cards(conn, timeline)
        for row in timeline:
            row["text_segments"] = _timeline_row_segments(row, linkable_cards)
        life_curve = [
            {
                "turn_number": row.get("turn_number"),
                "player_life": row.get("player_life"),
                "opponent_life": row.get("opponent_life"),
            }
            for row in timeline
            if row.get("player_life") is not None and row.get("opponent_life") is not None
        ]
        # NULL until the tracker has added the column to this database.
        stat_columns = _table_columns(conn, "game_participant_stats")
        library_remaining = "s.library_remaining" if "library_remaining" in stat_columns else "NULL"
        # NULL until the tracker has run migration 42 here; NULL on a game
        # counted the old way (damage dealt included damage to permanents).
        damage_to_permanents = (
            "s.damage_to_permanents" if "damage_to_permanents" in stat_columns else "NULL"
        )
        life_paid = "s.life_paid" if "life_paid" in stat_columns else "NULL"
        damage_known = _damage_marker(stat_columns)
        participant_stats = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  p.role,
                  p.deck_size,
                  s.attack_steps,
                  s.attacking_creatures,
                  {_combat_observed("attackers_lost", stat_columns)} AS attackers_lost,
                  {_combat_observed("blocking_creatures", stat_columns)} AS blocking_creatures,
                  {_combat_observed("blockers_lost", stat_columns)} AS blockers_lost,
                  CASE WHEN {damage_known} THEN s.damage_dealt END AS damage_dealt,
                  CASE WHEN {damage_known} THEN s.damage_taken END AS damage_taken,
                  s.life_lost,
                  CASE WHEN {damage_known} THEN s.self_damage END AS self_damage,
                  s.life_gained,
                  s.cards_played,
                  s.cards_drawn,
                  s.cards_discarded,
                  s.cards_milled,
                  s.cards_exiled,
                  s.removal_drawn,
                  s.removal_played,
                  s.wipes_drawn,
                  s.wipes_played,
                  s.bounces_drawn,
                  s.bounces_played,
                  s.creatures_removed,
                  s.noncreatures_removed,
                  s.creatures_bounced,
                  s.noncreatures_bounced,
                  s.poison_added,
                  {library_remaining} AS library_remaining,
                  s.counters_drawn,
                  s.counters_played,
                  s.spells_countered,
                  s.lands_lost,
                  s.lands_replaced,
                  s.tokens_created,
                  s.tokens_destroyed,
                  s.tokens_sacrificed,
                  s.tokens_exiled,
                  s.scries,
                  s.scry_cards,
                  s.scry_top,
                  s.scry_bottom,
                  {damage_to_permanents} AS damage_to_permanents,
                  CASE WHEN {damage_known} THEN {life_paid} END AS life_paid
                FROM game_participant_stats s
                JOIN participants p ON p.id = s.participant_id
                WHERE s.game_id = ?
                ORDER BY p.role = 'player' DESC
                """,
                (game_id,),
            )
        )
        library_events = _game_library_events(conn, game_id)
        opponent_colors = _opponent_color_letters(
            conn, game_id, opponent_participant_id, game.get("raw_format")
        )
        # Multi-account machines: flag which account played this game (shown
        # in the UI only when more than one account exists in the database).
        distinct_accounts = conn.execute(
            "SELECT COUNT(DISTINCT display_name) FROM participants "
            "WHERE role = 'player' AND COALESCE(display_name, '') != ''"
        ).fetchone()[0]

        # Bo3 games 2+: the deck taken into THIS game compared with the deck
        # that STARTED the match. Diffing against the original (not just the
        # previous game) means game 3 still shows the changes made before
        # game 2 when nothing new was boarded in between.
        sideboard_changes = None
        deck_changes = None
        game_number = int(game.get("game_number") or 1)
        if game_number > 1 and game.get("match_id"):
            base_game = conn.execute(
                """
                SELECT id, COALESCE(game_number, 1) FROM games
                WHERE match_id = ? AND COALESCE(game_number, 1) < ?
                ORDER BY COALESCE(game_number, 1), started_at
                LIMIT 1
                """,
                (game["match_id"], game_number),
            ).fetchone()
            if base_game:

                def _player_maindeck(target_game_id: str) -> Dict[str, Dict[str, Any]]:
                    rows: Dict[str, Dict[str, Any]] = {}
                    for name, type_category, qty in conn.execute(
                        """
                        SELECT d.display_name, COALESCE(d.type_category, 'Other'), SUM(d.quantity)
                        FROM game_deck_cards d
                        JOIN participants p ON p.id = d.participant_id AND p.role = 'player'
                        WHERE d.game_id = ? AND d.deck_zone = 'deck'
                        GROUP BY d.display_name
                        """,
                        (target_game_id,),
                    ):
                        rows[str(name)] = {
                            "type_category": str(type_category or "Other"),
                            "quantity": int(qty or 0),
                        }
                    return rows

                base = _player_maindeck(str(base_game[0]))
                current = _player_maindeck(game_id)
                if base and current:
                    added = [
                        f"{current[name]['quantity'] - base.get(name, {}).get('quantity', 0)}x {name}"
                        for name in sorted(current)
                        if current[name]["quantity"] > base.get(name, {}).get("quantity", 0)
                    ]
                    removed = [
                        f"{base[name]['quantity'] - current.get(name, {}).get('quantity', 0)}x {name}"
                        for name in sorted(base)
                        if base[name]["quantity"] > current.get(name, {}).get("quantity", 0)
                    ]
                    if added or removed:
                        sideboard_changes = {"added": added, "removed": removed}
                        deck_changes = {
                            "base_game_number": int(base_game[1]),
                            "deck_total": sum(row["quantity"] for row in current.values()),
                            "base_deck_total": sum(row["quantity"] for row in base.values()),
                            "lands": sum(
                                row["quantity"]
                                for row in current.values()
                                if row["type_category"] == "Land"
                            ),
                            "base_lands": sum(
                                row["quantity"]
                                for row in base.values()
                                if row["type_category"] == "Land"
                            ),
                            "cards": [
                                {
                                    "display_name": name,
                                    "type_category": row["type_category"],
                                    "quantity": row["quantity"],
                                    "delta": row["quantity"]
                                    - base.get(name, {}).get("quantity", 0),
                                }
                                for name, row in sorted(current.items())
                            ],
                            "removed": [
                                {
                                    "display_name": name,
                                    "type_category": row["type_category"],
                                    "quantity": 0,
                                    "delta": -row["quantity"],
                                }
                                for name, row in sorted(base.items())
                                if name not in current
                            ],
                        }

        # Sibling games of the same Bo3 match, for the match roundup strip.
        match_games: List[Dict[str, Any]] = []
        if game.get("match_id"):
            match_games = _dict_rows(
                conn.execute(
                    """
                    SELECT
                      g.id AS game_id,
                      g.game_number,
                      g.outcome,
                      g.started_at,
                      g.duration_seconds,
                      g.total_turns
                    FROM games g
                    WHERE g.match_id = ?
                    ORDER BY COALESCE(g.game_number, 1), g.started_at
                    """,
                    (game["match_id"],),
                )
            )
        if match_games and game.get("best_of") == 3:
            from .match_context import add_details

            add_details(conn, game, match_games)
        if len(match_games) < 2 and int(game.get("best_of") or 1) <= 1:
            match_games = []
        replay_states = _replay_availability(
            conn, [game_id] + [row.get("game_id") for row in match_games]
        )
        game["replay"] = replay_states.get(str(game_id), dict(_REPLAY_UNAVAILABLE))
        if "capture_json" in _table_columns(conn, "games"):
            quality = _capture_payload(
                conn.execute("SELECT capture_json FROM games WHERE id=?", (game_id,)).fetchone()[0]
            )
            if quality:
                game["capture"] = quality
        for row in match_games:
            row["replay"] = replay_states.get(str(row.get("game_id")), dict(_REPLAY_UNAVAILABLE))

    annotation = game_annotation(db_path, game_id)
    opponent_payload = dict(opponent or {})
    stored = (
        opponent_payload.get("deck_match"),
        opponent_payload.get("deck_match_source"),
        opponent_payload.get("deck_archetype"),
    )
    shown, shown_source = deck_names_games.shown_name(*stored, name_rules)
    # The pips and the pencil must reopen on the player's choice. A generic
    # "4c" name doesn't identify the four colours, so keep the observed set.
    if shown_source in (deck_names_games.USER_SOURCE, deck_names_games.RENAMED_SOURCE):
        opponent_colors = colors_from_label(shown) or opponent_colors
    opponent_payload["colors"] = opponent_colors
    opponent_payload["color_label"] = color_combo_label(opponent_colors)
    # The name Opponent Deck Type shows, and where it came from ("colors":
    # the colour label, None when no colour is known; "user": the player's;
    # "renamed": a rename rule's, with the automatic name it replaces).
    opponent_payload["deck_label"] = shown if shown is not None else opponent_payload["color_label"]
    opponent_payload["deck_label_source"] = shown_source or "colors"
    opponent_payload["deck_label_renamed_from"] = (
        deck_names_games.automatic_name(*stored)[0]
        if shown_source == deck_names_games.RENAMED_SOURCE
        else None
    )
    # The type the name editor starts from ("" for a colour name).
    opponent_payload["deck_label_type"] = (
        _split_deck_name(shown, shown_source)[1] if shown is not None else ""
    )
    # Change (one match): constructed games of a database with the columns.
    pool = deck_pool(game.get("raw_format")) if game.get("raw_format") else None
    opponent_payload["deck_name_editable"] = bool(
        opponent and has_deck_match and pool is not None and pool != "brawl"
    )
    # The name the matchup page finds this game under (``matchup_detail``: a
    # constructed pool, Brawl left out, and a shown name, never the colour
    # label); None when the game has no matchup page.
    opponent_payload["matchup_name"] = (
        shown if opponent and shown is not None and pool is not None and pool != "brawl" else None
    )
    if game.get("best_of") == 3 and opponent_payload["matchup_name"]:
        opponent_payload["matchup_group"] = _deck_group(shown, shown_source)
    opponent_payload.setdefault("deck_match", None)
    opponent_payload.setdefault("deck_match_source", None)
    payload = {
        "game": game,
        "match_games": match_games,
        "multi_account": int(distinct_accounts or 0) > 1,
        "sideboard_changes": sideboard_changes,
        "deck_changes": deck_changes,
        "player": player or {},
        "opponent": opponent_payload,
        "annotation": annotation,
        "participant_stats": participant_stats,
        "library_events": library_events,
        "opening_hand": opening_hand,
        "mulligan_hands": mulligan_hands,
        "drawn": drawn,
        "draw_quality": draw_quality,
        "turn_timing": turn_timing_summary,
        "turns": turn_timings,
        "cards_played": cards_played,
        "opponent_cards": opponent_cards,
        "card_mana": game_card_mana,
        "timeline": timeline,
        **({"timeline_details": details} if details else {}),
        "life_curve": life_curve,
    }
    # The kept hand's card pictures: only the ones known locally, so a game
    # with none answers as before.
    if opening_hand_images:
        payload["opening_hand_images"] = opening_hand_images
    # Your Deck: the list this game was played with and its local pictures;
    # left out without a decklist (or without pictures), as before.
    if deck_cards:
        payload["deck_cards"] = deck_cards
    if deck_card_images:
        payload["deck_card_images"] = deck_card_images
    # The Review page's reasons (review_store): only with its tables, so an
    # older database's payload is what it was.
    review_fields = review_store.game_fields(
        db_path, game_id, draw_quality, (payload.get("game") or {}).get("outcome")
    )
    if review_fields is not None:
        payload.update(review_fields)
    return payload


def opponent_detail(
    db_path: Path = DEFAULT_DB_PATH,
    opponent_name: str = "",
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
) -> Dict[str, Any]:
    """Return head-to-head history for one exact Arena opponent name."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    requested_name = str(opponent_name or "").strip()
    if not requested_name:
        raise LookupError("Opponent name is required")
    where, filter_params = _games_filter(deck, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        summary = conn.execute(
            f"""
            SELECT
              COUNT(*) AS games,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              SUM(g.outcome = 'draw') AS draws,
              ROUND(
                100.0 * SUM(g.outcome = 'win')
                / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0),
                1
              ) AS win_rate,
              MAX(o.display_name) AS display_name
            FROM games g
            JOIN participants o ON o.game_id = g.id AND o.role = 'opponent'
            WHERE o.display_name = ? COLLATE NOCASE AND {where}
            """,
            (requested_name, *filter_params),
        ).fetchone()
        if not summary or not summary[0]:
            raise LookupError(f"No recorded games against opponent: {requested_name}")
        # Match-level record: a Bo3 is one pairing, decided by its games.
        has_results = match_rules.columns_ready(conn)
        match_summary = conn.execute(
            f"""
            SELECT
              COUNT(*) AS matches,
              SUM({match_rules.won_sql("ms", "mw", "ml", has_results)}) AS match_wins,
              SUM({match_rules.lost_sql("ms", "mw", "ml", has_results)}) AS match_losses
            FROM (
              SELECT g.match_id, SUM(g.outcome = 'win') AS mw, SUM(g.outcome = 'loss') AS ml,
                     {match_rules.stored_max(has_results)} AS ms
              FROM games g
              JOIN participants o ON o.game_id = g.id AND o.role = 'opponent'
              {match_rules.stored_join('g', has_results)}
              WHERE o.display_name = ? COLLATE NOCASE AND {where}
              GROUP BY g.match_id
            )
            """,
            (requested_name, *filter_params),
        ).fetchone()
        game_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  g.id AS game_id,
                  g.match_id,
                  g.game_number,
                  g.started_at,
                  g.outcome,
                  g.duration_seconds,
                  g.total_turns,
                  g.player_turns,
                  g.opponent_turns,
                  (
                    SELECT SUM(g2.outcome = 'win') FROM games g2
                    WHERE g2.match_id = g.match_id
                  ) AS match_wins,
                  (
                    SELECT SUM(g2.outcome = 'loss') FROM games g2
                    WHERE g2.match_id = g.match_id
                  ) AS match_losses{_match_result_column(conn)},
                  m.format AS raw_format,
                  m.best_of,
                  p.id AS player_participant_id,
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  CASE p.went_first
                    WHEN 1 THEN 'On the play'
                    WHEN 0 THEN 'On the draw'
                    ELSE 'Unknown'
                  END AS play_draw,
                  p.ending_life AS player_final_life,
                  o.ending_life AS opponent_final_life
                FROM games g
                JOIN matches m ON m.id = g.match_id
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                JOIN participants o ON o.game_id = g.id AND o.role = 'opponent'
                WHERE o.display_name = ? COLLATE NOCASE AND {where}
                ORDER BY g.started_at DESC, g.id DESC
                """,
                (requested_name, *filter_params),
            )
        )
        game_deck_colors = _participant_deck_color_map(
            conn, (row.get("player_participant_id") for row in game_rows)
        )
        deck_color_map = _deck_color_map(
            conn, _decks_without_game_colors(game_rows, game_deck_colors)
        )
        _attach_replay_availability(conn, game_rows)
    for row in game_rows:
        participant_id = row.pop("player_participant_id", None)
        row["deck_colors"] = game_deck_colors.get(str(participant_id)) or deck_color_map.get(
            str(row.get("deck_name") or ""), ""
        )
        row["format_label"] = format_label(
            row.get("raw_format"), default_best_of=int(row.get("best_of") or 1)
        )
    return {
        "opponent_name": summary[5] or requested_name,
        "summary": {
            "games": int(summary[0] or 0),
            "wins": int(summary[1] or 0),
            "losses": int(summary[2] or 0),
            "draws": int(summary[3] or 0),
            "win_rate": summary[4],
            "matches": int(match_summary[0] or 0) if match_summary else 0,
            "match_wins": int(match_summary[1] or 0) if match_summary else 0,
            "match_losses": int(match_summary[2] or 0) if match_summary else 0,
        },
        "games": game_rows,
    }


#: Show observed cards from the first game, ranked by games played.
_MATCHUP_CARDS_MAX = 12
#: Its latest games, as many as the Overview's Recent Games picks (``_NEWEST_GAMES_CTE``).
_MATCHUP_RECENT_GAMES = 30
#: Its wins and losses on the play and on the draw.
_MATCHUP_PLAY_DRAW = ("play_wins", "play_losses", "draw_wins", "draw_losses")
#: Its Bo3 games by Arena's game number (``games.game_number``): 1, 2 and 3.
_MATCHUP_GAME_NUMBERS = (1, 2, 3)
#: The detail's record splits, each games / wins / losses.
_MATCHUP_DETAIL_SPLITS = ("ranked", "unranked", "bo1", "bo3", "game1", "game2", "game3")


def _matchup_asked(
    opponent_deck: Union[str, Sequence[str], None], group: Optional[str]
) -> Tuple[str, List[str]]:
    """What a matchup request asks for: ``(group, [])`` for a group by its
    name, else ``("", names)``, the distinct non-empty names in order.
    Raises ``LookupError`` when it names nothing."""
    group_text = " ".join(str(group or "").split())
    if group_text:
        return group_text, []
    asked = (
        [opponent_deck]
        if isinstance(opponent_deck, str) or opponent_deck is None
        else opponent_deck
    )
    wanted = list(dict.fromkeys(str(item) for item in asked if item and str(item).strip()))
    if not wanted:
        raise LookupError("Opponent deck name is required")
    return "", wanted


def _matchup_scopes(
    conn: sqlite3.Connection,
    group_text: str,
    wanted: List[str],
    where: str,
    filter_params: List[Any],
) -> Tuple[str, List[str], str, List[Tuple[str, List[Any]]]]:
    """The games a matchup page reads, as ``(where, params)`` scopes over
    ``games g``, ``matches m`` and the opponent's participants row ``po``:
    the filter and the shown name in one slice of the names (``_in_chunks``).
    A group (``_matchup_asked``) is resolved to its names first: every name
    of the games in view whose ``_matchup_deck_info`` group is the group
    without regard to case, spelled as the data spells the group. Returns
    ``(group, names, shown_sql, scopes)``; raises ``LookupError`` for a group
    with no name in view. ``matchup_detail`` and the Sideboard guide's
    evidence (``matchup_sideboard``) both read through it."""
    if group_text:
        folded = group_text.casefold()
        members = [
            entry
            for entry in _matchup_deck_info(conn, where, filter_params)
            if entry["group"].casefold() == folded
        ]
        if not members:
            raise LookupError(f"No recorded games against opponent decks in: {group_text}")
        wanted = [entry["opponent_deck"] for entry in members]
        group_text = members[0]["group"]
    has_columns, has_renames = deck_names_games.name_sql_flags(conn)
    # The name test joins the filter: SQLite reads the filtered games once.
    shown_sql = deck_names_games.shown_name_sql("po", has_columns, has_renames)
    scopes = [
        (f"{where} AND {shown_sql} IN ({marks})", [*filter_params, *chunk])
        for marks, chunk in _in_chunks(wanted)
    ]
    return group_text, wanted, shown_sql, scopes


def matchup_detail(
    db_path: Path = DEFAULT_DB_PATH,
    opponent_deck: Union[str, Sequence[str]] = "",
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    group: Optional[str] = None,
) -> Dict[str, Any]:
    """One opponent deck name of the Matchups rows, over the same games
    (``_matchup_rows``: constructed pools only, Bo3 halves by game number):
    its record, play/draw split, your decks against it, the nonland cards it
    played against you in the most games and its latest games. ``colors`` and
    ``source`` follow ``_matchup_deck_info``, for the name with the most games.

    ``opponent_deck`` may be several names (an archetype's group): the games of
    all of them count, ``opponent_deck`` in the body is the first name asked
    for, and ``names`` lists the names found with their games, most games first
    (each with its ``colors``, ``source`` and ``type`` from ``_matchup_deck_info``).

    ``group`` asks for an archetype by its name instead (``opponent_deck`` is
    then not read): every name of the games in view whose
    ``_matchup_deck_info`` group is ``group`` without regard to case, the names
    the Overview's grid row of that group holds, asked for in that function's
    order. ``opponent_deck`` and ``group`` in the body are then the group as
    the data spells it; ``group`` is None for a request by name.

    ``decks`` is your record with each of your decks against it
    (``_matchup_rows``' own-deck name), most games first, then by name.

    Record splits, each ``{games, wins, losses}``: ``ranked`` (a queue whose
    label says "(Ranked)", ``_is_constructed_ranked_format``) and ``unranked``
    (every other queue and event); ``bo1`` and ``bo3`` by the match's best-of;
    ``game1`` / ``game2`` / ``game3``, Bo3 games by ``games.game_number``; and
    ``bo3_matches`` (``_matchup_bo3_matches``), each Bo3 match counted once.

    The names go to SQLite a slice at a time (``_in_chunks``); each game has
    one shown name, so the slices' counts add up to one statement's.

    Raises ``LookupError`` for no name, only empty names, names with no such
    games, or a group with no name in view.
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    group_text, wanted = _matchup_asked(opponent_deck, group)
    where, filter_params = _games_filter(deck, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        group_text, wanted, shown_sql, scopes = _matchup_scopes(
            conn, group_text, wanted, where, filter_params
        )
        name = group_text or wanted[0]
        deck_sql = "COALESCE(pp.deck_name, '(unknown)')"
        rows: List[Any] = []
        for named_where, params in scopes:
            rows.extend(
                conn.execute(
                    f"""
                    SELECT
                      {shown_sql},
                      {deck_sql},
                      m.format,
                      COALESCE(m.best_of, 1),
                      COUNT(*),
                      SUM(g.outcome = 'win'),
                      SUM(g.outcome = 'loss'),
                      SUM(g.game_number = 1),
                      SUM(g.outcome = 'win' AND g.game_number = 1),
                      SUM(g.outcome = 'loss' AND g.game_number = 1),
                      SUM(g.game_number = 2),
                      SUM(g.outcome = 'win' AND g.game_number = 2),
                      SUM(g.outcome = 'loss' AND g.game_number = 2),
                      SUM(g.game_number = 3),
                      SUM(g.outcome = 'win' AND g.game_number = 3),
                      SUM(g.outcome = 'loss' AND g.game_number = 3),
                      SUM(g.outcome = 'win' AND pp.went_first = 1),
                      SUM(g.outcome = 'loss' AND pp.went_first = 1),
                      SUM(g.outcome = 'win' AND pp.went_first = 0),
                      SUM(g.outcome = 'loss' AND pp.went_first = 0),
                      SUM(g.total_turns), COUNT(g.total_turns),
                      SUM(pp.mulligans > 0), COUNT(pp.mulligans),
                      MAX(g.started_at)
                    FROM games g
                    CROSS JOIN matches m ON m.id = g.match_id
                    CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
                    CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                    WHERE {named_where}
                    GROUP BY {shown_sql}, {deck_sql}, m.format, COALESCE(m.best_of, 1)
                    """,
                    params,
                ).fetchall()
            )
        constructed: Dict[Any, bool] = {}
        for _shown, _own, raw_format, *_counts in rows:
            if raw_format not in constructed:
                pool = deck_pool(raw_format)
                constructed[raw_format] = pool is not None and pool != "brawl"
        totals = dict.fromkeys(_MATCHUP_TOTALS + _MATCHUP_PLAY_DRAW, 0)
        splits = {split: dict.fromkeys(_MATCHUP_TOTALS, 0) for split in _MATCHUP_DETAIL_SPLITS}
        ranked_formats: Dict[Any, bool] = {}
        turns = turn_games = mulliganed = mulligan_games = 0
        per_name: Dict[str, Dict[str, int]] = {}
        per_deck: Dict[str, Dict[str, int]] = {}
        last_faced: Optional[str] = None
        for shown, own_deck, raw_format, best_of, *counts, newest in rows:
            if not constructed[raw_format]:
                continue
            game_counts = [int(count or 0) for count in counts[:3]]
            by_number = [
                [int(count or 0) for count in counts[3 + 3 * index : 6 + 3 * index]]
                for index in range(len(_MATCHUP_GAME_NUMBERS))
            ]
            play_draw = [int(count or 0) for count in counts[12:16]]
            turns += int(counts[16] or 0)
            turn_games += counts[17]
            mulliganed += int(counts[18] or 0)
            mulligan_games += counts[19]
            for key, count in zip(_MATCHUP_TOTALS + _MATCHUP_PLAY_DRAW, game_counts + play_draw):
                totals[key] += count
            bo3 = normalize_match_format(raw_format, default_best_of=int(best_of)).best_of == 3
            if raw_format not in ranked_formats:
                # The rule of the Constructed Ranked stats and the deck page's splits.
                ranked_formats[raw_format] = _is_constructed_ranked_format(raw_format)
            targets = [
                "ranked" if ranked_formats[raw_format] else "unranked",
                "bo3" if bo3 else "bo1",
            ]
            for split in targets:
                for key, count in zip(_MATCHUP_TOTALS, game_counts):
                    splits[split][key] += count
            if bo3:
                # As in _matchup_rows: game numbers split Bo3 matches alone.
                for number, number_counts in zip(_MATCHUP_GAME_NUMBERS, by_number):
                    for key, count in zip(_MATCHUP_TOTALS, number_counts):
                        splits[f"game{number}"][key] += count
            variant = per_name.setdefault(shown, dict.fromkeys(_MATCHUP_TOTALS, 0))
            own = per_deck.setdefault(own_deck, dict.fromkeys(_MATCHUP_TOTALS, 0))
            for key, count in zip(_MATCHUP_TOTALS, game_counts):
                own[key] += count
                variant[key] += count
            if newest is not None and (last_faced is None or str(newest) > last_faced):
                last_faced = str(newest)
        if not totals["games"]:
            raise LookupError(f"No recorded games against opponent deck: {name}")
        info = [
            entry
            for named_where, params in scopes
            for entry in _matchup_deck_info(conn, named_where, params)
        ]
        cards = _matchup_cards(conn, scopes, constructed)
        recent = _matchup_recent(conn, scopes, constructed, shown_sql)
        art = _matchup_art(conn, cards[0]["display_name"]) if cards else None
        bo3_matches = _matchup_bo3_matches(conn, scopes, constructed)
    order = {found: number for number, found in enumerate(wanted)}
    by_name = {entry["opponent_deck"]: entry for entry in info}
    # Each name's colours, source and type as the Matchups rows give them, for
    # the page's Rename buttons (``_matchup_deck_info``).
    names = [
        {
            "name": found,
            # Only a group shows the breakdown. Keep single-name answers unchanged.
            **(record if len(per_name) > 1 else {"games": record["games"]}),
            **{key: by_name.get(found, {}).get(key) for key in ("colors", "source", "type")},
        }
        for found, record in sorted(
            per_name.items(), key=lambda item: (-item[1]["games"], order.get(item[0], len(order)))
        )
        if record["games"]
    ]
    decks = [
        {
            "deck_name": own_deck,
            "games": counts["games"],
            "wins": counts["wins"],
            "losses": counts["losses"],
            "win_rate": _win_rate(counts["wins"], counts["losses"]),
        }
        for own_deck, counts in sorted(
            per_deck.items(), key=lambda item: (-item[1]["games"], item[0].casefold(), item[0])
        )
        if counts["games"]
    ]
    top = by_name.get(names[0]["name"]) if names else None
    colors, source = (top["colors"], top["source"]) if top else ("", None)
    return {
        "opponent_deck": name,
        "group": group_text or None,
        "colors": colors,
        "source": source,
        "games": totals["games"],
        "wins": totals["wins"],
        "losses": totals["losses"],
        "win_rate": _win_rate(totals["wins"], totals["losses"]),
        "last_faced": last_faced,
        "play": {"wins": totals["play_wins"], "losses": totals["play_losses"]},
        "draw": {"wins": totals["draw_wins"], "losses": totals["draw_losses"]},
        **{split: splits[split] for split in _MATCHUP_DETAIL_SPLITS},
        "bo3_matches": bo3_matches,
        "cards": cards,
        "art": art,
        "recent": recent,
        "names": names,
        "decks": decks,
        "plan_group": group_text or (top["group"] if top else _deck_group(name, None)),
        "insights": {
            "avg_turns": round(turns / turn_games, 1) if turn_games else None,
            "turn_games": turn_games,
            "mulliganed": mulliganed,
            "mulligan_games": mulligan_games,
        },
    }


def _matchup_bo3_matches(
    conn: sqlite3.Connection,
    scopes: Sequence[Tuple[str, List[Any]]],
    constructed: Dict[Any, bool],
) -> Dict[str, int]:
    """The Bo3 matches among the games of every ``(where, params)`` scope, each
    counted once (as the Opponents tables do): ``matches``, and ``wins`` /
    ``losses`` by the match's stored result, else two game wins
    (``match_results.match_outcome``); a match not decided that way counts only
    in ``matches``. Without the result columns, by which side won more of its
    games in view, as before.

    A match's games normally share one shown name, but a database without the
    deck-name columns names each game by its own Deck AI reply, so a match can
    span two names, and two slices of a group. Its games are added up by match
    id across the slices before it is counted, so it is never counted twice."""
    by_match: Dict[Any, List[int]] = {}
    for where, params in scopes:
        rows = conn.execute(
            f"""
            SELECT
              g.match_id,
              m.format,
              COALESCE(m.best_of, 1),
              SUM(g.outcome = 'win'),
              SUM(g.outcome = 'loss')
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            WHERE {where}
            GROUP BY g.match_id, m.format, COALESCE(m.best_of, 1)
            """,
            params,
        ).fetchall()
        for match_id, raw_format, best_of, wins, losses in rows:
            if not constructed.get(raw_format):
                continue
            if normalize_match_format(raw_format, default_best_of=int(best_of)).best_of != 3:
                continue
            tally = by_match.setdefault(match_id, [0, 0])
            tally[0] += int(wins or 0)
            tally[1] += int(losses or 0)
    if not match_rules.columns_ready(conn):
        # A database the tracker has not opened since match results were
        # stored: decided by the games in view, as before.
        return {
            "matches": len(by_match),
            "wins": sum(1 for wins, losses in by_match.values() if wins > losses),
            "losses": sum(1 for wins, losses in by_match.values() if losses > wins),
        }
    # The one rule (match_results.match_outcome): the stored result, else two
    # game wins, else not decided (counted only in ``matches``).
    stored = match_rules.stored_results(conn, by_match)
    outcomes = [
        match_rules.match_outcome((stored.get(str(match_id)) or (None, None))[0], wins, losses)
        for match_id, (wins, losses) in by_match.items()
    ]
    return {
        "matches": len(by_match),
        "wins": outcomes.count("win"),
        "losses": outcomes.count("loss"),
    }


def _matchup_cards(
    conn: sqlite3.Connection,
    scopes: Sequence[Tuple[str, List[Any]]],
    constructed: Dict[Any, bool],
) -> List[Dict[str, Any]]:
    """The opponent's nonland cards played in the most of the games of every
    ``(where, params)`` scope whose format ``constructed`` marks true, then by
    name. A card's names ("Opt", "Opt (Instant)") are one card, and a game
    holding both counts once: each name brings the rowids of its games, and
    the sets are joined (across the scopes too)."""
    merged: Dict[str, Dict[str, Any]] = {}
    for where, params in scopes:
        rows = conn.execute(
            f"""
            SELECT m.format, s.display_name, s.type_category, GROUP_CONCAT(DISTINCT g.rowid)
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            CROSS JOIN game_card_summary s ON s.participant_id = po.id AND s.game_id = g.id
            WHERE {where}
              AND s.played_count > 0
              AND COALESCE(s.type_category, 'Other') != 'Land'
              AND s.display_name NOT LIKE '%(Land)'
            GROUP BY m.format, s.display_name, s.type_category
            """,
            params,
        ).fetchall()
        for raw_format, display_name, type_category, game_rowids in rows:
            if not constructed.get(raw_format) or not display_name:
                continue
            card_name = _clean_card_name(display_name) or display_name
            card = merged.setdefault(card_name, {"type_category": None, "games": set()})
            card["games"].update(str(game_rowids or "").split(","))
            # A known type outranks "Other", which outranks none.
            if type_category and (card["type_category"] in (None, "Other")):
                card["type_category"] = type_category
    ranked = sorted(
        merged.items(), key=lambda item: (-len(item[1]["games"]), item[0].casefold(), item[0])
    )
    return [
        {
            "display_name": card_name,
            "type_category": card["type_category"],
            "games": len(card["games"]),
        }
        for card_name, card in ranked[:_MATCHUP_CARDS_MAX]
    ]


def _matchup_recent(
    conn: sqlite3.Connection,
    scopes: Sequence[Tuple[str, List[Any]]],
    constructed: Dict[Any, bool],
    shown_sql: str,
) -> List[Dict[str, Any]]:
    """The newest ``_MATCHUP_RECENT_GAMES`` of the games of every ``(where,
    params)`` scope whose format ``constructed`` marks true, as All Games rows
    (``_GAME_LIST_COLUMNS``, ``_finish_game_list_rows``) with the opponent's
    shown name as ``opponent_deck``.

    The games are picked first, as ``_NEWEST_GAMES_CTE`` does (the constructed
    formats are a short list of format names, never one parameter per game),
    and only then read their per-game columns. Several scopes' picks are
    merged in the same order (a game with no start time last, as SQLite sorts
    NULL) and cut again before the rows are completed."""
    formats = [raw_format for raw_format, keep in constructed.items() if keep]
    if not formats:
        return []
    format_marks = ", ".join("?" for _ in formats)
    rows: List[Dict[str, Any]] = []
    for where, params in scopes:
        rows.extend(
            _dict_rows(
                conn.execute(
                    f"""
                    WITH newest AS (
                      SELECT g.id AS game_id, p.id AS participant_id
                      FROM games g
                      CROSS JOIN matches m ON m.id = g.match_id
                      CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                      CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                      WHERE {where} AND m.format IN ({format_marks})
                      ORDER BY g.started_at DESC, g.id DESC
                      LIMIT {int(_MATCHUP_RECENT_GAMES)}
                    )
                    SELECT
                      {_GAME_LIST_COLUMNS}{_match_result_column(conn)},
                      {shown_sql} AS opponent_deck
                    FROM newest n
                    CROSS JOIN games g ON g.id = n.game_id
                    CROSS JOIN matches m ON m.id = g.match_id
                    CROSS JOIN participants p ON p.id = n.participant_id
                    CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                    ORDER BY g.started_at DESC, g.id DESC
                    """,
                    [*params, *formats],
                )
            )
        )
    if len(scopes) > 1:
        rows.sort(
            key=lambda game: (
                game["started_at"] is not None,
                str(game["started_at"] or ""),
                str(game["game_id"]),
            ),
            reverse=True,
        )
        rows = rows[:_MATCHUP_RECENT_GAMES]
    _finish_game_list_rows(conn, rows)
    return rows


def _matchup_art(conn: sqlite3.Connection, card_name: str) -> Optional[Dict[str, Any]]:
    """The art behind the matchup page's header: the card the opponent deck
    played against you in the most games (the first of ``_matchup_cards``,
    which holds no lands, so never a basic land), by Arena id where the card
    is known, else by name, as the Overview's Best Deck art is
    (``_card_image_url``)."""
    if not card_name:
        return None
    row = None
    if _table_exists(conn, "cards"):
        row = conn.execute(
            f"""
            SELECT c.name, c.arena_id
            FROM game_card_summary s
            JOIN cards c ON c.id = s.card_id
            WHERE {_card_name_clause("s", [card_name])}
            LIMIT 1
            """,
            _card_name_params([card_name]),
        ).fetchone()
    arena_id = row[1] if row else None
    image_url = _card_image_url(arena_id, card_name)
    if image_url is None:
        return None
    fallback_url = _card_image_url(None, card_name) if arena_id else None
    return {
        "card_name": card_name,
        "image_url": image_url,
        "image_fallback_url": fallback_url if fallback_url != image_url else None,
    }


def _card_multiplicity(conn: sqlite3.Connection, variants: List[str]) -> Dict[str, Any]:
    """Repeat-draw analysis for one card across the player's games.

    For every game where the card was in the submitted maindeck (or, lacking a
    decklist, where it was seen), count how many copies the player saw
    (opening hand + visible draws) and compare against the hypergeometric
    expectation from the decklist copies and total cards seen that game.

    Buckets 1 through 4+ are always emitted (even at zero games) so the
    expected percentages for rarer multiples stay visible.
    """
    name_clause = _card_name_clause("", variants)
    name_params = _card_name_params(variants)
    # The card's rows are found first (by name), and the per-game totals are
    # then read for those games only. Reading every game's totals to keep a
    # few was most of this page's cost on a long history.
    seen_rows = _dict_rows(
        conn.execute(
            f"""
            WITH
            oh AS (
              SELECT participant_id, COUNT(*) AS copies
              FROM game_opening_hand_cards
              WHERE {name_clause}
              GROUP BY participant_id
            ),
            dr AS (
              SELECT participant_id, COUNT(*) AS copies
              FROM game_drawn_cards
              WHERE {name_clause}
              GROUP BY participant_id
            ),
            dc AS (
              SELECT participant_id, SUM(quantity) AS quantity
              FROM game_deck_cards
              WHERE deck_zone = 'deck' AND {name_clause}
              GROUP BY participant_id
            ),
            hit(participant_id) AS (
              SELECT participant_id FROM oh
              UNION
              SELECT participant_id FROM dr
              UNION
              SELECT participant_id FROM dc WHERE quantity > 0
            )
            SELECT
              g.id AS game_id,
              g.outcome,
              p.id AS participant_id,
              COALESCE(oh.copies, 0) + COALESCE(dr.copies, 0) AS copies_seen,
              (
                SELECT COUNT(*) FROM game_opening_hand_cards t
                WHERE t.participant_id = p.id
              ) + (
                SELECT COUNT(*) FROM game_drawn_cards t
                WHERE t.participant_id = p.id
              ) AS cards_seen,
              dc.quantity AS copies_in_deck,
              (
                SELECT SUM(t.quantity) FROM game_deck_cards t
                WHERE t.participant_id = p.id AND t.deck_zone = 'deck'
              ) AS deck_size
            FROM hit
            CROSS JOIN participants p ON p.id = hit.participant_id AND p.role = 'player'
            CROSS JOIN games g ON g.id = p.game_id
            LEFT JOIN oh ON oh.participant_id = p.id
            LEFT JOIN dr ON dr.participant_id = p.id
            LEFT JOIN dc ON dc.participant_id = p.id
            -- The order the old whole-history statement returned its rows in,
            -- so the expected-draws sums below add up in the same order.
            ORDER BY p.deck_name, p.rowid
            """,
            name_params * 3,
        )
    )
    if not seen_rows:
        return {"games": 0, "buckets": []}

    buckets: Dict[int, Dict[str, Any]] = {}
    expected_at_least: Dict[int, float] = {1: 0.0, 2: 0.0, 3: 0.0, 4: 0.0}
    expected_games = 0
    for row in seen_rows:
        copies_seen = int(row.get("copies_seen") or 0)
        bucket_key = min(copies_seen, 4)
        bucket = buckets.setdefault(
            bucket_key,
            {"copies_seen": bucket_key, "games": 0, "wins": 0, "losses": 0},
        )
        bucket["games"] += 1
        if row.get("outcome") == "win":
            bucket["wins"] += 1
        elif row.get("outcome") == "loss":
            bucket["losses"] += 1
        deck_size = int(row.get("deck_size") or 0)
        copies_in_deck = int(row.get("copies_in_deck") or 0)
        cards_seen = int(row.get("cards_seen") or 0)
        if deck_size and copies_in_deck and cards_seen:
            expected_games += 1
            for k in expected_at_least:
                expected_at_least[k] += hypergeom_tail_at_least(
                    k,
                    population_size=deck_size,
                    success_count=copies_in_deck,
                    draw_count=min(cards_seen, deck_size),
                )

    # Always surface the 1..4+ rows: a zero-game row still shows the
    # hypergeometric expectation, which is the interesting part for 3 and 4.
    for key in (1, 2, 3, 4):
        buckets.setdefault(key, {"copies_seen": key, "games": 0, "wins": 0, "losses": 0})

    total_games = len(seen_rows)
    bucket_rows = []
    for key in sorted(buckets):
        bucket = buckets[key]
        decided = bucket["wins"] + bucket["losses"]
        games_at_least = sum(b["games"] for k, b in buckets.items() if k >= key)
        bucket_rows.append(
            {
                "copies_seen": key,
                "label": f"{key}+" if key == 4 else str(key),
                "games": bucket["games"],
                "pct_of_games": round(100.0 * bucket["games"] / total_games, 1),
                "pct_at_least": round(100.0 * games_at_least / total_games, 1),
                "expected_pct_at_least": (
                    round(100.0 * expected_at_least[key] / expected_games, 1)
                    if expected_games and key in expected_at_least and key > 0
                    else None
                ),
                "wins": bucket["wins"],
                "losses": bucket["losses"],
                "win_rate": round(100.0 * bucket["wins"] / decided, 1) if decided else None,
            }
        )
    return {"games": total_games, "buckets": bucket_rows}


def _card_opponent_multiplicity(conn: sqlite3.Connection, variants: List[str]) -> Dict[str, Any]:
    """Repeat-copy analysis from the opponent's side of your games.

    Opponent decklists are unknown, so there is no hypergeometric expectation
    here; copies are what the opponent visibly produced in a game (casts plus
    revealed draws, per game_card_summary). Win rates are yours: how you fared
    when an opponent showed N copies of this card in one game. A recurred copy
    (recast from the graveyard, say) counts each time it is played, which is
    the right lens for "they kept resolving it".
    """
    name_clause = _card_name_clause("s", variants)
    rows = _dict_rows(
        conn.execute(
            f"""
            SELECT
              g.id AS game_id,
              g.outcome,
              SUM(MAX(COALESCE(s.played_count, 0), COALESCE(s.drawn_count, 0)))
                AS copies_seen
            FROM game_card_summary s
            CROSS JOIN participants p ON p.id = s.participant_id AND p.role = 'opponent'
            CROSS JOIN games g ON g.id = s.game_id
            WHERE {name_clause}
              AND (COALESCE(s.played_count, 0) > 0 OR COALESCE(s.drawn_count, 0) > 0)
            GROUP BY g.id, g.outcome
            """,
            _card_name_params(variants),
        )
    )
    if not rows:
        return {"games": 0, "buckets": []}

    buckets: Dict[int, Dict[str, Any]] = {}
    for row in rows:
        copies = max(int(row.get("copies_seen") or 0), 1)
        bucket_key = min(copies, 4)
        bucket = buckets.setdefault(
            bucket_key,
            {"copies_seen": bucket_key, "games": 0, "wins": 0, "losses": 0},
        )
        bucket["games"] += 1
        if row.get("outcome") == "win":
            bucket["wins"] += 1
        elif row.get("outcome") == "loss":
            bucket["losses"] += 1

    for key in (1, 2, 3, 4):
        buckets.setdefault(key, {"copies_seen": key, "games": 0, "wins": 0, "losses": 0})

    total_games = len(rows)
    bucket_rows = []
    for key in sorted(buckets):
        bucket = buckets[key]
        decided = bucket["wins"] + bucket["losses"]
        games_at_least = sum(b["games"] for k, b in buckets.items() if k >= key)
        bucket_rows.append(
            {
                "copies_seen": key,
                "label": f"{key}+" if key == 4 else str(key),
                "games": bucket["games"],
                "pct_of_games": round(100.0 * bucket["games"] / total_games, 1),
                "pct_at_least": round(100.0 * games_at_least / total_games, 1),
                "expected_pct_at_least": None,
                "wins": bucket["wins"],
                "losses": bucket["losses"],
                "win_rate": round(100.0 * bucket["wins"] / decided, 1) if decided else None,
            }
        )
    return {"games": total_games, "buckets": bucket_rows}


def _pip_color_options(mana_cost: str) -> List[Set[str]]:
    """One entry per colored pip: the set of colors that can pay it.

    {R} -> {R}; hybrid {R/W} -> {R, W} (either color works); twobrid {2/W}
    and plain generic/X/C pips are payable without colored mana, so they
    contribute nothing; Phyrexian {W/P} keeps its color requirement (life is
    technically an option, but decks don't plan around it)."""
    options: List[Set[str]] = []
    for pip in _MANA_PIP_RE.findall(str(mana_cost or "")):
        parts = pip.split("/")
        letters = {part for part in parts if part in "WUBRG"}
        if not letters:
            continue
        if any(part.isdigit() for part in parts):
            continue
        options.append(letters)
    return options


def _card_opponent_playable(
    conn: sqlite3.Connection,
    variants: List[str],
    where: str,
    filter_params: List[Any],
) -> Optional[Dict[str, Any]]:
    """How often opponents COULD have cast this card, judged by revealed colors.

    A game counts as "possible" when every colored pip in the card's cost has
    at least one payable color among those the opponent revealed — a strict
    pip needs its color, a hybrid pip ({R/W}) needs either of its colors —
    plus any game where they actually played it. Cards with no colored pips
    (artifacts, lands) count every game — technically true, flagged in the
    UI. Returns None when the card's cost is unknown, since a guessed
    requirement would make the percentage meaningless.
    """
    if not _table_exists(conn, "cards"):
        return None
    if "mana_cost" not in {row[1] for row in conn.execute("PRAGMA table_info(cards)")}:
        return None
    name_matches = " OR ".join(["c.name = ?"] * len(variants))
    cost_row = conn.execute(
        f"SELECT c.mana_cost FROM cards c WHERE ({name_matches}) AND c.mana_cost IS NOT NULL LIMIT 1",
        tuple(variants),
    ).fetchone()
    if cost_row is None:
        return None
    pip_options = _pip_color_options(str(cost_row[0] or ""))
    played = {
        (str(game_id), str(participant_id))
        for game_id, participant_id in conn.execute(
            f"""
            SELECT s.game_id, s.participant_id
            FROM game_card_summary s
            WHERE s.played_count > 0 AND {_card_name_clause('s', variants)}
            """,
            _card_name_params(variants),
        )
    }
    rows = conn.execute(
        f"""
        SELECT g.id, po.id
        FROM games g
        JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        WHERE {where}
        """,
        tuple(filter_params),
    ).fetchall()
    # A card with no coloured pip is castable in every game: no colours to read.
    letters = _opponent_letters(conn, (row[0] for row in rows)) if pip_options else {}
    games_possible = 0
    games_played = 0
    for game_id, participant_id in rows:
        revealed, _commander = letters.get(str(game_id), ("", ""))
        shown = {ch for ch in revealed if ch in "WUBRG"}
        played_it = (str(game_id), str(participant_id)) in played
        castable = all(options & shown for options in pip_options)
        if played_it or castable:
            games_possible += 1
            if played_it:
                games_played += 1
    return {
        # Union of every color that appears in a colored pip — "WR" for a
        # hybrid {R/W} cost — so the UI knows the card is not free to cast.
        "required_colors": normalize_colors(
            "".join(letter for options in pip_options for letter in options)
        ),
        "games_possible": games_possible,
        "games_played": games_played,
        "pct": (round(100.0 * games_played / games_possible, 1) if games_possible else None),
    }


def card_detail(
    db_path: Path = DEFAULT_DB_PATH,
    card_name: str = "",
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
) -> Dict[str, Any]:
    """Return drill-down analytics for one clean card name.

    Accepts the shared deck/format/days/since/until filters so card stats can
    match whatever slice the dashboard is showing.
    Raises LookupError when the card has no summary rows for either participant.
    """
    clean_name = _clean_card_name(card_name) or card_name
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, filter_params = _games_filter(deck, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        variants = _split_name_variants(conn, clean_name)
        canonical_name = next((v for v in variants if " // " in v), clean_name)
        name_clause_s = _card_name_clause("s", variants)
        name_clause_h = _card_name_clause("h", variants)
        name_clause_d = _card_name_clause("d", variants)
        match_params = (*_card_name_params(variants), *filter_params)
        # Every statement here finds the card's rows by name first (CROSS JOIN
        # keeps that order), so the page costs the games the card appeared in.
        all_usage = conn.execute(
            f"""
            SELECT
              COUNT(DISTINCT g.id) AS games_seen,
              COALESCE(SUM(s.played_count), 0) AS total_played
            FROM game_card_summary s
            CROSS JOIN participants p ON p.id = s.participant_id
            CROSS JOIN games g ON g.id = s.game_id
            WHERE {name_clause_s} AND {where}
            """,
            match_params,
        ).fetchone()
        if not all_usage or not all_usage[0]:
            raise LookupError(f"No recorded card for name: {clean_name}")
        by_role = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  p.role,
                  CASE p.role WHEN 'player' THEN 'You' ELSE 'Opponent' END AS side_label,
                  COUNT(DISTINCT g.id) AS games_seen,
                  COALESCE(SUM(s.played_count), 0) AS total_played,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(
                    100.0 * SUM(g.outcome = 'win')
                    / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0),
                    1
                  ) AS win_rate
                FROM game_card_summary s
                CROSS JOIN participants p ON p.id = s.participant_id
                CROSS JOIN games g ON g.id = s.game_id
                WHERE {name_clause_s}
                  AND s.played_count > 0 AND {where}
                GROUP BY p.role
                ORDER BY CASE p.role WHEN 'player' THEN 0 ELSE 1 END
                """,
                match_params,
            )
        )
        # Your own plays of the card: the 'player' row above, or zeros.
        own = next((row for row in by_role if row["role"] == "player"), None)
        summary = (
            (own["games_seen"], own["total_played"], own["wins"], own["losses"], own["win_rate"])
            if own
            else (0, 0, None, None, None)
        )
        by_deck = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  COUNT(DISTINCT g.id) AS games_seen,
                  COALESCE(SUM(s.played_count), 0) AS total_played,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
                FROM game_card_summary s
                CROSS JOIN participants p ON p.id = s.participant_id AND p.role = 'player'
                CROSS JOIN games g ON g.id = s.game_id
                WHERE {name_clause_s}
                  AND s.played_count > 0 AND {where}
                GROUP BY p.deck_name
                ORDER BY games_seen DESC, win_rate DESC, deck_name
                LIMIT 50
                """,
                match_params,
            )
        )
        opener = conn.execute(
            f"""
            SELECT
              COUNT(DISTINCT g.id) AS games_in_opener,
              SUM(g.outcome = 'win') AS wins,
              SUM(g.outcome = 'loss') AS losses,
              ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate
            FROM game_opening_hand_cards h
            CROSS JOIN participants p ON p.id = h.participant_id AND p.role = 'player'
            CROSS JOIN games g ON g.id = h.game_id
            WHERE {name_clause_h} AND {where}
            """,
            match_params,
        ).fetchone()
        drawn = conn.execute(
            f"""
            SELECT COUNT(*) AS times_drawn
            FROM game_drawn_cards d
            CROSS JOIN participants p ON p.id = d.participant_id AND p.role = 'player'
            CROSS JOIN games g ON g.id = d.game_id
            WHERE {name_clause_d} AND {where}
            """,
            match_params,
        ).fetchone()
        multiplicity = _card_multiplicity(conn, variants)
        opponent_multiplicity = _card_opponent_multiplicity(conn, variants)
        opponent_playable = _card_opponent_playable(conn, variants, where, list(filter_params))

    opponent_usage = next((row for row in by_role if row["role"] == "opponent"), None)
    opponent_games = int(opponent_usage["games_seen"] or 0) if opponent_usage else 0
    opponent_wins = int(opponent_usage["wins"] or 0) if opponent_usage else 0
    opponent_losses = int(opponent_usage["losses"] or 0) if opponent_usage else 0
    opponent_decided = opponent_wins + opponent_losses

    return {
        "card_name": canonical_name,
        "image_url": _card_image_url(None, canonical_name),
        "summary": {
            "games_seen": int(summary[0] or 0),
            "total_played": int(summary[1] or 0),
            "wins": int(summary[2] or 0),
            "losses": int(summary[3] or 0),
            "win_rate": summary[4],
        },
        "all_usage": {
            "games_seen": int(all_usage[0] or 0),
            "total_played": int(all_usage[1] or 0),
            "player_games_seen": next(
                (int(row["games_seen"] or 0) for row in by_role if row["role"] == "player"),
                0,
            ),
            "player_played": next(
                (int(row["total_played"] or 0) for row in by_role if row["role"] == "player"),
                0,
            ),
            "opponent_games_seen": next(
                (int(row["games_seen"] or 0) for row in by_role if row["role"] == "opponent"),
                0,
            ),
            "opponent_played": next(
                (int(row["total_played"] or 0) for row in by_role if row["role"] == "opponent"),
                0,
            ),
        },
        "by_role": by_role,
        "opponent_impact": {
            "games": opponent_games,
            "plays": int(opponent_usage["total_played"] or 0) if opponent_usage else 0,
            "wins": opponent_wins,
            "losses": opponent_losses,
            "win_rate": opponent_usage["win_rate"] if opponent_usage else None,
            "loss_rate": (
                round(100.0 * opponent_losses / opponent_decided, 1) if opponent_decided else None
            ),
        },
        "opponent_playable": opponent_playable,
        "by_deck": by_deck,
        "multiplicity": multiplicity,
        "opponent_multiplicity": opponent_multiplicity,
        "opener_impact": {
            "games_in_opener": int(opener[0] or 0) if opener else 0,
            "wins": int(opener[1] or 0) if opener else 0,
            "losses": int(opener[2] or 0) if opener else 0,
            "win_rate": opener[3] if opener else None,
            "times_drawn": int(drawn[0] or 0) if drawn else 0,
        },
    }


def opponents_list(db_path: Path = DEFAULT_DB_PATH) -> Dict[str, Any]:
    """Every opponent ever faced, with record and recency — the searchable
    Opponents page ("did I ever play a streamer without knowing?")."""
    db_uri = Path(db_path).expanduser().resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        # Match-level record: a Bo3 counts once (one pairing), decided by
        # its games — see the snapshot's top_opponents for the same rule.
        has_results = match_rules.columns_ready(conn)
        won = match_rules.won_sql("ms", "mw", "ml", has_results)
        lost = match_rules.lost_sql("ms", "mw", "ml", has_results)
        rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  opponent_name,
                  COUNT(*) AS games,
                  SUM({won}) AS wins,
                  SUM({lost}) AS losses,
                  ROUND(100.0 * SUM({won}) / NULLIF(SUM({won}) + SUM({lost}), 0), 1) AS win_rate,
                  MIN(first_started) AS first_played,
                  MAX(last_started) AS last_played
                FROM (
                  SELECT
                    o.display_name AS opponent_name,
                    g.match_id,
                    SUM(g.outcome = 'win') AS mw,
                    SUM(g.outcome = 'loss') AS ml,
                    {match_rules.stored_max(has_results)} AS ms,
                    MIN(g.started_at) AS first_started,
                    MAX(g.started_at) AS last_started
                  FROM games g
                  JOIN participants o ON o.game_id = g.id AND o.role = 'opponent'
                  {match_rules.stored_join('g', has_results)}
                  WHERE o.display_name IS NOT NULL AND o.display_name NOT IN ('', 'Opponent')
                  GROUP BY o.display_name, g.match_id
                )
                GROUP BY opponent_name
                ORDER BY games DESC, opponent_name
                """
            )
        )
    return {"opponents": rows, "total": len(rows)}


#: The most raw formats one All Decks request may name (a pill's family).
_DECK_LIST_FORMATS_MAX = 200


def deck_list(
    db_path: Path = DEFAULT_DB_PATH,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    *,
    formats: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """Every deck the player has games with in view (the All Decks page): the
    Overview Decks table's rows, read the same way (record, colours, the card
    that stands for the deck, last played, the combat columns), plus each
    deck's matches. No row cap. ``filter_options`` are the Overview's.

    ``formats`` (the page's format pills: a family such as Standard is several
    raw formats) keeps only games of those raw formats; an empty list is a
    pill no recorded format belongs to, so no deck. None changes nothing."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, params = _games_filter(None, fmt, days, since, until, db_path=db_path)
    if formats is not None:
        wanted = list(dict.fromkeys(str(name) for name in formats))[:_DECK_LIST_FORMATS_MAX]
        if wanted:
            marks = ", ".join("?" for _ in wanted)
            where = f"""({where}) AND EXISTS (
              SELECT 1 FROM matches mq
              WHERE mq.id = g.match_id AND COALESCE(mq.format, '(unknown)') IN ({marks})
            )"""
            params = [*params, *wanted]
        else:
            where = f"({where}) AND 0 = 1"
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        deck_rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  COUNT(*) AS games,
                  COUNT(DISTINCT COALESCE(g.match_id, g.id)) AS matches,
                  SUM(g.outcome = 'win') AS wins,
                  SUM(g.outcome = 'loss') AS losses,
                  ROUND(100.0 * SUM(g.outcome = 'win') / NULLIF(SUM(g.outcome IN ('win', 'loss')), 0), 1) AS win_rate,
                  MAX(COALESCE(g.started_at, g.ended_at)) AS last_played
                FROM games g
                CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where}
                GROUP BY p.deck_name
                ORDER BY games DESC, win_rate DESC
                """,
                params,
            )
        )
        names = {row["deck_name"] for row in deck_rows}
        visuals = _deck_visuals(conn, names) if deck_rows else {}
        colors = _deck_color_map(conn, names) if deck_rows else {}
        combat = {row["deck_name"]: row for row in _combat_deck_rows(conn, where, params)}
        deck_options, format_options = _filter_option_lists(conn)
    for row in deck_rows:
        name = row["deck_name"]
        extra = {
            key: value
            for key, value in combat.get(name, {}).items()
            if key not in row and key not in ("games", "wins", "losses", "win_rate")
        }
        row.update(extra)
        row["deck_visual"] = visuals.get(name, _empty_deck_visual(name))
        row["colors"] = colors.get(name, "")
    return {
        "decks": deck_rows,
        "total": len(deck_rows),
        "filter_options": {"decks": deck_options, "formats": format_options},
    }


def all_games(
    db_path: Path = DEFAULT_DB_PATH,
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    *,
    challenges: bool = False,
) -> Dict[str, Any]:
    """Every tracked game (newest first) with match records and draw-quality flags.

    Unlike the snapshot's 25-row recent list, flags here are computed in one
    set-based pass so the full history stays cheap (<50ms on ~800 games).
    ``challenges`` keeps only Direct Challenge games (the Challenges page).
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, params = _games_filter(deck, fmt, days, since, until, db_path=db_path)
    if challenges:
        where = (
            f"{where} AND g.match_id IN"
            f" (SELECT mc.id FROM matches mc WHERE {_DIRECT_CHALLENGE_MATCH_SQL})"
        )
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        rows = _dict_rows(
            conn.execute(
                f"""
                SELECT
                  {_GAME_LIST_COLUMNS}{_match_result_column(conn)}
                FROM games g
                JOIN matches m ON m.id = g.match_id
                JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                WHERE {where}
                ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
                """,
                params,
            )
        )
        _finish_game_list_rows(conn, rows)
    return {"games": rows, "total": len(rows)}


def _match_result_column(conn: sqlite3.Connection, alias: str = "m") -> str:
    """``, m.match_result AS match_result``: the game's match's stored result
    (``match_results``), for the rows the browser rolls a Bo3 up from (Recent
    Games, All Games, the opponent page, the matchup page, Challenges). Empty
    without the columns, so such a database's payloads stay exactly as they
    were."""
    if not match_rules.columns_ready(conn):
        return ""
    return f",\n                  {alias}.match_result AS match_result"


#: The columns of a game list row (All Games, the matchup page's latest games),
#: for a statement that names the game ``g``, its match ``m`` and the player's
#: participant ``p``. ``_finish_game_list_rows`` completes each row.
_GAME_LIST_COLUMNS = """g.id AS game_id,
                  g.match_id,
                  g.game_number,
                  g.started_at,
                  g.outcome,
                  g.duration_seconds,
                  g.total_turns,
                  p.id AS player_participant_id,
                  p.deck_size,
                  m.format AS raw_format,
                  m.best_of,
                  COALESCE(p.deck_name, '(unknown)') AS deck_name,
                  p.mulligans,
                  p.went_first,
                  (
                    SELECT po.display_name FROM participants po
                    WHERE po.game_id = g.id AND po.role = 'opponent'
                  ) AS opponent_name,
                  (
                    SELECT SUM(g2.outcome = 'win') FROM games g2
                    WHERE g2.match_id = g.match_id
                  ) AS match_wins,
                  (
                    SELECT SUM(g2.outcome = 'loss') FROM games g2
                    WHERE g2.match_id = g.match_id
                  ) AS match_losses"""


def _finish_game_list_rows(conn: sqlite3.Connection, rows: List[Dict[str, Any]]) -> None:
    """Complete rows of ``_GAME_LIST_COLUMNS`` in place, set-based over the
    whole list: opponent colours (``_opponent_letters``), draw status and
    cards / lands seen (``_draw_summary_batch``), deck colours, replay
    availability and the format label. A game where either seat has a
    commander row (Brawl) also gets ``commanders`` (the player's) and
    ``opponent_commanders``, the card names as stored, either may be empty
    (``coach_report.commanders_by_game``); every other row is what it was."""
    from .coach_report import commanders_by_game

    opp_letters = _opponent_letters(conn, (row.get("game_id") for row in rows))
    commanders = commanders_by_game(conn, (row.get("game_id") for row in rows))
    for row in rows:
        revealed, commander = opp_letters.get(str(row.get("game_id")), ("", ""))
        row["opp_color_letters"] = revealed
        row["opp_commander_letters"] = commander
    summaries, _computed = _draw_summary_batch(
        conn,
        [(row["player_participant_id"], row.get("deck_size")) for row in rows],
    )
    game_deck_colors = _participant_deck_color_map(
        conn, (row.get("player_participant_id") for row in rows)
    )
    deck_color_map = _deck_color_map(conn, _decks_without_game_colors(rows, game_deck_colors))
    _attach_replay_availability(conn, rows)

    no_draws = game_derived.draw_summary(draw_quality_metrics([], [], 0, 60))
    for row in rows:
        participant_id = row.pop("player_participant_id", None)
        row["deck_colors"] = game_deck_colors.get(str(participant_id)) or deck_color_map.get(
            str(row.get("deck_name") or ""), ""
        )
        row.pop("deck_size", None)
        summary = summaries.get(participant_id) or no_draws
        row["is_flood"] = summary.is_flood
        row["is_screw"] = summary.is_screw
        row["is_land_streak"] = summary.is_land_streak
        row["cards_seen"] = summary.cards_seen
        row["lands_seen"] = summary.lands_seen
        row["land_seen_pct"] = summary.land_seen_pct
        row["format_label"] = format_label(
            row.get("raw_format"), default_best_of=int(row.get("best_of") or 1)
        )
        row["opp_colors"] = _display_opponent_colors(
            row.get("raw_format"),
            row.pop("opp_color_letters", ""),
            row.pop("opp_commander_letters", ""),
        )
        if "player_commander_colors" in row:
            row["player_commander_colors"] = normalize_colors(
                str(row.get("player_commander_colors") or "")
            )
        if "opponent_commander_colors" in row:
            row["opponent_commander_colors"] = normalize_colors(
                str(row.get("opponent_commander_colors") or "")
            )
        both = commanders.get(str(row.get("game_id")))
        if both:
            row["commanders"] = list(both[0])
            row["opponent_commanders"] = list(both[1])


def challenges(db_path: Path = DEFAULT_DB_PATH) -> Dict[str, Any]:
    """Direct Challenge games against friends: every game, newest first, and a
    record per friend that counts a Bo3 match once (like the Opponents page)."""
    games = all_games(db_path, challenges=True)["games"]
    matches: Dict[str, Dict[str, Any]] = {}
    for row in games:
        match = matches.setdefault(
            str(row.get("match_id") or row.get("game_id")),
            {
                "friend": str(row.get("opponent_name") or "").strip() or "Opponent",
                "wins": int(row.get("match_wins") or 0),
                "losses": int(row.get("match_losses") or 0),
                "stored": row.get("match_result"),
                "games": 0,
                "last_played": None,
            },
        )
        match["games"] += 1
        started = row.get("started_at")
        if started and (match["last_played"] is None or started > match["last_played"]):
            match["last_played"] = started
    friends: Dict[str, Dict[str, Any]] = {}
    for match in matches.values():
        friend = friends.setdefault(
            match["friend"],
            {
                "friend": match["friend"],
                "matches": 0,
                "games": 0,
                "wins": 0,
                "losses": 0,
                "last_played": None,
            },
        )
        friend["matches"] += 1
        friend["games"] += match["games"]
        # The match's stored result (match_results) when there is one, else
        # more game wins than losses, as before (stored_or_ahead).
        outcome = match_rules.stored_or_ahead(match["stored"], match["wins"], match["losses"])
        friend["wins"] += int(outcome == "win")
        friend["losses"] += int(outcome == "loss")
        last = match["last_played"]
        if last and (friend["last_played"] is None or last > friend["last_played"]):
            friend["last_played"] = last
    rows = sorted(friends.values(), key=lambda row: (-row["matches"], row["friend"].lower()))
    for row in rows:
        row["win_rate"] = _win_rate(row["wins"], row["losses"])
    return {"games": games, "friends": rows, "total": len(games)}


def game_annotation(db_path: Path = DEFAULT_DB_PATH, game_id: str = "") -> Dict[str, Any]:
    """Return the user's note/tags for one game (empty defaults when unset)."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(db_uri, uri=True)) as conn:
        conn.execute("PRAGMA query_only = ON")
        # Tags that became review reasons (review_tags.py) are no longer tags.
        row = conn.execute(
            f"SELECT note, {review_store.live_tags_sql(conn, '')}, updated_at "
            "FROM game_annotations WHERE game_id = ?",
            (game_id,),
        ).fetchone()
    if row is None:
        return {"game_id": game_id, "note": "", "tags": [], "updated_at": None}
    tags = [tag for tag in str(row[1] or "").split(",") if tag]
    return {"game_id": game_id, "note": row[0] or "", "tags": tags, "updated_at": row[2]}


MAX_ANNOTATION_NOTE_LENGTH = 4000
MAX_ANNOTATION_TAGS = 12
MAX_ANNOTATION_TAG_LENGTH = 40


def save_game_annotation(
    db_path: Path = DEFAULT_DB_PATH,
    game_id: str = "",
    note: str = "",
    tags: Optional[List[str]] = None,
    keep_tags: bool = False,
) -> Dict[str, Any]:
    """Persist a note/tags for one game. The dashboard's only write path.

    The game must exist. Empty note + no tags deletes the row. ``keep_tags``
    keeps the tags as stored and changes only the note: what every page
    does since the Tags line went (``review_tags.py``); ``tags`` is for a
    database's own tools and tests.
    """
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    clean_note = str(note or "").strip()[:MAX_ANNOTATION_NOTE_LENGTH]
    clean_tags: List[str] = []
    for tag in tags or []:
        cleaned = str(tag or "").strip()[:MAX_ANNOTATION_TAG_LENGTH]
        if (
            cleaned
            and "," not in cleaned
            and cleaned.casefold() not in {existing.casefold() for existing in clean_tags}
        ):
            clean_tags.append(cleaned)
        if len(clean_tags) >= MAX_ANNOTATION_TAGS:
            break
    last_error: Optional[Exception] = None
    for attempt in range(3):
        try:
            with sqlite3.connect(db_path, timeout=5.0) as conn:
                conn.execute("PRAGMA busy_timeout = 5000")
                exists = conn.execute("SELECT 1 FROM games WHERE id = ?", (game_id,)).fetchone()
                if not exists:
                    raise LookupError(f"No recorded game for id: {game_id}")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS game_annotations (
                        game_id TEXT PRIMARY KEY,
                        note TEXT,
                        tags TEXT,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                shown_tags = clean_tags
                if keep_tags:
                    # The stored tags stay; the answer names those still shown
                    # as tags (none once they became review reasons).
                    stored = conn.execute(
                        f"SELECT tags, {review_store.live_tags_sql(conn, '')} "
                        "FROM game_annotations WHERE game_id = ?",
                        (game_id,),
                    ).fetchone() or ("", "")
                    clean_tags, shown_tags = (
                        [tag.strip() for tag in str(value or "").split(",") if tag.strip()]
                        for value in stored
                    )
                if not clean_note and not clean_tags:
                    conn.execute("DELETE FROM game_annotations WHERE game_id = ?", (game_id,))
                else:
                    conn.execute(
                        """
                        INSERT INTO game_annotations (game_id, note, tags, updated_at)
                        VALUES (?, ?, ?, datetime('now'))
                        ON CONFLICT(game_id) DO UPDATE SET
                            note = excluded.note,
                            tags = excluded.tags,
                            updated_at = excluded.updated_at
                        """,
                        (game_id, clean_note, ",".join(clean_tags)),
                    )
                conn.commit()
            return {"game_id": game_id, "note": clean_note, "tags": shown_tags}
        except sqlite3.OperationalError as exc:
            message = str(exc).lower()
            if "locked" not in message and "busy" not in message:
                raise
            last_error = exc
            time.sleep(0.4 * (attempt + 1))
    raise sqlite3.OperationalError(
        "the database write lock is held by another process (usually the "
        "tracker) — make sure the tracker is on the latest build and restart it"
    ) from last_error


def audit_report(db_path: Path = DEFAULT_DB_PATH) -> Dict[str, Any]:
    """Database consistency findings from db_audit, JSON-friendly."""
    from .db_audit import audit_database

    findings = audit_database(Path(db_path).expanduser(), readonly=True)
    rows = [
        {
            "code": finding.code,
            "severity": finding.severity,
            "table_name": finding.table_name,
            "row_id": finding.row_id,
            "message": finding.message,
            "current_value": finding.current_value,
            "suggested_value": finding.suggested_value,
            "repairable": finding.repairable,
        }
        for finding in findings
    ]
    by_code: Dict[str, int] = {}
    for row in rows:
        by_code[row["code"]] = by_code.get(row["code"], 0) + 1
    return {
        "findings": rows,
        "total": len(rows),
        "by_code": [
            {"code": code, "count": count}
            for code, count in sorted(by_code.items(), key=lambda item: (-item[1], item[0]))
        ],
    }


def global_search(
    db_path: Path = DEFAULT_DB_PATH, query: str = "", limit: int = 8
) -> Dict[str, Any]:
    """Search tracked cards, your decks, and opponent names in one call."""
    cards = search_cards(db_path, query, limit)
    clean_query = str(query or "").strip()
    decks: List[Dict[str, Any]] = []
    opponents: List[Dict[str, Any]] = []
    if clean_query:
        like = f"%{clean_query}%"
        db_path = Path(db_path).expanduser()
        db_uri = db_path.resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(db_uri, uri=True)) as conn:
            conn.execute("PRAGMA query_only = ON")
            decks = _dict_rows(
                conn.execute(
                    """
                    SELECT
                      COALESCE(p.deck_name, '(unknown)') AS deck_name,
                      COUNT(*) AS games
                    FROM participants p
                    JOIN games g ON g.id = p.game_id
                    WHERE p.role = 'player'
                      AND p.deck_name IS NOT NULL
                      AND p.deck_name LIKE ?
                    GROUP BY p.deck_name
                    ORDER BY games DESC, deck_name COLLATE NOCASE
                    LIMIT ?
                    """,
                    (like, max(1, min(int(limit), 25))),
                )
            )
            opponents = _dict_rows(
                conn.execute(
                    """
                    SELECT
                      o.display_name,
                      COUNT(*) AS games
                    FROM participants o
                    JOIN games g ON g.id = o.game_id
                    WHERE o.role = 'opponent'
                      AND o.display_name IS NOT NULL
                      AND o.display_name != 'Opponent'
                      AND o.display_name LIKE ?
                    GROUP BY o.display_name
                    ORDER BY games DESC, o.display_name COLLATE NOCASE
                    LIMIT ?
                    """,
                    (like, max(1, min(int(limit), 25))),
                )
            )
    return {"cards": cards, "decks": decks, "opponents": opponents}


# ---------------------------------------------------------------------------
# Card search. A query matches anywhere in a card's display name, so no index
# narrows it, and ranking needs every match's game count: read row by row,
# one keystroke cost the whole card table (1.5 s for one letter at 38,000
# games). The table is instead summed up once per display name and kept
# while the analytics fingerprint holds; a keystroke then compares the query
# against a few thousand names.
# ---------------------------------------------------------------------------

_ASCII_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")
_JUMP_IN_MATCH_SQL = """EXISTS (
    SELECT 1 FROM matches mj
    WHERE mj.id = g.match_id AND mj.format LIKE 'Jump!_In%' ESCAPE '!'
)"""


def _card_search_filter() -> str:
    """Card search leaves Jump In games out while they are not saved."""
    return f"NOT {_JUMP_IN_MATCH_SQL}" if "jump_in" in _hidden_mode_keys() else "1 = 1"


class _SearchName(NamedTuple):
    """Everything recorded under one ``game_card_summary.display_name``."""

    #: The display name with ASCII letters lowered: what SQLite's LIKE compares.
    folded: str
    #: Names that are one card share a key ("Opt", "Opt (Instant)").
    key: str
    first_row: int
    card_name: str
    type_category: str
    games: int
    played: int
    last_seen: Optional[str]
    #: Comma-joined rowids of the games the name appears in, kept only for a
    #: card with several names: their games are counted once between them.
    game_rows: str
    #: Comma-joined rowids of the player participants who had the card, to
    #: count the decks of the few results a search returns.
    player_rows: str


class _CardSearchIndex(NamedTuple):
    names: Tuple[_SearchName, ...]
    #: key -> how many display names share it.
    variants: Dict[str, int]
    #: key -> games across all of a card's names, filled in as searches ask.
    games_across: Dict[str, int]
    #: player participant rowid (as text) -> deck name.
    deck_of: Dict[str, str]


def _search_games(index: _CardSearchIndex, key: str, names: List[_SearchName]) -> int:
    """Games holding any of these names of one card, each game once."""
    if len(names) == 1:
        return names[0].games
    whole = len(names) == index.variants[key]
    games = index.games_across.get(key) if whole else None
    if games is None:
        games = len(set().union(*(name.game_rows.split(",") for name in names)))
        if whole:
            index.games_across[key] = games
    return games


def _build_card_search_index(conn: sqlite3.Connection) -> _CardSearchIndex:
    rows = conn.execute(
        f"""
        SELECT
          s.display_name,
          MIN(s.id),
          COUNT(DISTINCT g.rowid),
          SUM(s.played_count),
          MAX(NULLIF(COALESCE(g.started_at, g.ended_at), '')),
          GROUP_CONCAT(g.rowid),
          GROUP_CONCAT(CASE WHEN p.role = 'player' THEN p.rowid END)
        FROM games g
        CROSS JOIN game_card_summary s ON s.game_id = g.id
        CROSS JOIN participants p ON p.id = s.participant_id
        WHERE {_card_search_filter()}
        GROUP BY s.display_name
        """
    ).fetchall()
    deck_of = {
        str(rowid): deck_name
        for rowid, deck_name in conn.execute(
            "SELECT rowid, deck_name FROM participants "
            "WHERE role = 'player' AND deck_name IS NOT NULL AND deck_name != '(unknown)'"
        )
    }
    # The card type shown is the one on the card's earliest row.
    type_by_row: Dict[int, Optional[str]] = {}
    for placeholders, chunk in _in_chunks(row[1] for row in rows):
        type_by_row.update(
            conn.execute(
                f"SELECT id, type_category FROM game_card_summary WHERE id IN ({placeholders})",
                chunk,
            )
        )
    names: List[_SearchName] = []
    variants: Dict[str, int] = {}
    for display_name, first_row, games, played, last_seen, game_rows, player_rows in rows:
        card_name = _clean_card_name(display_name) or display_name
        key = card_name.casefold()
        variants[key] = variants.get(key, 0) + 1
        names.append(
            _SearchName(
                folded=display_name.translate(_ASCII_LOWER),
                key=key,
                first_row=int(first_row),
                card_name=card_name,
                type_category=type_by_row.get(first_row) or "Other",
                games=int(games or 0),
                played=int(played or 0),
                last_seen=last_seen,
                game_rows=str(game_rows or ""),
                player_rows=str(player_rows or ""),
            )
        )
    return _CardSearchIndex(
        names=tuple(
            name if variants[name.key] > 1 else name._replace(game_rows="") for name in names
        ),
        variants=variants,
        games_across={},
        deck_of=deck_of,
    )


_card_search_memo: Dict[str, Tuple[Tuple[Any, ...], float, _CardSearchIndex]] = {}
#: Held while an index is built, so the requests of one typed word build it once.
_card_search_lock = threading.Lock()


def _card_search_index(db_path: Path) -> _CardSearchIndex:
    """The search index of this database: kept while the analytics
    fingerprint is unchanged and, like a cached response, no longer than a
    TTL that covers what the fingerprint cannot see."""
    fingerprint = _analytics_fingerprint(db_path, event_log=False)
    key = str(db_path)
    with _card_search_lock:
        entry = _card_search_memo.get(key)
        started = time.monotonic()
        if (
            fingerprint is not None
            and entry is not None
            and entry[0] == fingerprint
            and entry[1] > started
        ):
            return entry[2]
        db_uri = db_path.resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(db_uri, uri=True)) as conn:
            conn.execute("PRAGMA query_only = ON")
            index = _build_card_search_index(conn)
        _card_search_memo.pop(key, None)
        if fingerprint is not None:
            built = time.monotonic()
            ttl = min(
                _RESPONSE_CACHE_TTL_MAX_SECONDS,
                max(
                    _RESPONSE_CACHE_TTL_SECONDS,
                    (built - started) * _RESPONSE_CACHE_TTL_PER_BUILD_SECOND,
                ),
            )
            while len(_card_search_memo) >= 4:
                _card_search_memo.pop(next(iter(_card_search_memo)))
            _card_search_memo[key] = (fingerprint, built + ttl, index)
        return index


#: Held by the one thread that is warming the search summary.
_card_search_warming = threading.Lock()


def warm_card_search(db_path: Path) -> Optional[threading.Thread]:
    """Bring the search summary up to date on a daemon thread, so the first
    search after a new game does not wait for it (0.9 s at 38,000 games).
    Called whenever the Overview is served; does nothing while an earlier
    call is still at work. Returns the thread it started, if any."""
    if not _card_search_warming.acquire(blocking=False):
        return None

    def work() -> None:
        try:
            _card_search_index(Path(db_path).expanduser())
        except Exception:
            # A search builds it itself and reports what went wrong.
            pass
        finally:
            _card_search_warming.release()

    thread = threading.Thread(target=work, name="card-search-warm", daemon=True)
    thread.start()
    return thread


def search_cards(
    db_path: Path = DEFAULT_DB_PATH, query: str = "", limit: int = 8
) -> List[Dict[str, Any]]:
    """Return cards seen on either side of locally tracked games."""
    clean_query = (_clean_card_name(query) or "").strip()
    if not clean_query:
        return []

    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")

    index = _card_search_index(db_path)
    # What `display_name LIKE '%query%'` matches: the query anywhere in the
    # name, ASCII letters compared without case.
    needle = clean_query.translate(_ASCII_LOWER)
    matched: Dict[str, List[_SearchName]] = {}
    for name in index.names:
        if needle in name.folded:
            matched.setdefault(name.key, []).append(name)

    query_folded = clean_query.casefold()
    ranked = []
    for key, names in matched.items():
        first = min(names, key=lambda name: name.first_row)
        folded = first.card_name.casefold()
        games = _search_games(index, key, names)
        played = sum(name.played for name in names)
        place = 0 if folded == query_folded else 1 if folded.startswith(query_folded) else 2
        ranked.append((place, -games, -played, folded, first, names))
    ranked.sort(key=lambda item: item[:4])

    results = []
    for _place, games, played, _folded, first, names in ranked[: max(1, min(limit, 25))]:
        seen = [name.last_seen for name in names if name.last_seen]
        decks = {
            index.deck_of[row]
            for name in names
            for row in name.player_rows.split(",")
            if row in index.deck_of
        }
        results.append(
            {
                "card_name": first.card_name,
                "type_category": first.type_category,
                "games_seen": -games,
                "deck_count": len(decks),
                "total_played": -played,
                "last_seen_at": max(seen) if seen else None,
            }
        )
    return results


def _table(headers: List[str], rows: List[Dict[str, Any]]) -> str:
    if not rows:
        return "<p class='empty'>No rows yet.</p>"
    header_html = "".join(f"<th>{html.escape(header)}</th>" for header in headers)
    body = []
    for row in rows:
        body.append(
            "<tr>"
            + "".join(
                f"<td>{html.escape(str(row.get(header, '') if row.get(header, '') is not None else ''))}</td>"
                for header in headers
            )
            + "</tr>"
        )
    return f"<table><thead><tr>{header_html}</tr></thead><tbody>{''.join(body)}</tbody></table>"


def render_dashboard_html(snapshot: Dict[str, Any]) -> str:
    """Render a simple dashboard HTML document from a snapshot."""
    summary = snapshot["summary"]
    deck_rows = [
        {
            "Deck": row["deck_name"],
            "Games": row["games"],
            "Wins": row["wins"],
            "Losses": row["losses"],
            "WR": row["win_rate"],
        }
        for row in snapshot["decks"]
    ]
    format_rows = [
        {
            "Format": row["format_label"],
            "Raw": row["raw_formats"],
            "Games": row["games"],
            "WR": row["win_rate"],
        }
        for row in snapshot["formats"]
    ]
    play_draw_rows = [
        {
            "Split": row["play_draw"],
            "Games": row["games"],
            "Wins": row["wins"],
            "Losses": row["losses"],
            "WR": row["win_rate"],
        }
        for row in snapshot["play_draw"]
    ]
    draw_quality_rows = [
        {
            "Started": row["started_at"],
            "Deck": row["deck_name"],
            "Outcome": row["outcome"],
            "Seen": row["cards_seen"],
            "Lands": row["lands_seen"],
            "Land %": row["land_seen_pct"],
            "Opening": row["opening_cards"],
            "Known Draws": row["known_draws"],
        }
        for row in snapshot["draw_quality"]
    ]
    drawn_card_rows = [
        {
            "Card": row["display_name"],
            "Type": row["type_category"],
            "Draws": row["times_drawn"],
            "Games": row["games_seen"],
            "% Games": row["pct_of_games"],
        }
        for row in snapshot["drawn_cards"]
    ]
    momentum_rows = [
        {
            "Split": row["split"],
            "Games": row["games"],
            "Wins": row["wins"],
            "Losses": row["losses"],
            "WR": row["win_rate"],
            "Avg Mulligans": row["avg_mulligans"],
            "On Play %": row["on_play_pct"],
        }
        for row in snapshot["momentum"]
    ]
    draw_quality_by_game = {row["game_id"]: row for row in snapshot["draw_quality"]}
    recent_rows = [
        {
            "Started": row["started_at"],
            "Deck": row["deck_name"],
            "Format": row["format_label"],
            "Outcome": row["outcome"],
            "Draw Status": (
                "Flood"
                if row.get("is_flood")
                else (
                    "Mana Screw"
                    if row.get("is_screw")
                    else ("Land streak" if row.get("is_land_streak") else "Normal")
                )
            ),
            "Mulligan(s)": row["mulligans"],
            "Total Turns": row["total_turns"],
            "Cards Seen": draw_quality_by_game.get(row["game_id"], {}).get("cards_seen"),
            "Lands Seen": (
                f"{draw_quality_by_game[row['game_id']]['lands_seen']} "
                f"({math.ceil(draw_quality_by_game[row['game_id']]['land_seen_pct'])}%)"
                if draw_quality_by_game.get(row["game_id"], {}).get("land_seen_pct") is not None
                else draw_quality_by_game.get(row["game_id"], {}).get("lands_seen")
            ),
            "Game Time": f"{round((row['duration_seconds'] or 0) / 60.0)} min",
        }
        for row in snapshot["recent"]
    ]
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="20">
  <title>Tapps Tracker Dashboard</title>
  <style>
    body {{ margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: #111827; color: #f9fafb; }}
    main {{ max-width: 1180px; margin: 0 auto; padding: 28px; }}
    h1 {{ margin: 0 0 18px; font-size: 32px; }}
    h2 {{ margin-top: 30px; color: #bfdbfe; }}
    .cards {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 14px; }}
    .card {{ background: linear-gradient(135deg, #1f2937, #0f172a); border: 1px solid #374151; border-radius: 16px; padding: 18px; }}
    .label {{ color: #9ca3af; font-size: 13px; text-transform: uppercase; letter-spacing: .08em; }}
    .value {{ font-size: 30px; font-weight: 800; margin-top: 6px; }}
    table {{ width: 100%; border-collapse: collapse; background: #0f172a; border: 1px solid #374151; border-radius: 14px; overflow: hidden; }}
    th, td {{ text-align: left; padding: 10px 12px; border-bottom: 1px solid #1f2937; }}
    th {{ color: #93c5fd; background: #111827; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; }}
    tr:last-child td {{ border-bottom: 0; }}
    .empty {{ color: #9ca3af; }}
    .note {{ color: #cbd5e1; margin: 8px 0 14px; max-width: 900px; line-height: 1.45; }}
  </style>
</head>
<body>
<main>
  <h1>Tapps Tracker Dashboard</h1>
  <section class="cards">
    <div class="card"><div class="label">Games</div><div class="value">{summary["games"]}</div></div>
    <div class="card"><div class="label">Wins</div><div class="value">{summary["wins"]}</div></div>
    <div class="card"><div class="label">Losses</div><div class="value">{summary["losses"]}</div></div>
    <div class="card"><div class="label">Win Rate</div><div class="value">{summary["win_rate"] or ""}%</div></div>
  </section>
  <h2>Decks</h2>{_table(["Deck", "Games", "Wins", "Losses", "WR"], deck_rows)}
  <h2>Formats</h2>{_table(["Format", "Raw", "Games", "WR"], format_rows)}
  <h2>Play / Draw</h2>{_table(["Split", "Games", "Wins", "Losses", "WR"], play_draw_rows)}
  <h2>Draw Quality</h2>
  <p class="note">Opening hands plus known visible draws. Older games may only have opening-hand data.</p>
  {_table(["Started", "Deck", "Outcome", "Seen", "Lands", "Land %", "Opening", "Known Draws"], draw_quality_rows)}
  <h2>Visible Drawn Cards</h2>{_table(["Card", "Type", "Draws", "Games", "% Games"], drawn_card_rows)}
  <h2>Momentum</h2>
  <p class="note">Next-game results after wins and losses, including mulligans and on-play percentage.</p>
  {_table(["Split", "Games", "Wins", "Losses", "WR", "Avg Mulligans", "On Play %"], momentum_rows)}
  <h2>Recent Games</h2>{_table(["Started", "Deck", "Format", "Outcome", "Flood", "Mulligan(s)", "Total Turns", "Cards Seen", "Lands Seen", "Game Time"], recent_rows)}
</main>
</body>
</html>"""


def render_snapshot_json(snapshot: Dict[str, Any]) -> bytes:
    """Return UTF-8 encoded dashboard JSON."""
    return json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


# ---------------------------------------------------------------------------
# Response cache
#
# The dashboard polls its read endpoints every few seconds, and between games
# nothing in the analytics tables changes. Each JSON body is memoized against
# a cheap fingerprint of the tables that feed it (row counts / max ids of the
# append-only tables, plus the columns that late writers touch: AI archetypes
# and card colour/mana backfills). A finished game, an annotation, a backfill,
# or a database reset all move the fingerprint; a live_status heartbeat does
# not, so the cache survives an idle tracker. A short TTL is the safety net
# for anything the fingerprint cannot see (a repair, a date-window rollover).
#
# The event log is part of the key only for the pages that show it (the game
# page's timeline). It grows with every line of a game in progress, and that
# game is in no other page until it ends: keyed on it, a visible Overview was
# rebuilt on every 20-second poll for as long as a game lasted.
#
# The TTL grows with what a page costs to build, so the safety-net rebuild of
# a page that takes seconds (a very long history) stays a small share of one
# core instead of running once a minute.
#
# Nobody waits for a slow page that was built before (slow: a build of
# _WARM_MIN_BUILD_SECONDS or more, which a normal history never reaches, so
# none of this runs for one):
# - Past its TTL with the fingerprint unchanged, the body is sent at once and
#   rebuilt behind the request. A page reads the clock only through "last N
#   days" (_games_filter), whose window is whole calendar days and so moves
#   only at local midnight; its games stay the same until the midnight that
#   drops the day of its oldest one (_clock_valid_until). Until then the body
#   sent is the one a rebuild would give; from then on the request waits for
#   the rebuild, as every request past the TTL used to.
# - When a game ends the tracker calls note_game_finished, and the slow pages
#   asked for lately (_warm_views) are rebuilt on a daemon thread once the
#   game's late writes (a rank change, an AI archetype) have settled.
# Rebuilds nobody is waiting for run one at a time, and wait for a request
# that is building a page of its own (two builds at once share one
# interpreter lock: 6 s became 9 s for the request).
# ---------------------------------------------------------------------------

_RESPONSE_CACHE_TTL_SECONDS = 60.0
#: A body that took N seconds to build is kept at least this many times N.
_RESPONSE_CACHE_TTL_PER_BUILD_SECOND = 30.0
_RESPONSE_CACHE_TTL_MAX_SECONDS = 600.0
#: Endpoints whose payload includes rows of the event log.
_EVENT_LOG_PATHS = frozenset({"/api/game", "/api/game/share"})
_RESPONSE_CACHE_MAX_ENTRIES = 64
#: All bodies together. All Games is 22 MB at 38,000 games: a count alone
#: would let a few filters of it hold hundreds of megabytes.
_RESPONSE_CACHE_MAX_BYTES = 64 * 1024 * 1024
#: A page that took this long to build is kept ready (see above).
_WARM_MIN_BUILD_SECONDS = 0.25
#: The pages a finished game changes. One game's page or replay is not among
#: them: a later game leaves it as it was.
_WARM_PATHS = frozenset(
    {
        "/api/snapshot",
        "/api/games",
        "/api/decks",
        "/api/deck",
        "/api/opponents",
        "/api/opponent",
        "/api/card",
    }
)
#: How many slow pages are rebuilt when a game ends: the ones asked for most
#: recently, and only within this long of being asked for.
_WARM_VIEWS_MAX = 4
_WARM_VIEW_IDLE_SECONDS = 4 * 3600.0
#: After a game the fingerprint is read this often, for this long; pages are
#: rebuilt once it has stopped moving for one interval.
_WARM_SETTLE_SECONDS = 2.0
_WARM_WATCH_SECONDS = 90.0
#: How long a rebuild nobody is waiting for holds back for requests' builds.
_BEHIND_WAIT_SECONDS = 60.0

_PageKey = Tuple[str, str, str]


class _CachedPage(NamedTuple):
    fingerprint: Tuple[Any, ...]
    expires: float  # time.monotonic()
    body: bytes
    #: Until when (local wall clock) the passing of time cannot change the
    #: body. None: not worked out, so the page is rebuilt when it expires.
    clock_until: Optional[datetime]


class _WarmView(NamedTuple):
    database: Path  # resolved, to match the path the tracker names
    db_path: Path
    path: str
    query: str
    compute: "Callable[[], bytes]"
    asked: float  # time.monotonic()


_response_cache: "collections.OrderedDict[_PageKey, _CachedPage]" = collections.OrderedDict()
_response_cache_lock = threading.Lock()
#: One lock per page being built, so requests for the same page that arrive
#: during its build wait for that body instead of each building their own.
_response_builds: Dict[_PageKey, threading.Lock] = {}
#: Pages being rebuilt behind a request that was sent the body it replaces.
_refreshing: Dict[_PageKey, threading.Thread] = {}
#: Held by the one rebuild nobody is waiting for that may run.
_behind_builds = threading.Lock()
#: Requests building a page or waiting for one being built (one-item list:
#: read and written under _response_cache_lock).
_requests_building = [0]
#: The slow pages asked for lately, most recent last.
_warm_views: "collections.OrderedDict[_PageKey, _WarmView]" = collections.OrderedDict()
#: Databases with a game-end watch running, and when each watch ends.
_warm_watches: Dict[Path, float] = {}

#: A game's time as the "last N days" filter reads it.
_GAME_TIME_SQL = "COALESCE({alias}started_at, {alias}ended_at)"
_clock_windows = threading.local()


def _note_clock_window(days: int) -> None:
    """Record that the page being built on this thread counts back ``days``
    from now. Nothing is recorded outside a cached build."""
    windows = getattr(_clock_windows, "days", None)
    if windows is not None:
        windows.add(days)


def _day_window_start(days: int, now: datetime) -> datetime:
    """Where "last N days" begins: local midnight, N - 1 days before today.
    Today and the N - 1 days before it, so the window is N calendar days and
    a game leaves it at midnight with the rest of its day, never by the
    minute. (One day is today, as the Live Scoreboard's Today is.)"""
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight - timedelta(days=days - 1)


def _clock_valid_until(
    db_path: Path, windows: Iterable[Any], since: datetime
) -> Optional[datetime]:
    """Until when a body built at ``since`` stays what a rebuild would give,
    as far as the clock goes. A "last N days" window holds the same games
    until the midnight that drops the day of its oldest one, so that
    midnight, the earliest over the page's windows, is the answer; with no
    window, or none holding a game, the clock never changes the body. None
    when it cannot be told."""
    until = datetime.max
    try:
        db_uri = Path(db_path).expanduser().resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(db_uri, uri=True)) as conn:
            game_time = _GAME_TIME_SQL.format(alias="")
            for days in windows:
                start = _day_window_start(days, since)
                oldest = conn.execute(
                    f"SELECT MIN({game_time}) FROM games WHERE {game_time} >= ?",
                    (start.isoformat(timespec="seconds"),),
                ).fetchone()[0]
                if oldest is None:
                    continue
                # The filter compares text, and so must this: only a time
                # written the way the cutoff is can be counted forward.
                text = str(oldest)
                if len(text) < 19 or text[10] != "T":
                    return None
                oldest_day = datetime.fromisoformat(text[:10])
                until = min(until, oldest_day + timedelta(days=days))
    except (sqlite3.Error, OSError, ValueError, OverflowError, TypeError):
        return None
    return until


_FINGERPRINT_SQL = """
SELECT
  (SELECT COUNT(*) FROM games),
  (SELECT MAX(rowid) FROM games),
  (SELECT MAX(ended_at) FROM games),
  {event_log},
  (SELECT COUNT(*) FROM participants),
  (SELECT COUNT(deck_archetype) FROM participants),
  (SELECT COUNT(*) FROM game_annotations),
  (SELECT MAX(updated_at) FROM game_annotations),
  (SELECT COUNT(color_identity) FROM cards),
  (SELECT COUNT(mana_cost) FROM cards),
  (SELECT MAX(rowid) FROM rank_snapshots),
  (SELECT MAX(rowid) FROM inventory_snapshots),
  (SELECT MAX(version) FROM schema_migrations){own_names}{deck_match}
"""
#: The player's deck names rewritten to follow an Arena deck id
#: (``own_deck_names``): a counter each rename bumps. Added once the
#: ``maintenance_state`` table exists, before the deck-name term.
_FINGERPRINT_OWN_NAMES_SQL = """,
  (SELECT value FROM maintenance_state WHERE name = 'own_deck_names_renamed')"""
#: Appended to the fingerprint once the deck-match columns exist, after the
#: fields above so their places never move. One pass over participants: the
#: count of tried rows, then every stored source and name in scan order, so a
#: name replaced by another (a role name upgraded to a list name, a new file's
#: name of the same length) moves it too. ``_analytics_fingerprint`` keeps
#: only a digest of that text, not the text.
_FINGERPRINT_DECK_MATCH_SQL = """,
  (SELECT COUNT(deck_match_source) || char(29) || COALESCE(GROUP_CONCAT(
     CASE WHEN deck_match_source IS NOT NULL OR deck_archetype IS NOT NULL
       THEN COALESCE(deck_match_source, '') || char(30) || COALESCE(deck_match, '')
            || char(30) || COALESCE(deck_archetype, '') END,
     char(31)), '')
   FROM participants)"""


#: The Review page's tables (``review_store``), every row in key order.
_FINGERPRINT_REVIEW_SQL = """
SELECT
  (SELECT GROUP_CONCAT(game_id || char(30) || reason, char(31))
   FROM (SELECT game_id, reason FROM game_reasons ORDER BY game_id, reason)),
  (SELECT GROUP_CONCAT(game_id || char(30) || nothing_to_learn, char(31))
   FROM (SELECT game_id, nothing_to_learn FROM game_review_state ORDER BY game_id)),
  (SELECT GROUP_CONCAT(label || char(30) || hidden, char(31))
   FROM (SELECT label, hidden FROM review_reasons ORDER BY id))
"""


# With migration 51 every reason can be edited: each side's switch, the
# built-in reasons the player changed and the rename rules are part of it.
_FINGERPRINT_REVIEW_EDITS_SQL = """
SELECT
  (SELECT GROUP_CONCAT(label || char(30) || hidden_loss || char(30) || hidden_win
                       || char(30) || COALESCE(origin, ''), char(31))
   FROM (SELECT label, hidden_loss, hidden_win, origin FROM review_reasons ORDER BY id)),
  (SELECT GROUP_CONCAT(builtin || char(30) || label || char(30) || hidden_loss || char(30)
                       || hidden_win || char(30) || deleted, char(31))
   FROM (SELECT * FROM review_builtin_reasons ORDER BY builtin)),
  (SELECT GROUP_CONCAT(from_key || char(30) || COALESCE(to_label, char(29)), char(31))
   FROM (SELECT from_key, to_label FROM review_reason_renames ORDER BY from_key))
"""


# Migration 54 keys every edit by outcome. The own rows already include side
# and hidden in _FINGERPRINT_REVIEW_SIDES_SQL.
_FINGERPRINT_INDEPENDENT_REASONS_SQL = """
SELECT
  (SELECT GROUP_CONCAT(COALESCE(origin, ''), char(31))
   FROM (SELECT origin FROM review_reasons ORDER BY id)),
  (SELECT GROUP_CONCAT(side || char(30) || builtin || char(30) || label || char(30)
                       || hidden || char(30) || deleted, char(31))
   FROM (SELECT * FROM review_builtin_reasons ORDER BY side, builtin)),
  (SELECT GROUP_CONCAT(side || char(30) || from_key || char(30) || COALESCE(to_label, char(29)), char(31))
   FROM (SELECT * FROM review_reason_renames ORDER BY side, from_key))
"""


# With migration 47 an own reason's side is part of it too.
_FINGERPRINT_REVIEW_SIDES_SQL = _FINGERPRINT_REVIEW_SQL.replace(
    "label || char(30) || hidden, char(31))\n   FROM (SELECT label, hidden FROM",
    "label || char(30) || hidden || char(30) || side, char(31))\n   FROM (SELECT label, hidden, side FROM",
)
assert _FINGERPRINT_REVIEW_SIDES_SQL != _FINGERPRINT_REVIEW_SQL


def _analytics_fingerprint(db_path: Path, *, event_log: bool = True) -> Optional[Tuple[Any, ...]]:
    """Cheap snapshot of "has anything the read endpoints depend on changed?".
    None when it cannot be computed (missing table on an old DB) — callers
    then skip the cache rather than risk serving stale data. ``event_log``
    adds the event log's newest row, for the pages that show events."""
    newest_event = "(SELECT MAX(id) FROM game_events)" if event_log else "NULL"
    try:
        db_uri = Path(db_path).expanduser().resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(db_uri, uri=True)) as conn:
            conn.execute("PRAGMA query_only = ON")
            deck_match = _FINGERPRINT_DECK_MATCH_SQL if deck_names_games.columns_ready(conn) else ""
            own_names = (
                _FINGERPRINT_OWN_NAMES_SQL if _table_exists(conn, "maintenance_state") else ""
            )
            sql = _FINGERPRINT_SQL.format(
                event_log=newest_event, own_names=own_names, deck_match=deck_match
            )
            row = conn.execute(sql).fetchone()
            renames = (
                conn.execute(
                    f"SELECT from_name, to_name FROM {deck_names_games.RENAMES_TABLE} "
                    "ORDER BY rowid"
                ).fetchall()
                if deck_match and _table_exists(conn, deck_names_games.RENAMES_TABLE)
                else []
            )
            review = (
                conn.execute(
                    _FINGERPRINT_REVIEW_SIDES_SQL
                    if review_store.has_sides(conn)
                    else _FINGERPRINT_REVIEW_SQL
                ).fetchone()
                if review_store.tables_ready(conn)
                else None
            )
            if review is not None and review_store.edits_ready(conn):
                review = tuple(review) + tuple(
                    conn.execute(
                        _FINGERPRINT_INDEPENDENT_REASONS_SQL
                        if review_store.independent(conn)
                        else _FINGERPRINT_REVIEW_EDITS_SQL
                    ).fetchone()
                )
            bookmarks = (
                conn.execute(replay_bookmarks.fingerprint_sql(conn)).fetchone()
                if replay_bookmarks.table_ready(conn)
                else None
            )
        if row is None:
            return None
        values = tuple(row)
        if deck_match:
            text = str(values[-1] or "")
            if renames:
                # The player's rename rules (migration 41) go in the same
                # digest: a rule made, changed or removed moves it, and with
                # none the fingerprint is what it always was.
                text += "\x1c" + "\x1f".join(f"{source}\x1e{target}" for source, target in renames)
            names = text.encode("utf-8", "surrogatepass")
            values = values[:-1] + (hashlib.blake2b(names, digest_size=16).hexdigest(),)
        if bookmarks is not None:
            # The replay bookmarks (migration 48): each one's id and game, as a
            # digest before the review term; without the table, nothing.
            text = str(bookmarks[0] or "").encode("utf-8", "surrogatepass")
            term = (hashlib.blake2b(text, digest_size=16).hexdigest(),)
            values = values[:-1] + term + values[-1:] if deck_match else values + term
        if review is not None:
            # The Review page's reasons, flags and own reasons (migration 46),
            # as one digest, before the deck-name term; a database without the
            # tables adds nothing.
            text = "\x1c".join(str(part or "") for part in review).encode("utf-8", "surrogatepass")
            term = (hashlib.blake2b(text, digest_size=16).hexdigest(),)
            values = values[:-1] + term + values[-1:] if deck_match else values + term
        # The games a page hides follow Settings → Saved game modes.
        return values + (_hidden_mode_keys(),)
    except (sqlite3.Error, OSError):
        return None


def _cached_body(key: _PageKey, fingerprint: Tuple[Any, ...]) -> Optional[bytes]:
    with _response_cache_lock:
        entry = _response_cache.get(key)
        if (
            entry is not None
            and entry.fingerprint == fingerprint
            and entry.expires > time.monotonic()
        ):
            _response_cache.move_to_end(key)
            return entry.body
    return None


def cached_response(db_path: Path, path: str, query: str, compute: "Callable[[], bytes]") -> bytes:
    """Return the cached JSON body for (db, path, query) while the analytics
    fingerprint is unchanged and the entry is younger than the TTL; otherwise
    compute, store, and return it. A page is built by one request at a time:
    others asking for it meanwhile wait and take the body it stored. A slow
    page past its TTL is sent as it is and rebuilt behind the request while
    the fingerprint is unchanged and no "last N days" window of it has moved
    past a game (which happens only at midnight).

    ``compute`` may be called again later, from another thread (a rebuild
    behind a request, or after a game): it must read only the database and
    the values it was made with."""
    return _page_body(db_path, path, query, compute, asked=True)


def _page_body(
    db_path: Path, path: str, query: str, compute: "Callable[[], bytes]", *, asked: bool
) -> bytes:
    """``cached_response``; ``asked`` is False for a rebuild nobody is waiting
    for, which always builds a page that is not current."""
    fingerprint = _analytics_fingerprint(db_path, event_log=path in _EVENT_LOG_PATHS)
    if fingerprint is None:
        return compute()
    key = (str(db_path), path, query)
    now = time.monotonic()
    kept: Optional[bytes] = None
    with _response_cache_lock:
        view = _warm_views.get(key)
        if asked and view is not None:
            # The newest request's closure, so an old handler can be freed.
            _warm_views[key] = view._replace(compute=compute, asked=now)
            _warm_views.move_to_end(key)
        entry = _response_cache.get(key)
        if entry is not None and entry.fingerprint == fingerprint:
            if entry.expires > now:
                _response_cache.move_to_end(key)
                return entry.body
            if asked and entry.clock_until is not None and datetime.now() < entry.clock_until:
                kept = entry.body
    if kept is not None and _refresh_behind(db_path, path, query, compute, key):
        return kept
    return _build_page(db_path, path, query, compute, key, fingerprint, asked=asked)


def _build_page(
    db_path: Path,
    path: str,
    query: str,
    compute: "Callable[[], bytes]",
    key: _PageKey,
    fingerprint: Tuple[Any, ...],
    *,
    asked: bool,
) -> bytes:
    with _response_cache_lock:
        building = _response_builds.setdefault(key, threading.Lock())
        if asked:
            _requests_building[0] += 1
    try:
        building.acquire()
        try:
            body = _cached_body(key, fingerprint)
            if body is not None:
                return body
            clock_started = datetime.now()
            started = time.monotonic()
            _clock_windows.days = windows = set()
            try:
                body = compute()
            finally:
                del _clock_windows.days
            built = time.monotonic()
            ttl = min(
                _RESPONSE_CACHE_TTL_MAX_SECONDS,
                max(
                    _RESPONSE_CACHE_TTL_SECONDS,
                    (built - started) * _RESPONSE_CACHE_TTL_PER_BUILD_SECOND,
                ),
            )
            slow = built - started >= _WARM_MIN_BUILD_SECONDS
            clock_until = _clock_valid_until(db_path, windows, clock_started) if slow else None
            with _response_cache_lock:
                _response_cache[key] = _CachedPage(fingerprint, built + ttl, body, clock_until)
                _response_cache.move_to_end(key)
                held = sum(len(entry.body) for entry in _response_cache.values())
                # Oldest first; the body just built always stays.
                while len(_response_cache) > 1 and (
                    len(_response_cache) > _RESPONSE_CACHE_MAX_ENTRIES
                    or held > _RESPONSE_CACHE_MAX_BYTES
                ):
                    _, dropped = _response_cache.popitem(last=False)
                    held -= len(dropped.body)
                if slow and asked and path in _WARM_PATHS:
                    database = Path(db_path).expanduser().resolve()
                    _warm_views[key] = _WarmView(database, db_path, path, query, compute, built)
                    _warm_views.move_to_end(key)
                    while len(_warm_views) > _WARM_VIEWS_MAX:
                        _warm_views.popitem(last=False)
            return body
        finally:
            with _response_cache_lock:
                if _response_builds.get(key) is building:
                    del _response_builds[key]
            building.release()
    finally:
        if asked:
            with _response_cache_lock:
                _requests_building[0] -= 1


def _build_behind(db_path: Path, path: str, query: str, compute: "Callable[[], bytes]") -> None:
    """Bring a page up to date with nobody waiting for it: one such build at
    a time, and after the builds requests are waiting for."""
    with _behind_builds:
        give_up = time.monotonic() + _BEHIND_WAIT_SECONDS
        while _requests_building[0] and time.monotonic() < give_up:
            time.sleep(0.05)
        _unhurried.on = True
        try:
            _page_body(db_path, path, query, compute, asked=False)
        finally:
            _unhurried.on = False


def _refresh_behind(
    db_path: Path, path: str, query: str, compute: "Callable[[], bytes]", key: _PageKey
) -> bool:
    """Rebuild a page on a daemon thread while its request is sent the body
    it has. False when no thread could be started (the request then builds
    the page itself); True also when a rebuild is already under way."""

    def work() -> None:
        try:
            _build_behind(db_path, path, query, compute)
        except Exception:
            # The next request builds the page itself and reports the error.
            with _response_cache_lock:
                _response_cache.pop(key, None)
        finally:
            with _response_cache_lock:
                _refreshing.pop(key, None)

    with _response_cache_lock:
        if key in _refreshing or key in _response_builds:
            return True
        thread = threading.Thread(target=work, name="page-refresh", daemon=True)
        _refreshing[key] = thread
    try:
        thread.start()
    except RuntimeError:
        with _response_cache_lock:
            _refreshing.pop(key, None)
        return False
    return True


def note_game_finished(db_path: Path) -> Optional[threading.Thread]:
    """A finished game has been saved: rebuild the slow pages asked for
    lately, so the next look at them does not wait. The tracker calls this at
    game end. It returns at once; the work is a daemon thread that watches
    the fingerprint for a while (a rank change and an AI archetype are
    written seconds after the game) and rebuilds once it has settled. Does
    nothing when no such page is on record, which is every normal history.
    Returns the thread it started, if any."""
    database = Path(db_path).expanduser().resolve()
    now = time.monotonic()
    with _response_cache_lock:
        if not _views_to_warm(database, now):
            return None
        watching = database in _warm_watches
        _warm_watches[database] = now + _WARM_WATCH_SECONDS
        if watching:
            return None
    thread = threading.Thread(
        target=_watch_and_warm, args=(database,), name="page-warm", daemon=True
    )
    try:
        thread.start()
    except RuntimeError:
        with _response_cache_lock:
            _warm_watches.pop(database, None)
        return None
    return thread


def _views_to_warm(database: Path, now: float) -> List[_WarmView]:
    """This database's slow pages asked for lately. Holds no lock itself."""
    return [
        view
        for view in _warm_views.values()
        if view.database == database and now - view.asked < _WARM_VIEW_IDLE_SECONDS
    ]


def _watch_and_warm(database: Path) -> None:
    seen: Optional[Tuple[Any, ...]] = None
    warmed: Optional[Tuple[Any, ...]] = None
    while True:
        time.sleep(_WARM_SETTLE_SECONDS)
        now = time.monotonic()
        with _response_cache_lock:
            views = _views_to_warm(database, now)
            if not views or now >= _warm_watches.get(database, 0.0):
                _warm_watches.pop(database, None)
                return
        fingerprint = _analytics_fingerprint(database, event_log=False)
        settled = fingerprint is not None and fingerprint == seen
        seen = fingerprint
        if not settled or fingerprint == warmed:
            continue
        warmed = fingerprint
        # The page asked for last is the likeliest to be opened next.
        for view in reversed(views):
            try:
                _build_behind(view.db_path, view.path, view.query, view.compute)
            except Exception:
                # Whoever opens the page builds it and sees what went wrong.
                pass


def forget_warm_views() -> None:
    """Drop the record of slow pages (tests; the bodies are another matter)."""
    with _response_cache_lock:
        _warm_views.clear()


#: The cache's name for a trend range's games (not an endpoint).
_TREND_CACHE_PATH = "/api/snapshot/trend"
#: Overview bodies put together from a cached Overview and a cached trend:
#: key -> (that Overview body, that trend body, the result). Good for as long
#: as the cache hands back those same two objects.
_trend_bodies: "collections.OrderedDict[Tuple[str, str, str], Tuple[bytes, bytes, bytes]]" = (
    collections.OrderedDict()
)
_TREND_BODIES_MAX = 8


def snapshot_body(
    db_path: Path,
    *,
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    season: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    trend_days: Optional[int] = None,
    trend_games: Optional[int] = None,
    chart_context: bool = False,
) -> bytes:
    """The ``/api/snapshot`` body, through the response cache.

    A trend range changes the trend's games and nothing else, so the Overview
    is cached once per set of filters and the range's games separately, and
    the two are put together here: choosing another range reads a few hundred
    games, not the whole Overview again. The bytes are what
    ``render_snapshot_json(dashboard_snapshot(...))`` gives for the same
    arguments."""
    filters = (
        ("deck", deck),
        ("format", fmt),
        ("days", days),
        ("season", season),
        ("chart_context", 1 if chart_context else None),
        ("since", since),
        ("until", until),
    )
    query = urlencode([(name, value) for name, value in filters if value is not None])
    overview = cached_response(
        db_path,
        "/api/snapshot",
        query,
        lambda: render_snapshot_json(
            dashboard_snapshot(
                db_path,
                deck=deck,
                fmt=fmt,
                days=days,
                season=season,
                since=since,
                until=until,
                chart_context=chart_context,
            )
        ),
    )
    if trend_days is None and trend_games is None:
        return overview
    trend_query = urlencode(
        [
            (name, value)
            for name, value in (
                ("deck", deck),
                ("format", fmt),
                ("trend_days", trend_days),
                ("trend_games", trend_games),
                ("chart_context", 1 if chart_context else None),
            )
            if value is not None
        ]
    )
    trend = cached_response(
        db_path,
        _TREND_CACHE_PATH,
        trend_query,
        lambda: render_snapshot_json(
            snapshot_trend(db_path, deck, fmt, trend_days, trend_games, chart_context)
        ),
    )
    key = (str(db_path), query, trend_query)
    with _response_cache_lock:
        made = _trend_bodies.get(key)
        if made is not None and made[0] is overview and made[1] is trend:
            _trend_bodies.move_to_end(key)
            return made[2]
    payload = json.loads(overview)
    payload["trend"] = json.loads(trend)
    body = render_snapshot_json(payload)
    with _response_cache_lock:
        _trend_bodies[key] = (overview, trend, body)
        _trend_bodies.move_to_end(key)
        while len(_trend_bodies) > _TREND_BODIES_MAX:
            _trend_bodies.popitem(last=False)
    return body


#: Databases a dashboard server of this process serves: resolved path -> the
#: path its handler names it by, which is the one the cache keys on.
_served_databases: Dict[Path, Path] = {}


def warm_overview(db_path: Path) -> Optional[threading.Thread]:
    """Get the Overview ready before anyone opens it, when the history is
    long enough for it to be a wait (``_SIDE_BY_SIDE_MIN_GAMES``); nothing
    happens for a normal one, or when this process serves no dashboard for
    the database. The tracker calls this at launch once the stored per-game
    values are in place. It builds the page the dashboard opens on (no
    filters, the trend's default 30 days) on a daemon thread, on one core,
    and from then on a finished game keeps it ready
    (``note_game_finished``). Returns the thread it started, if any."""
    with _response_cache_lock:
        served = _served_databases.get(Path(db_path).expanduser().resolve())
    if served is None:
        return None
    db_path = served

    def work() -> None:
        _unhurried.on = True
        try:
            db_uri = db_path.expanduser().resolve().as_uri() + "?mode=ro"
            conn = sqlite3.connect(db_uri, uri=True)
            try:
                games = conn.execute("SELECT COUNT(*) FROM games").fetchone()[0]
            finally:
                conn.close()
            if int(games or 0) >= _SIDE_BY_SIDE_MIN_GAMES:
                snapshot_body(db_path, trend_days=30, chart_context=True)
        except Exception:
            # Whoever opens the page builds it and sees what went wrong.
            pass
        finally:
            _unhurried.on = False

    thread = threading.Thread(target=work, name="overview-warm", daemon=True)
    try:
        thread.start()
    except RuntimeError:
        return None
    return thread


def clear_response_cache() -> None:
    with _response_cache_lock:
        _response_cache.clear()
        _trend_bodies.clear()
    with _card_search_lock:
        _card_search_memo.clear()
    # A write (a reset that replaces the file, above all) must not leave the
    # overlay poll reading a connection to the old database.
    from . import live_api

    live_api.reset_poll_connections()


def _send_bytes(
    handler: BaseHTTPRequestHandler,
    status: int,
    body: bytes,
    content_type: str,
    headers: Dict[str, str] | None = None,
) -> None:
    try:
        handler.send_response(status)
        handler.send_header("Content-Type", content_type)
        handler.send_header("Content-Length", str(len(body)))
        if handler.close_connection:
            # Tell the client (a POST, an HTTP/1.0 peer) so it reconnects for
            # the next request instead of writing into a closed socket.
            handler.send_header("Connection", "close")
        for name, value in (headers or {}).items():
            handler.send_header(name, value)
        handler.end_headers()
        handler.wfile.write(body)
    except (BrokenPipeError, ConnectionResetError):
        # The browser may cancel an in-flight snapshot when a filter changes.
        handler.close_connection = True


def _safe_static_path(static_dir: Path, request_path: str) -> Path | None:
    relative = unquote(request_path.lstrip("/")) or "index.html"
    if relative == "index.html":
        candidate = static_dir / "index.html"
    else:
        candidate = static_dir / relative
    try:
        resolved_static = static_dir.resolve()
        resolved_candidate = candidate.resolve()
    except OSError:
        return None
    if resolved_candidate == resolved_static or resolved_static not in resolved_candidate.parents:
        return None
    if resolved_candidate.is_dir():
        resolved_candidate = resolved_candidate / "index.html"
        try:
            resolved_candidate = resolved_candidate.resolve()
        except OSError:
            return None
        if (
            resolved_candidate == resolved_static
            or resolved_static not in resolved_candidate.parents
        ):
            return None
    if not resolved_candidate.is_file():
        return None
    return resolved_candidate


def _content_type(path: Path) -> str:
    if path.suffix == ".html":
        return "text/html; charset=utf-8"
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "application/octet-stream"


def _parse_common_filters(query: Dict[str, List[str]]) -> Dict[str, Any]:
    """Parse deck/format/days/since/until filter params shared across endpoints."""

    def first(key: str) -> Optional[str]:
        return query.get(key, [None])[0] or None

    days_raw = first("days")
    try:
        days: Optional[int] = int(days_raw) if days_raw else None
    except ValueError:
        days = None
    if days is not None and days <= 0:
        days = None

    def date_param(key: str) -> Optional[str]:
        value = (first(key) or "").strip()
        if not value:
            return None
        try:
            datetime.fromisoformat(value)
        except ValueError:
            return None
        return value

    return {
        "deck": first("deck"),
        "fmt": first("format"),
        "days": days,
        "since": date_param("since"),
        "until": date_param("until"),
    }


#: The overlay is a separate app (its own origin), so its poll endpoint is the
#: one place the dashboard answers cross-origin. Localhost only, read only.
_OVERLAY_CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "ETag",
}


class DashboardHandler(BaseHTTPRequestHandler):
    """HTTP handler rendering the dashboard on each request."""

    db_path: Path = DEFAULT_DB_PATH
    static_dir: Path | None = DEFAULT_STATIC_DIR if DEFAULT_STATIC_DIR.exists() else None
    #: Keep-alive: a page load is a dozen asset and API requests plus the
    #: replay's card images, and HTTP/1.0 opened a connection for each. Every
    #: response goes through _send_bytes (Content-Length) or is a bodiless
    #: 304/error, which is what makes persistent connections safe.
    protocol_version = "HTTP/1.1"
    #: Idle keep-alive connections release their thread after this long.
    timeout = 60

    def _review_opener(self):
        return getattr(getattr(self, "tracker_control", None), "reopen_review_callback", None)

    def _reopen_game_review(self, payload):
        from . import live_api

        game_id = payload.get("game_id") if isinstance(payload, dict) else None
        if not isinstance(game_id, str) or not game_id:
            return 400, {"error": "A game is required."}
        reopen = self._review_opener()
        if not reopen:
            return 409, {"error": "Open Tapps Tracker to review this game."}
        live = live_api.build_live_payload(self.db_path, include_events=False)
        if game_id != live_api.reviewable_game(live):
            return 409, {"error": "This game is no longer on the scoreboard."}
        reopen(game_id)
        return 202, {"ok": True}

    def _conditional_json(self, body: bytes, etag: str, headers: Dict[str, str]) -> None:
        headers = {**headers, "ETag": etag}
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            for name, value in headers.items():
                self.send_header(name, value)
            self.end_headers()
            return
        _send_bytes(self, 200, body, "application/json; charset=utf-8", headers)

    def handle(self) -> None:
        """Treat a client dropping its connection as a normal close.

        A keep-alive connection waits for its next request; when the client
        goes away instead (the overlay quitting with Arena, a closed tab), the
        read fails with a reset. That isn't an error, so print no traceback.
        """
        try:
            super().handle()
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            self.close_connection = True

    def log_message(self, message_format: str, *args: Any) -> None:
        """Avoid writing request logs when a windowed build has no stderr stream."""
        if sys.stderr is not None:
            super().log_message(message_format, *args)

    def do_OPTIONS(self):  # noqa: N802 - http.server API
        """CORS preflight for the overlay's conditional poll (If-None-Match is
        not a safelisted header, so the webview asks first). Only /api/overlay
        is reachable cross-origin; everything else stays same-origin."""
        parsed = urlparse(self.path)
        if parsed.path != "/api/overlay":
            self.send_error(404)
            return
        self.send_response(204)
        for name, value in _OVERLAY_CORS_HEADERS.items():
            self.send_header(name, value)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "If-None-Match")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def do_POST(self):  # noqa: N802 - http.server API
        # Not every POST branch drains its body (unknown routes answer 404 at
        # once); closing afterwards keeps a leftover body off the next request.
        self.close_connection = True
        """Handle the dashboard's writes: game notes/tags and the DB reset."""
        parsed = urlparse(self.path)
        # Any write invalidates every memoized read body, whatever the fingerprint
        # sees. Sideboard plans are the exception: no cached body reads them.
        if (
            parsed.path
            not in ("/api/sideboard-plans", "/api/sideboard-plans/remove", "/api/live/review")
            # A delete's preview reads only.
            and parsed.path not in game_delete.PREVIEW_PATHS
            and not (
                # The AI Coach's reads and its job leave every cached page as
                # it was; its writes clear the cache themselves.
                parsed.path.startswith("/api/ai-review/")
            )
        ):
            clear_response_cache()
        if parsed.path.startswith("/api/deck-manager/"):
            from . import deck_manager_api
            from .deck_manager import MAX_IMPORT_BYTES

            # JSON writes require a preflight cross-origin; OPTIONS only permits
            # the read-only overlay. Also reject external browser origins.
            origin = urlparse(self.headers.get("Origin") or "")
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or self.headers.get("Content-Type", "").split(";", 1)[0] != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to manage decks."}',
                    "application/json",
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= MAX_IMPORT_BYTES + 65_536:
                    raise ValueError("Invalid import size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Invalid JSON or oversized deck import."}',
                    "application/json",
                )
                return
            handled = deck_manager_api.handle_post(parsed.path, payload, self.db_path)
            status, body = handled or (404, {"error": "Unknown Deck Manager action."})
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path.startswith("/api/update/"):
            # In-app updates. Same guard as the Deck Manager: "install"
            # restarts the app, so only the local dashboard may ask.
            from . import update_api

            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to update."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if 0 < length <= 4096 else b""
                payload = json.loads(raw.decode("utf-8")) if raw else {}
            except (ValueError, UnicodeError):
                payload = {}
            handled = update_api.handle_post(
                parsed.path, payload if isinstance(payload, dict) else {}
            )
            status, body = handled or (404, {"error": "Unknown update action."})
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path.startswith("/api/deckfinder/"):
            # Deck Finder in the webapp: lazy import keeps the dashboard
            # stdlib-only until the page is actually opened.
            from . import deckfinder_api

            try:
                length = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
            except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
                payload = {}
            handled = deckfinder_api.handle_post(
                parsed.path, payload if isinstance(payload, dict) else {}
            )
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if parsed.path.startswith("/api/backup/") or parsed.path == "/api/settings/backup":
            # Backups: export / inspect / restore, and the backup folder.
            from . import backup_api, live_api

            if parsed.path in ("/api/backup/schedule", "/api/settings/backup"):
                origin = urlparse(self.headers.get("Origin") or "")
                content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
                if (
                    origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
                ) or content_type != "application/json":
                    _send_bytes(self, 403, b'{"error":"Use the local dashboard."}', "application/json")
                    return

            try:
                length = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
            except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
                payload = {}

            def _release_database() -> None:
                # A restore swaps the database file: drop every kept-open
                # read connection and memo so nothing holds the old file.
                live_api.reset_poll_connections()
                clear_response_cache()

            handled = backup_api.handle_post(
                parsed.path,
                payload if isinstance(payload, dict) else {},
                self.db_path,
                tracker_control=getattr(self, "tracker_control", None),
                before_swap=_release_database,
            )
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if parsed.path.startswith("/api/settings"):
            # Web Settings page (Deck AI + Deck Finder creators).
            from . import settings_api

            if parsed.path in (
                "/api/settings/restore-defaults",
                "/api/settings/post-game-review",
                "/api/settings/ai",
                "/api/settings/ai/prices",
            ):
                # Restrict these settings changes to the local dashboard.
                origin = urlparse(self.headers.get("Origin") or "")
                content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
                if (
                    origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
                ) or content_type != "application/json":
                    action = {
                        "/api/settings/restore-defaults": "restore defaults",
                        "/api/settings/post-game-review": "change review settings",
                    }.get(parsed.path, "change AI settings")
                    _send_bytes(
                        self,
                        403,
                        json.dumps({"error": f"Use the local dashboard to {action}."}).encode(),
                        "application/json",
                        {"Cache-Control": "no-store"},
                    )
                    return

            try:
                length = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
            except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
                payload = {}
            handled = settings_api.handle_post(
                parsed.path, payload if isinstance(payload, dict) else {}, self.db_path
            )
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if parsed.path.startswith("/api/collection/"):
            from . import collection_api

            origin = self.headers.get("Origin")
            if (origin and urlparse(origin).hostname not in {"localhost", "127.0.0.1", "::1"}) or (
                self.headers.get_content_type() != "application/json"
            ):
                _send_bytes(self, 403, b'{"error":"Use the local dashboard."}', "application/json")
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 65536:
                    raise ValueError()
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError()
            except (ValueError, UnicodeError):
                _send_bytes(self, 400, b'{"error":"Invalid request."}', "application/json")
                return
            handled = collection_api.handle_post(parsed.path, payload, self.db_path)
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if parsed.path == "/api/deck-downloader/launch":
            # The dashboard server runs on the player's machine, so it can
            # open the Deck Downloader terminal app on their behalf.
            from .deck_downloader_launcher import launch_deck_downloader

            ok, message = launch_deck_downloader()
            _send_bytes(
                self,
                200 if ok else 409,
                json.dumps({"ok": ok, "message": message}).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path == "/api/db/reset":
            try:
                length = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else None
            except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
                payload = None
            confirm = payload.get("confirm") if isinstance(payload, dict) else None
            if confirm != "RESET":
                _send_bytes(
                    self,
                    400,
                    b'Body must be JSON {"confirm": "RESET"}',
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                result = reset_database(self.db_path)
            except (ArenaRunning, GameInProgress) as exc:
                _send_bytes(
                    self,
                    409,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                traceback.print_exc()
                _send_bytes(
                    self,
                    500,
                    f"{type(exc).__name__}: {exc}".encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            print(f"⚠️  Database reset by dashboard request — backup: {result['backup']}")
            _send_bytes(
                self,
                200,
                render_snapshot_json(result),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path in ("/api/game/deck-name", "/api/deck-renames", "/api/deck-renames/remove"):
            # Opponent deck names the player sets. Same guard as the other
            # writes: only the local dashboard, and JSON only.
            from . import deck_name_edits

            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to name decks."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 65_536:
                    raise ValueError("Invalid body size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Body must be a JSON object."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                handled = deck_name_edits.handle_post(parsed.path, payload, self.db_path)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                handled = (500, {"error": f"{type(exc).__name__}: {exc}"})
            status, body = handled or (404, {"error": "Unknown deck name action."})
            # The write is committed: drop what was built before it.
            clear_response_cache()
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path in game_delete.POST_PATHS:
            # Deleting games (All Games) and decks (All Decks), and what each
            # would remove. Only the local dashboard, JSON only, at most 1 MB.
            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to delete games."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= game_delete.MAX_BODY_BYTES:
                    raise ValueError("Invalid body size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Body must be a JSON object of at most 1 MB."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                handled = game_delete.handle_post(parsed.path, payload, self.db_path)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                handled = (500, {"error": f"{type(exc).__name__}: {exc}"})
            status, body = handled or (404, {"error": "Unknown delete action."})
            if parsed.path not in game_delete.PREVIEW_PATHS:
                # The delete is committed (or refused): drop what was built before it.
                clear_response_cache()
                if status == 200:
                    print(
                        f"🗑️  Deleted {body['deleted'].get('games', 0)} game(s) by dashboard "
                        f"request — backup: {body['backup'].get('path')}"
                    )
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path in replay_bookmarks.POST_PATHS:
            # Replay bookmarks. Same guard as the other writes: only the local
            # dashboard, JSON only, at most 64 KB.
            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to bookmark replays."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 65_536:
                    raise ValueError("Invalid body size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Body must be a JSON object of at most 64 KB."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                handled = replay_bookmarks.handle_post(parsed.path, payload, self.db_path)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                handled = (500, {"error": f"{type(exc).__name__}: {exc}"})
            status, body = handled or (404, {"error": "Unknown bookmark action."})
            # The write is committed: the Review page's counts are cached.
            clear_response_cache()
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path in review_store.POST_PATHS or parsed.path == "/api/live/review":
            # The Review page's reasons and flags. Same guard as the other
            # writes: only the local dashboard, JSON only, at most 64 KB.
            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to review games."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 65_536:
                    raise ValueError("Invalid body size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Body must be a JSON object of at most 64 KB."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                if parsed.path == "/api/live/review":
                    handled = self._reopen_game_review(payload)
                else:
                    handled = review_store.handle_post(parsed.path, payload, self.db_path)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                handled = (500, {"error": f"{type(exc).__name__}: {exc}"})
            status, body = handled or (404, {"error": "Unknown review action."})
            if parsed.path in review_store.POST_PATHS:
                clear_response_cache()
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path in ("/api/sideboard-plans", "/api/sideboard-plans/remove"):
            # The player's sideboard plans. Same guard as the other writes:
            # only the local dashboard, and JSON only. Plans are read outside
            # the response cache, so nothing cached is dropped.
            from . import sideboard_plans

            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard to save sideboard plans."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 65_536:
                    raise ValueError("Invalid body size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Body must be a JSON object of at most 64 KB."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                handled = sideboard_plans.handle_post(parsed.path, payload, self.db_path)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                handled = (500, {"error": f"{type(exc).__name__}: {exc}"})
            status, body = handled or (404, {"error": "Unknown sideboard plan action."})
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path.startswith("/api/ai-review/"):
            # The AI Coach (ai_review_api.py). Same guard as the other
            # writes: only the local dashboard, JSON only, at most 64 KB.
            from . import ai_review_api

            origin = urlparse(self.headers.get("Origin") or "")
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip()
            if (
                origin.hostname and origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            ) or content_type != "application/json":
                _send_bytes(
                    self,
                    403,
                    b'{"error":"Use the local dashboard for the AI Coach."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 65_536:
                    raise ValueError("Invalid body size")
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeError):
                _send_bytes(
                    self,
                    400,
                    b'{"error":"Body must be a JSON object of at most 64 KB."}',
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                handled = ai_review_api.handle_post(parsed.path, payload, self.db_path)
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                handled = (500, {"error": f"{type(exc).__name__}: {exc}"})
            status, body = handled or (404, {"error": "Unknown AI Coach action."})
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if parsed.path != "/api/game/annotation":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 1_000_000:
            _send_bytes(
                self,
                400,
                b"Missing or oversized request body",
                "text/plain; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            payload = None
        game_id = str(payload.get("game_id") or "") if isinstance(payload, dict) else ""
        if not payload or not game_id:
            _send_bytes(
                self,
                400,
                b"Body must be JSON with a game_id",
                "text/plain; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        try:
            # The note alone: the Tags line is gone (tags became review
            # reasons), so whatever a page left open across the update sends,
            # the stored tags stay as they are.
            result = save_game_annotation(
                self.db_path,
                game_id,
                note=str(payload.get("note") or ""),
                keep_tags=True,
            )
        except (FileNotFoundError, LookupError) as exc:
            _send_bytes(
                self,
                404,
                str(exc).encode("utf-8"),
                "text/plain; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        except Exception as exc:
            # Surface the failure in the server console too — the UI shows
            # the same message, but the traceback only lives here.
            traceback.print_exc()
            _send_bytes(
                self,
                500,
                f"{type(exc).__name__}: {exc}".encode("utf-8"),
                "text/plain; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        _send_bytes(
            self,
            200,
            render_snapshot_json(result),
            "application/json; charset=utf-8",
            {"Cache-Control": "no-store"},
        )
        return

    def _send_export_file(self, path: Path) -> None:
        """Stream a collection-export file as a download attachment."""
        try:
            body = path.read_bytes()
        except OSError:
            _send_bytes(
                self,
                404,
                b'{"error": "file not found"}',
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        content_type = {
            ".json": "application/json; charset=utf-8",
            ".csv": "text/csv; charset=utf-8",
            ".txt": "text/plain; charset=utf-8",
        }.get(path.suffix, "application/octet-stream")
        _send_bytes(
            self,
            200,
            body,
            content_type,
            {
                "Cache-Control": "no-store",
                "Content-Disposition": f'attachment; filename="{path.name}"',
            },
        )

    def _send_deck_share(self, parsed: Any) -> None:
        """GET /api/deck/share?deck=<name>[&format=&days=&since=&until=]: the deck
        picture's list (``deck_share.py``). A deck with no list answers an empty one."""
        from .deck_share import deck_share

        no_store = {"Cache-Control": "no-store"}
        text_type = "text/plain; charset=utf-8"
        query = parse_qs(parsed.query)
        common = _parse_common_filters(query)
        deck_name = common["deck"]
        if not deck_name:
            _send_bytes(self, 400, b"Missing required query parameter: deck", text_type, no_store)
            return
        try:
            body = cached_response(
                self.db_path,
                "/api/deck/share",
                parsed.query,
                lambda: render_snapshot_json(
                    deck_share(
                        self.db_path,
                        deck_name,
                        fmt=common["fmt"],
                        days=common["days"],
                        since=common["since"],
                        until=common["until"],
                    )
                ),
            )
        except FileNotFoundError as exc:
            _send_bytes(self, 404, str(exc).encode("utf-8"), text_type, no_store)
            return
        except Exception as exc:  # noqa: BLE001 - report, never crash the server
            _send_bytes(self, 500, str(exc).encode("utf-8"), text_type, no_store)
            return
        _send_bytes(self, 200, body, "application/json; charset=utf-8", no_store)

    def _send_game_share(self, parsed: Any) -> None:
        """GET /api/game/share?id=<game_id>: the game report's extras (``game_share.py``)."""
        from .game_share import game_share

        no_store = {"Cache-Control": "no-store"}
        text_type = "text/plain; charset=utf-8"
        game_id = parse_qs(parsed.query).get("id", [None])[0]
        if not game_id:
            _send_bytes(self, 400, b"Missing required query parameter: id", text_type, no_store)
            return
        try:
            body = cached_response(
                self.db_path,
                "/api/game/share",
                parsed.query,
                lambda: render_snapshot_json(game_share(self.db_path, game_id)),
            )
        except (FileNotFoundError, LookupError) as exc:
            _send_bytes(self, 404, str(exc).encode("utf-8"), text_type, no_store)
            return
        except Exception as exc:  # noqa: BLE001 - report, never crash the server
            _send_bytes(self, 500, str(exc).encode("utf-8"), text_type, no_store)
            return
        _send_bytes(self, 200, body, "application/json; charset=utf-8", no_store)

    def _send_replay(self, parsed: Any) -> None:
        """GET /api/replay?id=<game_id>: the replay stream (docs/REPLAY_FORMAT.md §2)."""
        from .replay_builder import replay_for_game
        from .replay_stream import ReplayUnavailable, encode_stream

        json_type = "application/json; charset=utf-8"
        no_store = {"Cache-Control": "no-store"}
        game_id = parse_qs(parsed.query).get("id", [None])[0]
        if not game_id:
            _send_bytes(
                self,
                400,
                b"Missing required query parameter: id",
                "text/plain; charset=utf-8",
                no_store,
            )
            return
        try:
            body = cached_response(
                self.db_path,
                "/api/replay",
                parsed.query,
                lambda: encode_stream(replay_for_game(self.db_path, game_id)),
            )
        except ReplayUnavailable as exc:
            error = {"error": "replay_unavailable", "reason": exc.reason}
            _send_bytes(self, 404, json.dumps(error).encode("utf-8"), json_type, no_store)
            return
        except (FileNotFoundError, LookupError) as exc:
            error = {"error": "not_found", "reason": str(exc)}
            _send_bytes(self, 404, json.dumps(error).encode("utf-8"), json_type, no_store)
            return
        except Exception as exc:  # noqa: BLE001 - report, never crash the server
            _send_bytes(self, 500, str(exc).encode("utf-8"), "text/plain; charset=utf-8", no_store)
            return
        _send_bytes(self, 200, body, json_type, no_store)

    def _send_static(self, path: Path, request_path: str) -> None:
        """A file of the built frontend. Vite names everything under assets/
        by content hash, so those are immutable for a year (a rebuild changes
        the name); index.html and the icons carry Last-Modified and answer
        If-Modified-Since with 304, so a rebuild shows on the next load
        without re-sending unchanged files."""
        try:
            modified = int(path.stat().st_mtime)
            body = path.read_bytes()
        except OSError:
            self.send_error(404)
            return
        if "/assets/" in f"/{request_path.lstrip('/')}":
            headers = {"Cache-Control": "public, max-age=31536000, immutable"}
        else:
            headers = {
                "Cache-Control": "no-cache",
                "Last-Modified": formatdate(modified, usegmt=True),
            }
            since = self.headers.get("If-Modified-Since")
            if since:
                try:
                    unchanged = modified <= int(parsedate_to_datetime(since).timestamp())
                except (TypeError, ValueError, OverflowError):
                    unchanged = False
                if unchanged:
                    self.send_response(304)
                    for name, value in headers.items():
                        self.send_header(name, value)
                    self.end_headers()
                    return
        _send_bytes(self, 200, body, _content_type(path), headers)

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        parsed = urlparse(self.path)
        request_path = parsed.path
        if request_path == "/api/deck-manager" or request_path.startswith("/api/deck-manager/"):
            from . import deck_manager_api

            handled = deck_manager_api.handle_get(
                request_path, parse_qs(parsed.query), self.db_path
            )
            status, body = handled or (404, {"error": "Unknown Deck Manager endpoint."})
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path in ("/api/paper-prices", "/api/paper-prices/status"):
            # Buy on Paper: store price lists, downloaded at most daily.
            from . import paper_prices

            status, body = paper_prices.handle_get(request_path, parse_qs(parsed.query))
            _send_bytes(
                self,
                status,
                json.dumps(body).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path.startswith("/api/deckfinder/"):
            from . import deckfinder_api

            handled = deckfinder_api.handle_get(request_path, parse_qs(parsed.query), self.db_path)
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if request_path == "/api/overlay":
            from . import live_api

            # The overlay polls three times a second during a game; an
            # unchanged live row is answered from live_api's memo (one
            # SELECT) and, with the matching If-None-Match, as a bodiless 304.
            headers = {"Cache-Control": "no-store", **_OVERLAY_CORS_HEADERS}
            try:
                payload, etag = live_api.overlay_response(self.db_path)
            except Exception as exc:  # noqa: BLE001 - the poll must always answer
                status = 404 if isinstance(exc, FileNotFoundError) else 500
                body = json.dumps({"error": f"{type(exc).__name__}: {exc}"}).encode("utf-8")
                _send_bytes(self, status, body, "application/json; charset=utf-8", headers)
                return
            self._conditional_json(payload, etag, headers)
            return
        if request_path == "/api/live":
            from . import live_api

            query = parse_qs(parsed.query)
            handled = live_api.handle_get(request_path, query, self.db_path)
            if handled is not None:
                status, body = handled
                if status == 200 and self._review_opener() and query.get("events", ["1"])[0] != "0":
                    game_id = live_api.reviewable_game(body)
                    if game_id:
                        body["review_game_id"] = game_id
                payload = json.dumps(body, separators=(",", ":")).encode("utf-8")
                _send_bytes(
                    self,
                    status,
                    payload,
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if request_path == "/api/mana-odds":
            from . import mana_odds

            status, body = mana_odds.handle_get(parse_qs(parsed.query))
            _send_bytes(
                self, status, json.dumps(body).encode(), "application/json",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == "/api/backup":
            from . import backup_api

            handled = backup_api.handle_get(request_path, self.db_path)
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if request_path in ("/api/settings", "/api/settings/tracking"):
            from . import settings_api

            handled = settings_api.handle_get(request_path, self.db_path)
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if request_path.startswith("/api/collection/"):
            from . import collection_api

            handled = collection_api.handle_get(request_path, parse_qs(parsed.query), self.db_path)
            if handled is not None:
                status, body = handled
                if status == 200 and isinstance(body, dict) and "_file" in body:
                    self._send_export_file(Path(body["_file"]))
                    return
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if request_path == "/api/update":
            from . import update_api

            handled = update_api.handle_get(request_path, parse_qs(parsed.query))
            if handled is not None:
                status, body = handled
                _send_bytes(
                    self,
                    status,
                    json.dumps(body).encode("utf-8"),
                    "application/json; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
        if request_path == "/api/version":
            from . import __version__ as tracker_version
            from .paths import current_platform_key

            _send_bytes(
                self,
                200,
                render_snapshot_json(
                    {"version": tracker_version, "platform": current_platform_key()}
                ),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == "/api/snapshot":
            query = parse_qs(parsed.query)
            common = _parse_common_filters(query)
            trend_days_raw = query.get("trend_days", [None])[0]
            try:
                trend_days = int(trend_days_raw) if trend_days_raw is not None else None
            except ValueError:
                trend_days = None
            if trend_days is not None and trend_days not in (0, 1, 7, 30, 60, 90):
                trend_days = None
            trend_games_raw = query.get("trend_games", [None])[0]
            try:
                trend_games = int(trend_games_raw) if trend_games_raw is not None else None
            except ValueError:
                trend_games = None
            if trend_games is not None and trend_games not in (10, 25, 50, 100):
                trend_games = None
            season_raw = query.get("season", [None])[0]
            try:
                season = int(season_raw) if season_raw else None
            except ValueError:
                season = None
            try:
                body = snapshot_body(
                    self.db_path,
                    deck=common["deck"],
                    fmt=common["fmt"],
                    days=common["days"],
                    season=season,
                    since=common["since"],
                    until=common["until"],
                    trend_days=trend_days,
                    trend_games=trend_games,
                    chart_context=query.get("chart_context") == ["1"],
                )
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            # Hash the joined response so a change in either the Overview
            # or its independently cached trend invalidates the browser's copy.
            etag = '"' + hashlib.sha256(body).hexdigest() + '"'
            self._conditional_json(body, etag, {"Cache-Control": "no-store"})
            # The page is on its way; have search ready before anyone types.
            warm_card_search(self.db_path)
            return
        if request_path == "/api/deck":
            query = parse_qs(parsed.query)
            deck_name = query.get("name", [None])[0]
            common = _parse_common_filters(query)
            fmt = common["fmt"]
            days = common["days"]
            if not deck_name:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: name",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        deck_detail(
                            self.db_path,
                            deck_name,
                            fmt=fmt,
                            days=days,
                            since=common["since"],
                            until=common["until"],
                        )
                    ),
                )
            except (FileNotFoundError, LookupError) as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/game":
            query = parse_qs(parsed.query)
            game_id = query.get("id", [None])[0]
            if not game_id:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: id",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(game_detail(self.db_path, game_id)),
                )
            except (FileNotFoundError, LookupError) as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/game/share":
            self._send_game_share(parsed)
            return
        if request_path == "/api/deck/share":
            self._send_deck_share(parsed)
            return
        if request_path == "/api/replay/warm":
            # On the list's background request, outside any game read or tracker thread.
            from .replay_builder import load_card_facts

            load_card_facts()
            _send_bytes(
                self, 200, b"{}", "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/replay":
            self._send_replay(parsed)
            return
        if request_path == "/api/challenges":
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(challenges(self.db_path)),
                )
            except FileNotFoundError:
                body = json.dumps({"games": [], "friends": [], "total": 0}).encode("utf-8")
            except Exception as exc:  # noqa: BLE001
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/opponents":
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: json.dumps(opponents_list(self.db_path)).encode("utf-8"),
                )
            except Exception as exc:  # noqa: BLE001
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/opponent":
            query = parse_qs(parsed.query)
            name = query.get("name", [None])[0]
            if not name:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: name",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            common = _parse_common_filters(query)
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        opponent_detail(
                            self.db_path,
                            name,
                            deck=common["deck"],
                            fmt=common["fmt"],
                            days=common["days"],
                            since=common["since"],
                            until=common["until"],
                        )
                    ),
                )
            except (FileNotFoundError, LookupError) as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/deck-renames":
            from . import deck_name_edits

            try:
                status, body_json = deck_name_edits.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, {"error": "Not found"})
            except Exception as exc:  # noqa: BLE001
                status, body_json = 500, {"error": f"{type(exc).__name__}: {exc}"}
            _send_bytes(
                self,
                status,
                json.dumps(body_json).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == "/api/ai-usage":
            # Settings → AI's request log (ai_usage.py): read-only, uncached.
            from . import ai_usage

            try:
                status, body_json = ai_usage.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, {"error": "Not found"})
            except Exception as exc:  # noqa: BLE001
                status, body_json = 500, {"error": f"{type(exc).__name__}: {exc}"}
            _send_bytes(
                self,
                status,
                json.dumps(body_json).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path in ("/api/ai-review", "/api/ai-review/status", "/api/ai-review/job"):
            # The AI Coach (ai_review_api.py): saved answers, the switches and
            # the running job. Read outside the response cache.
            from . import ai_review_api

            try:
                status, body_json = ai_review_api.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, {"error": "Not found"})
            except Exception as exc:  # noqa: BLE001
                status, body_json = 500, {"error": f"{type(exc).__name__}: {exc}"}
            _send_bytes(
                self,
                status,
                json.dumps(body_json).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == replay_bookmarks.GET_PATH:
            # One game's replay bookmarks: a few indexed rows, read outside the
            # response cache so a write shows at once.
            try:
                status, body_json = replay_bookmarks.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, {"error": "Not found"})
            except Exception as exc:  # noqa: BLE001
                status, body_json = 500, {"error": f"{type(exc).__name__}: {exc}"}
            _send_bytes(
                self,
                status,
                json.dumps(body_json).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == "/api/sideboard-plans":
            # The player's sideboard plans: one indexed row, read outside the
            # response cache so a save never has to touch it.
            from . import sideboard_plans

            try:
                status, body_json = sideboard_plans.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, {"error": "Not found"})
            except Exception as exc:  # noqa: BLE001
                status, body_json = 500, {"error": f"{type(exc).__name__}: {exc}"}
            _send_bytes(
                self,
                status,
                json.dumps(body_json).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == "/api/coach-report":
            # The deck report's data (coach_report.py), cached like the pages.
            from . import coach_report

            try:
                status, body = coach_report.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, b'{"error": "Not found"}')
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                status = 500
                body = json.dumps({"error": f"{type(exc).__name__}: {exc}"}).encode("utf-8")
            _send_bytes(
                self, status, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == review_store.GET_PATH:
            # Settings → Review reasons: the list with each reason's games.
            try:
                status, answer = review_store.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, {"error": "Not found"})
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                status, answer = 500, {"error": f"{type(exc).__name__}: {exc}"}
            _send_bytes(
                self,
                status,
                json.dumps(answer).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path in (
            "/api/review", "/api/personal-meta", "/api/personal-meta/unnamed",
            "/api/matchup/overview", "/api/habits",
        ):
            from . import habits, matchup_overview, personal_meta, review

            reader = {
                "/api/review": review,
                "/api/habits": habits,
                "/api/matchup/overview": matchup_overview,
            }.get(request_path, personal_meta)
            try:
                status, body = reader.handle_get(
                    request_path, parse_qs(parsed.query), self.db_path
                ) or (404, b'{"error": "Not found"}')
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                status = 500
                body = json.dumps({"error": f"{type(exc).__name__}: {exc}"}).encode("utf-8")
            _send_bytes(
                self, status, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/matchup/sideboard":
            # The Sideboard guide's evidence: the matchup page's names and
            # filters, the own deck in ``deck``.
            from .matchup_sideboard import matchup_sideboard

            query = parse_qs(parsed.query)
            opponent_deck = [name for name in query.get("opponent_deck", []) if name.strip()]
            group = query.get("group", [""])[0].strip()
            if not opponent_deck and not group:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: opponent_deck or group",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            common = _parse_common_filters(query)
            db_path = self.db_path
            try:
                body = cached_response(
                    db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        matchup_sideboard(
                            db_path,
                            opponent_deck,
                            deck=common["deck"],
                            fmt=common["fmt"],
                            days=common["days"],
                            since=common["since"],
                            until=common["until"],
                            group=group or None,
                        )
                    ),
                )
            except (FileNotFoundError, LookupError) as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/deck-types":
            query = parse_qs(parsed.query)
            raw_format = query.get("format", [None])[0]
            pool = deck_pool(raw_format) if raw_format else None
            deck_file = deck_names_file.current() if pool else None
            options = {"types": _deck_types(deck_file, pool) if pool else []}
            if query.get("by_color") == ["1"]:
                options["by_color"] = deck_types_by_color(deck_file, pool)
            _send_bytes(
                self,
                200,
                json.dumps(options).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Cache-Control": "no-store"},
            )
            return
        if request_path == "/api/matchup":
            query = parse_qs(parsed.query)
            # Several names: an archetype's group, every one of its names. Or
            # the group by its name (the matchup page's address carries only that).
            opponent_deck = [name for name in query.get("opponent_deck", []) if name.strip()]
            group = query.get("group", [""])[0].strip()
            if not opponent_deck and not group:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: opponent_deck or group",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            common = _parse_common_filters(query)
            db_path = self.db_path
            try:
                body = cached_response(
                    db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        matchup_detail(
                            db_path,
                            opponent_deck,
                            deck=common["deck"],
                            fmt=common["fmt"],
                            days=common["days"],
                            since=common["since"],
                            until=common["until"],
                            group=group or None,
                        )
                    ),
                )
            except (FileNotFoundError, LookupError) as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:  # noqa: BLE001
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/card":
            query = parse_qs(parsed.query)
            name = query.get("name", [None])[0]
            common = _parse_common_filters(query)
            if not name:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: name",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        card_detail(
                            self.db_path,
                            name,
                            deck=common["deck"],
                            fmt=common["fmt"],
                            days=common["days"],
                            since=common["since"],
                            until=common["until"],
                        )
                    ),
                )
            except (FileNotFoundError, LookupError) as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/decks":
            query = parse_qs(parsed.query, keep_blank_values=True)
            common = _parse_common_filters(query)
            # The format pills: "formats" once per raw format; one blank value
            # is a pill no recorded format belongs to (no deck).
            deck_formats = (
                [name for name in query["formats"] if name] if "formats" in query else None
            )
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        deck_list(
                            self.db_path,
                            fmt=common["fmt"],
                            days=common["days"],
                            since=common["since"],
                            until=common["until"],
                            formats=deck_formats,
                        )
                    ),
                )
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                traceback.print_exc()
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/games":
            query = parse_qs(parsed.query)
            common = _parse_common_filters(query)
            try:
                body = cached_response(
                    self.db_path,
                    request_path,
                    parsed.query,
                    lambda: render_snapshot_json(
                        all_games(
                            self.db_path,
                            deck=common["deck"],
                            fmt=common["fmt"],
                            days=common["days"],
                            since=common["since"],
                            until=common["until"],
                        )
                    ),
                )
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/audit":
            try:
                body = render_snapshot_json(audit_report(self.db_path))
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/search":
            query = parse_qs(parsed.query)
            search_query = query.get("q", [None])[0]
            limit_raw = query.get("limit", [None])[0]
            if not search_query:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: q",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                limit = int(limit_raw) if limit_raw else 8
            except ValueError:
                limit = 8
            try:
                body = render_snapshot_json(global_search(self.db_path, search_query, limit))
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if request_path == "/api/cards":
            query = parse_qs(parsed.query)
            search_query = query.get("q", [None])[0]
            limit_raw = query.get("limit", [None])[0]
            if not search_query:
                _send_bytes(
                    self,
                    400,
                    b"Missing required query parameter: q",
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            try:
                limit = int(limit_raw) if limit_raw else 8
            except ValueError:
                limit = 8
            try:
                body = render_snapshot_json(search_cards(self.db_path, search_query, limit))
            except FileNotFoundError as exc:
                _send_bytes(
                    self,
                    404,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            except Exception as exc:
                _send_bytes(
                    self,
                    500,
                    str(exc).encode("utf-8"),
                    "text/plain; charset=utf-8",
                    {"Cache-Control": "no-store"},
                )
                return
            _send_bytes(
                self, 200, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}
            )
            return
        if self.static_dir:
            static_path = _safe_static_path(Path(self.static_dir), request_path)
            if static_path:
                self._send_static(static_path, request_path)
                return
            if request_path not in {"/", "/index.html"}:
                self.send_error(404)
                return
        if request_path not in {"/", "/index.html"}:
            self.send_error(404)
            return
        try:
            body = render_dashboard_html(dashboard_snapshot(self.db_path)).encode("utf-8")
        except FileNotFoundError as exc:
            _send_bytes(self, 404, str(exc).encode("utf-8"), "text/plain; charset=utf-8")
            return
        except Exception as exc:
            _send_bytes(self, 500, str(exc).encode("utf-8"), "text/plain; charset=utf-8")
            return
        _send_bytes(self, 200, body, "text/html; charset=utf-8")


def create_dashboard_server(
    host: str = "127.0.0.1",
    port: int = 8765,
    *,
    db_path: Path = DEFAULT_DB_PATH,
    static_dir: Path | None = None,
    tracker_control: Any = None,
) -> ThreadingHTTPServer:
    """Create a configured dashboard server without mutating global handler state.

    `tracker_control` is the UnifiedLauncher when the tracker runs in this
    process (stop_tracker / start_tracker / tracker_is_running): a backup
    restore uses it to pause tracking around the database swap. A
    standalone dashboard has none and refuses to restore over a running
    tracker instead.
    """
    resolved_static_dir = static_dir if static_dir is not None else DEFAULT_STATIC_DIR
    served = Path(db_path).expanduser()
    with _response_cache_lock:
        _served_databases[served.resolve()] = served
    handler_class = type(
        "ConfiguredDashboardHandler",
        (DashboardHandler,),
        {
            "db_path": served,
            "static_dir": resolved_static_dir if resolved_static_dir.exists() else None,
            "tracker_control": tracker_control,
        },
    )
    return ThreadingHTTPServer((host, port), handler_class)


def main() -> None:
    from .tls_certs import ensure_ca_bundle

    ensure_ca_bundle()
    parser = argparse.ArgumentParser(description="Run a local MTGA tracker dashboard.")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB_PATH, help="SQLite DB path.")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host.")
    parser.add_argument("--port", type=int, default=8765, help="Bind port.")
    args = parser.parse_args()

    server = create_dashboard_server(args.host, args.port, db_path=args.db)
    print(f"Dashboard: http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nExiting dashboard...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
