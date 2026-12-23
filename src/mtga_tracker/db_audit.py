"""SQLite analytics consistency audit and safe repair helpers."""

from __future__ import annotations

import argparse
import re
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Iterable, List, Optional

from . import game_delete, game_derived, interrupted_games
from .analytics import AnalyticsStore
from .date_repair import repair_swapped_log_dates
from .format_normalizer import trusted_queue_raw
from .paths import DATA_DIR


DEFAULT_DB_PATH = DATA_DIR / "mtga_tracker.sqlite3"


@dataclass(frozen=True)
class AuditFinding:
    """One database consistency finding."""

    code: str
    severity: str
    table_name: str
    row_id: str
    message: str
    current_value: Optional[str] = None
    suggested_value: Optional[str] = None
    repairable: bool = False


@dataclass(frozen=True)
class RepairResult:
    """Summary of repair execution."""

    findings: List[AuditFinding]
    repaired_count: int
    backup_path: Optional[Path] = None


@dataclass(frozen=True)
class _MissingGameRecord:
    game_id: str
    session_id: str
    match_id: str
    game_number: int
    started_at: str
    ended_at: str
    duration_seconds: int
    outcome: str
    reason: str
    format_value: str
    best_of: int
    total_turns: int
    player_turns: int
    opponent_turns: int
    player_seat: Optional[int]
    opponent_seat: Optional[int]
    player_name: str
    opponent_name: str
    deck_name: Optional[str]
    mulligans: Optional[int]
    starting_life: Optional[int]
    player_ending_life: Optional[int]
    opponent_ending_life: Optional[int]
    player_went_first: int


def _connect(db_path: Path, *, readonly: bool = False) -> sqlite3.Connection:
    if readonly:
        # Never take the write lock (or run schema migrations) for a pure
        # audit read — the tracker may be mid-write on the same database.
        conn = sqlite3.connect(f"{Path(db_path).resolve().as_uri()}?mode=ro", uri=True)
        conn.execute("PRAGMA query_only = ON")
        conn.execute("PRAGMA busy_timeout = 5000")
        return conn
    conn = sqlite3.connect(db_path)
    AnalyticsStore.ensure_schema(conn)
    return conn


def _format_queue_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    for row in conn.execute(
        """
        SELECT id, format, queue, event_name
        FROM matches
        WHERE COALESCE(queue, '') <> ''
           OR COALESCE(event_name, '') <> ''
        """
    ):
        match_id, format_value, queue, event_name = row
        trusted = trusted_queue_raw(format_value, queue, event_name)
        if not trusted or trusted == format_value:
            continue
        yield AuditFinding(
            code="FORMAT_QUEUE_MISMATCH",
            severity="warning",
            table_name="matches",
            row_id=str(match_id),
            message=(
                f"Match format is {format_value!r}, but queue/event identify "
                f"the match as {trusted!r}."
            ),
            current_value=format_value,
            suggested_value=trusted,
            repairable=True,
        )


def _turn_count_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    for row in conn.execute(
        """
        SELECT id, total_turns, player_turns, opponent_turns
        FROM games
        WHERE total_turns IS NOT NULL
          AND player_turns IS NOT NULL
          AND opponent_turns IS NOT NULL
          AND total_turns <> player_turns + opponent_turns
        """
    ):
        game_id, total_turns, player_turns, opponent_turns = row
        suggested = int(player_turns or 0) + int(opponent_turns or 0)
        yield AuditFinding(
            code="TURN_COUNT_MISMATCH",
            severity="warning",
            table_name="games",
            row_id=str(game_id),
            message=(f"total_turns={total_turns} but player_turns + opponent_turns = {suggested}."),
            current_value=str(total_turns),
            suggested_value=str(suggested),
            repairable=True,
        )


def _recoverable_missing_turns(
    conn: sqlite3.Connection,
    *,
    game_id: str,
    session_id: str,
    started_at: str,
    ended_at: str,
    total_turns: int,
) -> List[int]:
    """Return the missing turn numbers whose timings can actually be restored.

    A missing turn is recoverable when the next turn's console header preserved
    its exact duration, or when the turn's own header event exists together with
    a strictly-later end boundary (the next turn's header, the next turn's
    persisted timing row, or — for the final turn — the game's recorded end
    time). Header bursts replayed when the tracker attaches mid-game share one
    timestamp, so a zero-length bracket is treated as unrecoverable, matching
    the estimated-backfill insert rules.
    """
    if total_turns < 1:
        return []

    def parse_time(value: object) -> Optional[datetime]:
        if not value:
            return None
        try:
            return datetime.fromisoformat(str(value))
        except ValueError:
            return None

    timed_turns = set()
    turn_starts: dict[int, datetime] = {}
    for row in conn.execute(
        "SELECT turn_number, started_at FROM game_turns WHERE game_id = ?", (game_id,)
    ):
        if row[0] is None:
            continue
        timed_turns.add(int(row[0]))
        row_started = parse_time(row[1])
        if row_started is not None:
            turn_starts[int(row[0])] = row_started
    missing = [turn for turn in range(1, total_turns + 1) if turn not in timed_turns]
    if not missing:
        return []
    console_turns = {
        int(row[0])
        for row in conn.execute(
            """
            SELECT turn_number
            FROM console_logs
            WHERE session_id = ?
              AND substr(match_started_at, 1, 19) = substr(?, 1, 19)
              AND text LIKE 'Previous Turn (%'
              AND turn_number IS NOT NULL
            """,
            (session_id, started_at),
        )
    }
    header_starts: dict[int, datetime] = {}
    for row in conn.execute(
        """
        SELECT turn_number, MIN(event_time)
        FROM game_events
        WHERE game_id = ?
          AND turn_number IS NOT NULL
          AND (
              text LIKE 'Turn % - YOUR TURN'
              OR text LIKE "Turn % - OPPONENT'S TURN"
          )
        GROUP BY turn_number
        """,
        (game_id,),
    ):
        header_started = parse_time(row[1])
        if header_started is not None:
            header_starts[int(row[0])] = header_started
    game_ended = parse_time(ended_at)

    recoverable: List[int] = []
    for turn in missing:
        # The console line printed at the start of turn N+1 carries turn N's
        # exact measured duration.
        if turn + 1 in console_turns:
            recoverable.append(turn)
            continue
        turn_started = header_starts.get(turn)
        if turn_started is None:
            continue
        end_boundary = header_starts.get(turn + 1) or turn_starts.get(turn + 1)
        if end_boundary is None and turn == total_turns:
            end_boundary = game_ended
        # Mirror the backfill: the estimated duration must round to >= 1 second.
        if end_boundary is not None and (end_boundary - turn_started).total_seconds() >= 0.5:
            recoverable.append(turn)
    return recoverable


def _missing_turn_timing_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    """Report completed games whose missing turn timings are actually restorable.

    Games whose only timing gaps predate the tracker attaching (no console
    history and no turn-header events for those turns) are expected data loss
    and are not flagged.
    """
    for game_id, session_id, started_at, ended_at, total_turns, timed_turns in conn.execute(
        """
        SELECT
            g.id,
            g.session_id,
            g.started_at,
            g.ended_at,
            g.total_turns,
            (SELECT COUNT(*) FROM game_turns gt WHERE gt.game_id = g.id) AS timed_turns
        FROM games g
        WHERE g.ended_at IS NOT NULL
          AND COALESCE(g.total_turns, 0) > (
              SELECT COUNT(*) FROM game_turns gt WHERE gt.game_id = g.id
          )
        ORDER BY g.started_at
        """
    ):
        recoverable = _recoverable_missing_turns(
            conn,
            game_id=str(game_id),
            session_id=str(session_id or ""),
            started_at=str(started_at or ""),
            ended_at=str(ended_at or ""),
            total_turns=int(total_turns or 0),
        )
        if not recoverable:
            continue
        turn_list = ", ".join(str(turn) for turn in recoverable)
        yield AuditFinding(
            code="MISSING_TURN_TIMINGS",
            severity="error",
            table_name="game_turns",
            row_id=str(game_id),
            message=(
                f"Completed game has {timed_turns} of {total_turns} turn timings; "
                f"turn(s) {turn_list} remain recoverable from console and turn-header history."
            ),
            current_value=str(timed_turns),
            suggested_value=f"recover {len(recoverable)} missing turn timing row(s)",
            repairable=True,
        )


def _swapped_date_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    """Report rows whose dates were stored with month and day swapped."""
    count = repair_swapped_log_dates(conn, dry_run=True)
    if count:
        yield AuditFinding(
            code="SWAPPED_LOG_DATES",
            severity="error",
            table_name="games",
            row_id="*",
            message=(
                f"{count} row(s) store a log date with month and day swapped "
                "(11 April for 4 November); their session's clock shows the true date."
            ),
            current_value=str(count),
            suggested_value="swap month and day back",
            repairable=True,
        )


def _missing_deck_name_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    for row in conn.execute(
        """
        SELECT id, game_id, deck_id
        FROM participants
        WHERE role = 'player'
          AND COALESCE(deck_id, '') <> ''
          AND COALESCE(deck_name, '') = ''
        """
    ):
        participant_id, game_id, deck_id = row
        yield AuditFinding(
            code="MISSING_DECK_NAME",
            severity="warning",
            table_name="participants",
            row_id=str(participant_id),
            message=f"Game {game_id} has deck_id={deck_id!r} but no deck_name.",
            current_value="",
            suggested_value=None,
            repairable=False,
        )


#: Tables whose display_name can carry a "Card #N" placeholder.
_CARD_LABEL_TABLES = ("game_card_summary", "game_opening_hand_cards", "game_drawn_cards")


def _arena_knows_grp_id(grp_id: int, cache: dict) -> Optional[bool]:
    """Ask Arena's local card database whether N is a card at all. None when
    the database is not reachable from here (a dashboard-only machine)."""
    if grp_id in cache:
        return cache[grp_id]
    try:
        from .card_database import CardDatabase

        answer = CardDatabase().knows_grp_id(grp_id)
    except Exception:
        answer = None
    cache[grp_id] = answer
    return answer


def _unknown_card_label_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    known: dict = {}
    for table_name, column_name in (
        ("game_card_summary", "display_name"),
        ("game_opening_hand_cards", "display_name"),
    ):
        for row in conn.execute(
            f"""
            SELECT id, {column_name}
            FROM {table_name}
            WHERE {column_name} LIKE 'Card #%'
            LIMIT 250
            """
        ):
            row_id, display_name = row
            match = re.match(r"^Card #(\d+)$", str(display_name or ""))
            grp_id = int(match.group(1)) if match else None
            # Two different situations wear the same label. A card the local
            # card DB has not learned yet heals on a later launch. An id that
            # is not a card in Arena's database at all (an ability object
            # stood in for a drawn card) never will — that row is noise and
            # the repair removes it.
            is_card = _arena_knows_grp_id(grp_id, known) if grp_id is not None else None
            if is_card is False:
                yield AuditFinding(
                    code="UNKNOWN_CARD_LABEL",
                    severity="warning",
                    table_name=table_name,
                    row_id=str(row_id),
                    message=(
                        f"{table_name}.{column_name} has label {display_name!r}, but {grp_id} is not a "
                        "card in Arena's database (an ability or object id was recorded as a draw). "
                        "It can never resolve; repair removes the row."
                    ),
                    current_value=display_name,
                    suggested_value=None,
                    repairable=True,
                )
                continue
            yield AuditFinding(
                code="UNKNOWN_CARD_LABEL",
                severity="warning",
                table_name=table_name,
                row_id=str(row_id),
                message=(
                    f"{table_name}.{column_name} has unresolved card label {display_name!r}. "
                    "This fixes itself: restart the tracker once it can see Arena's card "
                    "database (the startup banner's 'Local Card DB' line) and the real card "
                    "names are filled in automatically."
                ),
                current_value=display_name,
                suggested_value=None,
                repairable=False,
            )


def _delete_unknown_card_label(conn: sqlite3.Connection, table_name: str, row_id: str, label: str) -> int:
    """Remove one placeholder row and, once nothing references it, the
    placeholder's cards row."""
    if table_name not in _CARD_LABEL_TABLES:
        return 0
    deleted = conn.execute(f"DELETE FROM {table_name} WHERE id = ?", (row_id,)).rowcount
    # The same draw is mirrored in game_drawn_cards; take it with the summary.
    if table_name == "game_card_summary":
        conn.execute("DELETE FROM game_drawn_cards WHERE display_name = ?", (label,))
    still_used = any(
        conn.execute(f"SELECT 1 FROM {table} WHERE display_name = ? LIMIT 1", (label,)).fetchone()
        for table in _CARD_LABEL_TABLES
    )
    if not still_used:
        conn.execute("DELETE FROM cards WHERE name = ?", (label,))
    return int(deleted or 0)


# Silent replay rows (visible = 0) store no session_id (''): their session is
# the prefix of their game id, "<session>:match:<n>:game:<m>".
_EVENT_SESSION_SQL = (
    "CASE WHEN COALESCE(e.session_id, '') = '' "
    "THEN substr(e.game_id, 1, instr(e.game_id, ':match:') - 1) ELSE e.session_id END"
)


def _game_event_assignment_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    event_session = _EVENT_SESSION_SQL
    row = conn.execute(
        f"""
        WITH assignments AS (
            SELECT
                e.game_id AS current_game_id,
                (
                    SELECT g.id
                    FROM games g
                    WHERE g.session_id = {event_session}
                      AND g.started_at IS NOT NULL
                      AND g.ended_at IS NOT NULL
                      AND e.event_time >= g.started_at
                      AND e.event_time <= g.ended_at
                    ORDER BY g.started_at DESC
                    LIMIT 1
                ) AS expected_game_id
            FROM game_events e
        )
        SELECT COUNT(*)
        FROM assignments
        WHERE expected_game_id IS NOT NULL
          AND COALESCE(current_game_id, '') <> expected_game_id
        """
    ).fetchone()
    mismatched = int(row[0] or 0) if row else 0
    if mismatched:
        yield AuditFinding(
            code="GAME_EVENT_ASSIGNMENT_MISMATCH",
            severity="error",
            table_name="game_events",
            row_id="bulk",
            message=(
                f"{mismatched} event rows fall inside a DIFFERENT game's time window than "
                "the one they are attached to. The tracker reassigns these automatically "
                "at its next startup; db_audit --repair fixes them immediately."
            ),
            current_value=str(mismatched),
            suggested_value="Assign by session and game time interval",
            repairable=True,
        )


def _queue_value_from_display(format_text: str) -> str:
    if "Best-of-3" in format_text:
        return "TraditionalLadder" if "Ranked" in format_text else "Constructed_BestOf3"
    if "Best-of-1" in format_text:
        return "Ladder" if "Ranked" in format_text else "Play"
    return format_text or "Unknown"


def _missing_completed_game_records(conn: sqlite3.Connection) -> List[_MissingGameRecord]:
    """Recoverable games must have both event history and an explicit end marker.
    A game the player deleted (``deleted_games``) is never rebuilt."""
    deleted = (
        f"AND NOT EXISTS (SELECT 1 FROM {game_delete.TOMBSTONE_TABLE} d WHERE d.game_id = e.game_id)"
        if game_delete.table_ready(conn)
        else ""
    )
    event_groups = conn.execute(
        f"""
        SELECT
            e.session_id,
            e.game_id,
            MIN(e.match_id),
            MIN(e.event_time),
            MAX(e.event_time)
        FROM game_events e
        WHERE e.game_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM games g WHERE g.id = e.game_id)
          {deleted}
        GROUP BY e.session_id, e.game_id
        ORDER BY MIN(e.event_time)
        """
    ).fetchall()
    completed_groups = conn.execute(
        """
        SELECT
            session_id,
            match_started_at,
            MIN(created_at),
            MAX(CASE WHEN text LIKE 'GAME ENDED - %' THEN created_at END)
        FROM console_logs
        WHERE match_started_at IS NOT NULL
        GROUP BY session_id, match_started_at
        HAVING MAX(CASE WHEN text LIKE 'GAME ENDED - %' THEN created_at END) IS NOT NULL
        ORDER BY MIN(created_at)
        """
    ).fetchall()

    protected = interrupted_games.protected_session(conn)
    records: List[_MissingGameRecord] = []
    for session_id, game_id, match_id, first_event, last_event in event_groups:
        if session_id == protected:
            continue
        group = next(
            (
                item
                for item in completed_groups
                if item[0] == session_id and first_event >= item[2] and last_event <= item[3]
            ),
            None,
        )
        if group is None or not match_id:
            continue
        match_started_at, group_started_at, ended_at = group[1], group[2], group[3]
        rows = conn.execute(
            """
            SELECT text, turn_number, active_player, player_life, opponent_life, created_at
            FROM console_logs
            WHERE session_id = ? AND match_started_at = ?
            ORDER BY id
            """,
            (session_id, match_started_at),
        ).fetchall()
        stripped = [str(row[0] or "").strip() for row in rows]
        end_index = next(
            (index for index, text in enumerate(stripped) if text.startswith("GAME ENDED - ")),
            None,
        )
        if end_index is None:
            continue
        end_row = rows[end_index]
        end_text = stripped[end_index]
        outcome = "win" if "YOU WON" in end_text else "loss" if "YOU LOST" in end_text else "draw"
        reason = next(
            (
                text.removeprefix("Reason:").strip()
                for text in stripped
                if text.startswith("Reason:")
            ),
            "Recovered from completed game log",
        )
        format_text = next(
            (
                text.removeprefix("Format:").strip()
                for text in stripped
                if text.startswith("Format:")
            ),
            "Unknown",
        )
        format_value = _queue_value_from_display(format_text)
        best_of = 3 if "Best-of-3" in format_text else 1
        deck_name = next(
            (
                text.removeprefix("Your Deck:").strip()
                for text in stripped
                if text.startswith("Your Deck:")
            ),
            None,
        )
        mulligan_text = next(
            (
                text.removeprefix("Mulligans:").strip()
                for text in stripped
                if text.startswith("Mulligans:")
            ),
            None,
        )
        mulligans = int(mulligan_text) if mulligan_text and mulligan_text.isdigit() else None
        players_text = next(
            (
                text.removeprefix("Players:").strip()
                for text in stripped
                if text.startswith("Players:")
            ),
            "",
        )
        player_name, separator, opponent_name = players_text.partition(" vs ")
        if not separator:
            player_name, opponent_name = "You", "Opponent"

        seat_rows = conn.execute(
            """
            SELECT actor_role, seat_id, COUNT(*) AS uses
            FROM game_events
            WHERE game_id = ? AND actor_role IN ('player', 'opponent') AND seat_id IS NOT NULL
            GROUP BY actor_role, seat_id
            ORDER BY uses DESC
            """,
            (game_id,),
        ).fetchall()
        seats = {}
        for role, seat_id, _uses in seat_rows:
            seats.setdefault(role, int(seat_id))

        player_turns = len({row[1] for row in rows if row[1] and "YOUR TURN" in str(row[0] or "")})
        opponent_turns = len(
            {row[1] for row in rows if row[1] and "OPPONENT'S TURN" in str(row[0] or "")}
        )
        total_turns = int(end_row[1] or player_turns + opponent_turns)
        first_turn = next(
            (
                row
                for row in rows
                if "YOUR TURN" in str(row[0] or "") or "OPPONENT'S TURN" in str(row[0] or "")
            ),
            None,
        )
        player_went_first = int(bool(first_turn and "YOUR TURN" in str(first_turn[0] or "")))
        starting_life = next((row[3] for row in rows if row[3] is not None), None)
        game_number_match = re.search(r":game:(\d+)$", str(game_id))
        game_number = int(game_number_match.group(1)) if game_number_match else 1
        duration_seconds = max(
            0,
            int(
                (
                    datetime.fromisoformat(ended_at) - datetime.fromisoformat(match_started_at)
                ).total_seconds()
            ),
        )
        records.append(
            _MissingGameRecord(
                game_id=str(game_id),
                session_id=str(session_id),
                match_id=str(match_id),
                game_number=game_number,
                started_at=str(match_started_at or group_started_at),
                ended_at=str(ended_at),
                duration_seconds=duration_seconds,
                outcome=outcome,
                reason=reason,
                format_value=format_value,
                best_of=best_of,
                total_turns=total_turns,
                player_turns=player_turns,
                opponent_turns=opponent_turns,
                player_seat=seats.get("player"),
                opponent_seat=seats.get("opponent"),
                player_name=player_name or "You",
                opponent_name=opponent_name or "Opponent",
                deck_name=deck_name,
                mulligans=mulligans,
                starting_life=starting_life,
                player_ending_life=end_row[3],
                opponent_ending_life=end_row[4],
                player_went_first=player_went_first,
            )
        )
    return records


def _missing_completed_game_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    for record in _missing_completed_game_records(conn):
        yield AuditFinding(
            code="MISSING_COMPLETED_GAME_RECORD",
            severity="error",
            table_name="games",
            row_id=record.game_id,
            message="Completed game has console and event history but no dashboard game row.",
            current_value="missing",
            suggested_value="reconstruct from local history",
            repairable=True,
        )


def _interrupted_game_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    for game in interrupted_games.find(conn):
        when = f"Game started {game.start.replace('T', ' ')}. " if game.start else ""
        turn = f" on turn {game.turn}" if game.turn else ""
        yield AuditFinding(
            code=interrupted_games.CODE,
            severity="warning",
            table_name="game_events" if game.events else "tracker_sessions",
            row_id=game.key,
            message=(
                f"{when}Tracking stopped{turn} before a result was recorded. "
                "The tracker removes the partial game at startup without changing your record."
            ),
            current_value=f"{game.events} events",
            suggested_value="remove partial game",
            repairable=True,
        )


def _ghost_game_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    """Flag post-concede ghost games: zero turns, zero duration, no cards seen."""
    for row in conn.execute(
        """
        SELECT g.id FROM games g
        WHERE COALESCE(g.total_turns, 0) = 0
          AND COALESCE(
                g.duration_seconds,
                CAST((julianday(g.ended_at) - julianday(g.started_at)) * 86400 AS INTEGER),
                0
              ) <= 1
          AND NOT EXISTS (SELECT 1 FROM game_turns t WHERE t.game_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM game_opening_hand_cards h WHERE h.game_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM game_drawn_cards d WHERE d.game_id = g.id)
        """
    ):
        yield AuditFinding(
            code="EMPTY_GAME_RECORD",
            severity="error",
            table_name="games",
            row_id=str(row[0]),
            message=(
                "Ghost game: zero turns and duration with no opening hand or draws "
                "(post-concede message tail misread as a new game)."
            ),
            current_value="ghost",
            suggested_value="delete",
            repairable=True,
        )


def _empty_game_findings(conn: sqlite3.Connection) -> Iterable[AuditFinding]:
    for row in conn.execute(
        """
        SELECT g.id
        FROM games g
        WHERE COALESCE(g.outcome, 'unknown') = 'unknown'
          AND COALESCE(g.total_turns, 0) <= 1
          AND NOT EXISTS (SELECT 1 FROM game_events e WHERE e.game_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM game_turns t WHERE t.game_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM game_opening_hand_cards h WHERE h.game_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM game_drawn_cards d WHERE d.game_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM game_card_summary c WHERE c.game_id = g.id)
          AND NOT EXISTS (
              SELECT 1
              FROM game_participant_stats s
              WHERE s.game_id = g.id
                AND (
                    s.attack_steps <> 0
                    OR s.attacking_creatures <> 0
                    OR s.attackers_lost <> 0
                    OR s.blocking_creatures <> 0
                    OR s.blockers_lost <> 0
                    OR s.damage_dealt <> 0
                    OR s.damage_taken <> 0
                    OR s.life_lost <> 0
                    OR s.self_damage <> 0
                    OR s.life_gained <> 0
                    OR s.cards_played <> 0
                    OR s.cards_drawn <> 0
                    OR s.cards_discarded <> 0
                    OR s.cards_milled <> 0
                    OR s.cards_exiled <> 0
                )
          )
        """
    ):
        game_id = str(row[0])
        yield AuditFinding(
            code="EMPTY_GAME_RECORD",
            severity="error",
            table_name="games",
            row_id=game_id,
            message=(
                "Unknown-result game has no cards, draws, turns, events, or meaningful "
                "participant statistics."
            ),
            current_value="empty",
            suggested_value="delete",
            repairable=True,
        )


def audit_database(
    db_path: Path = DEFAULT_DB_PATH, *, readonly: bool = False
) -> List[AuditFinding]:
    """Return consistency findings for the analytics DB.

    readonly=True audits without taking the write lock or applying schema
    migrations — required when the tracker is running (the dashboard uses it).
    """
    db_path = Path(db_path)
    if not db_path.exists():
        raise FileNotFoundError(f"Analytics DB not found: {db_path}")
    with closing(_connect(db_path, readonly=readonly)) as conn, conn:
        conn.execute("BEGIN")
        findings = []
        findings.extend(_format_queue_findings(conn))
        findings.extend(_turn_count_findings(conn))
        findings.extend(_missing_turn_timing_findings(conn))
        findings.extend(_swapped_date_findings(conn))
        findings.extend(_missing_deck_name_findings(conn))
        findings.extend(_ghost_game_findings(conn))
        findings.extend(_unknown_card_label_findings(conn))
        findings.extend(_missing_completed_game_findings(conn))
        findings.extend(_interrupted_game_findings(conn))
        findings.extend(_game_event_assignment_findings(conn))
        findings.extend(_empty_game_findings(conn))
        return findings


def _repair_game_event_assignments(
    conn: sqlite3.Connection, *, min_event_id: Optional[int] = None
) -> int:
    """Reassign events whose timestamp falls inside a DIFFERENT game's window.

    Events outside every game window are left alone on purpose: post-game
    tails, Bo3 sideboarding gaps, and rank updates legitimately carry
    timestamps after their game's ended_at, and detaching them (the old
    behavior) stripped real timeline rows. Only a confident cross-game
    placement is corrected. Idempotent, and with `min_event_id` limited to
    the events written after that id (the startup pass resumes from its
    watermark; `--repair` always checks every event).
    """
    conn.execute("DROP TABLE IF EXISTS temp.game_event_assignment_repairs")
    conn.execute(
        """
        CREATE TEMP TABLE game_event_assignment_repairs (
            event_id INTEGER PRIMARY KEY,
            game_id TEXT,
            match_id TEXT
        )
        """
    )
    event_session = _EVENT_SESSION_SQL
    conn.execute(
        f"""
        INSERT INTO game_event_assignment_repairs (event_id, game_id, match_id)
        SELECT
            e.id,
            (
                SELECT g.id
                FROM games g
                WHERE g.session_id = {event_session}
                  AND g.started_at IS NOT NULL
                  AND g.ended_at IS NOT NULL
                  AND e.event_time >= g.started_at
                  AND e.event_time <= g.ended_at
                ORDER BY g.started_at DESC
                LIMIT 1
            ),
            (
                SELECT g.match_id
                FROM games g
                WHERE g.session_id = {event_session}
                  AND g.started_at IS NOT NULL
                  AND g.ended_at IS NOT NULL
                  AND e.event_time >= g.started_at
                  AND e.event_time <= g.ended_at
                ORDER BY g.started_at DESC
                LIMIT 1
            )
        FROM game_events e
        {"WHERE e.id > ?" if min_event_id is not None else ""}
        """,
        (int(min_event_id),) if min_event_id is not None else (),
    )
    repaired = int(
        conn.execute(
            """
            SELECT COUNT(*)
            FROM game_events e
            JOIN game_event_assignment_repairs r ON r.event_id = e.id
            WHERE r.game_id IS NOT NULL AND COALESCE(e.game_id, '') <> r.game_id
            """
        ).fetchone()[0]
        or 0
    )
    # Silent replay rows (visible = 0) move with their game but keep a NULL
    # participant_id: their seat column already says who acted.
    has_visible = any(row[1] == "visible" for row in conn.execute("PRAGMA table_info(game_events)"))
    printed_only = "AND visible = 1 " if has_visible else ""
    conn.execute(
        f"""
        UPDATE game_events
        SET
            game_id = (
                SELECT r.game_id
                FROM game_event_assignment_repairs r
                WHERE r.event_id = game_events.id
            ),
            match_id = (
                SELECT r.match_id
                FROM game_event_assignment_repairs r
                WHERE r.event_id = game_events.id
            ),
            participant_id = CASE
                WHEN actor_role IN ('player', 'opponent') {printed_only}THEN (
                    SELECT r.game_id || ':participant:' || actor_role
                    FROM game_event_assignment_repairs r
                    WHERE r.event_id = game_events.id AND r.game_id IS NOT NULL
                )
                ELSE NULL
            END
        WHERE id IN (
            SELECT e.id
            FROM game_events e
            JOIN game_event_assignment_repairs r ON r.event_id = e.id
            WHERE r.game_id IS NOT NULL AND COALESCE(e.game_id, '') <> r.game_id
        )
        """
    )
    conn.execute("DROP TABLE game_event_assignment_repairs")
    return repaired


def _repair_missing_completed_game(conn: sqlite3.Connection, record: _MissingGameRecord) -> int:
    player_id = f"{record.game_id}:participant:player"
    opponent_id = f"{record.game_id}:participant:opponent"
    winner_id = (
        player_id if record.outcome == "win" else opponent_id if record.outcome == "loss" else None
    )
    conn.execute(
        """
        INSERT INTO matches (
            id, session_id, started_at, ended_at, match_type, format, queue,
            event_name, best_of, games_played, winner_participant_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
            ended_at = excluded.ended_at,
            games_played = MAX(matches.games_played, excluded.games_played),
            winner_participant_id = excluded.winner_participant_id
        """,
        (
            record.match_id,
            record.session_id,
            record.started_at,
            record.ended_at,
            "best_of_3" if record.best_of == 3 else "best_of_1",
            record.format_value,
            record.format_value,
            record.format_value,
            record.best_of,
            winner_id,
        ),
    )
    inserted = conn.execute(
        """
        INSERT OR IGNORE INTO games (
            id, session_id, match_id, game_number, started_at, ended_at,
            duration_seconds, total_turns, player_turns, opponent_turns,
            outcome, outcome_reason, winner_participant_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            record.game_id,
            record.session_id,
            record.match_id,
            record.game_number,
            record.started_at,
            record.ended_at,
            record.duration_seconds,
            record.total_turns,
            record.player_turns,
            record.opponent_turns,
            record.outcome,
            record.reason,
            winner_id,
        ),
    ).rowcount
    if not inserted:
        return 0
    conn.executemany(
        """
        INSERT INTO participants (
            id, game_id, seat_id, role, display_name, deck_name, mulligans,
            starting_life, ending_life, went_first
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            (
                player_id,
                record.game_id,
                record.player_seat,
                "player",
                record.player_name,
                record.deck_name,
                record.mulligans,
                record.starting_life,
                record.player_ending_life,
                record.player_went_first,
            ),
            (
                opponent_id,
                record.game_id,
                record.opponent_seat,
                "opponent",
                record.opponent_name,
                None,
                None,
                record.starting_life,
                record.opponent_ending_life,
                1 - record.player_went_first,
            ),
        ),
    )
    conn.execute(
        """
        UPDATE matches
        SET games_played = (SELECT COUNT(*) FROM games WHERE match_id = matches.id)
        WHERE id = ?
        """,
        (record.match_id,),
    )
    conn.execute(
        """
        UPDATE tracker_sessions
        SET
            games_played = (SELECT COUNT(*) FROM games WHERE session_id = tracker_sessions.id),
            wins = (SELECT COUNT(*) FROM games WHERE session_id = tracker_sessions.id AND outcome = 'win'),
            losses = (SELECT COUNT(*) FROM games WHERE session_id = tracker_sessions.id AND outcome = 'loss'),
            draws = (SELECT COUNT(*) FROM games WHERE session_id = tracker_sessions.id AND outcome = 'draw'),
            unknown_results = (
                SELECT COUNT(*) FROM games
                WHERE session_id = tracker_sessions.id
                  AND COALESCE(outcome, 'unknown') NOT IN ('win', 'loss', 'draw')
            )
        WHERE id = ?
        """,
        (record.session_id,),
    )
    return 1


def _delete_empty_game(conn: sqlite3.Connection, game_id: str) -> int:
    """Delete an empty game artifact with every row it owns
    (``game_delete.delete_games``' one list), without a tombstone: it is a
    misread, not a game the player deleted. Its session row stays, with its
    totals counted again."""
    return game_delete.delete_games(conn, [game_id], tombstone=False)["games"]


def repair_database(db_path: Path = DEFAULT_DB_PATH, *, backup: bool = False) -> RepairResult:
    """Repair safe DB inconsistencies and return findings seen before repair."""
    db_path = Path(db_path)
    findings = audit_database(db_path, readonly=True)
    repairable = [finding for finding in findings if finding.repairable]
    interrupted = {f.row_id for f in repairable if f.code == interrupted_games.CODE}
    backup_path: Optional[Path] = None
    if repairable and (backup or interrupted):
        backup_path = interrupted_games.online_backup(db_path, "audit-repair")

    # A partial-game cleanup needs no schema maintenance. In particular,
    # don't expire the console evidence between the scan and the recheck.
    only_interrupted = bool(interrupted) and len(interrupted) == len(repairable)
    connect = sqlite3.connect if only_interrupted else _connect
    with game_derived.WRITE_LOCK, connect(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        repaired_count = 0
        missing_records = {
            record.game_id: record for record in _missing_completed_game_records(conn)
        }
        for finding in repairable:
            if finding.code == "FORMAT_QUEUE_MISMATCH" and finding.suggested_value is not None:
                conn.execute(
                    "UPDATE matches SET format = ? WHERE id = ?",
                    (finding.suggested_value, finding.row_id),
                )
                repaired_count += 1
            elif finding.code == "TURN_COUNT_MISMATCH" and finding.suggested_value is not None:
                conn.execute(
                    "UPDATE games SET total_turns = ? WHERE id = ?",
                    (int(finding.suggested_value), finding.row_id),
                )
                repaired_count += 1
            elif finding.code == "MISSING_TURN_TIMINGS":
                recovered = AnalyticsStore.backfill_recovered_game_turn_times(conn, finding.row_id)
                estimated = AnalyticsStore.backfill_estimated_game_turn_times(conn)
                if recovered or estimated:
                    repaired_count += 1
            elif finding.code == "MISSING_COMPLETED_GAME_RECORD":
                record = missing_records.get(finding.row_id)
                if record is not None:
                    repaired_count += _repair_missing_completed_game(conn, record)
            elif finding.code == "SWAPPED_LOG_DATES":
                repaired_count += repair_swapped_log_dates(conn)
            elif finding.code == "GAME_EVENT_ASSIGNMENT_MISMATCH":
                repaired_count += _repair_game_event_assignments(conn)
            elif finding.code == "EMPTY_GAME_RECORD":
                repaired_count += _delete_empty_game(conn, finding.row_id)
            elif finding.code == "UNKNOWN_CARD_LABEL" and finding.current_value:
                repaired_count += _delete_unknown_card_label(
                    conn, finding.table_name, finding.row_id, str(finding.current_value)
                )
        if not only_interrupted:
            AnalyticsStore.backfill_estimated_game_turn_times(conn)
            AnalyticsStore.backfill_game_turn_counts(conn)
        if repaired_count:
            # A repair can rebuild or remove games and their card rows; the
            # stored per-game values are recomputed at the next launch.
            game_derived.invalidate_all(conn)
        if interrupted:
            # Recheck after any reconstructions or event reassignments, with
            # the writer lock held. A newly finished game must always win.
            repaired_count += interrupted_games.remove(
                conn, [g for g in interrupted_games.find(conn) if g.key in interrupted]
            )
        conn.commit()
    return RepairResult(findings=findings, repaired_count=repaired_count, backup_path=backup_path)


def _print_findings(findings: List[AuditFinding]) -> None:
    if not findings:
        print("No DB consistency findings.")
        return
    for finding in findings:
        repair_text = "repairable" if finding.repairable else "manual"
        print(
            f"{finding.severity.upper()} {finding.code} [{repair_text}] "
            f"{finding.table_name}:{finding.row_id} - {finding.message}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit MTGA tracker SQLite analytics DB.")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB_PATH, help="SQLite DB path.")
    parser.add_argument("--repair", action="store_true", help="Apply safe repairs.")
    args = parser.parse_args()

    if args.repair:
        result = repair_database(args.db, backup=True)
        _print_findings(result.findings)
        if result.backup_path:
            print(f"Backup: {result.backup_path}")
        print(f"Repaired: {result.repaired_count}")
    else:
        _print_findings(audit_database(args.db, readonly=True))


if __name__ == "__main__":
    main()
