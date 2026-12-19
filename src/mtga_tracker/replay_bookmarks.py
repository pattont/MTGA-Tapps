"""Moments marked during a live game or its replay, each with an optional note.

One table, ``replay_bookmarks``, added by migration 48 and the schema
baseline. A bookmark names its moment by an anchor:

- ``event_id``: the ``game_events.id`` of the row the moment's stream event
  came from (the stream's ``row_id``; for a moment with no row of its own, the
  nearest row before it), and
- ``step``: how many stream events after the first event of that row the
  moment is (several events can come from one row: a cast is a move and a
  stack push, and the finish is synthesized after the last row).

The viewer opens it as it opens a timeline row (``?row=``), then steps
``step`` events on within the turn. The row id names one moment exactly for
recorded and reconstructed games alike (both streams carry ``row_id``).
``turn`` (for display, and where the replay opens when the row is gone) and
``elapsed_seconds`` (the stream's ``t``) are stored beside it.

Event ids are not kept by a backup merge (``backup.merge_snapshot_into``
copies ``game_events`` without their autoincrement ids), so the merge
(``merge_bookmarks``) finds the same row in this database by what it holds:
its game, event type and subtype, text, visibility and turn, and its place
among the game's rows holding exactly the same (by id). A row that cannot be
found leaves ``event_id`` NULL: the bookmark still lists with its turn and
note and opens the replay at that turn's start. Readers report a bookmark
whose row is gone the same way (``row_id: null``).

Live bookmarks (migration 53) point at committed events before the game
itself is saved. They only count towards review after an explicit review.
A reset deletes them (``RESET_TABLES``). The dashboard never
migrates: without the table reads answer ``ready: false`` and every write
409. Writes hold ``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE`` (503
when busy).
"""

from __future__ import annotations

import math
import sqlite3
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .game_derived import WRITE_LOCK

TABLE = "replay_bookmarks"
#: At most this many bookmarks a game.
MAX_PER_GAME = 50
#: A note: trimmed, spaces collapsed, at most this many printable characters.
MAX_NOTE_LENGTH = 200
MAX_ID_LENGTH = 200
MAX_STEP = 100_000
MAX_TURN = 999
#: A day of elapsed game time: anything beyond is not a game's clock.
MAX_ELAPSED_SECONDS = 86_400.0
#: How long a write waits for the database before answering 503.
WRITE_WAIT_SECONDS = 5.0

NOT_READY = "This database has no bookmarks table yet. Open the tracker once, then try again."

SCHEMA_STATEMENTS = (
    """
    CREATE TABLE IF NOT EXISTS replay_bookmarks (
        id INTEGER PRIMARY KEY,
        game_id TEXT NOT NULL,
        event_id INTEGER,
        step INTEGER NOT NULL DEFAULT 0,
        turn INTEGER,
        elapsed_seconds REAL,
        note TEXT,
        created_at TEXT NOT NULL,
        pending INTEGER NOT NULL DEFAULT 0,
        reviewed_at TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_replay_bookmarks_game ON replay_bookmarks(game_id)",
)

GET_PATH = "/api/replay-bookmarks"
ADD_PATH = "/api/replay-bookmarks"
NOTE_PATH = "/api/replay-bookmarks/note"
REMOVE_PATH = "/api/replay-bookmarks/remove"
LIVE_PATH = GET_PATH + "/live"
REVIEW_PATH = GET_PATH + "/review"
POST_PATHS = (ADD_PATH, NOTE_PATH, REMOVE_PATH, LIVE_PATH, REVIEW_PATH)


class BookmarkRefused(Exception):
    """A write refused with an HTTP status and a message the page shows."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def create_tables(conn: sqlite3.Connection) -> None:
    """Migration 48 and the schema baseline (each statement is idempotent)."""
    for statement in SCHEMA_STATEMENTS:
        conn.execute(statement)


def table_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when the table exists."""
    try:
        return (
            conn.execute(
                f"SELECT 1 FROM {schema}.sqlite_master WHERE type = 'table' AND name = ?",
                (TABLE,),
            ).fetchone()
            is not None
        )
    except sqlite3.Error:
        return False


def pending_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    return any(r[1] == "pending" for r in conn.execute(f"PRAGMA {schema}.table_info({TABLE})"))


def reviewed_sql(conn: sqlite3.Connection, prefix: str = "") -> str:
    return f"{prefix}pending = 0" if pending_ready(conn) else "1"


def _in_chunks(values: Iterable[Any]) -> Iterable[Tuple[str, List[Any]]]:
    from . import dashboard

    return dashboard._in_chunks(values)


# --- reading -------------------------------------------------------------------

_COLUMNS = """
    b.id, b.game_id, CASE WHEN e.id IS NULL THEN NULL ELSE b.event_id END,
    b.step, b.turn, b.elapsed_seconds, b.note, b.created_at
"""
_ORDER = "COALESCE(b.turn, 0), COALESCE(b.elapsed_seconds, 0), b.event_id, b.step, b.id"


def _row(row: Tuple[Any, ...]) -> Dict[str, Any]:
    bookmark_id, game_id, row_id, step, turn, elapsed, note, created_at, pending = row
    return {
        **({"pending": True} if pending else {}),
        "id": int(bookmark_id),
        "game_id": str(game_id),
        # The row the moment came from; null once it is gone (the replay then
        # opens at the turn's start).
        "row_id": int(row_id) if row_id is not None else None,
        "step": int(step or 0),
        "turn": int(turn) if turn is not None else None,
        "t": float(elapsed) if elapsed is not None else None,
        "note": str(note) if note else None,
        "created_at": str(created_at),
    }


def _select(conn: sqlite3.Connection, where: str, params: List[Any]) -> List[Dict[str, Any]]:
    pending = "b.pending" if pending_ready(conn) else "0"
    return [
        _row(row)
        for row in conn.execute(
            f"""
            SELECT {_COLUMNS}, {pending}
            FROM {TABLE} b
            LEFT JOIN game_events e ON e.id = b.event_id AND e.game_id = b.game_id
            WHERE {where}
            ORDER BY {_ORDER}
            """,
            params,
        )
    ]


def bookmarks_for_game(conn: sqlite3.Connection, game_id: str) -> List[Dict[str, Any]]:
    """One game's bookmarks in game order (turn, time, row, step); empty
    without the table."""
    if not table_ready(conn):
        return []
    return _select(conn, "b.game_id = ?", [str(game_id)])


def counts_by_game(
    conn: sqlite3.Connection, game_ids: Iterable[Any]
) -> Tuple[Dict[str, int], Dict[str, int]]:
    """Total and still-pending counts in one pass over the requested games."""
    ids = [str(game_id) for game_id in game_ids]
    if not ids or not table_ready(conn):
        return {}, {}
    found: Dict[str, int] = {}
    pending: Dict[str, int] = {}
    expression = "SUM(pending)" if pending_ready(conn) else "0"
    for marks, chunk in _in_chunks(ids):
        for game_id, count, waiting in conn.execute(
            f"SELECT game_id, COUNT(*), {expression} FROM {TABLE} "
            f"WHERE game_id IN ({marks}) GROUP BY game_id",
            chunk,
        ):
            found[str(game_id)] = int(count)
            if waiting:
                pending[str(game_id)] = int(waiting)
    return found, pending


def has_bookmark(conn: sqlite3.Connection, game_id: str) -> bool:
    """Whether a bookmark counts as reviewing this game."""
    if not table_ready(conn):
        return False
    return (
        conn.execute(
            f"SELECT 1 FROM {TABLE} WHERE game_id = ? AND {reviewed_sql(conn)} LIMIT 1",
            (game_id,),
        ).fetchone()
        is not None
    )


#: The dashboard fingerprint's term: every bookmark's id and game, in id
#: order, so adding or removing one (even one id taking another's place) moves
#: it. Notes are not in it: no cached page shows them.
def fingerprint_sql(conn: sqlite3.Connection) -> str:
    state = " || char(30) || pending" if pending_ready(conn) else ""
    return (
        f"SELECT GROUP_CONCAT(id || char(30) || game_id{state}, char(31)) "
        f"FROM (SELECT * FROM {TABLE} ORDER BY id)"
    )


# --- cleaning ------------------------------------------------------------------


def clean_note(value: Any) -> Optional[str]:
    """A note as stored: None for no note, else trimmed with whitespace runs
    collapsed, 1 to 200 printable characters; ``BookmarkRefused`` (400)."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise BookmarkRefused(400, "A note must be text.")
    text = " ".join(value.split())
    if not text:
        return None
    if len(text) > MAX_NOTE_LENGTH:
        raise BookmarkRefused(400, f"A note can be at most {MAX_NOTE_LENGTH} characters.")
    if not text.isprintable():
        raise BookmarkRefused(400, "A note can hold only printable characters.")
    return text


def _game_id(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise BookmarkRefused(400, "game_id is required.")
    if len(value) > MAX_ID_LENGTH:
        raise BookmarkRefused(400, "game_id is too long.")
    return value


def _integer(value: Any, label: str, low: int, high: int, optional: bool = True) -> Optional[int]:
    if value is None and optional:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise BookmarkRefused(400, f"{label} must be a whole number from {low} to {high}.")
    return value


def _seconds(value: Any) -> Optional[float]:
    if value is None:
        return None
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or not 0 <= value <= MAX_ELAPSED_SECONDS
    ):
        raise BookmarkRefused(400, "t must be the elapsed seconds of the moment.")
    return round(float(value), 3)


def _bookmark_id(value: Any) -> int:
    result = _integer(value, "id", 1, 2**62, optional=False)
    assert result is not None
    return result


# --- writing -------------------------------------------------------------------


def _now() -> str:
    """Local time, as games are stored."""
    return datetime.now().isoformat(timespec="seconds")


def _write(db_path: Path, work: Any) -> Any:
    """Run ``work(conn)`` in one immediate transaction under ``WRITE_LOCK``."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise BookmarkRefused(404, f"Dashboard database not found: {db_path}")
    with WRITE_LOCK:
        conn = sqlite3.connect(db_path, timeout=WRITE_WAIT_SECONDS)
        try:
            conn.execute(f"PRAGMA busy_timeout = {int(WRITE_WAIT_SECONDS * 1000)}")
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                raise BookmarkRefused(503, "The database is busy. Try again in a moment.") from exc
            try:
                if not table_ready(conn):
                    raise BookmarkRefused(409, NOT_READY)
                result = work(conn)
            except BaseException:
                conn.rollback()
                raise
            conn.commit()
            return result
        finally:
            conn.close()


def _one(conn: sqlite3.Connection, bookmark_id: int) -> Dict[str, Any]:
    found = _select(conn, "b.id = ?", [bookmark_id])
    if not found:
        raise BookmarkRefused(404, "No bookmark with that id.")
    return found[0]


def active_game(status: Optional[Dict[str, Any]], state: str) -> Optional[str]:
    """Only a current tracker can vouch for the game's eligibility."""
    if status and state == "live" and status.get("bookmarkable") == 1:
        return status.get("game_id")
    return None


def _is_live(conn: sqlite3.Connection, game_id: str) -> bool:
    from . import live_api

    status = live_api._live_status(conn)
    return active_game(status, live_api._tracker_state(status, datetime.now())) == game_id


def _saved(conn: sqlite3.Connection, game_id: str) -> bool:
    return conn.execute("SELECT 1 FROM games WHERE id = ?", (game_id,)).fetchone() is not None


def _insert(
    conn: sqlite3.Connection,
    game_id: str,
    row_id: Optional[int],
    step: int,
    turn: Optional[int],
    elapsed: Optional[float],
    note: Optional[str],
    pending: bool,
) -> Dict[str, Any]:
    if pending and not pending_ready(conn):
        raise BookmarkRefused(409, NOT_READY)
    if row_id is not None:
        same = conn.execute(
            f"SELECT id FROM {TABLE} WHERE game_id = ? AND event_id = ? AND step = ?",
            (game_id, row_id, step),
        ).fetchone()
        if same is not None:
            return {"bookmark": _one(conn, int(same[0])), "created": False}
    count = conn.execute(f"SELECT COUNT(*) FROM {TABLE} WHERE game_id = ?", (game_id,))
    if int(count.fetchone()[0]) >= MAX_PER_GAME:
        raise BookmarkRefused(400, f"A game can hold at most {MAX_PER_GAME} bookmarks.")
    # INTEGER PRIMARY KEY reuses a deleted maximum id. A late Undo in another
    # window must never delete the next mark. Stay inside JS safe integers.
    # Microseconds preserve insertion order for same-second backup merges.
    latest = conn.execute(f"SELECT COALESCE(MAX(id), 0) FROM {TABLE}").fetchone()[0]
    bookmark_id = max(time.time_ns() // 1000, latest + 1)
    extra = ", pending" if pending else ""
    value = ", 1" if pending else ""
    conn.execute(
        f"INSERT INTO {TABLE} (id, game_id, event_id, step, turn, elapsed_seconds, note, "
        f"created_at{extra}) VALUES (?, ?, ?, ?, ?, ?, ?, ?{value})",
        (bookmark_id, game_id, row_id, step, turn, elapsed, note, _now()),
    )
    return {"bookmark": _one(conn, bookmark_id), "created": True}


def add_live(db_path: Path, payload: Any) -> Dict[str, Any]:
    """Capture the latest committed event, including silent replay steps.

    Check the game and choose the row in the same transaction. The client
    only names the game it sees, never a stale feed cursor or client clock.
    """
    if not isinstance(payload, dict):
        raise BookmarkRefused(400, "Body must be a JSON object.")
    game_id = _game_id(payload.get("game_id"))

    def mark(conn: sqlite3.Connection) -> Dict[str, Any]:
        if not _is_live(conn, game_id) or _saved(conn, game_id):
            raise BookmarkRefused(409, "This game is no longer available to bookmark.")
        # Order by insertion, even if Arena stamped several steps together.
        # +id keeps SQLite on the game_id index even when there are no events.
        event = conn.execute(
            "SELECT id, turn_number, elapsed_seconds FROM game_events "
            "WHERE game_id = ? ORDER BY +id DESC LIMIT 1",
            (game_id,),
        ).fetchone()
        if not event:
            raise BookmarkRefused(409, "Waiting for the first recorded action.")
        row_id, turn, elapsed = event
        return _insert(conn, game_id, row_id, 0, turn, elapsed, None, True)

    return _write(db_path, mark)


def mark_reviewed(db_path: Path, payload: Any) -> Dict[str, Any]:
    if not isinstance(payload, dict):
        raise BookmarkRefused(400, "Body must be a JSON object.")
    bookmark_id = _bookmark_id(payload.get("id"))

    def change(conn: sqlite3.Connection) -> Dict[str, Any]:
        current = _one(conn, bookmark_id)
        if not _saved(conn, current["game_id"]):
            raise BookmarkRefused(409, "Review this bookmark after the game ends.")
        if current.get("pending"):
            conn.execute(
                f"UPDATE {TABLE} SET pending = 0, reviewed_at = ? WHERE id = ?",
                (_now(), bookmark_id),
            )
        return {"bookmark": _one(conn, bookmark_id)}

    return _write(db_path, change)


def add_bookmark(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/replay-bookmarks`` ``{game_id, row_id?, step?, turn?, t?,
    note?}``: bookmark one moment. ``row_id`` must be an event row of the game.
    A moment already bookmarked (same row and step) answers that bookmark
    with ``created: false``. At most ``MAX_PER_GAME`` a game."""
    if not isinstance(payload, dict):
        raise BookmarkRefused(400, "Body must be a JSON object.")
    game_id = _game_id(payload.get("game_id"))
    row_id = _integer(payload.get("row_id"), "row_id", 1, 2**62)
    step = _integer(payload.get("step", 0), "step", 0, MAX_STEP, optional=False) or 0
    turn = _integer(payload.get("turn"), "turn", 0, MAX_TURN)
    elapsed = _seconds(payload.get("t"))
    note = clean_note(payload.get("note"))
    pending = payload.get("pending", False)
    if not isinstance(pending, bool):
        raise BookmarkRefused(400, "pending must be true or false.")

    def add(conn: sqlite3.Connection) -> Dict[str, Any]:
        # Undo from the scoreboard can precede the game's final save.
        if not _saved(conn, game_id) and not (
            pending and row_id is not None and _is_live(conn, game_id)
        ):
            raise BookmarkRefused(404, f"No recorded game for id: {game_id}")
        if row_id is not None:
            if (
                conn.execute(
                    "SELECT 1 FROM game_events WHERE id = ? AND game_id = ?", (row_id, game_id)
                ).fetchone()
                is None
            ):
                raise BookmarkRefused(400, "row_id is not an event of this game.")
        return _insert(conn, game_id, row_id, step, turn, elapsed, note, pending)

    return _write(db_path, add)


def set_note(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/replay-bookmarks/note`` ``{id, note}``: change (or clear,
    with an empty or null note) one bookmark's note."""
    if not isinstance(payload, dict):
        raise BookmarkRefused(400, "Body must be a JSON object.")
    bookmark_id = _bookmark_id(payload.get("id"))
    if "note" not in payload:
        raise BookmarkRefused(400, "Send the note (empty for none).")
    note = clean_note(payload.get("note"))

    def change(conn: sqlite3.Connection) -> Dict[str, Any]:
        current = _one(conn, bookmark_id)
        conn.execute(f"UPDATE {TABLE} SET note = ? WHERE id = ?", (note, bookmark_id))
        return {"bookmark": {**current, "note": note}}

    return _write(db_path, change)


def remove_bookmark(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/replay-bookmarks/remove`` ``{id}``: delete one bookmark.
    The answer carries it, so the page can offer Undo (an add of the same)."""
    if not isinstance(payload, dict):
        raise BookmarkRefused(400, "Body must be a JSON object.")
    bookmark_id = _bookmark_id(payload.get("id"))

    def remove(conn: sqlite3.Connection) -> Dict[str, Any]:
        current = _one(conn, bookmark_id)
        conn.execute(f"DELETE FROM {TABLE} WHERE id = ?", (bookmark_id,))
        return {"removed": current}

    return _write(db_path, remove)


# --- backup merge --------------------------------------------------------------

#: What a row holds, as the merge matches it (event ids differ per database).
_ROW_KEY = (
    "game_id, COALESCE(event_type, ''), COALESCE(event_subtype, ''), COALESCE(text, ''), "
    "COALESCE(visible, 1), COALESCE(turn_number, -1)"
)


def _keyed_rows(schema: str) -> str:
    """The bookmarked games' event rows of ``schema``, each with its key and
    its place among the game's rows of the same key (by id)."""
    return f"""
        SELECT e.id, {_ROW_KEY.replace("game_id", "e.game_id", 1)} ,
               ROW_NUMBER() OVER (PARTITION BY {_ROW_KEY} ORDER BY e.id) AS place
        FROM {schema}.game_events e
        WHERE e.game_id IN (SELECT game_id FROM temp.bookmark_merge)
    """


def merge_bookmarks(conn: sqlite3.Connection, schema: str) -> int:
    """Add the attached database ``schema``'s bookmarks of games this database
    holds, inside the caller's transaction (``backup.merge_snapshot_into``,
    after the games and their events are copied). Each bookmark's row is
    found here by what it holds (``_ROW_KEY`` and its place among the same);
    one not found keeps its turn and note with no row. A bookmark already here
    (the same moment, or with no row the same turn and creation time) is
    skipped, and no game goes past ``MAX_PER_GAME``. Nothing happens unless
    both databases have the table. Returns how many were added."""
    if not table_ready(conn) or not table_ready(conn, schema):
        return 0
    source_state = (
        "b.pending, b.reviewed_at"
        if pending_ready(conn, schema)
        else "0 AS pending, NULL AS reviewed_at"
    )
    target_ready = pending_ready(conn)
    conn.execute("DROP TABLE IF EXISTS temp.bookmark_merge")
    conn.execute(
        f"""
        CREATE TEMP TABLE bookmark_merge AS
        SELECT b.id, b.game_id, b.event_id, b.step, b.turn, b.elapsed_seconds, b.note,
               b.created_at, {source_state}
        FROM {schema}.{TABLE} b
        WHERE b.game_id IN (SELECT id FROM main.games)
        """
    )
    try:
        theirs = _keyed_rows(schema)
        ours = _keyed_rows("main")
        key_match = " AND ".join(f"o.k{i} = t.k{i}" for i in range(6))
        columns = ", ".join(f"k{i}" for i in range(6))
        rows = conn.execute(
            f"""
            WITH theirs(id, {columns}, place) AS ({theirs}),
                 ours(id, {columns}, place) AS ({ours})
            SELECT b.game_id, o.id, b.step, b.turn, b.elapsed_seconds, b.note, b.created_at,
                   b.pending, b.reviewed_at
            FROM temp.bookmark_merge b
            LEFT JOIN theirs t ON t.id = b.event_id AND t.k0 = b.game_id
            LEFT JOIN ours o ON {key_match} AND o.place = t.place
            ORDER BY b.game_id, b.created_at, b.id
            """
        ).fetchall()
        added = 0
        for game_id, event_id, step, turn, elapsed, note, created_at, pending, reviewed_at in rows:
            if event_id is not None:
                same = conn.execute(
                    f"SELECT 1 FROM main.{TABLE} WHERE game_id = ? AND event_id = ? AND step = ?",
                    (game_id, event_id, step),
                ).fetchone()
            else:
                same = conn.execute(
                    f"SELECT 1 FROM main.{TABLE} WHERE game_id = ? AND turn IS ? "
                    "AND created_at = ? AND step = ?",
                    (game_id, turn, created_at, step),
                ).fetchone()
            if same is not None:
                continue
            count = conn.execute(
                f"SELECT COUNT(*) FROM main.{TABLE} WHERE game_id = ?", (game_id,)
            ).fetchone()[0]
            if int(count) >= MAX_PER_GAME:
                continue
            inserted = conn.execute(
                f"INSERT INTO main.{TABLE} (game_id, event_id, step, turn, elapsed_seconds, "
                "note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (game_id, event_id, int(step or 0), turn, elapsed, note, created_at),
            )
            if target_ready and (pending or reviewed_at):
                conn.execute(
                    f"UPDATE main.{TABLE} SET pending = ?, reviewed_at = ? WHERE id = ?",
                    (pending, reviewed_at, inserted.lastrowid),
                )
            added += 1
        return added
    finally:
        conn.execute("DROP TABLE IF EXISTS temp.bookmark_merge")


# --- HTTP ----------------------------------------------------------------------


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, Dict[str, Any]]]:
    """``GET /api/replay-bookmarks?game_id=``: ``{ready, game_id, bookmarks,
    max}``. Read-only, outside the response cache; ``ready`` is false (and the
    list empty) without the table. 400 without an id, 404 for an unknown game."""
    if path != GET_PATH:
        return None
    game_id = (query.get("game_id") or [""])[0]
    if not game_id.strip():
        return 400, {"error": "Missing required query parameter: game_id"}
    if len(game_id) > MAX_ID_LENGTH:
        return 400, {"error": "game_id is too long."}
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        return 404, {"error": f"Dashboard database not found: {db_path}"}
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    conn = sqlite3.connect(db_uri, uri=True)
    try:
        conn.execute("PRAGMA query_only = ON")
        if not _saved(conn, game_id) and not _is_live(conn, game_id):
            return 404, {"error": f"No recorded game for id: {game_id}"}
        ready = table_ready(conn)
        return 200, {
            "ready": ready,
            "game_id": game_id,
            "bookmarks": bookmarks_for_game(conn, game_id) if ready else [],
            "max": MAX_PER_GAME,
        }
    finally:
        conn.close()


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    """A bookmark write as (status, body); None for another path."""
    handlers = {
        ADD_PATH: add_bookmark,
        NOTE_PATH: set_note,
        REMOVE_PATH: remove_bookmark,
        LIVE_PATH: add_live,
        REVIEW_PATH: mark_reviewed,
    }
    handler = handlers.get(path)
    if handler is None:
        return None
    try:
        return 200, handler(db_path, payload)
    except BookmarkRefused as exc:
        return exc.status, {"error": exc.message}
