"""Recover partial writes left by a tracker that stopped during play.

Only the tracker startup and the explicit audit repair write. A game without
a result owns no match or participant rows. Never expand it to its Bo3 match.
"""

from __future__ import annotations

import os
import re
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Set

from . import game_delete, game_derived, live_api
from .analytics import AnalyticsStore

VERSION = 1
CODE = "INTERRUPTED_GAME"
# These tables have monotonically increasing ids. Bookmarks can reuse ids.
STREAMS = ("game_events", "game_turns", "raw_game_payloads", "console_logs")
BACKUPS_KEPT = 2


@dataclass(frozen=True)
class InterruptedGame:
    session: str
    game_id: Optional[str]
    start: Optional[str]
    events: int
    turn: Optional[int]

    @property
    def key(self) -> str:
        return self.game_id or f"{self.session}:opening:{self.start}"


def protected_session(conn: sqlite3.Connection) -> Optional[str]:
    # Protect the whole session even while the live row is idle: the result
    # prints before the core game transaction and can briefly look orphaned.
    status = live_api._live_status(conn)
    if status and live_api._tracker_state(status, datetime.now()) != "offline":
        session = status.get("session_id")
        if not session and status.get("game_id"):
            session = _session_for(conn, status["game_id"])
        return session
    return None


def _candidate_ids(conn, tables, after):
    ids = set()
    for table in ("game_events", "game_turns", "raw_game_payloads", "replay_bookmarks"):
        if table not in tables:
            continue
        # Collapse the event stream before looking up games. On subsequent
        # launches only read rows written since the previous startup.
        limit = "NOT INDEXED WHERE id > ? AND" if after.get(table) else "WHERE"
        rows = conn.execute(
            f"""SELECT game_id FROM (
                    SELECT DISTINCT game_id FROM {table} {limit} game_id IS NOT NULL
                ) AS history
                WHERE game_id <> '' AND NOT EXISTS
                    (SELECT 1 FROM games WHERE id = history.game_id)""",
            (after[table],) if after.get(table) else (),
        )
        ids.update(row[0] for row in rows)
    return ids


def _session_for(conn, game_id):
    # A silent event has an empty session id. Check the printed rows against
    # the id prefix, but allow older games with an explicit session alone.
    sessions = {
        row[0]
        for row in conn.execute(
            "SELECT DISTINCT session_id FROM game_events WHERE game_id = ?", (game_id,)
        )
        if row[0]
    }
    if ":match:" in game_id:
        sessions.add(game_id.partition(":match:")[0])
    return sessions.pop() if len(sessions) == 1 else None


def find(
    conn: sqlite3.Connection,
    *,
    current: Optional[str] = None,
    after: Optional[Dict[str, int]] = None,
) -> List[InterruptedGame]:
    """Read-only, with the same exclusions for Database Health and startup."""
    after = after or {}
    tables = game_delete._tables(conn)
    protected = {None, "", current, protected_session(conn)}
    by_session: Dict[str, Set[str]] = {}
    for game_id in _candidate_ids(conn, tables, after):
        session = _session_for(conn, game_id)
        if session not in protected:
            by_session.setdefault(session, set()).add(game_id)

    # A crash at the mulligan prompt can precede even the first event.
    for (session,) in conn.execute(
        """SELECT DISTINCT c.session_id FROM console_logs c NOT INDEXED
           WHERE c.id > ? AND c.match_started_at IS NOT NULL AND c.text LIKE '%GAME STARTED%'
             AND NOT EXISTS (SELECT 1 FROM games g WHERE g.session_id=c.session_id
                             AND g.started_at=c.match_started_at)""",
        (after.get("console_logs", 0),),
    ):
        if session not in protected:
            by_session.setdefault(session, set())

    found = []
    has_type = "event_subtype" in game_delete._columns(conn, "game_events")
    for session, ids in by_session.items():
        row = conn.execute(
            "SELECT games_played FROM tracker_sessions WHERE id = ?", (session,)
        ).fetchone()
        if not row:
            continue
        saved = conn.execute(
            "SELECT started_at, ended_at FROM games WHERE session_id = ?", (session,)
        ).fetchall()
        # The session already counted a result that hasn't been saved. Even
        # after console retention expires, preserve evidence of completion.
        if row[0] > len(saved):
            continue
        starts = {start for start, _ in saved}
        groups = conn.execute(
            """SELECT match_started_at, MAX(created_at),
                      MAX(text LIKE '%GAME STARTED%'), MAX(TRIM(text) LIKE 'GAME ENDED%')
               FROM console_logs WHERE session_id = ? AND match_started_at IS NOT NULL
               GROUP BY match_started_at ORDER BY match_started_at""",
            (session,),
        ).fetchall()
        has_deletions = (
            "deleted_games" in tables
            and conn.execute(
                "SELECT 1 FROM deleted_games WHERE session_id = ? LIMIT 1", (session,)
            ).fetchone()
        )
        # A final opening can precede the first printed event. A silent
        # replay fact can also arrive after the very last console line.
        opening = None
        if len(ids) <= 1 and groups and not has_deletions:
            start, _, banner, ended = groups[-1]
            if (
                banner
                and not ended
                and start not in starts
                and all(end and end < start for _, end in saved)
            ):
                opening = start
                if not ids:
                    found.append(InterruptedGame(session, None, opening, 0, None))
        for game_id in sorted(ids):
            if (
                "deleted_games" in tables
                and conn.execute(
                    "SELECT 1 FROM deleted_games WHERE game_id = ?", (game_id,)
                ).fetchone()
            ):
                continue
            end = "event_subtype = 'game_end' OR" if has_type else ""
            count, first, last, turn, finished = conn.execute(
                f"""SELECT COUNT(*), MIN(event_time), MAX(event_time), MAX(turn_number),
                           MAX({end} event_type = 'game_end' OR TRIM(text) LIKE 'GAME ENDED%')
                    FROM game_events WHERE game_id = ?""",
                (game_id,),
            ).fetchone()
            if finished:
                continue
            # Leave overlapping rows to timestamp reassignment. A console
            # end marker belongs to completed-game recovery even when the
            # stream contains no silent game_end.
            if first and any(a and b and first <= b and last >= a for a, b in saved):
                continue
            matching = [
                (start, ended)
                for start, stop, _, ended in groups
                if first and start <= last and stop >= first
            ]
            if len(matching) > 1 or any(ended or start in starts for start, ended in matching):
                continue
            if not matching and any(ended and start not in starts for start, _, _, ended in groups):
                # Without a timestamp link, a result may belong to these rows.
                continue
            start = matching[0][0] if matching else None
            if not start and opening and (not first or first >= opening):
                start = opening
            found.append(InterruptedGame(session, game_id, start, count, turn))
    return found


def remove(conn: sqlite3.Connection, games: List[InterruptedGame]) -> int:
    """Called only on findings checked inside the caller's write transaction."""
    if not games:
        return 0
    tables = game_delete._tables(conn)
    ids = {game.game_id for game in games if game.game_id}
    for game_id in ids:
        for table in ("game_events", "game_turns", "replay_bookmarks", "raw_game_payloads"):
            if table in tables:
                conn.execute(f"DELETE FROM {table} WHERE game_id = ?", (game_id,))
        conn.execute("UPDATE rank_snapshots SET game_id = NULL WHERE game_id = ?", (game_id,))
    if "live_status" in tables and ids:
        game_delete._clear_frozen_game(conn, ids)
        conn.executemany("DELETE FROM live_status WHERE game_id = ?", [(gid,) for gid in ids])
    for game in games:
        if game.start:
            conn.execute(
                "DELETE FROM console_logs WHERE session_id = ? AND match_started_at = ?",
                (game.session, game.start),
            )
    for session in {game.session for game in games}:
        conn.execute(
            """UPDATE tracker_sessions SET runtime_seconds = (
                   SELECT COALESCE(SUM(duration_seconds), 0) FROM games WHERE session_id = ?
               ) WHERE id = ? AND NOT EXISTS (
                   SELECT 1 FROM games WHERE session_id = ? AND duration_seconds IS NULL
               )""",
            (session, session, session),
        )
    return len(games)


def online_backup(path: Path, tag: str) -> Path:
    """Include committed WAL frames and every diagnostic row, even live status."""
    stamp = datetime.now().strftime("%Y%m%d%H%M%S%f")
    dest = path.with_name(f"{path.name}.backup.{stamp}.{tag}")
    os.close(os.open(dest, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as src:
            with closing(sqlite3.connect(dest)) as copy:
                src.backup(copy)
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    return dest


def _prune_backups(path: Path, latest: Path) -> None:
    """Rotate only this database's automatic copies, after a successful commit."""
    pattern = re.compile(re.escape(path.name) + r"\.backup\.[0-9]{20}\.interrupted")
    try:
        older = sorted(p for p in path.parent.iterdir() if p < latest and pattern.fullmatch(p.name))
        for stale in older[: max(0, len(older) + 1 - BACKUPS_KEPT)]:
            stale.unlink(missing_ok=True)
    except OSError:
        pass  # A busy backup can wait for the next recovery.


def recover(conn: sqlite3.Connection, current: str) -> int:
    """Tracker startup only. Never run from dashboard or library connections."""
    with game_derived.WRITE_LOCK, conn:
        conn.execute("BEGIN IMMEDIATE")
        if (
            protected_session(conn) not in (None, current)
            or conn.execute(
                "SELECT 1 FROM live_status WHERE session_id = ? AND in_game = 1", (current,)
            ).fetchone()
        ):
            # Never advance past a game that can still be written.
            return 0
        after = {
            table: int(
                AnalyticsStore.maintenance_watermark(conn, "interrupted_" + table, VERSION) or 0
            )
            for table in STREAMS
        }
        games = find(conn, current=current, after=after)
        if games:
            path = Path(conn.execute("PRAGMA database_list").fetchone()[2])
            backup = online_backup(path, "interrupted")
            remove(conn, games)
        for table in STREAMS:
            newest = conn.execute(f"SELECT MAX(id) FROM {table}").fetchone()[0] or 0
            AnalyticsStore.set_maintenance_watermark(conn, "interrupted_" + table, VERSION, newest)
    if games:
        _prune_backups(path, backup)
    return len(games)
