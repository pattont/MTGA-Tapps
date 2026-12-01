"""How a match ended: the one rule every reader that needs a match's result uses.

A Best-of-3 match is not over when a game is conceded (Arena plays game 2 after
"Opponent conceded" in game 1), so its games alone often cannot say who won: a
player who concedes the match, or leaves during sideboarding, ends it at 1-0.
Arena does say it, once per match: a ``MatchGameRoomStateChangedEvent`` with
``stateType`` ``MatchGameRoomStateType_MatchCompleted`` carries
``finalMatchResult.resultList``, whose ``MatchScope_Match`` entry names the
winning team and the reason (``ResultReason_Concede``, ``ResultReason_Game``...).
The tracker stores it on the match row (migration 44):

- ``matches.match_result``: ``win`` / ``loss`` / ``draw`` from the player's side;
- ``matches.match_result_reason``: Arena's reason (NULL unless from Arena);
- ``matches.match_result_source``: ``arena`` (Arena's signal), ``games`` (two
  game wins) or ``inferred`` (a match that stopped with one side ahead and is
  certainly no longer being played: the side ahead, which is its last saved
  game's result).

The rule (``match_outcome`` in Python, ``outcome_sql`` in SQL): the stored
result first; else two game wins on a side; else not finished (None). Readers
check the columns exist (``columns_ready``): the dashboard never migrates, and
without them they answer as they did before the columns.

``settle`` fills ``games`` and ``inferred`` results for Best-of-3 matches that
are certainly over: two game wins, or a later game of another match, or a last
game that ended ``SETTLE_AFTER`` ago (a tracker can restart between game 1 and
game 2 of an open match, so a recent match with nothing after it is left
alone). A match stopped level (1-1) stays unknown. An ``arena`` result is never
overwritten. It runs in migration 44, at each store connect (once a launch)
and after each saved game.
"""

import sqlite3
from datetime import datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from .format_normalizer import normalize_match_format

COLUMNS: Tuple[Tuple[str, str], ...] = (
    ("match_result", "TEXT"),
    ("match_result_reason", "TEXT"),
    ("match_result_source", "TEXT"),
)
RESULTS = ("win", "loss", "draw")
ARENA = "arena"
GAMES = "games"
INFERRED = "inferred"

#: A Bo3 match whose last game ended this long ago, with nothing after it, is
#: over: Arena's sideboarding and reconnect timers are minutes, not hours.
SETTLE_AFTER = timedelta(hours=2)


def add_columns(conn: sqlite3.Connection) -> None:
    """Migration 44 and the schema baseline: the three nullable columns."""
    existing = {str(row[1]) for row in conn.execute("PRAGMA table_info(matches)")}
    for name, kind in COLUMNS:
        if name not in existing:
            conn.execute(f"ALTER TABLE matches ADD COLUMN {name} {kind}")


def columns_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when ``matches`` has the result columns (migration 44)."""
    try:
        existing = {str(row[1]) for row in conn.execute(f"PRAGMA {schema}.table_info(matches)")}
    except sqlite3.Error:
        return False
    return all(name in existing for name, _kind in COLUMNS)


# --- the rule ------------------------------------------------------------------


def games_outcome(wins: int, losses: int) -> Optional[str]:
    """Two game wins on a side end a Best-of-3; anything less does not."""
    if wins >= 2 and wins > losses:
        return "win"
    if losses >= 2 and losses > wins:
        return "loss"
    return None


def match_outcome(stored: Optional[str], wins: int, losses: int) -> Optional[str]:
    """How a Best-of-3 match ended, from the player's side: the stored result
    first, else two game wins, else None (not finished, or unknown). The
    browser's ``ui/src/matchResult.ts`` takes the stored result first the same
    way (its games fallback is the rollups' "more wins", ``stored_or_ahead``)."""
    if stored in RESULTS:
        return stored
    return games_outcome(int(wins or 0), int(losses or 0))


def stored_or_ahead(stored: Optional[str], wins: int, losses: int) -> Optional[str]:
    """The match counters' rule (Challenges, the Bo3 rollup rows): the stored
    result first, as ``match_outcome``, else the side with more game wins, as
    those counters always counted. ``ui/src/matchResult.ts`` ``matchOutcome``
    is the same rule in the browser: change both."""
    if stored in RESULTS:
        return stored
    wins, losses = int(wins or 0), int(losses or 0)
    if wins > losses:
        return "win"
    if losses > wins:
        return "loss"
    return None


def outcome_sql(stored_sql: str, wins_sql: str, losses_sql: str) -> str:
    """``match_outcome`` as one SQL expression: ``stored_sql`` is the stored
    result (``stored_column`` gives it, or ``NULL`` without the columns),
    ``wins_sql`` / ``losses_sql`` the match's game wins and losses."""
    return (
        f"COALESCE({stored_sql}, CASE "
        f"WHEN ({wins_sql}) >= 2 AND ({wins_sql}) > ({losses_sql}) THEN 'win' "
        f"WHEN ({losses_sql}) >= 2 AND ({losses_sql}) > ({wins_sql}) THEN 'loss' END)"
    )


def stored_column(alias: str, has_columns: bool) -> str:
    """The stored result of the matches row ``alias`` in SQL, NULL without
    the columns, so a query reads the same on a database the tracker has not
    opened since the update."""
    return f"{alias}.match_result" if has_columns else "NULL"


def stored_results(
    conn: sqlite3.Connection, match_ids: Iterable[Any]
) -> Dict[str, Tuple[Optional[str], Optional[str]]]:
    """``{match_id: (result, source)}`` for the matches that have one stored,
    one statement per slice of ids; {} without the columns."""
    ids = sorted({str(match_id) for match_id in match_ids if match_id})
    if not ids or not columns_ready(conn):
        return {}
    from .dashboard import _in_chunks

    found: Dict[str, Tuple[Optional[str], Optional[str]]] = {}
    for marks, chunk in _in_chunks(ids):
        for match_id, result, source in conn.execute(
            f"SELECT id, match_result, match_result_source FROM matches "
            f"WHERE id IN ({marks}) AND match_result IS NOT NULL",
            chunk,
        ):
            found[str(match_id)] = (str(result), str(source) if source else None)
    return found


# --- Arena's signal ------------------------------------------------------------


def _int(value: Any) -> Optional[int]:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def local_match_result(
    final_match_result: Dict[str, Any],
    reserved_players: Sequence[Dict[str, Any]],
    local_seat: Optional[int],
    local_user_id: Optional[str] = None,
) -> Optional[Tuple[str, Optional[str]]]:
    """``(result, reason)`` for the local player from Arena's
    ``finalMatchResult`` and the room's ``reservedPlayers``, or None when it
    cannot be told safely.

    The local player's team is the reserved player whose ``systemSeatId`` is
    the tracker's local seat; the room's addressee (``Match to <userId>``)
    must agree when both are known, and alone it is used only when the seat is
    unknown or not in the room. A ``ResultType_Draw`` is a draw; otherwise the winning team
    decides. No ``MatchScope_Match`` entry, an unknown team or a disagreement:
    None."""
    results = final_match_result.get("resultList")
    if not isinstance(results, list):
        return None
    match_entry = next(
        (
            entry
            for entry in reversed(results)
            if isinstance(entry, dict) and "MatchScope_Match" in str(entry.get("scope", ""))
        ),
        None,
    )
    if match_entry is None:
        return None
    reason = str(match_entry.get("reason") or "") or None
    if "Draw" in str(match_entry.get("result", "")):
        return "draw", reason
    winning_team = _int(match_entry.get("winningTeamId"))
    if winning_team is None:
        return None
    by_seat: Dict[int, Optional[int]] = {}
    by_user: Dict[str, Optional[int]] = {}
    user_seat: Dict[str, Optional[int]] = {}
    for player in reserved_players or []:
        if not isinstance(player, dict):
            continue
        seat = _int(player.get("systemSeatId"))
        team = _int(player.get("teamId"))
        if team is None:
            team = seat  # one player a team: the team is the seat
        user = player.get("userId")
        if seat is not None:
            by_seat[seat] = team
        if isinstance(user, str) and user:
            by_user[user] = team
            user_seat[user] = seat
    local_team: Optional[int] = None
    if local_seat is not None and local_seat in by_seat:
        local_team = by_seat[local_seat]
        if local_user_id and local_user_id in user_seat and user_seat[local_user_id] != local_seat:
            return None
    elif local_user_id and local_user_id in by_user:
        local_team = by_user[local_user_id]
    if local_team is None or len(set(by_seat.values()) | set(by_user.values())) < 2:
        return None
    return ("win" if winning_team == local_team else "loss"), reason


def record_arena_result(
    conn: sqlite3.Connection,
    raw_match_id: Optional[str],
    match_id: Optional[str],
    result: str,
    reason: Optional[str],
) -> int:
    """Store Arena's result on the match row, found by Arena's match id
    (``matches.raw_match_id``) or else the tracker's id. Inside the caller's
    transaction; returns the rows written (0 when the row is not saved yet)."""
    if result not in RESULTS or not columns_ready(conn):
        return 0
    values = (result, reason, ARENA)
    written = 0
    if raw_match_id:
        written = conn.execute(
            "UPDATE matches SET match_result = ?, match_result_reason = ?, "
            "match_result_source = ? WHERE raw_match_id = ?",
            (*values, raw_match_id),
        ).rowcount
    if not written and match_id:
        written = conn.execute(
            "UPDATE matches SET match_result = ?, match_result_reason = ?, "
            "match_result_source = ? WHERE id = ? "
            "AND (raw_match_id IS NULL OR raw_match_id = ?)",
            (*values, match_id, raw_match_id or ""),
        ).rowcount
    return written


# --- settling matches whose signal was missed ----------------------------------


def _parse_time(value: Any) -> Optional[datetime]:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return parsed.replace(tzinfo=None) if parsed.tzinfo else parsed


def settle(conn: sqlite3.Connection, now: Optional[datetime] = None) -> Dict[str, int]:
    """Work out the result of every Best-of-3 match without Arena's (see the
    module docstring), inside the caller's transaction, and store it where it
    changed. A ``games`` or ``inferred`` result is worked out again each time,
    so a game added later (a merge, an audit repair) cannot leave it stale; an
    ``arena`` result is never touched. Returns the results written by source."""
    counts = {GAMES: 0, INFERRED: 0, "cleared": 0}
    if not columns_ready(conn):
        return counts
    now = now or datetime.now()
    rows = conn.execute(
        """
        SELECT m.id, m.format, COALESCE(m.best_of, 1), m.match_result, m.match_result_source,
               SUM(g.outcome = 'win'), SUM(g.outcome = 'loss'),
               MAX(COALESCE(g.ended_at, g.started_at))
        FROM matches m
        JOIN games g ON g.match_id = m.id
        WHERE COALESCE(m.best_of, 1) >= 3
          AND (m.match_result_source IS NULL OR m.match_result_source != 'arena')
        GROUP BY m.id
        """
    ).fetchall()
    if not rows:
        return counts
    newest = _parse_time(
        conn.execute("SELECT MAX(COALESCE(started_at, ended_at)) FROM games").fetchone()[0]
    )
    updates: List[Tuple[Optional[str], Optional[str], str]] = []
    for match_id, raw_format, best_of, result, source, wins, losses, last_end in rows:
        if normalize_match_format(raw_format, default_best_of=int(best_of)).best_of != 3:
            continue
        wanted = _settled(int(wins or 0), int(losses or 0), _parse_time(last_end), newest, now)
        if wanted != (result, source):
            updates.append((*wanted, str(match_id)))
    for result, source, match_id in updates:
        written = conn.execute(
            "UPDATE matches SET match_result = ?, match_result_reason = NULL, "
            "match_result_source = ? WHERE id = ? "
            "AND (match_result_source IS NULL OR match_result_source != 'arena')",
            (result, source, match_id),
        ).rowcount
        if written:
            counts[source or "cleared"] += 1
    return counts


def _settled(
    wins: int, losses: int, ended: Optional[datetime], newest: Optional[datetime], now: datetime
) -> Tuple[Optional[str], Optional[str]]:
    """``(result, source)`` for a Best-of-3 match from its saved games, or
    ``(None, None)`` while it may still be on or is level."""
    decided = games_outcome(wins, losses)
    if decided:
        return decided, GAMES
    if wins == losses or ended is None:
        return None, None  # level (or nothing decided): unknown
    # A saved game can only start after this match's last game ended if it
    # belongs to another match: Arena runs one match at a time.
    later_game = newest is not None and newest > ended
    if not later_game and now - ended < SETTLE_AFTER:
        return None, None  # may still be on: the next game has not started yet
    return ("win" if wins > losses else "loss"), INFERRED


def settle_now(conn: sqlite3.Connection, now: Optional[datetime] = None) -> Dict[str, int]:
    """``settle`` in its own transaction; a failure is rolled back and
    reported as no change, never raised (it must not cost a game or a launch)."""
    try:
        with conn:
            return settle(conn, now)
    except sqlite3.Error:
        try:
            conn.rollback()
        except sqlite3.Error:
            pass
        return {GAMES: 0, INFERRED: 0, "cleared": 0}


# --- the other match counters ----------------------------------------------------
#
# The Opponents counters (top opponents, All Opponents, the opponent page) and
# the match record count a Bo3 once, decided by its games (more wins than
# losses). With a stored result they take it instead; without one they answer
# exactly as before. On a database without the columns the SQL is the old SQL.


def stored_join(game_alias: str, has_columns: bool, alias: str = "mres") -> str:
    """A LEFT JOIN of the game's match row for its stored result ("" without
    the columns)."""
    if not has_columns:
        return ""
    return f"LEFT JOIN matches {alias} ON {alias}.id = {game_alias}.match_id"


def stored_max(has_columns: bool, alias: str = "mres") -> str:
    """The stored result over a match's grouped rows, NULL without the columns."""
    return f"MAX({alias}.match_result)" if has_columns else "NULL"


def won_sql(stored: str, wins: str, losses: str, has_columns: bool) -> str:
    """1 when the match counts as won: the stored result when there is one,
    else more game wins than losses (the old rule, and the old SQL without
    the columns)."""
    if not has_columns:
        return f"{wins} > {losses}"
    return f"(CASE WHEN {stored} IS NOT NULL THEN {stored} = 'win' ELSE {wins} > {losses} END)"


def lost_sql(stored: str, wins: str, losses: str, has_columns: bool) -> str:
    """``won_sql``'s twin for a lost match."""
    if not has_columns:
        return f"{losses} > {wins}"
    return f"(CASE WHEN {stored} IS NOT NULL THEN {stored} = 'loss' ELSE {losses} > {wins} END)"
