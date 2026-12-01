"""Arena's match result, stored on the match row (``match_results``).

Arena ends every match with one ``MatchGameRoomStateChangedEvent`` whose room
is ``MatchGameRoomStateType_MatchCompleted`` and carries ``finalMatchResult``:
the games' results and one ``MatchScope_Match`` entry (winning team, reason).
It can arrive in the same read batch as the last game's end, before that game
is saved (the row is then written after the save), after it (the match row is
updated at once), or with no game in progress at all, when a player leaves a
Best-of-3 during sideboarding. So the result is kept per Arena match id until
its row exists, and written by match id, never through the current game.

Nothing here may block tracking or cost a game: every write is its own short
transaction, and a failure is one diagnostics line.
"""

import re
import sqlite3
from typing import Any, Dict, Optional, Tuple

from . import game_derived, match_results

_RECIPIENT_RE = re.compile(r"Match to ([A-Za-z0-9_]+):")
#: Results kept for matches whose row is not saved yet (untracked modes never
#: get one); the oldest goes first.
_PENDING_LIMIT = 16


class TrackerMatchResultMixin:
    """Reads Arena's final match result and stores it on the match row."""

    def _pending_results(self) -> Dict[str, Tuple[str, Optional[str], Optional[str]]]:
        pending = getattr(self, "_pending_match_results", None)
        if pending is None:
            pending = {}
            self._pending_match_results = pending
        return pending

    def _capture_match_result(self, line: str) -> None:
        """A ``finalMatchResult`` line: work out the player's result and
        store it (now, or after its match row is saved)."""
        if "finalMatchResult" not in line:
            return
        try:
            data = self.parser.parse_json_from_line(line)
            parsed = self._match_result_from_room_event(data, line)
        except Exception:  # noqa: BLE001 - a malformed line must not stop tracking
            parsed = None
        if parsed is None:
            return
        raw_match_id, result, reason = parsed
        current = getattr(self.game_state, "arena_match_id", None)
        match_id = None
        if current and current == raw_match_id:
            try:
                match_id = self._current_match_id()
            except Exception:  # noqa: BLE001
                match_id = None
        pending = self._pending_results()
        pending.pop(raw_match_id, None)
        pending[raw_match_id] = (result, reason, match_id)
        while len(pending) > _PENDING_LIMIT:
            pending.pop(next(iter(pending)))
        conn = self._analytics_connect()
        if conn is None:
            return
        with game_derived.WRITE_LOCK:
            self._write_pending_match_results(conn)

    def _match_result_from_room_event(
        self, data: Any, line: str
    ) -> Optional[Tuple[str, str, Optional[str]]]:
        """``(arena match id, result, reason)`` from a MatchCompleted room
        event, or None (another kind of line, or a result that cannot be told
        safely, which is logged)."""
        if not isinstance(data, dict):
            return None
        event = data.get("matchGameRoomStateChangedEvent")
        room = event.get("gameRoomInfo") if isinstance(event, dict) else None
        final = room.get("finalMatchResult") if isinstance(room, dict) else None
        if not isinstance(final, dict):
            return None
        config = room.get("gameRoomConfig") if isinstance(room.get("gameRoomConfig"), dict) else {}
        raw_match_id = final.get("matchId") or config.get("matchId")
        if not isinstance(raw_match_id, str) or not raw_match_id:
            return None
        reserved = config.get("reservedPlayers") or config.get("ReservedPlayers") or []
        recipient = _RECIPIENT_RE.search(line)
        local_user = recipient.group(1) if recipient else None
        # The local seat belongs to the match being tracked (Arena's id is
        # cleared once its last game is saved, and the seat is the last
        # game's); for another match's result only the room's addressee can
        # name the player. When both are known they must agree.
        local_seat = None
        if getattr(self.game_state, "arena_match_id", None) in (raw_match_id, None):
            local_seat = self.game_state.player_seat_id
        found = match_results.local_match_result(final, reserved, local_seat, local_user)
        if found is None:
            self._append_parser_diagnostic_log(
                f"Match result not stored for {raw_match_id}: the player's team could not "
                "be told from the room (local seat and room disagree, or no match scope)."
            )
            return None
        return raw_match_id, found[0], found[1]

    def _write_pending_match_results(self, conn: sqlite3.Connection) -> None:
        """Write every kept result whose match row exists; keep the rest.
        The caller holds ``game_derived.WRITE_LOCK``."""
        pending = self._pending_results()
        for raw_match_id, (result, reason, match_id) in list(pending.items()):
            written = 0

            def write(raw=raw_match_id, res=result, why=reason, mid=match_id) -> None:
                nonlocal written
                written = match_results.record_arena_result(conn, raw, mid, res, why)

            try:
                self._run_analytics_write(conn, write)
            except sqlite3.Error as exc:
                self._report_analytics_persistence_error("match result", raw_match_id, exc)
                continue
            if written:
                pending.pop(raw_match_id, None)

    def _after_game_saved_match_results(self, conn: sqlite3.Connection) -> None:
        """After a game is saved (``WRITE_LOCK`` held): a result that arrived
        before its row existed, then the matches left open before this one
        that are now certainly over (``match_results.settle``)."""
        try:
            self._write_pending_match_results(conn)
        except Exception:  # noqa: BLE001 - a match result must never cost a game
            pass
        try:
            self._run_analytics_write(conn, lambda: match_results.settle(conn))
        except Exception as exc:  # noqa: BLE001
            if isinstance(exc, sqlite3.Error):
                self._report_analytics_persistence_error("match results", "settle", exc)
