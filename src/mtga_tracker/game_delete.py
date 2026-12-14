"""Deleting games and decks the player chooses (All Games, All Decks).

One rule for what a game is: its ``games`` row and every row that hangs off it.
``delete_games`` removes them all inside the caller's transaction:

- every table with a ``game_id`` column (``GAME_TABLES``: cards, draws, turns,
  events printed and silent, scry rows, the submitted deck, notes and tags,
  stored derived values, review reasons and flags, replay bookmarks, saved AI
  Coach answers about the game, the raw payload archive);
- the tables keyed by one of the game's participants (``PARTICIPANT_TABLES``);
- the match's rows that belong to no game (``MATCH_TABLES``, ``game_id`` NULL);
- the participants, the games, and every match left without a game;
- rows that only point at a game keep their data and lose the pointer
  (``UNLINKED_TABLES``: a rank snapshot is the rank as it was, whatever game
  came before it).

Then ``matches.games_played`` of a match that keeps games is counted again,
and so are the totals of every tracker session that lost a game. A session row
is kept (a running tracker owns it; see ``_upsert_session_row``) unless the
caller asks for emptied sessions to go, as the untracked-mode purge migrations
always did. ``tests/test_game_delete.py`` reads the schema and fails when a
table with a game, participant or match column is in none of the lists.

**Deleted games stay deleted.** The player's deletes write one tombstone a
game into ``deleted_games`` (migration 49 and the schema baseline): a backup
merge skips those games (and adds the backup's tombstones of games this
database does not have), ``db_audit`` never rebuilds them from the console log,
and a running tracker takes them out of its session totals when it writes
them. Restoring a backup made before the delete (the ``pre-delete`` backup the
route takes first) brings them back: a restore replaces the database.

**Whole matches.** Arena plays a Best-of-3 as one match, so one game of it is
never deleted alone: ``expand_to_matches`` turns any game into every game of
its match (a Bo1 match has one game; a game without a match is itself).

**Never while it is being played.** ``live_refusal`` answers why a delete must
wait: the game on screen, a Best-of-3 still between games (``match_results``'
"may still be on" rule), a deck being played, or a game that ended moments ago
(the tracker writes a rank change, deck names and stored values in the seconds
after a game).

Routes (``dashboard.py``; local-origin JSON only, at most ``MAX_BODY_BYTES``):

- ``POST /api/games/delete/preview`` ``{game_ids}``: what will go, read-only.
- ``POST /api/games/delete`` ``{game_ids, confirm: true}``.
- ``POST /api/decks/delete/preview`` ``{deck_names}``.
- ``POST /api/decks/delete`` ``{deck_names, confirm: true}``: every game played
  with the decks (whole matches), the decks' sideboard plans and the saved AI
  Coach answers about the decks. Never Deck Manager's library or Arena.

A delete takes a ``pre-delete`` backup (``backup.pre_delete_backup``) before it
writes, holds ``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE`` (503 when
busy), answers 404 for an unknown game or deck, 409 while it must wait or on a
database the tracker has not opened since this build (no tombstone table).
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from . import match_results
from .format_normalizer import format_label, normalize_match_format
from .game_derived import WRITE_LOCK

TOMBSTONE_TABLE = "deleted_games"

SCHEMA_STATEMENTS = (
    f"""
    CREATE TABLE IF NOT EXISTS {TOMBSTONE_TABLE} (
        game_id TEXT PRIMARY KEY,
        match_id TEXT,
        session_id TEXT,
        outcome TEXT,
        deleted_at TEXT NOT NULL
    )
    """,
    f"CREATE INDEX IF NOT EXISTS idx_deleted_games_session ON {TOMBSTONE_TABLE}(session_id)",
)

#: Tables whose rows of a game go with it (``game_id``), children first.
GAME_TABLES = (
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
    "game_derived",
    "game_reasons",
    "game_review_state",
    "replay_bookmarks",
    "ai_reviews",
    "raw_game_payloads",
)
#: Tables keyed only by one of the game's participants.
PARTICIPANT_TABLES = ("participant_commanders",)
#: Tables holding a match's rows that belong to no game (``game_id`` NULL).
MATCH_TABLES = ("game_events", "raw_game_payloads")
#: Tables whose rows only point at a game or match: kept, the pointer cleared.
UNLINKED_TABLES = ("rank_snapshots",)
#: The game itself and what it belongs to, deleted last.
CORE_TABLES = ("participants", "games", "matches")
#: Tables with a game, participant or match column that are not a game's rows:
#: the live row (the tracker rewrites it; its frozen game is cleared below) and
#: the tombstones themselves.
NOT_GAME_ROWS = ("live_status", TOMBSTONE_TABLE)

#: The most games one request may name, and the largest body.
MAX_GAMES = 5000
MAX_DECKS = 500
MAX_BODY_BYTES = 1024 * 1024
#: A game that ended this recently may still be written to by the tracker.
JUST_ENDED_SECONDS = 120
WRITE_WAIT_SECONDS = 5.0
#: Pre-delete backups kept in ``<data>/backups``.
BACKUPS_KEPT = 3

GAMES_PREVIEW_PATH = "/api/games/delete/preview"
GAMES_DELETE_PATH = "/api/games/delete"
DECKS_PREVIEW_PATH = "/api/decks/delete/preview"
DECKS_DELETE_PATH = "/api/decks/delete"
POST_PATHS = (GAMES_PREVIEW_PATH, GAMES_DELETE_PATH, DECKS_PREVIEW_PATH, DECKS_DELETE_PATH)
PREVIEW_PATHS = (GAMES_PREVIEW_PATH, DECKS_PREVIEW_PATH)

NOT_READY = (
    "This database is older than the tracker: open the tracker once so it can "
    "update the database, then delete again."
)
#: How the dashboard writes a game with no deck name (``_PLAYER_DECK_SQL``).
UNKNOWN_DECK = "(unknown)"


class DeleteRefused(Exception):
    """A delete or preview that cannot go ahead: ``status`` and a message."""

    def __init__(self, status: int, message: str, **extra: Any) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.extra = extra


def create_tables(conn: sqlite3.Connection) -> None:
    """Migration 49 and the schema baseline (each statement is idempotent)."""
    for statement in SCHEMA_STATEMENTS:
        conn.execute(statement)


def table_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when the tombstone table exists."""
    try:
        return (
            conn.execute(
                f"SELECT 1 FROM {schema}.sqlite_master WHERE type = 'table' AND name = ?",
                (TOMBSTONE_TABLE,),
            ).fetchone()
            is not None
        )
    except sqlite3.Error:
        return False


def _tables(conn: sqlite3.Connection) -> Set[str]:
    return {
        str(row[0]) for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }


def _columns(conn: sqlite3.Connection, table: str) -> Set[str]:
    return {str(row[1]) for row in conn.execute(f"PRAGMA table_info({table})")}


def _in_chunks(values: Iterable[Any]) -> Iterable[Tuple[str, List[Any]]]:
    from . import dashboard

    return dashboard._in_chunks(values)


def _now_text(now: Optional[datetime]) -> str:
    return (now or datetime.now()).isoformat(timespec="seconds")


# --- which games -----------------------------------------------------------------


def expand_to_matches(conn: sqlite3.Connection, game_ids: Iterable[Any]) -> List[str]:
    """Every game of the matches the given games belong to, plus the games
    with no match, sorted. Ids that are no game are left out."""
    asked = sorted({str(game_id) for game_id in game_ids if game_id})
    found: Set[str] = set()
    match_ids: Set[str] = set()
    for marks, chunk in _in_chunks(asked):
        for game_id, match_id in conn.execute(
            f"SELECT id, match_id FROM games WHERE id IN ({marks})", chunk
        ):
            found.add(str(game_id))
            if match_id:
                match_ids.add(str(match_id))
    for marks, chunk in _in_chunks(sorted(match_ids)):
        found.update(
            str(row[0])
            for row in conn.execute(f"SELECT id FROM games WHERE match_id IN ({marks})", chunk)
        )
    return sorted(found)


def unknown_games(conn: sqlite3.Connection, game_ids: Iterable[Any]) -> List[str]:
    """The asked ids that are no game here."""
    asked = sorted({str(game_id) for game_id in game_ids if game_id})
    known: Set[str] = set()
    for marks, chunk in _in_chunks(asked):
        known.update(
            str(row[0])
            for row in conn.execute(f"SELECT id FROM games WHERE id IN ({marks})", chunk)
        )
    return [game_id for game_id in asked if game_id not in known]


def _deck_clause(names: Sequence[str]) -> Tuple[str, List[str]]:
    """``participants p`` rows of the player's decks named ``names`` (the
    dashboard's "(unknown)" is a game with no deck name)."""
    parts: List[str] = []
    params: List[str] = [name for name in names if name != UNKNOWN_DECK]
    if params:
        parts.append(f"p.deck_name IN ({','.join('?' * len(params))})")
    if UNKNOWN_DECK in names:
        parts.append("(p.deck_name IS NULL OR p.deck_name = ?)")
        params.append(UNKNOWN_DECK)
    return "(" + " OR ".join(parts) + ")", params


def deck_games(conn: sqlite3.Connection, names: Sequence[str]) -> Dict[str, List[str]]:
    """The game ids played with each deck (the player's participant row's
    ``deck_name``), by deck name as asked."""
    found: Dict[str, List[str]] = {name: [] for name in names}
    for _marks, chunk in _in_chunks(list(names)):
        clause, params = _deck_clause(chunk)
        for game_id, deck_name in conn.execute(
            f"""
            SELECT p.game_id, COALESCE(p.deck_name, '{UNKNOWN_DECK}')
            FROM participants p
            WHERE p.role = 'player' AND {clause}
            """,
            params,
        ):
            if deck_name in found:
                found[deck_name].append(str(game_id))
    return found


# --- the delete --------------------------------------------------------------------


def _fill_temp(conn: sqlite3.Connection, name: str, values: Iterable[Any]) -> None:
    conn.execute(f"CREATE TEMP TABLE IF NOT EXISTS {name} (id TEXT PRIMARY KEY)")
    conn.execute(f"DELETE FROM temp.{name}")
    conn.executemany(
        f"INSERT OR IGNORE INTO temp.{name} (id) VALUES (?)", ((str(value),) for value in values)
    )


def _clear_frozen_game(conn: sqlite3.Connection, game_ids: Set[str]) -> None:
    """Drop the live row's frozen previous game when it is one of the deleted
    games (a running tracker writes its own copy back; a stopped one does not)."""
    if "last_game_json" not in _columns(conn, "live_status"):
        return
    row = conn.execute("SELECT last_game_json FROM live_status WHERE id = 1").fetchone()
    if not row or not row[0]:
        return
    try:
        frozen = json.loads(row[0])
    except (TypeError, ValueError):
        return
    if isinstance(frozen, dict) and str(frozen.get("game_id") or "") in game_ids:
        conn.execute("UPDATE live_status SET last_game_json = NULL WHERE id = 1")


def delete_games(
    conn: sqlite3.Connection,
    game_ids: Iterable[Any],
    *,
    tombstone: bool = True,
    drop_empty_sessions: bool = False,
    now: Optional[datetime] = None,
) -> Dict[str, int]:
    """Delete exactly these games and every row that hangs off them, inside the
    caller's transaction (never commits). Matches left without a game go too;
    a match that keeps games has its ``games_played`` counted again. Every
    session that lost a game has its totals counted again from ``games``
    (``drop_empty_sessions`` deletes a session left with none). ``tombstone``
    writes one ``deleted_games`` row a game so it never comes back (the
    player's deletes; the purge migrations need none). Tables an older
    database lacks are skipped. Returns the counts removed."""
    ids = sorted({str(game_id) for game_id in game_ids if game_id})
    counts = {"games": 0, "matches": 0, "sessions": 0}
    if not ids:
        return counts
    tables = _tables(conn)
    _fill_temp(conn, "gd_games", ids)
    conn.execute("CREATE TEMP TABLE IF NOT EXISTS gd_participants (id TEXT PRIMARY KEY)")
    conn.execute("DELETE FROM temp.gd_participants")
    conn.execute(
        "INSERT OR IGNORE INTO temp.gd_participants (id) SELECT id FROM participants "
        "WHERE game_id IN (SELECT id FROM temp.gd_games)"
    )
    match_ids = [
        str(row[0])
        for row in conn.execute(
            "SELECT DISTINCT match_id FROM games "
            "WHERE id IN (SELECT id FROM temp.gd_games) AND match_id IS NOT NULL"
        )
    ]
    sessions = [
        str(row[0])
        for row in conn.execute(
            "SELECT DISTINCT session_id FROM games "
            "WHERE id IN (SELECT id FROM temp.gd_games) AND session_id IS NOT NULL"
        )
    ]
    if tombstone and TOMBSTONE_TABLE in tables:
        conn.execute(
            f"""
            INSERT OR REPLACE INTO {TOMBSTONE_TABLE}
                (game_id, match_id, session_id, outcome, deleted_at)
            SELECT id, match_id, session_id, outcome, ?
            FROM games WHERE id IN (SELECT id FROM temp.gd_games)
            """,
            (_now_text(now),),
        )
    for table in PARTICIPANT_TABLES:
        if table in tables:
            conn.execute(
                f"DELETE FROM {table} WHERE participant_id IN (SELECT id FROM temp.gd_participants)"
            )
    for table in GAME_TABLES:
        if table in tables and "game_id" in _columns(conn, table):
            conn.execute(f"DELETE FROM {table} WHERE game_id IN (SELECT id FROM temp.gd_games)")
    for table in UNLINKED_TABLES:
        if table in tables and "game_id" in _columns(conn, table):
            conn.execute(
                f"UPDATE {table} SET game_id = NULL WHERE game_id IN (SELECT id FROM temp.gd_games)"
            )
    conn.execute("DELETE FROM participants WHERE game_id IN (SELECT id FROM temp.gd_games)")
    counts["games"] = conn.execute(
        "DELETE FROM games WHERE id IN (SELECT id FROM temp.gd_games)"
    ).rowcount
    emptied = [
        match_id
        for match_id in match_ids
        if conn.execute("SELECT 1 FROM games WHERE match_id = ? LIMIT 1", (match_id,)).fetchone()
        is None
    ]
    kept = sorted(set(match_ids) - set(emptied))
    _fill_temp(conn, "gd_matches", emptied)
    for table in MATCH_TABLES:
        if table in tables and {"game_id", "match_id"} <= _columns(conn, table):
            conn.execute(
                f"DELETE FROM {table} WHERE game_id IS NULL "
                "AND match_id IN (SELECT id FROM temp.gd_matches)"
            )
    for table in UNLINKED_TABLES:
        if table in tables and "match_id" in _columns(conn, table):
            conn.execute(
                f"UPDATE {table} SET match_id = NULL "
                "WHERE match_id IN (SELECT id FROM temp.gd_matches)"
            )
    counts["matches"] = conn.execute(
        "DELETE FROM matches WHERE id IN (SELECT id FROM temp.gd_matches)"
    ).rowcount
    for match_id in kept:
        conn.execute(
            "UPDATE matches SET games_played = (SELECT COUNT(*) FROM games WHERE match_id = ?) "
            "WHERE id = ?",
            (match_id, match_id),
        )
    if "live_status" in tables:
        _clear_frozen_game(conn, set(ids))
    for session_id in sessions:
        totals = conn.execute(
            """
            SELECT COUNT(*),
                   SUM(outcome = 'win'),
                   SUM(outcome = 'loss'),
                   SUM(outcome = 'draw'),
                   SUM(COALESCE(outcome, 'unknown') NOT IN ('win', 'loss', 'draw'))
            FROM games WHERE session_id = ?
            """,
            (session_id,),
        ).fetchone()
        if drop_empty_sessions and not totals[0]:
            conn.execute("DELETE FROM tracker_sessions WHERE id = ?", (session_id,))
            continue
        conn.execute(
            "UPDATE tracker_sessions SET games_played = ?, wins = ?, losses = ?, draws = ?, "
            "unknown_results = ? WHERE id = ?",
            (*(int(value or 0) for value in totals), session_id),
        )
    counts["sessions"] = len(sessions)
    for temp in ("gd_games", "gd_participants", "gd_matches"):
        conn.execute(f"DROP TABLE IF EXISTS temp.{temp}")
    return counts


def session_deleted_totals(conn: sqlite3.Connection, session_id: str) -> Tuple[int, ...]:
    """``(games, wins, losses, draws, unknown)`` of the session's deleted games:
    what a running tracker takes out of its in-memory totals when it writes
    its session row. Zeros without the table."""
    try:
        row = conn.execute(
            f"""
            SELECT COUNT(*),
                   SUM(outcome = 'win'),
                   SUM(outcome = 'loss'),
                   SUM(outcome = 'draw'),
                   SUM(COALESCE(outcome, 'unknown') NOT IN ('win', 'loss', 'draw'))
            FROM {TOMBSTONE_TABLE} WHERE session_id = ?
            """,
            (session_id,),
        ).fetchone()
    except sqlite3.Error:
        return (0, 0, 0, 0, 0)
    if row is None:
        return (0, 0, 0, 0, 0)
    return tuple(int(value or 0) for value in row)


# --- is it being played ------------------------------------------------------------


def _parse_time(value: Any) -> Optional[datetime]:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone().replace(tzinfo=None)
    return parsed


def _live_row(conn: sqlite3.Connection) -> Optional[Dict[str, Any]]:
    if "live_status" not in _tables(conn):
        return None
    cursor = conn.execute("SELECT * FROM live_status WHERE id = 1")
    row = cursor.fetchone()
    if row is None:
        return None
    return dict(zip([column[0] for column in cursor.description], row))


def live_refusal(
    conn: sqlite3.Connection,
    game_ids: Sequence[str],
    *,
    deck_names: Sequence[str] = (),
    now: Optional[datetime] = None,
) -> Optional[str]:
    """Why these games (whole matches already) cannot be deleted right now, or
    None. Only a running tracker (a live row younger than the dashboard's
    offline cut-off) can still write to them: a stopped tracker's next session
    gives its games new ids."""
    from .live_api import OFFLINE_AFTER_SECONDS

    now = now or datetime.now()
    status = _live_row(conn)
    if status is None:
        return None
    updated = _parse_time(status.get("updated_at"))
    if updated is None or now - updated > timedelta(seconds=OFFLINE_AFTER_SECONDS):
        return None
    ids = set(game_ids)
    match_ids: Set[str] = set()
    newest_end: Optional[datetime] = None
    rows: List[Tuple[Any, ...]] = []
    for marks, chunk in _in_chunks(sorted(ids)):
        rows.extend(
            conn.execute(
                f"SELECT id, match_id, COALESCE(ended_at, started_at) FROM games "
                f"WHERE id IN ({marks})",
                chunk,
            ).fetchall()
        )
    for _game_id, match_id, ended in rows:
        if match_id:
            match_ids.add(str(match_id))
        ended_at = _parse_time(ended)
        if ended_at is not None and (newest_end is None or ended_at > newest_end):
            newest_end = ended_at
    if status.get("in_game"):
        if (
            str(status.get("game_id") or "") in ids
            or str(status.get("match_id") or "") in match_ids
        ):
            return "This game is being played right now. Delete it after the match ends."
        if deck_names and str(status.get("deck_name") or "") in set(deck_names):
            return (
                f"You are playing {status.get('deck_name')} right now. "
                "Delete it after the match ends."
            )
    if newest_end is not None and timedelta(0) <= now - newest_end < timedelta(
        seconds=JUST_ENDED_SECONDS
    ):
        return (
            "This game just ended and the tracker is still saving it. Try again in a minute or two."
        )
    unfinished = _unfinished_match(conn, match_ids, now)
    if unfinished:
        return "This Best-of-3 match is still being played. Delete it after the match ends."
    return None


def _unfinished_match(conn: sqlite3.Connection, match_ids: Set[str], now: datetime) -> bool:
    """True when one of the matches is a Best-of-3 that may still be on, by
    ``match_results``' rule: no stored result, no side with two game wins, no
    game of another match after its last one, and its last game under
    ``SETTLE_AFTER`` ago."""
    if not match_ids:
        return False
    has_result = match_results.columns_ready(conn)
    stored = "m.match_result" if has_result else "NULL"
    newest = _parse_time(
        conn.execute("SELECT MAX(COALESCE(started_at, ended_at)) FROM games").fetchone()[0]
    )
    for marks, chunk in _in_chunks(sorted(match_ids)):
        for raw_format, best_of, result, wins, losses, last_end in conn.execute(
            f"""
            SELECT m.format, COALESCE(m.best_of, 1), {stored},
                   SUM(g.outcome = 'win'), SUM(g.outcome = 'loss'),
                   MAX(COALESCE(g.ended_at, g.started_at))
            FROM matches m JOIN games g ON g.match_id = m.id
            WHERE m.id IN ({marks})
            GROUP BY m.id
            """,
            chunk,
        ):
            if normalize_match_format(raw_format, default_best_of=int(best_of)).best_of != 3:
                continue
            if match_results.match_outcome(result, int(wins or 0), int(losses or 0)):
                continue
            ended = _parse_time(last_end)
            if ended is None:
                return True
            if newest is not None and newest > ended:
                continue
            if now - ended < match_results.SETTLE_AFTER:
                return True
    return False


# --- what will go ------------------------------------------------------------------


def _game_rows(conn: sqlite3.Connection, game_ids: Sequence[str]) -> List[Dict[str, Any]]:
    """One row a game, newest first: date, deck, opponent deck, result, match."""
    from . import deck_names_games

    has_columns, has_renames = deck_names_games.name_sql_flags(conn)
    shown = deck_names_games.shown_name_sql("po", has_columns, has_renames)
    rows: List[Dict[str, Any]] = []
    for marks, chunk in _in_chunks(list(game_ids)):
        cursor = conn.execute(
            f"""
            SELECT g.id, g.match_id, g.game_number, COALESCE(g.started_at, g.ended_at),
                   g.outcome, m.format, COALESCE(m.best_of, 1),
                   COALESCE(p.deck_name, '{UNKNOWN_DECK}'),
                   (SELECT {shown} FROM participants po
                    WHERE po.game_id = g.id AND po.role = 'opponent' LIMIT 1)
            FROM games g
            LEFT JOIN matches m ON m.id = g.match_id
            LEFT JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            WHERE g.id IN ({marks})
            """,
            chunk,
        )
        for (
            game_id,
            match_id,
            game_number,
            started,
            outcome,
            raw_format,
            best_of,
            deck,
            opponent_deck,
        ) in cursor:
            normalized = normalize_match_format(raw_format, default_best_of=int(best_of))
            rows.append(
                {
                    "game_id": str(game_id),
                    "match_id": match_id,
                    "game_number": game_number,
                    "started_at": started,
                    "outcome": outcome,
                    "format_label": format_label(raw_format, default_best_of=int(best_of)),
                    "best_of": normalized.best_of,
                    "deck_name": deck,
                    "opponent_deck": opponent_deck,
                }
            )
    rows.sort(key=lambda row: (str(row["started_at"] or ""), row["game_id"]), reverse=True)
    return rows


def _count_in(conn: sqlite3.Connection, sql: str, game_ids: Sequence[str]) -> int:
    total = 0
    for marks, chunk in _in_chunks(list(game_ids)):
        total += int(conn.execute(sql.format(marks=marks), chunk).fetchone()[0] or 0)
    return total


def _attached_counts(conn: sqlite3.Connection, game_ids: Sequence[str]) -> Dict[str, int]:
    """What goes with the games that the player wrote or asked for."""
    tables = _tables(conn)
    counts = {"notes": 0, "reasons": 0, "bookmarks": 0, "ai_answers": 0}
    if "game_annotations" in tables:
        from .review_store import live_tags_sql

        counts["notes"] = _count_in(
            conn,
            "SELECT COUNT(*) FROM game_annotations WHERE game_id IN ({marks}) "
            "AND (TRIM(COALESCE(note, '')) != '' "
            f"OR TRIM(COALESCE({live_tags_sql(conn, '')}, '')) != '')",
            game_ids,
        )
    if "game_reasons" in tables:
        counts["reasons"] = _count_in(
            conn,
            "SELECT COUNT(DISTINCT game_id) FROM game_reasons WHERE game_id IN ({marks})",
            game_ids,
        )
    if "replay_bookmarks" in tables:
        counts["bookmarks"] = _count_in(
            conn, "SELECT COUNT(*) FROM replay_bookmarks WHERE game_id IN ({marks})", game_ids
        )
    if "ai_reviews" in tables:
        counts["ai_answers"] = _count_in(
            conn, "SELECT COUNT(*) FROM ai_reviews WHERE game_id IN ({marks})", game_ids
        )
    return counts


def preview_games(
    conn: sqlite3.Connection, game_ids: Sequence[str], *, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """What deleting these games removes: the games of their whole matches
    (``selected`` marks the ones asked for), the counts, and ``blocked`` when
    it must wait."""
    missing = unknown_games(conn, game_ids)
    if missing:
        raise DeleteRefused(404, "Some of these games are no longer recorded.", missing=missing)
    asked = {str(game_id) for game_id in game_ids}
    doomed = expand_to_matches(conn, asked)
    rows = _game_rows(conn, doomed)
    for row in rows:
        row["selected"] = row["game_id"] in asked
    return _summary(conn, rows, doomed, now=now, asked=len(asked))


def _summary(
    conn: sqlite3.Connection,
    rows: List[Dict[str, Any]],
    doomed: Sequence[str],
    *,
    now: Optional[datetime],
    asked: int,
    deck_names: Sequence[str] = (),
) -> Dict[str, Any]:
    matches = {row["match_id"] or f"game:{row['game_id']}" for row in rows}
    bo3 = {row["match_id"] for row in rows if row["match_id"] and row["best_of"] == 3}
    return {
        "ready": table_ready(conn),
        "games": rows,
        "game_count": len(rows),
        "asked": asked,
        "added": max(0, len(rows) - asked) if not deck_names else 0,
        "matches": len(matches),
        "bo3_matches": len(bo3),
        **_attached_counts(conn, doomed),
        "blocked": live_refusal(conn, doomed, deck_names=deck_names, now=now),
    }


def _deck_extras(conn: sqlite3.Connection, names: Sequence[str]) -> Dict[str, Dict[str, int]]:
    """Each deck's sideboard plans and saved AI Coach answers about the deck."""
    tables = _tables(conn)
    extras = {name: {"sideboard_plans": 0, "deck_ai_answers": 0} for name in names}
    for _marks, chunk in _in_chunks(list(names)):
        marks = ",".join("?" * len(chunk))
        if "sideboard_plans" in tables:
            for own_deck, count in conn.execute(
                f"SELECT own_deck, COUNT(*) FROM sideboard_plans WHERE own_deck IN ({marks}) "
                "GROUP BY own_deck",
                chunk,
            ):
                if own_deck in extras:
                    extras[own_deck]["sideboard_plans"] = int(count)
        if "ai_reviews" in tables:
            for own_deck, count in conn.execute(
                f"SELECT own_deck, COUNT(*) FROM ai_reviews WHERE own_deck IN ({marks}) "
                "AND game_id IS NULL GROUP BY own_deck",
                chunk,
            ):
                if own_deck in extras:
                    extras[own_deck]["deck_ai_answers"] = int(count)
    return extras


def _clean_names(names: Any) -> List[str]:
    if not isinstance(names, list) or not names:
        raise DeleteRefused(400, "Name at least one deck.")
    cleaned: List[str] = []
    for name in names:
        if not isinstance(name, str) or not name or len(name) > 500:
            raise DeleteRefused(400, "Each deck name must be text of 1 to 500 characters.")
        if name not in cleaned:
            cleaned.append(name)
    if len(cleaned) > MAX_DECKS:
        raise DeleteRefused(400, f"At most {MAX_DECKS} decks at once.")
    return cleaned


def _clean_game_ids(ids: Any) -> List[str]:
    if not isinstance(ids, list) or not ids:
        raise DeleteRefused(400, "Name at least one game.")
    cleaned: Set[str] = set()
    for game_id in ids:
        if not isinstance(game_id, str) or not game_id or len(game_id) > 200:
            raise DeleteRefused(400, "Each game id must be text of 1 to 200 characters.")
        cleaned.add(game_id)
    if len(cleaned) > MAX_GAMES:
        raise DeleteRefused(400, f"At most {MAX_GAMES} games at once.")
    return sorted(cleaned)


def _decks_plan(conn: sqlite3.Connection, names: Sequence[str]) -> Tuple[List[str], Dict[str, Any]]:
    by_deck = deck_games(conn, names)
    unknown = [name for name, games in by_deck.items() if not games]
    if unknown:
        raise DeleteRefused(404, "No games are recorded with some of these decks.", missing=unknown)
    played = sorted({game_id for games in by_deck.values() for game_id in games})
    doomed = expand_to_matches(conn, played)
    return doomed, by_deck


def preview_decks(
    conn: sqlite3.Connection, names: Sequence[str], *, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """What deleting these decks removes: each deck's games, matches, sideboard
    plans and AI Coach answers, then every game that goes (whole matches; a
    game of another deck in one of those matches is listed with its deck)."""
    doomed, by_deck = _decks_plan(conn, names)
    rows = _game_rows(conn, doomed)
    extras = _deck_extras(conn, names)
    game_reviews: Dict[str, int] = {}
    if "ai_reviews" in _tables(conn):
        for marks, chunk in _in_chunks(doomed):
            for game_id, count in conn.execute(
                f"SELECT game_id, COUNT(*) FROM ai_reviews WHERE game_id IN ({marks}) "
                "GROUP BY game_id",
                chunk,
            ):
                game_reviews[str(game_id)] = int(count)
    match_of = {row["game_id"]: row["match_id"] or f"game:{row['game_id']}" for row in rows}
    decks = []
    for name in names:
        games = by_deck[name]
        decks.append(
            {
                "deck_name": name,
                "games": len(games),
                "matches": len({match_of.get(game_id, game_id) for game_id in games}),
                "sideboard_plans": extras[name]["sideboard_plans"],
                "ai_answers": extras[name]["deck_ai_answers"]
                + sum(game_reviews.get(game_id, 0) for game_id in games),
            }
        )
    wanted = set(names)
    summary = _summary(conn, rows, doomed, now=now, asked=len(rows), deck_names=names)
    summary["ai_answers"] += sum(extras[name]["deck_ai_answers"] for name in names)
    summary["sideboard_plans"] = sum(extras[name]["sideboard_plans"] for name in names)
    summary["decks"] = decks
    summary["other_deck_games"] = sum(1 for row in rows if row["deck_name"] not in wanted)
    return summary


def delete_deck_rows(conn: sqlite3.Connection, names: Sequence[str]) -> Dict[str, int]:
    """The decks' own rows, inside the caller's transaction: sideboard plans
    with their lines and the AI Coach answers saved under the deck."""
    tables = _tables(conn)
    counts = {"sideboard_plans": 0, "ai_answers": 0}
    for _marks, chunk in _in_chunks(list(names)):
        marks = ",".join("?" * len(chunk))
        if "sideboard_plans" in tables:
            if "sideboard_plan_cards" in tables:
                conn.execute(
                    "DELETE FROM sideboard_plan_cards WHERE plan_id IN "
                    f"(SELECT id FROM sideboard_plans WHERE own_deck IN ({marks}))",
                    chunk,
                )
            counts["sideboard_plans"] += conn.execute(
                f"DELETE FROM sideboard_plans WHERE own_deck IN ({marks})", chunk
            ).rowcount
        if "ai_reviews" in tables:
            counts["ai_answers"] += conn.execute(
                f"DELETE FROM ai_reviews WHERE own_deck IN ({marks})", chunk
            ).rowcount
    return counts


# --- the routes --------------------------------------------------------------------


def _read(db_path: Path) -> sqlite3.Connection:
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise DeleteRefused(404, f"Dashboard database not found: {db_path}")
    return sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)


def _write(db_path: Path, work: Callable[[sqlite3.Connection], Any]) -> Any:
    """Run ``work(conn)`` in one immediate transaction under ``WRITE_LOCK``."""
    with WRITE_LOCK:
        conn = sqlite3.connect(Path(db_path).expanduser(), timeout=WRITE_WAIT_SECONDS)
        try:
            conn.execute(f"PRAGMA busy_timeout = {int(WRITE_WAIT_SECONDS * 1000)}")
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                raise DeleteRefused(503, "The database is busy. Try again in a moment.") from exc
            try:
                result = work(conn)
            except BaseException:
                conn.rollback()
                raise
            conn.commit()
            return result
        finally:
            conn.close()


def _backup(db_path: Path) -> Dict[str, Any]:
    from .backup import pre_delete_backup

    try:
        result = pre_delete_backup(Path(db_path), keep=BACKUPS_KEPT)
    except Exception as exc:  # noqa: BLE001 - nothing is deleted without it
        raise DeleteRefused(
            500, f"The backup before deleting failed, so nothing was deleted: {exc}"
        ) from exc
    path = Path(str(result.get("path") or ""))
    return {"name": path.name, "path": str(path)}


def _checked(conn: sqlite3.Connection, doomed: Sequence[str], deck_names: Sequence[str]) -> None:
    if not table_ready(conn):
        raise DeleteRefused(409, NOT_READY)
    refusal = live_refusal(conn, doomed, deck_names=deck_names)
    if refusal:
        raise DeleteRefused(409, refusal)


def delete_games_request(db_path: Path, payload: Dict[str, Any]) -> Dict[str, Any]:
    """``POST /api/games/delete``: the games' whole matches, after a backup."""
    if payload.get("confirm") is not True:
        raise DeleteRefused(400, 'Body must be JSON {"game_ids": [...], "confirm": true}.')
    ids = _clean_game_ids(payload.get("game_ids"))
    with closing(_read(db_path)) as conn:
        missing = unknown_games(conn, ids)
        if missing:
            raise DeleteRefused(404, "Some of these games are no longer recorded.", missing=missing)
        _checked(conn, expand_to_matches(conn, ids), ())
    backup = _backup(db_path)

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        if unknown_games(conn, ids):
            raise DeleteRefused(404, "Some of these games are no longer recorded.")
        doomed = expand_to_matches(conn, ids)
        _checked(conn, doomed, ())
        return delete_games(conn, doomed)

    counts = _write(db_path, work)
    return {"ok": True, "deleted": counts, "backup": backup}


def delete_decks_request(db_path: Path, payload: Dict[str, Any]) -> Dict[str, Any]:
    """``POST /api/decks/delete``: every game played with the decks (whole
    matches), their sideboard plans and AI Coach answers, after a backup."""
    if payload.get("confirm") is not True:
        raise DeleteRefused(400, 'Body must be JSON {"deck_names": [...], "confirm": true}.')
    names = _clean_names(payload.get("deck_names"))
    with closing(_read(db_path)) as conn:
        doomed, _by_deck = _decks_plan(conn, names)
        _checked(conn, doomed, names)
    backup = _backup(db_path)

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        doomed, _by_deck = _decks_plan(conn, names)
        _checked(conn, doomed, names)
        counts = delete_games(conn, doomed)
        counts.update(delete_deck_rows(conn, names))
        counts["decks"] = len(names)
        return counts

    counts = _write(db_path, work)
    return {"ok": True, "deleted": counts, "backup": backup}


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    """One of ``POST_PATHS`` as ``(status, body)``; None for another path."""
    if path not in POST_PATHS:
        return None
    if not isinstance(payload, dict):
        return 400, {"error": "Body must be a JSON object."}
    try:
        if path == GAMES_PREVIEW_PATH:
            ids = _clean_game_ids(payload.get("game_ids"))
            with closing(_read(db_path)) as conn:
                return 200, preview_games(conn, ids)
        if path == DECKS_PREVIEW_PATH:
            names = _clean_names(payload.get("deck_names"))
            with closing(_read(db_path)) as conn:
                return 200, preview_decks(conn, names)
        if path == GAMES_DELETE_PATH:
            return 200, delete_games_request(db_path, payload)
        return 200, delete_decks_request(db_path, payload)
    except DeleteRefused as exc:
        return exc.status, {"error": exc.message, **exc.extra}
