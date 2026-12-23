"""PyQt menu-bar controller for the unified MTGA tracker application."""

from __future__ import annotations

import ctypes
import os
import re
import signal
import socket
import sqlite3
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import quote

from PyQt6.QtCore import (
    QLockFile,
    QObject,
    QPoint,
    QSocketNotifier,
    Qt,
    QTimer,
    QUrl,
    pyqtSignal,
)
from PyQt6.QtGui import (
    QAction,
    QCloseEvent,
    QColor,
    QCursor,
    QDesktopServices,
    QFont,
    QFontDatabase,
    QIcon,
    QPainter,
    QPixmap,
    QTextCharFormat,
    QTextCursor,
)
from PyQt6.QtWidgets import (
    QApplication,
    QMainWindow,
    QMenu,
    QMessageBox,
    QPlainTextEdit,
    QStyle,
    QSystemTrayIcon,
)

from .app import CallbackTextStream, UnifiedLauncher, _update_flags
from .overlay_launcher import get_manager as get_overlay_manager
from .post_game_dialog import PostGamePrompts
from .updater import UpdateBlocked, UpdateError
from .updater import get_manager as get_update_manager
from .paths import DATA_DIR, raise_open_file_limit
from .tray_menu import tray_menu_origin
from .settings import AppSettings, load_app_settings


_ANSI_ESCAPE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
_ASSET_DIR = Path(__file__).resolve().parent / "assets"


def _status_dot_icon(color: str) -> QIcon:
    """A small colored dot for the tray status line.

    Native menus (NSMenu on macOS, the Windows tray menu) don't support
    per-item text color, so a colored icon is the cross-platform way to
    show green = running / red = stopped at a glance.
    """
    pixmap = QPixmap(16, 16)
    pixmap.fill(Qt.GlobalColor.transparent)
    painter = QPainter(pixmap)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setPen(Qt.PenStyle.NoPen)
    painter.setBrush(QColor(color))
    painter.drawEllipse(3, 3, 10, 10)
    painter.end()
    icon = QIcon(pixmap)
    # Keep the real colors on macOS — template masking would strip them.
    icon.setIsMask(False)
    return icon
_APP_NAME = "Tapps Tracker"
_XTERM_BASE_COLORS = (
    "#000000",
    "#800000",
    "#008000",
    "#808000",
    "#000080",
    "#800080",
    "#008080",
    "#c0c0c0",
    "#808080",
    "#ff0000",
    "#00ff00",
    "#ffff00",
    "#0000ff",
    "#ff00ff",
    "#00ffff",
    "#ffffff",
)


def _xterm_color(index: int) -> QColor:
    """Convert an xterm 256-color index to a Qt color."""
    index = max(0, min(255, index))
    if index < 16:
        return QColor(_XTERM_BASE_COLORS[index])
    if index < 232:
        cube_index = index - 16
        levels = (0, 95, 135, 175, 215, 255)
        red = levels[cube_index // 36]
        green = levels[(cube_index // 6) % 6]
        blue = levels[cube_index % 6]
        return QColor(red, green, blue)
    gray = 8 + (index - 232) * 10
    return QColor(gray, gray, gray)


def _set_macos_process_name(name: str) -> None:
    """Set the Unix process label used by diagnostics such as Activity Monitor."""
    if sys.platform != "darwin":
        return
    try:
        setprogname = ctypes.CDLL(None).setprogname
        setprogname.argtypes = [ctypes.c_char_p]
        setprogname.restype = None
        setprogname(name.encode("utf-8"))
    except (AttributeError, OSError):
        return


def _instance_lock_path() -> Path:
    """Return one per-user lock path shared by source and packaged launches."""
    user_id = str(os.getuid()) if hasattr(os, "getuid") else os.getenv("USERNAME", "user")
    return Path(tempfile.gettempdir()) / f"mtga-tracker-{user_id}.lock"


def _acquire_instance_lock(timeout_ms: int = 0) -> QLockFile | None:
    """Keep duplicate source and packaged menu controllers from running together.

    A relaunch after an update waits `timeout_ms` for the old process to
    release the lock instead of reporting "already running"."""
    lock = QLockFile(str(_instance_lock_path()))
    if not lock.tryLock(timeout_ms):
        return None
    return lock


def _set_tray_tooltip(tray: QSystemTrayIcon) -> None:
    tray.setToolTip(_APP_NAME)


class AppSignals(QObject):
    review_game = pyqtSignal(object)
    reopen_review = pyqtSignal(str)
    log_text = pyqtSignal(str)
    status_changed = pyqtSignal(str)
    overlay_changed = pyqtSignal(dict)
    update_changed = pyqtSignal(dict)
    #: Emitted from the updater thread once the installer is spawned; queued
    #: onto the GUI thread, where it quits the application.
    update_exit = pyqtSignal()


class LiveLogWindow(QMainWindow):
    """Read-only window containing the current tracker session output."""

    def __init__(
        self,
        window_icon: QIcon | None = None,
        settings: AppSettings | None = None,
    ) -> None:
        super().__init__()
        settings = settings or AppSettings()
        # Windows appends the application display name ("Tapps Tracker") to
        # every window title, so the base title must not repeat it there.
        self.setWindowTitle("Live Log" if sys.platform == "win32" else "Tapps Tracker - Live Log")
        if window_icon is not None:
            self.setWindowIcon(window_icon)
        self.resize(settings.live_log_width, settings.live_log_height)
        self.setMinimumSize(820, 560)
        self.log_view = QPlainTextEdit(self)
        self.log_view.setReadOnly(True)
        self.log_view.setLineWrapMode(QPlainTextEdit.LineWrapMode.NoWrap)
        self.log_view.document().setMaximumBlockCount(5000)
        log_font = QFontDatabase.systemFont(QFontDatabase.SystemFont.FixedFont)
        if sys.platform == "win32":
            # Windows' default fixed font is Courier New, which looks rough.
            # Prefer the modern terminal fonts that ship with Windows 10/11.
            families = set(QFontDatabase.families())
            for family in ("Cascadia Mono", "Cascadia Code", "Consolas"):
                if family in families:
                    log_font = QFont(family)
                    break
        log_font.setPointSize(max(12, log_font.pointSize()))
        self.log_view.setFont(log_font)
        self.setCentralWidget(self.log_view)
        self._text_format = QTextCharFormat()

    def _apply_ansi_sequence(self, sequence: str) -> None:
        if not sequence.endswith("m"):
            return
        try:
            codes = [int(value) if value else 0 for value in sequence[2:-1].split(";")]
        except ValueError:
            return
        index = 0
        while index < len(codes):
            code = codes[index]
            if code == 0:
                self._text_format = QTextCharFormat()
            elif code == 1:
                self._text_format.setFontWeight(QFont.Weight.Bold)
            elif code == 22:
                self._text_format.setFontWeight(QFont.Weight.Normal)
            elif code == 38 and codes[index : index + 2] == [38, 5] and index + 2 < len(codes):
                self._text_format.setForeground(_xterm_color(codes[index + 2]))
                index += 2
            elif code == 39:
                self._text_format.clearForeground()
            index += 1

    def append_text(self, text: str) -> None:
        cursor = self.log_view.textCursor()
        cursor.movePosition(QTextCursor.MoveOperation.End)
        text_start = 0
        for match in _ANSI_ESCAPE.finditer(text):
            if match.start() > text_start:
                cursor.insertText(text[text_start : match.start()], self._text_format)
            self._apply_ansi_sequence(match.group(0))
            text_start = match.end()
        if text_start < len(text):
            cursor.insertText(text[text_start:], self._text_format)
        self.log_view.setTextCursor(cursor)
        self.log_view.ensureCursorVisible()

    def closeEvent(self, event: QCloseEvent) -> None:  # noqa: N802 - Qt API
        event.ignore()
        self.hide()


def newest_finished_game_id(db_path: Path) -> Optional[str]:
    """Id of the most recently finished persisted game, or None.

    One indexed read-only query, run only when the menu item is clicked;
    any database problem just means "no game" (the caller opens the list).
    """
    path = Path(db_path).expanduser()
    if not path.is_file():
        return None
    try:
        conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
    except sqlite3.Error:
        return None
    try:
        row = conn.execute(
            """
            SELECT id FROM games
            WHERE ended_at IS NOT NULL
            ORDER BY ended_at DESC, rowid DESC
            LIMIT 1
            """
        ).fetchone()
    except sqlite3.Error:
        return None
    finally:
        conn.close()
    return str(row[0]) if row and row[0] else None


def replay_fragment(game_id: Optional[str]) -> str:
    """Dashboard hash for a game's replay, or the Replay list without one."""
    if not game_id:
        return "/#/replay"
    return f"/#/replay/{quote(game_id, safe='')}"


class MenuBarController(QObject):
    """Coordinate the native menu, tracker worker, dashboard, and log window."""

    STATUS_LABELS = {
        "tracker-starting": "Tracker: Starting",
        "tracker-running": "Tracker: Running",
        "tracker-stopped": "Tracker: Stopped",
        "tracker-error": "Tracker: Error",
        "dashboard-running": "Dashboard: Running",
        "dashboard-stopped": "Dashboard: Stopped",
    }

    STATUS_COLORS = {
        "tracker-starting": "#f0b400",  # amber while spinning up
        "tracker-running": "#2ecc71",  # green
        "tracker-stopped": "#e74c3c",  # red
        "tracker-error": "#e74c3c",  # red
    }

    def __init__(self, app: QApplication, args: Any):
        super().__init__()
        self.app = app
        self.args = args
        self.signals = AppSignals()
        self.app_icon = QIcon(str(_ASSET_DIR / "app-icon.png"))
        self.settings = load_app_settings()
        self.log_window = LiveLogWindow(self.app_icon, self.settings)
        self.log_stream = CallbackTextStream(self.signals.log_text.emit)
        self.launcher = UnifiedLauncher(
            host=args.host,
            port=args.port,
            db_path=args.db,
            log_path=args.log_path,
            output_stream=self.log_stream,
            status_callback=self.signals.status_changed.emit,
            review_callback=self.signals.review_game.emit,
            reopen_review_callback=self.signals.reopen_review.emit,
            use_colors=True,
            update_flags=_update_flags(args),
        )
        self.review_prompts = PostGamePrompts(
            self.launcher.db_path, self.app_icon, self.open_dashboard
        )
        self.signals.review_game.connect(self.review_prompts.game_changed)
        self.signals.reopen_review.connect(self.review_prompts.reopen)
        self._shutting_down = False
        self._update_state: Optional[str] = None
        self._last_update_status: dict = {}
        self._announced_update_result = False
        self._quitting_for_update = False

        self.tray = QSystemTrayIcon(self._tray_icon(), self)
        _set_tray_tooltip(self.tray)
        self.menu = QMenu()

        # Status lines. Kept enabled (a disabled item renders at half
        # opacity on macOS and is hard to read); clicking one does nothing.
        self.status_action = QAction("Tracker: Starting", self)
        self.status_action.setIcon(_status_dot_icon(self.STATUS_COLORS["tracker-starting"]))
        self.menu.addAction(self.status_action)
        self.overlay_status_action = QAction("Overlay: Stopped", self)
        self.overlay_status_action.setIcon(_status_dot_icon(self.STATUS_COLORS["tracker-stopped"]))
        self.menu.addAction(self.overlay_status_action)
        # In-app update: hidden until an update is available. First actionable
        # item when shown ("Restart to Update (v0.6.6)").
        self.update_action = QAction("Restart to Update", self)
        self.update_action.setVisible(False)
        self.update_action.triggered.connect(self.update_action_triggered)
        self.menu.addAction(self.update_action)
        self.updates = get_update_manager()
        self.updates.add_listener(self.signals.update_changed.emit)
        self.signals.update_changed.connect(self._sync_update_action)
        self.signals.update_exit.connect(self._on_update_exit)
        self.menu.addSeparator()

        # Order matters (same on macOS and Windows): Live Scoreboard, Replays,
        # Watch last replay, Dashboard, Deck Finder, Open Data Folder — then
        # the overlay and tracker sections.
        self.show_log_action = QAction("Live Scoreboard", self)
        self.show_log_action.triggered.connect(self.open_live_log)
        self.menu.addAction(self.show_log_action)
        self.menu.addAction(self.review_prompts.resume_action)

        self.replays_action = QAction("Replays", self)
        self.replays_action.triggered.connect(self.open_replays)
        self.menu.addAction(self.replays_action)

        self.last_replay_action = QAction("Watch last replay", self)
        self.last_replay_action.triggered.connect(self.open_last_replay)
        self.menu.addAction(self.last_replay_action)

        self.open_dashboard_action = QAction("Dashboard", self)
        self.open_dashboard_action.triggered.connect(lambda: self.open_dashboard())
        self.menu.addAction(self.open_dashboard_action)

        self.deck_downloader_action = QAction("Deck Finder", self)
        self.deck_downloader_action.triggered.connect(self.open_deck_downloader)
        self.menu.addAction(self.deck_downloader_action)

        self.deck_manager_action = QAction("Deck Manager (Beta)", self)
        self.deck_manager_action.triggered.connect(lambda: self.open_dashboard("/#/deck-manager"))
        self.menu.addAction(self.deck_manager_action)

        self.open_data_action = QAction("Open Data Folder", self)
        self.open_data_action.triggered.connect(self.open_data_folder)
        self.menu.addAction(self.open_data_action)

        # Overlay section. The overlay is a separate process; this item and
        # the Settings page's toggle drive the same OverlayManager. It has no
        # menu-bar icon of its own, so its preferences open from here too.
        self.menu.addSeparator()
        self.overlay = get_overlay_manager()
        self.overlay_action = QAction("Start Overlay", self)
        self.overlay_action.triggered.connect(self.toggle_overlay)
        self.menu.addAction(self.overlay_action)
        self.overlay_settings_action = QAction("Overlay Settings", self)
        self.overlay_settings_action.triggered.connect(self.open_overlay_settings)
        self.overlay_settings_action.setEnabled(False)
        self.menu.addAction(self.overlay_settings_action)
        self.overlay.add_listener(self.signals.overlay_changed.emit)
        self.signals.overlay_changed.connect(self._sync_overlay_action)
        self._overlay_timer = QTimer(self)
        self._overlay_timer.setInterval(3000)
        self._overlay_timer.timeout.connect(self._poll_overlay)

        # Tracker section.
        self.menu.addSeparator()
        self.toggle_tracker_action = QAction("Stop Tracking", self)
        self.toggle_tracker_action.triggered.connect(self.toggle_tracker)
        self.menu.addAction(self.toggle_tracker_action)
        self.settings_action = QAction("Tracker Settings", self)
        self.settings_action.triggered.connect(self.open_settings)
        self.menu.addAction(self.settings_action)
        self.feedback_action = QAction("Send feedback…", self)
        self.feedback_action.triggered.connect(lambda: self.open_dashboard("/?feedback=1"))
        self.menu.addAction(self.feedback_action)

        self.menu.addSeparator()
        self.quit_action = QAction("Quit Tapps Tracker", self)
        self.quit_action.triggered.connect(self.quit_requested)
        self.menu.addAction(self.quit_action)

        if sys.platform == "darwin":
            # macOS places the registered menu itself, correctly.
            self.tray.setContextMenu(self.menu)
        # Elsewhere the menu is opened by _tray_activated for both clicks,
        # positioned so it never runs under the taskbar (Qt's own placement
        # opens downward from a cursor at the very bottom of the screen).
        self.tray.activated.connect(self._tray_activated)
        self.signals.log_text.connect(self.log_window.append_text)
        self.signals.status_changed.connect(self._update_status)
        self.app.aboutToQuit.connect(self.shutdown)

    def _tray_icon(self) -> QIcon:
        if sys.platform == "win32":
            # The monochrome template glyph vanishes on Windows' dark
            # taskbar; the colored app icon reads on any background.
            colored = QIcon(str(_ASSET_DIR / "app-icon.png"))
            if not colored.isNull():
                return colored
        icon = QIcon(str(_ASSET_DIR / "tray-iconTemplate.svg"))
        if not icon.isNull():
            if sys.platform == "darwin":
                icon.setIsMask(True)
            return icon
        return self.app.style().standardIcon(QStyle.StandardPixmap.SP_ComputerIcon)

    def start(self) -> None:
        self.tray.show()
        # The live log now lives in the dashboard (#/live). The Qt window is
        # a buried debug fallback: set MTGA_TRACKER_QT_LOG=1 to get it back.
        if os.environ.get("MTGA_TRACKER_QT_LOG") == "1":
            self.show_live_log()
        try:
            url = self.launcher.start_dashboard()
            self.log_window.append_text(f"Dashboard: {url}\n")
            self.launcher.start_updater(request_exit=self.signals.update_exit.emit)
            self._sync_update_action(self.updates.status())
            self.launcher.start_tracker(background=True)
            try:
                self._start_overlay(url)
            except Exception as exc:  # noqa: BLE001 - the overlay is optional
                # The tracker and dashboard already run; an overlay problem
                # must not report the whole app as failed or skip the browser.
                self.log_window.append_text(f"Overlay: could not start ({exc})\n")
            if not self.args.no_browser:
                QTimer.singleShot(350, self.open_dashboard)
        except Exception as exc:
            self.log_window.append_text(f"Application startup failed: {exc}\n")
            self.log_window.show()
            QMessageBox.critical(self.log_window, "Tapps Tracker", str(exc))

    def open_dashboard(self, fragment: str = "") -> None:
        try:
            self.launcher.open_dashboard(fragment)
        except Exception as exc:
            self.log_window.append_text(f"Could not open dashboard: {exc}\n")
            self.show_live_log()

    def open_deck_downloader(self) -> None:
        """Deck Finder lives inside the dashboard now (#/deck-finder)."""
        self.open_dashboard("/#/deck-finder")

    def open_live_log(self) -> None:
        """The Live Scoreboard lives in the dashboard (#/live)."""
        self.open_dashboard("/#/live")

    def open_replays(self) -> None:
        """The Replay list lives in the dashboard (#/replay)."""
        self.open_dashboard(replay_fragment(None))

    def open_last_replay(self) -> None:
        """Replay the newest finished game; the list when there is none yet."""
        self.open_dashboard(replay_fragment(newest_finished_game_id(self.launcher.db_path)))

    def show_live_log(self) -> None:
        """Show the legacy Qt log window (debug fallback; see start())."""
        self.log_window.show()
        self.log_window.raise_()
        self.log_window.activateWindow()

    def open_data_folder(self) -> None:
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(DATA_DIR)))

    def open_settings(self) -> None:
        """Settings live in the dashboard now (#/settings); the old Qt
        dialog stays as a fallback if the browser can't be opened."""
        try:
            self.launcher.open_dashboard("/#/settings")
            return
        except Exception as exc:
            self.log_window.append_text(f"⚠️ Could not open Settings page: {exc}\n")

        from .settings_dialog import open_settings_dialog

        try:
            if open_settings_dialog(self.log_window):
                self.log_window.append_text(
                    "⚙️ Settings saved — AI deck identification applies from the next game.\n"
                )
        except Exception as exc:
            self.log_window.append_text(f"⚠️ Could not open Settings: {exc}\n")

    def _start_overlay(self, dashboard_url: str) -> None:
        self.overlay.configure(dashboard_url)
        self._sync_overlay_action(self.overlay.status())
        if self.overlay.enabled:
            if self.overlay.start():
                self.log_window.append_text("Overlay: started\n")
            else:
                self.log_window.append_text(
                    f"Overlay: {self.overlay.status().get('error') or 'could not start'}\n"
                )
            self._sync_overlay_action(self.overlay.status())
        self._overlay_timer.start()

    def toggle_overlay(self) -> None:
        turn_on = not self.overlay.running_now
        status = self.overlay.set_enabled(turn_on)
        if turn_on and not status.get("running"):
            self.tray.showMessage(
                "Tapps Tracker",
                status.get("error") or "The overlay could not be started.",
                QSystemTrayIcon.MessageIcon.Warning,
                5000,
            )

    def open_overlay_settings(self) -> None:
        if not self.overlay.send("open-settings"):
            self.tray.showMessage(
                "Tapps Tracker",
                "Start the overlay first.",
                QSystemTrayIcon.MessageIcon.Information,
                3000,
            )

    def _poll_overlay(self) -> None:
        # Catches "Quit overlay" from the overlay's own tray so the check
        # mark (and the saved setting) follow it.
        self.overlay.refresh()

    def _sync_overlay_action(self, status: dict) -> None:
        available = bool(status.get("available"))
        running = bool(status.get("running"))
        self.overlay_action.setEnabled(available)
        self.overlay_settings_action.setEnabled(running)
        if not available:
            self.overlay_action.setText("Start Overlay (not in this build)")
        else:
            self.overlay_action.setText("Stop Overlay" if running else "Start Overlay")
        self.overlay_status_action.setText("Overlay: Running" if running else "Overlay: Stopped")
        self.overlay_status_action.setIcon(
            _status_dot_icon(self.STATUS_COLORS["tracker-running" if running else "tracker-stopped"])
        )

    # -- updates -------------------------------------------------------------

    def _sync_update_action(self, status: dict) -> None:
        """Mirror the updater's state in the tray (the dashboard pill reads
        the same manager through /api/update)."""
        self._last_update_status = dict(status or {})
        state = str(status.get("state") or "")
        version = status.get("latest_version") or ""
        action = self.update_action
        visible = not status.get("skipped") and state in (
            "available",
            "downloading",
            "ready",
            "installing",
        )
        action.setEnabled(state != "installing")
        if state == "available":
            action.setText(f"Update available: v{version}…")
        elif state == "downloading":
            fraction = (status.get("progress") or {}).get("fraction") or 0.0
            action.setText(f"Downloading update… {int(float(fraction) * 100)}%")
        elif state == "ready":
            action.setText(f"Restart to Update (v{version})")
        elif state == "installing":
            action.setText("Restarting…")
        action.setVisible(bool(visible))

        if state == "ready" and self._update_state not in (None, "ready", "installing"):
            self.tray.showMessage(
                "Tapps Tracker",
                f"Update v{version} is ready. Restart from this menu when you're done playing.",
                QSystemTrayIcon.MessageIcon.Information,
                8000,
            )
        if not self._announced_update_result:
            just = status.get("just_updated") or {}
            error = status.get("error") or {}
            if just.get("ok"):
                self._announced_update_result = True
                self.tray.showMessage(
                    "Tapps Tracker",
                    f"Updated to v{just.get('to')}.",
                    QSystemTrayIcon.MessageIcon.Information,
                    6000,
                )
            elif error.get("code") in (
                "install-failed",
                "install-not-applied",
                "blocked-by-windows",
            ):
                self._announced_update_result = True
                blocked = error.get("code") == "blocked-by-windows"
                self.tray.showMessage(
                    "Tapps Tracker",
                    (
                        "Windows Smart App Control blocked the update."
                        if blocked
                        else "The update could not be installed."
                    )
                    + " Open Tracker Settings for details.",
                    QSystemTrayIcon.MessageIcon.Warning,
                    8000,
                )
        self._update_state = state

    def update_action_triggered(self) -> None:
        status = self.updates.status()
        if status.get("state") != "ready" or not status.get("can_install"):
            self.open_dashboard("/#/settings")
            return
        self._install_update()

    def _install_update(self, *, force: bool = False) -> None:
        try:
            self.updates.request_install(force=force)
        except UpdateBlocked as exc:
            if exc.code == "game-in-progress":
                answer = QMessageBox.question(
                    self.log_window,
                    "Tapps Tracker",
                    "Finish your game first. Install the update after this game?\n\n"
                    "The tracker will be offline for about 10 seconds while it restarts.",
                    QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.Cancel,
                )
                if answer == QMessageBox.StandardButton.Yes:
                    self._request_install_quietly(when="idle")
            elif exc.code == "arena-running" and not force:
                answer = QMessageBox.question(
                    self.log_window,
                    "Tapps Tracker",
                    "Arena is open. The tracker will be offline for about 10 seconds; "
                    "don't start a match until it's back.\n\nRestart to update now?",
                    QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.Cancel,
                )
                if answer == QMessageBox.StandardButton.Yes:
                    self._install_update(force=True)
            else:
                QMessageBox.information(
                    self.log_window,
                    "Tapps Tracker",
                    "The update will be ready to install once the running "
                    f"{exc.code.replace('-', ' ')} job finishes.",
                )
        except UpdateError as exc:
            QMessageBox.information(self.log_window, "Tapps Tracker", str(exc))

    def _request_install_quietly(self, **kwargs: Any) -> bool:
        try:
            self.updates.request_install(**kwargs)
            return True
        except UpdateError:
            return False

    def quit_requested(self) -> None:
        """Quit; when a verified update is ready, offer to install it on the
        way out (no relaunch)."""
        status = self.updates.status()
        if status.get("state") == "ready" and status.get("can_install"):
            answer = QMessageBox.question(
                self.log_window,
                "Tapps Tracker",
                f"Update v{status.get('latest_version')} is ready. Install it and quit?",
                QMessageBox.StandardButton.Yes
                | QMessageBox.StandardButton.No
                | QMessageBox.StandardButton.Cancel,
            )
            if answer == QMessageBox.StandardButton.Cancel:
                return
            if answer == QMessageBox.StandardButton.Yes:
                self._quitting_for_update = True
                if self._request_install_quietly(force=True, relaunch=False):
                    # The updater quits the app (update_exit) once the
                    # installer is running, or after reporting why not.
                    return
                self._quitting_for_update = False
        self.app.quit()

    def _on_update_exit(self) -> None:
        """The updater asks the app to quit: the installer is running, or an
        "install and quit" was abandoned, which the user is told about first."""
        status = self.updates.status()
        error = status.get("error") or {}
        if self._quitting_for_update and status.get("state") == "error":
            QMessageBox.warning(
                self.log_window,
                "Tapps Tracker",
                "The update was not installed: "
                f"{error.get('message') or error.get('code') or 'unknown error'}\n\n"
                "Tapps Tracker will quit now. You can install the update the next time "
                "it runs.",
            )
        self.app.quit()

    def toggle_tracker(self) -> None:
        if self.launcher.tracker_is_running:
            self.toggle_tracker_action.setEnabled(False)
            self.launcher.stop_tracker()
        else:
            self.toggle_tracker_action.setEnabled(False)
            self.launcher.start_tracker(background=True)

    def _update_status(self, status: str) -> None:
        if status.startswith("tracker-"):
            self.status_action.setText(self.STATUS_LABELS.get(status, status))
            color = self.STATUS_COLORS.get(status, self.STATUS_COLORS["tracker-stopped"])
            self.status_action.setIcon(_status_dot_icon(color))
            running = status in {"tracker-starting", "tracker-running"}
            self.toggle_tracker_action.setText("Stop Tracking" if running else "Start Tracking")
            self.toggle_tracker_action.setEnabled(status not in {"tracker-starting"})
            if status == "tracker-error":
                self.tray.showMessage(
                    "Tapps Tracker",
                    "Tracking stopped. Open the live log for details.",
                    QSystemTrayIcon.MessageIcon.Warning,
                    5000,
                )

    def _tray_activated(self, reason: QSystemTrayIcon.ActivationReason) -> None:
        # macOS opens the registered context menu automatically. Manually
        # popping it there creates a second, overlapping copy of the menu.
        if sys.platform == "darwin":
            return
        if reason not in (
            QSystemTrayIcon.ActivationReason.Trigger,
            QSystemTrayIcon.ActivationReason.Context,
        ):
            return
        self.menu.popup(self._tray_menu_position())

    def _tray_menu_position(self) -> QPoint:
        """Open the menu above the cursor when it would not fit below it —
        the tray sits at the bottom of the screen on Windows, and a menu
        opened downward from there loses Quit under the taskbar."""
        cursor = QCursor.pos()
        size = self.menu.sizeHint()
        screen = QApplication.screenAt(cursor) or QApplication.primaryScreen()
        if screen is None:
            return cursor
        area = screen.availableGeometry()
        x, y = tray_menu_origin(
            (cursor.x(), cursor.y()),
            (size.width(), size.height()),
            (area.left(), area.top(), area.right(), area.bottom()),
        )
        return QPoint(x, y)

    def shutdown(self) -> None:
        if self._shutting_down:
            return
        self._shutting_down = True
        self.toggle_tracker_action.setEnabled(False)
        self._overlay_timer.stop()
        self.overlay.stop()
        self.updates.stop()
        self.launcher.shutdown()
        self.tray.hide()


def _install_ctrl_c_quit(app: QApplication) -> Optional[Callable[[], None]]:
    """Source runs: Ctrl+C in the launching terminal quits like the menu's
    Quit, running the normal shutdown.

    Without this, Python raises KeyboardInterrupt inside whatever Qt callback
    runs next, and PyQt aborts the process. Nothing polls: the OS writes the
    signal number to a socket, which wakes the Qt event loop so Python's
    handler runs. A second Ctrl+C during shutdown is ignored. Frozen builds
    have no terminal and skip this. The sockets and notifier are kept on the
    app; garbage-collecting them would leave Ctrl+C writing to a closed
    socket. Returns a function that restores the previous handlers (tests)."""
    if getattr(sys, "frozen", False):
        return None
    reader, writer = socket.socketpair()
    try:
        reader.setblocking(False)
        writer.setblocking(False)
        previous_fd = signal.set_wakeup_fd(writer.fileno())
        previous_handler = signal.signal(signal.SIGINT, lambda *_: app.quit())
    except (OSError, ValueError):  # not the main thread, or no SIGINT here
        reader.close()
        writer.close()
        return None

    def drain() -> None:
        # Python runs the SIGINT handler (app.quit) as soon as this slot
        # gives it control; the socket's bytes only need clearing.
        try:
            reader.recv(64)
        except OSError:
            pass

    notifier = QSocketNotifier(reader.fileno(), QSocketNotifier.Type.Read, app)
    notifier.activated.connect(drain)

    def restore() -> None:
        notifier.setEnabled(False)
        notifier.deleteLater()
        signal.signal(signal.SIGINT, previous_handler)
        signal.set_wakeup_fd(previous_fd)
        reader.close()
        writer.close()
        app._mtga_ctrl_c = None

    app._mtga_ctrl_c = (reader, writer, notifier, drain, restore)
    return restore


def run_menu_app(args: Any) -> int:
    _set_macos_process_name(_APP_NAME)
    raise_open_file_limit()
    QApplication.setApplicationName(_APP_NAME)
    QApplication.setApplicationDisplayName(_APP_NAME)
    QApplication.setOrganizationName(_APP_NAME)
    app = QApplication.instance() or QApplication([])
    after_update = bool(getattr(args, "after_update", False))
    instance_lock = _acquire_instance_lock(30000 if after_update else 0)
    if instance_lock is None:
        if getattr(args, "login_start", False) or after_update:
            return 0
        # Windowed builds have no console — tell the user visibly. This is
        # the path hit when relaunching before the old process finishes
        # shutting down.
        QMessageBox.information(
            None,
            "Tapps Tracker",
            "Tapps Tracker is already running — look for its icon in the "
            "menu bar (macOS) or system tray (Windows).\n\n"
            "If you just quit it, wait a few seconds and try again.",
        )
        return 0
    # QApplication owns the lifetime of the lock for the complete event loop.
    app._mtga_instance_lock = instance_lock
    app.setApplicationName("Tapps Tracker")
    app.setApplicationDisplayName("Tapps Tracker")
    app.setOrganizationName("Tapps Tracker")
    app_icon = QIcon(str(_ASSET_DIR / "app-icon.png"))
    if not app_icon.isNull():
        app.setWindowIcon(app_icon)
    app.setQuitOnLastWindowClosed(False)
    # Before start(): a Ctrl+C while starting waits in the socket and quits
    # once the event loop runs.
    _install_ctrl_c_quit(app)
    controller = MenuBarController(app, args)
    controller.start()
    return app.exec()


def show_instance_message(message: str, *, title: str = "Tapps Tracker") -> None:
    """Show a startup message in windowed builds that have no console."""
    QApplication.setApplicationName(_APP_NAME)
    QApplication.setApplicationDisplayName(_APP_NAME)
    app = QApplication.instance() or QApplication([])
    QMessageBox.information(None, title, message)
