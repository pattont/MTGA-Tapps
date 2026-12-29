"""Runtime start/stop loop for CardTracker."""

from __future__ import annotations

import time
from typing import Optional

#: Arena stamps this near the top of every Player.log at boot.
DETAILED_LOGS_DISABLED_MARKER = "DETAILED LOGS: DISABLED"
DETAILED_LOGS_ENABLED_MARKER = "DETAILED LOGS: ENABLED"


class TrackerRuntimeMixin:
    """Console startup and live log polling loop used by CardTracker."""

    #: The live loop's pace while Arena is writing to its log.
    POLL_SECONDS = 0.25
    #: ...and once the log has been quiet for IDLE_LOG_SECONDS (Arena closed).
    IDLE_POLL_SECONDS = 1.0
    IDLE_LOG_SECONDS = 120.0

    def _detailed_logs_enabled(self) -> Optional[bool]:
        """Return Arena's DETAILED LOGS state from the log head, None if unknown."""
        try:
            with open(self.parser.log_path, "r", encoding="utf-8", errors="ignore") as handle:
                head = handle.read(200_000)
        except Exception:
            return None
        state: Optional[bool] = None
        for line in head.splitlines():
            if DETAILED_LOGS_DISABLED_MARKER in line:
                state = False
            elif DETAILED_LOGS_ENABLED_MARKER in line:
                state = True
        return state

    def _print_deck_ai_status(self) -> None:
        """One startup line saying whether AI deck identification is active."""
        try:
            from .deck_llm import diagnose, provider_label as label_for

            status = diagnose()
            if not status.get("enabled"):
                return
            provider_label = label_for(str(status.get("provider") or ""))
            missing = status.get("missing")
            if not missing:
                self._print_line(
                    f" Deck AI: enabled — {provider_label} ({status.get('model') or '?'})"
                )
            elif missing == "model":
                self._print_line(
                    f" Deck AI: enabled but NO MODEL chosen for {provider_label} — "
                    "pick one in Settings"
                )
            else:
                self._print_line(
                    f" Deck AI: enabled but NO API KEY for {provider_label} — "
                    "add one in Settings"
                )
        except Exception:
            return

    def _print_detailed_logs_warning(self) -> None:
        """Print the can't-track warning for Arena's Detailed Logs setting."""
        self._print_line("")
        self._print_line("=" * 75)
        self._print_line(
            "⚠️  DETAILED LOGS ARE DISABLED IN ARENA — GAMES CANNOT BE TRACKED!", "attack"
        )
        self._print_line("=" * 75)
        self._print_line("   To fix it, in MTG Arena:")
        self._print_line("   1. Click the gear icon (top right) → Adjust Options")
        self._print_line("   2. Open Account")
        self._print_line('   3. Check "Detailed Logs (Plugin Support)"')
        self._print_line("   4. Restart MTG Arena")
        self._print_line("=" * 75 + "\n")

    def _recover_interrupted_games(self) -> None:
        """The banner has registered a new session. Only inspect older ones."""
        try:
            from .interrupted_games import recover

            conn = self._analytics_connect()
            if conn is not None:
                count = recover(conn, self.session_id)
                if count:
                    self._print_line(
                        f" Removed {count} interrupted game(s) after backing up the database."
                    )
        except Exception as exc:
            # A failed backup or cleanup must never prevent tracking.
            self._report_analytics_persistence_error("interrupted game recovery", "startup", exc)

    def start(self):
        """Start tracking cards."""
        self._print_line("\n" + "=" * 75)
        self._print_line(
            "🟡 🔵 ⚫ 🔴 🟢 MTGA Card Tracker - Real-time Match Analyzer 🟡 🔵 ⚫ 🔴 🟢"
        )
        self._print_line("=" * 75)
        # Paths / Deck AI / version live on the dashboard's Settings page now
        # (fed through live_status), and the color legend is rendered under
        # the Live Log feed — neither clutters the log itself anymore.
        card_db_path = self._live_card_db_path()
        if card_db_path is None:
            self._print_line(
                " ⚠️  Without Arena's card database, cards appear as 'Card #NNNN'. If Arena is"
            )
            self._print_line(
                "    installed somewhere custom, set the MTGA_DATA_DIR environment variable to"
            )
            self._print_line("    its card-data folder: <Arena install>\\MTGA_Data\\Downloads\\Raw")

        # Remember the state so the live loop only announces CHANGES —
        # Arena restamps it on relaunch and repeats cluttered the startup.
        detailed_logs_state = self._detailed_logs_enabled()
        self._detailed_logs_last_state = detailed_logs_state
        if detailed_logs_state is False:
            self._print_detailed_logs_warning()

        # One-time maintenance runs INSIDE the startup block so its messages
        # (resolved card labels, recovered timings) sit with the banner
        # instead of dangling after "Now ready to track".
        self._recover_missing_turn_timings()
        self._reassign_misattributed_game_events()
        self._recover_interrupted_games()
        self._backfill_card_colors()
        self._backfill_unresolved_card_labels()
        self._backfill_recent_match_metadata()
        self._backfill_rank_progress()
        self._backfill_inventory()

        # self._print_line("\n   Waiting for game events...")
        self._print_line("\n Now ready to track games in MTGA!")
        self._print_line("\n Press Ctrl+C to stop")
        self._print_line("=" * 75 + "\n")

        # Games recorded before the stored per-game values existed (or under
        # older rules) get theirs now, on a background thread: seconds of
        # work on a long history, and tracking must not wait for it.
        self._start_game_derived_backfill(at_launch=True)
        # Opponent deck names for older games, and again for the current
        # period's games whenever a new deck-names file arrives.
        self._start_deck_name_work()

        # Start from current end of file
        self.parser.reset_position()

        # Check if we're launching mid-game
        self._check_if_mid_game()

        # Safety: If waiting_for_next_game is set, give it a timeout.
        # After 5 minutes, assume we can start tracking.
        self.waiting_start_time = time.time() if self.waiting_for_next_game else None

        # A stop requested while the startup banner printed must still win.
        self.running = not getattr(self, "_stop_requested_early", False)

        last_log_activity = time.monotonic()
        try:
            while self.running:
                # Safety: If we've been waiting for next game for more than 5 minutes, clear the flag.
                if self.waiting_for_next_game and self.waiting_start_time:
                    if time.time() - self.waiting_start_time > 300:
                        self._print_line("\n" + "=" * 75)
                        self._print_line("⚠️  TIMEOUT: Clearing waiting flag - starting to track")
                        self._print_line("=" * 75 + "\n")
                        self.waiting_for_next_game = False
                        self.waiting_start_time = None

                position_before = getattr(self.parser, "last_position", None)
                self._process_new_events()
                self._live_heartbeat()
                now = time.monotonic()
                if getattr(self.parser, "last_position", None) != position_before:
                    last_log_activity = now
                # A quarter second, not half: with nothing new in the log
                # this is one stat call, and it halves the worst-case lag
                # between a draw in Arena and the overlay showing it. Arena
                # writes to its log every few seconds while it runs, so a
                # log quiet for two minutes means Arena is closed: look once
                # a second until it writes again.
                idle = now - last_log_activity > self.IDLE_LOG_SECONDS
                time.sleep(self.IDLE_POLL_SECONDS if idle else self.POLL_SECONDS)
        except KeyboardInterrupt:
            self._print_line("\n" + "=" * 75)
            self._print_line("🛑 Stopping tracker...")
            self._print_summary()
            self._print_line("=" * 75)
        finally:
            self._stop_game_derived_backfill()
            self._stop_deck_name_work()
            self.analytics.close()

    def stop(self):
        """Stop tracking cards."""
        self.running = False
        self._stop_game_derived_backfill()
        self._stop_deck_name_work()
        self.analytics.close()

    @staticmethod
    def _stop_game_derived_backfill() -> None:
        try:
            from . import game_derived

            game_derived.stop_backfill()
        except Exception:
            return

    @staticmethod
    def _stop_deck_name_work() -> None:
        try:
            from . import deck_names_games

            deck_names_games.stop_work()
        except Exception:
            pass
        try:
            from . import own_deck_names

            own_deck_names.stop_history()
        except Exception:
            return

    def request_stop(self) -> None:
        """Ask the polling loop to stop and let its owning thread close resources."""
        self._stop_requested_early = True
        self.running = False
