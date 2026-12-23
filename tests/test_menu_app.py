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


def test_newest_finished_game_id_reads_latest_ended_game(tmp_path):
    import sqlite3

    db_path = tmp_path / "tracker.sqlite3"
    assert menu_app.newest_finished_game_id(db_path) is None
    with sqlite3.connect(db_path) as conn:
        conn.execute("CREATE TABLE games (id TEXT PRIMARY KEY, started_at TEXT, ended_at TEXT)")
        conn.executemany(
            "INSERT INTO games VALUES (?, ?, ?)",
            [
                ("old", "2026-01-01T10:00:00", "2026-01-01T10:10:00"),
                ("new", "2026-01-02T10:00:00", "2026-01-02T10:10:00"),
                ("running", "2026-01-03T10:00:00", None),
            ],
        )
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


def test_tray_feedback_opens_dashboard_dialog(tray_controller, monkeypatch):
    opened = []
    monkeypatch.setattr(tray_controller, "open_dashboard", opened.append)
    tray_controller.feedback_action.trigger()
    assert opened == ["/?feedback=1"]


def test_tray_update_item_mirrors_the_updater(tray_controller, monkeypatch):
    controller = tray_controller
    messages = []
    monkeypatch.setattr(controller.tray, "showMessage", lambda *a: messages.append(a[1]))
    action = controller.update_action
    assert not action.isVisible()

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
    assert not action.isVisible()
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
    assert not draft.isVisible() and prompts.resume_action.isVisible()
    prompts.resume_action.trigger()
    assert draft.isVisible() and draft.note.toPlainText() == "Draft"
    assert not prompts.resume_action.isVisible()
    draft.findChild(QPushButton, "close").click()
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


def test_bo3_post_game_tabs_recover_skipped_games_and_drafts(tmp_path, monkeypatch):
    import sqlite3

    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication, QLabel, QPushButton, QScrollArea

    from mtga_tracker import post_game_review, settings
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
        )
        for n, (key, outcome) in enumerate(zip("abc", ["loss", "win", "win"]), 1)
    ]
    db = _db(tmp_path, games)
    prompts = menu_app.PostGamePrompts(db, QIcon(), lambda _: None)
    with sqlite3.connect(db) as conn:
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
    assert "#b79df7" in dialog.detail.text() and "draw" in dialog.detail.text()
    for key, expected in (("you", "#86d59e"), ("them", "#edc662")):
        assert dialog.findChild(QLabel, key).palette().windowText().color().name() == expected
    dialog.opponent.change.click()
    dialog.opponent.kind.setText("Control")
    dialog.note.setPlainText("Good attack")
    dialog.chips["Played well"].click()
    dialog.tabs["a"].click()
    assert "#5fd4c4" in dialog.detail.text() and "play" in dialog.detail.text()
    dialog.chips["Bad keep"].click()
    dialog.note.setPlainText("Mulligan next time")
    prompts.game_changed(None)
    assert prompts.drafts
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=started_at WHERE id='c'")
    prompts.game_changed("c")
    dialog = prompts.current
    app.processEvents()
    assert not prompts.drafts and dialog.tabs["c"].isChecked()
    assert dialog.note.toPlainText() == ""
    assert dialog.save_button.isEnabled()
    assert all(
        s.horizontalScrollBar().maximum() == 0
        for s in dialog.findChildren(QScrollArea)
        if s.isVisible()
    )
    assert dialog.opponent.kind.text() == "Control"
    dialog.note.setPlainText("Finish")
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
    assert not dialog.isVisible()
    assert post_game_review.load(db, "a").note == "Mulligan next time"
    assert post_game_review.load(db, "b").picked == {"Played well"}


@pytest.mark.parametrize("draft", ["", "Keep this"])
def test_bo3_minimized_review_stays_only_for_same_match_and_opens_latest(
    tmp_path, monkeypatch, draft
):
    import sqlite3

    from PyQt6.QtCore import QRect
    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication, QPushButton

    from mtga_tracker import arena_window
    from mtga_tracker.state import ContinuingMatch, Sideboarding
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
    prompts.game_changed(Sideboarding("unrelated"))
    assert first.full.isVisible()
    prompts.game_changed(Sideboarding("a"))
    assert first.reminder.isVisible()
    prompts.game_changed(ContinuingMatch("series"))
    assert first.reminder.isVisible()
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET ended_at=started_at WHERE id='b'")
    prompts.game_changed("b")
    second = prompts.current
    assert second.full.isVisible() and not first.isVisible()
    assert second.game.game_id == "b" and second.tabs["b"].isChecked()
    assert "#78d890" in second.tabs["b"].status.styleSheet()
    assert "#ff9189" in second.tabs["a"].status.styleSheet()
    second.tabs["a"].click()
    assert second.note.toPlainText() == draft
    second.note.setPlainText("Finish later")
    second.findChild(QPushButton, "minimizeReview").click()
    prompts.game_changed(ContinuingMatch("another"))
    assert not second.isVisible()
    prompts.resume()
    assert second.full.isVisible() and not second.collapsed
    second.findChild(QPushButton, "minimizeReview").click()
    prompts.game_changed(None)
    assert not second.isVisible()
    prompts.game_changed("c")
    assert prompts.current.findChild(QPushButton, "minimizeReview") is None
    prompts.current.reject()
