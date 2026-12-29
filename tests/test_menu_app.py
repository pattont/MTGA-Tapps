from pathlib import Path

import pytest
from PyQt6.QtGui import QImage

from mtga_tracker import menu_app


class _FakeSetProgName:
    def __init__(self):
        self.argtypes = None
        self.restype = object()
        self.calls = []

    def __call__(self, value):
        self.calls.append(value)


def test_set_macos_process_name_uses_native_program_name(monkeypatch):
    setter = _FakeSetProgName()
    library = type("FakeLibrary", (), {"setprogname": setter})()
    monkeypatch.setattr(menu_app.sys, "platform", "darwin")
    monkeypatch.setattr(menu_app.ctypes, "CDLL", lambda _name: library)

    menu_app._set_macos_process_name("Tapps Tracker")

    assert setter.calls == [b"Tapps Tracker"]
    assert setter.argtypes == [menu_app.ctypes.c_char_p]
    assert setter.restype is None


def test_set_macos_process_name_is_noop_off_macos(monkeypatch):
    monkeypatch.setattr(menu_app.sys, "platform", "linux")
    monkeypatch.setattr(
        menu_app.ctypes,
        "CDLL",
        lambda _name: (_ for _ in ()).throw(AssertionError("must not load native library")),
    )

    menu_app._set_macos_process_name("Tapps Tracker")


class _FakeLock:
    def __init__(self, path, *, acquired):
        self.path = path
        self.acquired = acquired
        self.timeout = None

    def tryLock(self, timeout):  # noqa: N802 - Qt API
        self.timeout = timeout
        return self.acquired


def test_instance_lock_is_shared_per_user(monkeypatch, tmp_path):
    created = []

    def make_lock(path):
        lock = _FakeLock(path, acquired=True)
        created.append(lock)
        return lock

    monkeypatch.setattr(menu_app.tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setattr(menu_app.os, "getuid", lambda: 501)
    monkeypatch.setattr(menu_app, "QLockFile", make_lock)

    lock = menu_app._acquire_instance_lock()

    assert lock is created[0]
    assert lock.path == str(tmp_path / "mtga-tracker-501.lock")
    assert lock.timeout == 0


def test_instance_lock_rejects_duplicate_launcher(monkeypatch):
    monkeypatch.setattr(
        menu_app,
        "QLockFile",
        lambda _path: _FakeLock(_path, acquired=False),
    )

    assert menu_app._acquire_instance_lock() is None


class _FakeTooltipTray:
    def __init__(self):
        self.tooltip = None

    def setToolTip(self, tooltip):  # noqa: N802 - Qt API
        self.tooltip = tooltip


def test_tray_tooltip_uses_application_identity():
    tray = _FakeTooltipTray()

    menu_app._set_tray_tooltip(tray)

    assert tray.tooltip == "Tapps Tracker"


class _FakeMenu:
    def __init__(self):
        self.popup_positions = []

    def popup(self, position):
        self.popup_positions.append(position)


def test_tray_click_uses_native_context_menu_on_macos(monkeypatch):
    fake_controller = type("FakeController", (), {"menu": _FakeMenu()})()
    monkeypatch.setattr(menu_app.sys, "platform", "darwin")
    monkeypatch.setattr(
        menu_app.QCursor,
        "pos",
        lambda: (_ for _ in ()).throw(AssertionError("must not manually open menu")),
    )

    menu_app.MenuBarController._tray_activated(
        fake_controller,
        menu_app.QSystemTrayIcon.ActivationReason.Trigger,
    )

    assert fake_controller.menu.popup_positions == []


def test_tray_click_manually_opens_menu_off_macos(monkeypatch):
    position = object()
    fake_controller = type(
        "FakeController",
        (),
        {"menu": _FakeMenu(), "_tray_menu_position": lambda self: position},
    )()
    monkeypatch.setattr(menu_app.sys, "platform", "linux")

    for reason in (
        menu_app.QSystemTrayIcon.ActivationReason.Trigger,
        menu_app.QSystemTrayIcon.ActivationReason.Context,
    ):
        menu_app.MenuBarController._tray_activated(fake_controller, reason)

    # Left and right click both open it, where _tray_menu_position says.
    assert fake_controller.menu.popup_positions == [position, position]


class _FakeTrayIcon:
    def __init__(self, _path):
        self.mask_values = []

    def isNull(self):  # noqa: N802 - Qt API
        return False

    def setIsMask(self, value):  # noqa: N802 - Qt API
        self.mask_values.append(value)


def test_tray_icon_is_adaptive_mask_on_macos(monkeypatch):
    icon = _FakeTrayIcon("unused")
    monkeypatch.setattr(menu_app.sys, "platform", "darwin")
    monkeypatch.setattr(menu_app, "QIcon", lambda _path: icon)

    result = menu_app.MenuBarController._tray_icon(object())

    assert result is icon
    assert icon.mask_values == [True]


def test_tray_icon_is_not_forced_to_mask_off_macos(monkeypatch):
    icon = _FakeTrayIcon("unused")
    monkeypatch.setattr(menu_app.sys, "platform", "linux")
    monkeypatch.setattr(menu_app, "QIcon", lambda _path: icon)

    result = menu_app.MenuBarController._tray_icon(object())

    assert result is icon
    assert icon.mask_values == []


def test_runtime_app_icon_has_transparent_corners():
    asset_path = Path(menu_app.__file__).resolve().parent / "assets" / "app-icon.png"
    image = QImage(str(asset_path))

    assert not image.isNull()
    assert image.width() == 1024
    assert image.height() == 1024
    assert image.hasAlphaChannel()
    assert image.pixelColor(0, 0).alpha() == 0
    assert image.pixelColor(image.width() - 1, image.height() - 1).alpha() == 0
    assert image.pixelColor(image.width() // 2, image.height() // 2).alpha() == 255


def test_replay_fragment_targets_list_or_game():
    assert menu_app.replay_fragment(None) == "/#/replay"
    assert menu_app.replay_fragment("") == "/#/replay"
    assert menu_app.replay_fragment("abc-1") == "/#/replay/abc-1"
    assert menu_app.replay_fragment("a/b c") == "/#/replay/a%2Fb%20c"


def test_newest_finished_game_id_requires_events_and_an_end_time(tmp_path):
    import sqlite3

    db_path = tmp_path / "tracker.sqlite3"
    assert menu_app.newest_finished_game_id(db_path) is None
    with sqlite3.connect(db_path) as conn:
        conn.execute("CREATE TABLE games (id TEXT PRIMARY KEY, started_at TEXT, ended_at TEXT)")
        conn.execute("CREATE TABLE game_events (game_id TEXT)")
        conn.executemany(
            "INSERT INTO games VALUES (?, ?, ?)",
            [
                ("old", "2026-01-01T10:00:00", "2026-01-01T10:10:00"),
                ("new", "2026-01-02T10:00:00", "2026-01-02T10:10:00"),
                ("no-events", "2026-01-02T12:00:00", "2026-01-02T12:10:00"),
                ("running", "2026-01-03T10:00:00", None),
            ],
        )
        conn.commit()
        assert menu_app.newest_finished_game_id(db_path) is None
        conn.execute("INSERT INTO game_events VALUES ('old'), ('new'), ('running')")
    assert menu_app.newest_finished_game_id(db_path) == "new"


def test_newest_finished_game_id_tolerates_a_database_without_games(tmp_path):
    import sqlite3

    db_path = tmp_path / "empty.sqlite3"
    sqlite3.connect(db_path).close()
    assert menu_app.newest_finished_game_id(db_path) is None


@pytest.fixture
def tray_controller(monkeypatch, tmp_path):
    from types import SimpleNamespace

    from PyQt6.QtWidgets import QApplication

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    monkeypatch.setenv("MTGA_TRACKER_DISABLE_UPDATES", "1")
    application = QApplication.instance() or QApplication([])
    args = SimpleNamespace(
        host="127.0.0.1",
        port=0,
        db=tmp_path / "t.sqlite3",
        log_path=None,
        no_browser=True,
        after_update=False,
        updated_from=None,
        update_failed=None,
    )
    return menu_app.MenuBarController(application, args)


def test_windows_clicks_open_one_destination(tray_controller, monkeypatch):
    from PyQt6.QtTest import QTest

    c = tray_controller
    reason = menu_app.QSystemTrayIcon.ActivationReason
    opened, popups = [], []
    position = menu_app.QPoint(110, 220)
    monkeypatch.setattr(menu_app.sys, "platform", "win32")
    monkeypatch.setattr(c.app, "doubleClickInterval", lambda: 15)
    monkeypatch.setattr(c.menu, "popup", popups.append)
    monkeypatch.setattr(c, "open_dashboard", lambda: opened.append("dashboard"))
    monkeypatch.setattr(c, "_tray_menu_position", lambda: position)

    c._tray_activated(reason.Trigger)
    assert c._single_click.isActive() and not popups
    c._tray_activated(reason.DoubleClick)
    assert not c._single_click.isActive() and opened == ["dashboard"] and not popups
    c._tray_activated(reason.Trigger)
    c._tray_activated(reason.Context)
    assert popups == [position] and not c._single_click.isActive()
    c._tray_activated(reason.Trigger)
    monkeypatch.setattr(c, "_tray_menu_position", lambda: menu_app.QPoint(999, 999))
    QTest.qWait(60)
    assert popups == [position, position] and opened == ["dashboard"]


def _menu_items(menu):
    for action in menu.actions():
        if not action.isSeparator():
            yield action
        if action.menu():
            yield from _menu_items(action.menu())


def test_menu_layout_is_independent_of_game_and_draft_state(tray_controller):
    c = tray_controller
    prompts = c.review_prompts
    items = list(_menu_items(c.menu))
    labels = [action.text() for action in items]
    assert "Bookmark Now" not in labels and "Review Last Game" not in labels
    assert prompts.resume_action in items and not prompts.resume_action.isEnabled()
    prompts.drafts.extend([object(), object()])
    prompts._update_resume()
    assert prompts.resume_action.isEnabled()
    assert all(action.isVisible() for action in items)
    assert [action.text() for action in _menu_items(c.menu)] == labels
    prompts.drafts.clear()
    prompts._update_resume()
    assert not prompts.resume_action.isEnabled() and prompts.resume_action.isVisible()


def test_tray_actions_open_their_dashboard_pages(tray_controller, monkeypatch):
    opened = []
    monkeypatch.setattr(tray_controller, "open_dashboard", opened.append)
    actions = {a.text(): a for a in _menu_items(tray_controller.menu)}
    for name, route in {
        "Live Scoreboard": "/#/live",
        "Dashboard": "",
        "Watch Last Replay": "/#/replay",  # No recordings yet.
        "All Games": "/#/games",
        "Replays": "/#/replay",
        "Review": "/#/review",
        "All Decks": "/#/decks",
        "Deck Finder": "/#/deck-finder",
        "Deck Manager (Beta)": "/#/deck-manager",
        "Overlay Settings…": "/#/settings?section=settings-overlay",
        "Send Feedback…": "/?feedback=1",
    }.items():
        actions[name].trigger()
        assert opened.pop() == route


def test_overlay_controls_keep_their_place_and_send_only_while_running(
    tray_controller, monkeypatch
):
    c = tray_controller
    sent = []
    monkeypatch.setattr(c.overlay, "send", lambda request: sent.append(request) or True)
    for running in (False, True, False):
        c._sync_overlay_action({"running": running, "available": True})
        for action in c.overlay_controls:
            assert action.isVisible() and action.isEnabled() == running
            if running:
                action.trigger()
    assert sent == ["show", "hide", "open-settings"]


def test_browser_refusal_shows_manual_url_or_settings_fallback(tray_controller, monkeypatch):
    from types import SimpleNamespace

    from mtga_tracker import settings_dialog

    c = tray_controller
    shown = []
    c.launcher.dashboard_server = SimpleNamespace(server_address=("127.0.0.1", 9321))
    monkeypatch.setattr(c.launcher, "open_dashboard", lambda fragment: False)
    monkeypatch.setattr(c, "show_live_log", lambda: shown.append("log"))
    monkeypatch.setattr(
        settings_dialog, "open_settings_dialog", lambda parent: shown.append("settings")
    )
    c.open_dashboard("/#/live")
    assert "http://127.0.0.1:9321/#/live" in c.log_window.log_view.toPlainText()
    c.open_settings()
    assert shown == ["log", "settings"]


def test_tracker_error_stays_in_menu_until_retry(tray_controller, monkeypatch, tmp_path):
    c = tray_controller
    monkeypatch.setattr(c.tray, "showMessage", lambda *args: None)
    c.launcher.log_path = tmp_path / "missing.log"
    c.launcher.start_tracker(background=False)
    assert c.status_action.text() == "Tracker: Error"
    assert c.toggle_tracker_action.text() == "Start Tracking"
    assert c.toggle_tracker_action.isEnabled()
    c._update_status("tracker-starting")
    assert c.status_action.text() == "Tracker: Starting"


def test_updates_item_requires_a_visible_restart_offer(tray_controller, monkeypatch):
    c = tray_controller
    opened = []
    ready = {"state": "ready", "latest_version": "1.2.3", "can_install": True}
    monkeypatch.setattr(c.updates, "status", lambda: ready)
    monkeypatch.setattr(c, "open_dashboard", opened.append)
    monkeypatch.setattr(c, "_install_update", lambda: opened.append("install"))
    c.update_action.trigger()
    c._sync_update_action({**ready, "skipped": True})
    c.update_action.trigger()
    c._sync_update_action(ready)
    c.update_action.trigger()
    assert opened == ["/#/settings?section=settings-updates"] * 2 + ["install"]


def test_tray_update_item_mirrors_the_updater(tray_controller, monkeypatch):
    controller = tray_controller
    messages = []
    monkeypatch.setattr(controller.tray, "showMessage", lambda *a: messages.append(a[1]))
    action = controller.update_action
    assert action.isVisible() and action.text() == "Updates…"

    controller._sync_update_action({"state": "available", "latest_version": "0.6.6"})
    assert action.isVisible() and action.text() == "Update available: v0.6.6…"
    controller._sync_update_action(
        {"state": "downloading", "latest_version": "0.6.6", "progress": {"fraction": 0.42}}
    )
    assert action.text() == "Downloading update… 42%"
    controller._sync_update_action({"state": "ready", "latest_version": "0.6.6"})
    assert action.text() == "Restart to Update (v0.6.6)"
    assert messages and "ready" in messages[0]
    controller._sync_update_action({"state": "installing", "latest_version": "0.6.6"})
    assert action.text() == "Restarting…"
    controller._sync_update_action({"state": "up_to_date"})
    assert action.isVisible() and action.text() == "Updates…"
    # The tracker-status slot is still a method (an attribute once shadowed it).
    controller._update_status("tracker-running")
    assert controller.status_action.text() == "Tracker: Running"


def test_abandoned_install_and_quit_is_reported_then_quits(monkeypatch, tmp_path):
    from types import SimpleNamespace

    from PyQt6.QtWidgets import QApplication

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    monkeypatch.setenv("MTGA_TRACKER_DISABLE_UPDATES", "1")
    application = QApplication.instance() or QApplication([])
    args = SimpleNamespace(
        host="127.0.0.1",
        port=0,
        db=tmp_path / "t.sqlite3",
        log_path=None,
        no_browser=True,
        after_update=False,
        updated_from=None,
        update_failed=None,
    )
    controller = menu_app.MenuBarController(application, args)
    warnings, quits = [], []
    monkeypatch.setattr(menu_app.QMessageBox, "warning", lambda *a: warnings.append(a[2]))
    monkeypatch.setattr(controller.app, "quit", lambda: quits.append(True))
    controller.updates = SimpleNamespace(
        status=lambda: {
            "state": "error",
            "error": {"code": "backup-failed", "message": "disk full"},
        }
    )
    controller._quitting_for_update = True
    controller._on_update_exit()
    assert quits == [True] and "disk full" in warnings[0]
    # A successful hand-off quits without a message.
    controller.updates = SimpleNamespace(status=lambda: {"state": "installing", "error": None})
    controller._on_update_exit()
    assert quits == [True, True] and len(warnings) == 1


def test_ctrl_c_quits_through_the_event_loop(monkeypatch):
    import gc
    import os
    import signal
    import time

    from PyQt6.QtWidgets import QApplication

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    application = QApplication.instance() or QApplication([])
    quits = []
    monkeypatch.setattr(application, "quit", lambda: quits.append(True))
    assert menu_app._install_ctrl_c_quit(application) is not None
    # run_menu_app drops the return value; the sockets must survive that.
    gc.collect()
    restore = application._mtga_ctrl_c[-1]
    try:
        # No KeyboardInterrupt: the signal only wakes the event loop.
        os.kill(os.getpid(), signal.SIGINT)
        deadline = time.monotonic() + 2
        while not quits and time.monotonic() < deadline:
            application.processEvents()
            time.sleep(0.01)
    finally:
        restore()
    assert quits == [True]
    assert signal.getsignal(signal.SIGINT) is signal.default_int_handler


def test_ctrl_c_handler_is_skipped_in_frozen_builds(monkeypatch):
    import signal

    from PyQt6.QtWidgets import QApplication

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    application = QApplication.instance() or QApplication([])
    monkeypatch.setattr(menu_app.sys, "frozen", True, raising=False)
    assert menu_app._install_ctrl_c_quit(application) is None
    assert signal.getsignal(signal.SIGINT) is signal.default_int_handler


def test_desktop_game_review_queued_from_tracker_and_saved_once(monkeypatch, tmp_path):
    from threading import Thread

    from PyQt6.QtCore import Qt
    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication, QPushButton, QScrollArea

    from mtga_tracker import post_game_review, settings
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    db = _db(tmp_path, [_g(key, "2026-12-01T10:00:00") for key in "abcd"])
    signals = menu_app.AppSignals()
    opened = []
    prompts = menu_app.PostGamePrompts(db, QIcon(), opened.append)
    signals.review_game.connect(prompts.game_changed)
    worker = Thread(target=signals.review_game.emit, args=("a",))
    worker.start()
    worker.join()
    assert prompts.current is None
    app.processEvents()
    dialog = prompts.current
    assert dialog.isVisible() and not dialog.isModal()
    assert dialog.windowFlags() & Qt.WindowType.FramelessWindowHint
    assert dialog.testAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
    assert dialog.findChild(QScrollArea).horizontalScrollBar().maximum() == 0
    assert not dialog.save_button.isEnabled()
    dialog.chips["Bad keep"].click()
    dialog.note.setPlainText("Should have mulliganed.")
    dialog.findChild(QPushButton, "settings").click()
    assert opened == ["/#/settings?section=settings-post-game-review"]
    assert dialog.isVisible() and not dialog.windowFlags() & Qt.WindowType.WindowStaysOnTopHint
    dialog.save_button.click()
    assert not dialog.isVisible()
    saved = post_game_review.load(db, "a")
    assert saved.picked == {"Bad keep"} and saved.note == "Should have mulliganed."
    prompts.game_changed("a")
    assert not prompts.current.isVisible()

    settings.save_post_game_review(False)
    prompts.game_changed("b")
    assert prompts.current is None
    settings.save_post_game_review(True)
    prompts.game_changed("c")
    untouched = prompts.current
    prompts.game_changed(None)
    assert not untouched.isVisible()
    prompts.game_changed("d")
    draft = prompts.current
    draft.note.setPlainText("Draft")
    prompts.game_changed(None)
    assert prompts.current is draft and draft.isVisible()
    assert not prompts.resume_action.isEnabled()
    prompts.reopen("a")
    assert not draft.isVisible() and not prompts.resume_action.isEnabled()
    prompts.current.reject()
    assert not draft.isVisible() and prompts.resume_action.isEnabled()
    prompts.resume_action.trigger()
    assert draft.isVisible() and draft.note.toPlainText() == "Draft"
    assert prompts.resume_action.isVisible() and not prompts.resume_action.isEnabled()
    draft.findChild(QPushButton, "close").click()
    assert draft.isVisible() and draft.discard.isVisible()
    draft.keep.click()
    assert draft.note.toPlainText() == "Draft"
    draft.close()
    assert draft.discard.isVisible()
    draft.discard.click()
    assert not draft.isVisible()
    assert not prompts.drafts
    assert not post_game_review.load(db, "d").note


def test_post_game_deck_editor_saves_only_explicit_corrections(monkeypatch, tmp_path):
    import sqlite3

    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication, QLabel

    from mtga_tracker import post_game_review
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    deck = "Golgari Midrange (My version)"
    db = _db(tmp_path, [_g(key, "2026-12-01T10:00:00", deck=deck) for key in "abcd"])
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO cards (id, name, first_seen_at, color_identity) "
            "VALUES (1, 'Overgrown Tomb', '2026-12-01', 'BG')"
        )
        conn.execute(
            "INSERT INTO game_deck_cards (game_id, participant_id, card_id, arena_id, "
            "display_name, type_category, deck_zone, quantity) "
            "VALUES ('a', 'p-a', 1, 1, 'Overgrown Tomb', 'Land', 'deck', 4)"
        )
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    prompts.game_changed("a")
    app.processEvents()
    dialog = prompts.current
    editor = dialog.opponent

    def visible_colors(dialog, name):
        return [
            pip.accessibleName() for pip in dialog.findChildren(QLabel, name) if pip.isVisible()
        ]

    assert dialog.findChild(QLabel, "deckName").text() == deck
    assert dialog.findChild(QLabel, "you").height() == dialog.findChild(QLabel, "them").height()
    assert editor.change.accessibleName() == "Edit opponent deck" and not editor.change.text()
    assert not editor.change.icon().isNull()
    assert visible_colors(dialog, "deckColor") == ["Black", "Green"]
    assert visible_colors(dialog, "opponentColor") == ["White", "Blue"]
    assert editor.preview.text() == "Azorius Lifegain"
    editor.change.click()
    assert editor.kind.selectedText() == "Lifegain"
    assert not dialog.save_button.isEnabled()
    editor.kind.setText("Control")
    assert dialog.save_button.isEnabled()
    editor.change.click()
    assert not dialog.save_button.isEnabled()
    dialog.note.setPlainText("Kept a slow hand")
    dialog.save_button.click()
    assert post_game_review.load(db, "a").opponent.user_name is None

    prompts.game_changed("b")
    dialog = prompts.current
    assert not visible_colors(dialog, "deckColor")
    dialog.opponent.change.click()
    dialog.opponent.kind.setText("Tempo")
    dialog.reject()
    assert post_game_review.load(db, "b").opponent.user_name is None

    prompts.game_changed("c")
    dialog = prompts.current
    editor = dialog.opponent
    editor.change.click()
    editor.colors["W"].click()
    editor.kind.setText("Tempo")
    assert editor.preview.text() == "Mono-Blue Tempo"
    assert visible_colors(dialog, "opponentColor") == ["Blue"]
    assert dialog.save_button.isEnabled()
    dialog.save_button.click()
    assert not dialog.isVisible()
    assert post_game_review.load(db, "c").opponent.user_name == "Mono-Blue Tempo"

    prompts.game_changed("d")
    dialog = prompts.current
    dialog.opponent.change.click()
    dialog.opponent.colors["U"].click()
    assert dialog.save_button.isEnabled()
    dialog.save_button.click()
    assert post_game_review.load(db, "d").opponent.user_name == "Mono-White Lifegain"


def test_game_review_uses_arena_display_and_keeps_dialog_inside_it(monkeypatch):
    from types import SimpleNamespace
    from PyQt6.QtCore import QPoint, QRect, QSize
    from mtga_tracker import arena_window

    def screen(rect, scale):
        return SimpleNamespace(
            geometry=lambda: rect, availableGeometry=lambda: rect, devicePixelRatio=lambda: scale
        )

    primary = screen(QRect(0, 0, 1920, 1080), 1)
    retina = screen(QRect(-1440, -200, 1440, 900), 2)
    gui = SimpleNamespace(platformName=lambda: "cocoa", screens=lambda: [primary, retina])
    monkeypatch.setattr(arena_window, "QGuiApplication", gui)
    window = QRect(-1400, -120, 1000, 700)
    monkeypatch.setattr(arena_window, "_mac_bounds", lambda: window)
    area, center = arena_window.placement()
    assert area == retina.geometry() and center == window.center()
    size = QSize(564, 560)
    assert QRect(arena_window.centered(area, center, size), size).center() == center
    assert arena_window.centered(area, area.topLeft(), size) == area.topLeft()
    assert (
        QRect(arena_window.centered(area, area.bottomRight(), size), size).bottomRight()
        == area.bottomRight()
    )
    window = retina.geometry()
    assert arena_window.placement() == (window, window.center())
    # Windows preserves the monitor's native origin but scales its local coordinates.
    secondary = screen(QRect(1920, 0, 1280, 720), 1.5)
    gui.platformName = lambda: "windows"
    gui.screens = lambda: [primary, secondary]
    monkeypatch.setattr(arena_window, "_windows_bounds", lambda: QRect(2070, 30, 1500, 900))
    assert arena_window.placement() == (secondary.geometry(), QPoint(2519, 319))


def test_review_prefers_visible_arena_over_other_spaces_and_ignores_mac_helpers():
    from PyQt6.QtCore import QRect
    from mtga_tracker.arena_window import _mac_game_window

    helpers = [(QRect(0, 0, 3200, 30), True), (QRect(0, 1300, 500, 500), True)]
    fullscreen = QRect(0, 0, 3200, 1800)
    windowed = QRect(-1680, -730, 1440, 900)
    assert _mac_game_window(helpers) is None
    assert _mac_game_window(helpers + [(fullscreen, False)]) == fullscreen
    assert _mac_game_window(helpers + [(fullscreen, False), (windowed, True)]) == windowed


def test_review_uses_fullscreen_overlay_level_before_and_after_qt_show(monkeypatch):
    from unittest.mock import Mock

    from PyQt6.QtCore import QPoint
    from mtga_tracker import arena_window

    gui = Mock()
    gui.platformName.return_value = "cocoa"
    gui.primaryScreen().geometry().height.return_value = 1800
    monkeypatch.setattr(arena_window, "QGuiApplication", gui)
    mac = Mock()
    mac.cg.CGShieldingWindowLevel.return_value = 12345
    monkeypatch.setattr(arena_window, "_Cocoa", lambda: mac)
    dialog = Mock()
    dialog.winId.return_value = 10
    calls = []

    def send(obj, selector, result=None, *args):
        if selector == b"window":
            assert obj == 10
            return 20
        assert obj == 20
        if selector == b"styleMask":
            return 0x0E  # Qt's initial style, also restored by Qt on show.
        if selector != b"setFrameTopLeftPoint:":
            calls.append((selector, args[0].value if args else None))

    mac.call.side_effect = send
    for before_show in (True, False):
        calls.clear()
        dialog.isVisible.return_value = not before_show
        arena_window.position_panel(dialog, QPoint(200, 100), before_show=before_show)
        assert (b"setStyleMask:", 0x8E) in calls
        assert (b"setHidesOnDeactivate:", False) in calls
        assert (b"setCollectionBehavior:", 0x151) in calls
        assert (b"setLevel:", 12345) in calls
        if before_show:
            assert (b"orderFrontRegardless", None) not in calls
        else:
            assert calls[-1] == (b"orderFrontRegardless", None)


def test_review_recenters_after_show_and_cancels_pending_move_on_hide(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from PyQt6.QtCore import QPoint, QRect
    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication
    from mtga_tracker import arena_window, post_game_dialog
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    db = _db(tmp_path, [_g("a", "2026-12-01T10:00:00")])
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    monkeypatch.setattr(
        post_game_dialog, "QGuiApplication", SimpleNamespace(platformName=lambda: "cocoa")
    )
    area = QRect(0, 0, 1920, 1080)
    monkeypatch.setattr(arena_window, "arena_placement", lambda: (area, area.center()))
    prompts.game_changed("a")
    app.processEvents()
    dialog = prompts.current
    assert dialog._placement_check.isActive()
    dialog.move(QPoint(2100, 300))
    # If the native lookup drops out, keep the game display already found.
    monkeypatch.setattr(arena_window, "arena_placement", lambda: None)
    dialog._placement_check.timeout.emit()
    assert dialog.frameGeometry().center() == area.center()
    # If a Space transition finishes during show, use the settled position.
    area = QRect(-1800, -955, 1800, 3200)
    monkeypatch.setattr(arena_window, "arena_placement", lambda: (area, area.center()))
    dialog._placement_check.timeout.emit()
    assert dialog.frameGeometry().center() == area.center()
    prompts.game_changed(None)
    assert not dialog._placement_check.isActive()
    assert not dialog.isVisible()


def test_review_deck_types_stay_inside_panel_and_reopen_preserves_edits(monkeypatch, tmp_path):
    from PyQt6.QtCore import Qt
    from PyQt6.QtGui import QIcon
    from PyQt6.QtTest import QTest
    from PyQt6.QtWidgets import QApplication
    from mtga_tracker import post_game_review, settings
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    db = _db(tmp_path, [_g("a", "2026-12-01T10:00:00")])
    monkeypatch.setattr(
        post_game_review, "type_suggestions", lambda *_: ("Auras", "Control", "Tempo")
    )
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    prompts.game_changed("a")
    prompts.current.reject()
    prompts.reopen("a")
    dialog = prompts.current
    app.processEvents()
    assert dialog.isVisible()
    editor = dialog.opponent
    editor.change.click()
    app.processEvents()
    QTest.mouseClick(editor.suggest, Qt.MouseButton.LeftButton)
    app.processEvents()
    choices = editor.types
    assert choices.isVisible() and choices.window() is dialog
    assert dialog.rect().contains(choices.geometry())
    assert choices.y() >= editor.kind.mapTo(dialog, editor.kind.rect().bottomLeft()).y()
    QTest.mouseClick(
        choices.viewport(),
        Qt.MouseButton.LeftButton,
        pos=choices.visualItemRect(choices.item(1)).center(),
    )
    assert editor.kind.text() == "Control" and not choices.isVisible()
    editor.kind.selectAll()
    QTest.keyClicks(editor.kind, "aur")
    assert choices.isVisible() and choices.count() == 1
    QTest.keyClick(editor.kind, Qt.Key.Key_Return)
    assert editor.kind.text() == "Auras"
    editor.suggest.click()
    QTest.keyClick(editor.kind, Qt.Key.Key_Escape)
    assert dialog.isVisible() and not choices.isVisible()
    dialog.note.setPlainText("In progress")
    prompts.reopen("a")
    assert prompts.current is dialog and dialog.note.toPlainText() == "In progress"
    prompts.game_changed(None)
    prompts.reopen("a")
    assert prompts.current is dialog and not prompts.drafts
    dialog.save_button.click()
    settings.save_post_game_review(False)
    prompts.reopen("a")
    assert prompts.current is not dialog and prompts.current.isVisible()
    assert prompts.current.note.toPlainText() == "In progress"
    assert prompts.current.opponent.preview.text() == "Azorius Auras"
    prompts.current.reject()


@pytest.mark.parametrize("reason", ["Flood", "Too many lands", None])
def test_post_game_flood_badge_is_independent_of_suggested_reason(reason, monkeypatch):
    from PyQt6.QtWidgets import QApplication, QLabel

    from mtga_tracker.post_game_dialog import _ReviewPage
    from mtga_tracker.post_game_review import GameReview

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    game = GameReview(
        "g",
        "loss",
        "Deck",
        9,
        1,
        None,
        (reason,) if reason else (),
        frozenset(),
        "",
        draw_status="flood",
        suggested=reason,
    )
    page = _ReviewPage(None, game, 768, 564, lambda: None)
    app.processEvents()
    assert page.findChild(QLabel, "drawStatus").text() == "Flood"
    assert not page.edit().selected
    if reason:
        chip = page.chips[reason]
        assert chip.text() == f"{reason} Detected by Tracker"
        assert chip.property("suggested")
        chip.click()
        assert page.edit().selected == {reason}
    else:
        assert not page.chips


def test_bo3_post_game_tabs_recover_skipped_games_and_drafts(tmp_path, monkeypatch):
    import sqlite3

    from PyQt6.QtGui import QIcon
    from PyQt6.QtTest import QTest
    from PyQt6.QtWidgets import QApplication, QLabel, QPushButton, QScrollArea

    from mtga_tracker import post_game_review, settings
    from tests.test_draw_quality import _insert_seen_card
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])

    settings.save_review_sleeves(["forest", "gold"])
    games = [
        _g(
            key,
            "2026-12-01T10:00:00",
            outcome,
            match="series",
            best_of=3,
            number=n,
            went_first=n % 2,
            mulligans=n - 1,
        )
        for n, (key, outcome) in enumerate(zip("abc", ["loss", "win", "win"]), 1)
    ]
    db = _db(tmp_path, games)
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    with sqlite3.connect(db) as conn:
        for key, draws in (("a", ["Instant"] * 4), ("b", ["Land"] * 6)):
            opener = ["Land"] * 2 + ["Creature"] * 5
            for table, cards in (("game_opening_hand_cards", opener), ("game_drawn_cards", draws)):
                for pos, kind in enumerate(cards, 1):
                    _insert_seen_card(conn, table, key, f"p-{key}", f"{kind} {pos}", kind, pos)
        conn.execute("UPDATE games SET duration_seconds=402 WHERE id='b'")
        conn.execute("UPDATE games SET ended_at=NULL WHERE id IN ('b','c')")
    prompts.game_changed("a")
    assert not prompts.current.tabs
    prompts.current.reject()
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=started_at WHERE id='b'")
    prompts.game_changed("b")
    dialog = prompts.current
    assert list(dialog.tabs) == ["a", "b"]
    assert dialog.tabs["b"].isChecked()
    assert dialog.pages["b"].findChild(QLabel, "drawStatus").text() == "Flood"
    assert "Match score 1–1" in dialog.detail.text()
    assert "6m 42s" in dialog.detail.text() and "1 mulligan" in dialog.detail.text()
    assert not dialog.save_button.isEnabled()
    assert "#b79df7" in dialog.detail.text() and "draw" in dialog.detail.text()
    for key, expected in (("you", "#86d59e"), ("them", "#edc662")):
        assert dialog.findChild(QLabel, key).palette().windowText().color().name() == expected
    dialog.opponent.change.click()
    dialog.opponent.kind.setText("Control")
    dialog.note.setPlainText("Good attack")
    dialog.chips["Played well"].click()
    dialog.tabs["a"].click()
    assert "#5fd4c4" in dialog.detail.text() and "play" in dialog.detail.text()
    assert "0 mulligans" in dialog.detail.text() and "6m 42s" not in dialog.detail.text()
    badge = dialog.pages["a"].findChild(QLabel, "drawStatus")
    assert badge.text() == "Mana Screw"
    assert badge.property("status") == "screw"
    chip = dialog.chips["Mana screw"]
    assert chip.text() == "Mana Screw Detected by Tracker" and not chip.isChecked()
    assert chip.property("suggested") and chip.accessibleName() == chip.text()
    normal = dialog.chips["Bad keep"]
    assert chip.palette().buttonText().color() == normal.palette().buttonText().color()
    assert not normal.property("suggested")
    chip.click()
    assert chip.isChecked() and badge.isVisible()
    assert dialog.pages["a"].edit().selected == {"Mana screw"}
    chip.click()
    dialog.chips["Bad keep"].click()
    dialog.note.setPlainText("Mulligan next time")
    prompts.game_changed(None)
    assert prompts.current is dialog and dialog.isVisible() and not prompts.drafts
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=started_at WHERE id='c'")
    prompts.game_changed("c")
    dialog = prompts.current
    app.processEvents()
    assert not prompts.drafts and dialog.tabs["c"].isChecked()
    assert "Match score 2–1" in dialog.detail.text() and "2 mulligans" in dialog.detail.text()
    assert dialog.pages["c"].findChild(QLabel, "drawStatus") is None
    assert dialog.note.toPlainText() == ""
    assert dialog.save_button.isEnabled()
    assert all(
        s.horizontalScrollBar().maximum() == 0
        for s in dialog.findChildren(QScrollArea)
        if s.isVisible()
    )
    assert dialog.opponent.kind.text() == "Control"
    dialog.note.setFocus()
    QTest.keyClicks(dialog.note, "Fish")
    cursor = dialog.note.textCursor()
    cursor.setPosition(2)
    dialog.note.setTextCursor(cursor)
    app.processEvents()
    position = dialog.pos()
    # Leaving the completed match can report EventLanding and then Home.
    prompts.game_changed(None)
    prompts.game_changed(None)
    app.processEvents()
    assert prompts.current is dialog and dialog.isVisible() and dialog.pos() == position
    assert dialog.tabs["c"].isChecked() and dialog.focusWidget() is dialog.note
    QTest.keyClicks(dialog.note, "ni")
    assert dialog.note.toPlainText() == "Finish"
    dialog.tabs["b"].click()
    assert dialog.note.toPlainText() == "Good attack"
    assert dialog.chips["Played well"].isChecked()
    dialog.tabs["a"].click()
    assert dialog.result.text() == "Defeat"
    assert dialog.chips["Bad keep"].isChecked()
    dialog.save_button.click()
    assert not dialog.isVisible()
    assert post_game_review.load(db, "a").note == "Mulligan next time"
    assert post_game_review.load(db, "b").picked == {"Played well"}
    assert post_game_review.load(db, "c").note == "Finish"

    for key in "abc":
        assert post_game_review.load(db, key).opponent.user_name == "Azorius Control"
    prompts.reopen("c")
    dialog = prompts.current
    dialog.tabs["a"].click()
    assert dialog.note.toPlainText() == "Mulligan next time"
    dialog.note.setPlainText("Discard this")
    dialog.tabs["b"].click()
    dialog.chips["Played well"].click()
    next(b for b in dialog.findChildren(QPushButton) if b.text() == "Skip all").click()
    assert dialog.discard.isVisible() and dialog.discard.text() == "Discard all"
    dialog.discard.click()
    assert not dialog.isVisible()
    assert post_game_review.load(db, "a").note == "Mulligan next time"
    assert post_game_review.load(db, "b").picked == {"Played well"}


@pytest.mark.parametrize("draft", ["", "Keep this"])
def test_bo3_review_keeps_position_and_edits_through_sideboarding_and_next_game(
    tmp_path, monkeypatch, draft
):
    import sqlite3

    from PyQt6.QtCore import QPoint, QRect, Qt
    from PyQt6.QtTest import QTest
    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication, QPushButton

    from mtga_tracker import arena_window, live_api, settings
    from mtga_tracker.state import GameStarted, Sideboarding
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    area = QRect(-1366, 0, 1366, 768)
    monkeypatch.setattr(arena_window, "placement", lambda: (area, area.center()))
    db = _db(
        tmp_path,
        [
            _g("a", "2026-12-01T10:00:00", match="series", best_of=3),
            _g("b", "2026-12-01T10:12:00", "win", match="series", number=2),
            _g("c", "2026-12-01T10:30:00"),
        ],
    )
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=NULL WHERE id='b'")
    prompts.game_changed("a")
    first = prompts.current
    minimize = first.findChild(QPushButton, "minimizeReview")
    minimize.click()
    app.processEvents()
    assert first.reminder.isVisible() and not first.full.isVisible()
    assert first.width() < 260 and first.height() < 48
    assert first.geometry().center().x() == area.center().x()
    assert 7 <= area.bottom() - first.geometry().bottom() <= 9
    first.reminder.click()
    app.processEvents()
    assert first.geometry().center() == area.center()
    assert first.full.isVisible()
    if draft:
        first.note.setPlainText(draft)

    def drag(handle, delta):
        start = handle.rect().center()
        QTest.mousePress(handle, Qt.MouseButton.LeftButton, pos=start)
        QTest.mouseMove(handle, start + delta)
        QTest.mouseRelease(handle, Qt.MouseButton.LeftButton, pos=start)
        app.processEvents()

    # A previously saved automatic preference must not interrupt typing.
    settings.merge_settings_section("review", {"minimize_sideboarding": True})
    start = first.pos()
    delta = QPoint(195, -24)
    drag(first.title_bar, delta)
    assert first.pos() == start + delta
    first.note.setFocus()
    first.note.moveCursor(first.note.textCursor().MoveOperation.End)
    prompts.game_changed(Sideboarding("unrelated"))
    assert first.editor_game is None
    prompts.game_changed(Sideboarding("a"))
    assert first.full.isVisible() and first.pos() == start + delta
    left = first.x() - area.left()
    assert live_api._sideboard_review == ("a", left + first.width(), left)
    if draft:
        QTest.keyClicks(first.note, " during sideboarding")
    prompts.game_changed(GameStarted())
    assert first.full.isVisible() and live_api._sideboard_review is None
    assert first.pos() == start + delta and first.focusWidget() is first.note
    if draft:
        QTest.keyClicks(first.note, " and Game 2")
        draft += " during sideboarding and Game 2"
    assert first.note.toPlainText() == draft
    prompts.game_changed(Sideboarding("a"))
    minimize.click()
    assert first.reminder.isVisible() and live_api._sideboard_review is None
    small = first.pos()
    drag(first.reminder, QPoint(-100, -50))
    assert first.reminder.isVisible() and first.pos() == small + QPoint(-100, -50)
    QTest.mouseClick(first.reminder, Qt.MouseButton.LeftButton)
    prompts.game_changed(Sideboarding("a"))
    assert first.full.isVisible() and first.pos() == start + delta
    minimize.click()
    prompts.game_changed(GameStarted())
    assert first.reminder.isVisible() and first.pos() == small + QPoint(-100, -50)
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=started_at WHERE id='b'")
    prompts.game_changed("b")
    second = prompts.current
    assert second.full.isVisible() and not first.isVisible()
    assert second.pos() == start + delta and second.minimized_at == small + QPoint(-100, -50)
    assert second.game.game_id == "b" and second.tabs["b"].isChecked()
    assert "#78d890" in second.tabs["b"].status.styleSheet()
    assert "#ff9189" in second.tabs["a"].status.styleSheet()
    second.tabs["a"].click()
    assert second.note.toPlainText() == draft
    second.note.setPlainText("Finish later")
    prompts.game_changed(Sideboarding("b"))
    assert live_api._sideboard_review is not None
    prompts.game_changed(None)
    assert second.full.isVisible() and live_api._sideboard_review is None
    second.findChild(QPushButton, "minimizeReview").click()
    prompts.game_changed(GameStarted())
    assert second.reminder.isVisible()
    prompts.game_changed(None)
    assert second.reminder.isVisible() and second.pos() == small + QPoint(-100, -50)
    second.reminder.click()
    assert second.full.isVisible() and not second.collapsed
    assert second.note.toPlainText() == "Finish later"
    prompts.game_changed("c")
    assert not second.isVisible() and prompts.drafts == [second]
    single = prompts.current
    drag(single.title_bar, QPoint(-2000, -900))
    assert single.pos() == area.topLeft()
    single.findChild(QPushButton, "minimizeReview").click()
    assert single.reminder.text() == "Resume review"
    single.reminder.click()
    assert single.pos() == area.topLeft()
    single.reject()


def test_review_stages_custom_reasons_and_protects_dirty_tabs(tmp_path, monkeypatch):
    import sqlite3
    from PyQt6.QtCore import Qt
    from PyQt6.QtGui import QIcon
    from PyQt6.QtTest import QTest
    from PyQt6.QtWidgets import QApplication
    from mtga_tracker import post_game_review, review_edits
    from tests.test_review import _db, _g

    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    app = QApplication.instance() or QApplication([])
    db = _db(
        tmp_path,
        [
            _g("a", "2026-12-01T10:00:00", match="s", best_of=3),
            _g("b", "2026-12-01T10:10:00", "win", match="s", number=2),
        ],
    )
    review_edits.save_own_reason(db, {"side": "loss", "label": "Tilted", "hidden": True})
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=NULL WHERE id='b'")
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    prompts.game_changed("a")
    dialog = prompts.current
    page = dialog.pages["a"]
    page.nothing.click()
    page.add.click()
    page.field.setText("!!!")
    assert not page.stage_reason() and dialog.error.isVisible()
    page.field.setText("  Late  removal ")
    assert page.stage_reason() and page.chips["Late removal"].isChecked()
    assert not page.nothing.isChecked() and not dialog.error.isVisible()
    assert "Late removal" not in post_game_review.load(db, "a").options
    page.add.click()
    QTest.keyClicks(page.field, "tilt")
    assert page.suggestions.isVisible()
    QTest.keyClick(page.field, Qt.Key.Key_Return)
    assert page.field.text() == "Tilted"
    assert page.stage_reason()
    QTest.keyClick(dialog, Qt.Key.Key_Escape)
    assert dialog.discard.isVisible()
    QTest.keyClick(dialog, Qt.Key.Key_Escape)
    assert dialog.save_button.isVisible() and dialog.save_button.isEnabled()
    prompts.game_changed(None)
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=started_at WHERE id='b'")
    prompts.game_changed("b")
    app.processEvents()
    dialog = prompts.current
    assert dialog.pages["a"].chips["Late removal"].isChecked()
    dialog.pages["b"].nothing.click()
    dialog.save_button.click()
    assert not dialog.isVisible()
    assert post_game_review.load(db, "a").picked == {"Late removal", "Tilted"}
    assert post_game_review.load(db, "b").nothing_to_learn
    prompts.reopen("b")
    dialog = prompts.current
    assert dialog.pages["b"].nothing.isChecked()
    dialog.pages["b"].add.click()
    dialog.pages["b"].field.setText("Won despite flood")
    dialog.save_button.click()
    saved = post_game_review.load(db, "b")
    assert saved.picked == {"Won despite flood"} and not saved.nothing_to_learn
