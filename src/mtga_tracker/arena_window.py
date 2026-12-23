"""Arena window placement for the desktop prompt. Qt GUI thread only."""

from __future__ import annotations

import ctypes
import logging
from typing import Optional

from PyQt6.QtCore import QPoint, QRect, QSize
from PyQt6.QtGui import QCursor, QGuiApplication

from .paths import windows_process_ids


def _area(rect: QRect) -> int:
    return rect.width() * rect.height() if rect.isValid() else 0


def _logical_bounds(window: QRect, display: QRect, scale: float) -> QRect:
    # Windows keeps monitor origins in desktop pixels in Qt, even when the
    # sizes are scaled. Core Graphics already gives Qt's logical points.
    return QRect(
        display.x() + round((window.x() - display.x()) / scale),
        display.y() + round((window.y() - display.y()) / scale),
        round(window.width() / scale),
        round(window.height() / scale),
    )


def placement() -> tuple[QRect, QPoint]:
    """Usable screen and desired center, falling back if Arena can't be located."""
    target = arena_placement()
    if target:
        return target
    screen = QGuiApplication.screenAt(QCursor.pos()) or QGuiApplication.primaryScreen()
    area = screen.availableGeometry()
    return area, area.center()


def arena_placement() -> Optional[tuple[QRect, QPoint]]:
    """Return only a game position, so a late check never follows the mouse."""
    platform = QGuiApplication.platformName()
    try:
        window = None
        if platform == "cocoa":
            window = _mac_bounds()
        elif platform == "windows":
            window = _windows_bounds()
        if window and window.isValid():
            best = 0
            target = None
            for screen in QGuiApplication.screens():
                scale = screen.devicePixelRatio() if platform == "windows" else 1
                display = screen.geometry()
                native = QRect(display.topLeft(), display.size() * scale)
                overlap = _area(native.intersected(window))
                if overlap > best:
                    best = overlap
                    target = (
                        screen.availableGeometry(),
                        _logical_bounds(window, display, scale).center(),
                    )
            if target:
                return target
    except Exception:
        logging.exception("Could not locate Arena's window")
    return None


def centered(area: QRect, center: QPoint, size: QSize) -> QPoint:
    """Keep the popup on Arena's display even when the game straddles displays."""
    rect = QRect(QPoint(), size)
    rect.moveCenter(center)
    # QRect rounds half pixels toward zero on displays left of or above the primary.
    rect.translate(center - rect.center())
    return QPoint(
        max(area.left(), min(rect.left(), area.right() + 1 - size.width())),
        max(area.top(), min(rect.top(), area.bottom() + 1 - size.height())),
    )


def _windows_bounds() -> Optional[QRect]:
    from ctypes import wintypes as wt

    pids = windows_process_ids("MTGA.exe", timeout=1)
    if not pids:
        return None
    user = ctypes.WinDLL("user32")
    callback = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    user.EnumWindows.argtypes = [callback, wt.LPARAM]
    user.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
    user.IsWindowVisible.argtypes = user.IsIconic.argtypes = [wt.HWND]
    user.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
    windows = []

    @callback
    def visit(hwnd, _):
        pid = wt.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and user.IsWindowVisible(hwnd) and not user.IsIconic(hwnd):
            r = wt.RECT()
            if user.GetWindowRect(hwnd, ctypes.byref(r)):
                windows.append(QRect(r.left, r.top, r.right - r.left, r.bottom - r.top))
        return True

    user.EnumWindows(visit, 0)
    return max(windows, key=_area, default=None)


class _Cocoa:
    """Typed Objective-C calls for Qt's Cocoa plugin. No PyObjC dependency."""

    def __init__(self):
        self.objc = ctypes.CDLL("/usr/lib/libobjc.A.dylib")
        self.cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
        self.objc.sel_registerName.argtypes = [ctypes.c_char_p]
        self.objc.sel_registerName.restype = ctypes.c_void_p
        self.objc.objc_getClass.argtypes = [ctypes.c_char_p]
        self.objc.objc_getClass.restype = ctypes.c_void_p
        self.send = ctypes.cast(self.objc.objc_msgSend, ctypes.c_void_p).value

    def call(self, obj, selector, result=ctypes.c_void_p, *args):
        ptr = ctypes.c_void_p
        function = ctypes.CFUNCTYPE(result, ptr, ptr, *(type(arg) for arg in args))(self.send)
        return function(obj, self.objc.sel_registerName(selector), *args)

    def arena_pid(self):
        ptr = ctypes.c_void_p
        bundle = self.call(
            self.objc.objc_getClass(b"NSString"),
            b"stringWithUTF8String:",
            ptr,
            ctypes.c_char_p(b"com.wizards.mtga"),
        )
        apps = self.call(
            self.objc.objc_getClass(b"NSRunningApplication"),
            b"runningApplicationsWithBundleIdentifier:",
            ptr,
            ptr(bundle),
        )
        return self.call(self.call(apps, b"firstObject"), b"processIdentifier", ctypes.c_int)


def _mac_bounds() -> Optional[QRect]:
    # No window titles, screenshots or Accessibility permission.
    mac = _Cocoa()
    pid = mac.arena_pid()
    if not pid:
        return None
    cg = mac.cg
    ptr = ctypes.c_void_p
    cg.CGWindowListCopyWindowInfo.argtypes = [ctypes.c_uint32, ctypes.c_uint32]
    cg.CGWindowListCopyWindowInfo.restype = ptr
    cg.CGRectMakeWithDictionaryRepresentation.argtypes = [ptr, ctypes.POINTER(ctypes.c_double)]
    cg.CGRectMakeWithDictionaryRepresentation.restype = ctypes.c_bool
    owner = ptr.in_dll(cg, "kCGWindowOwnerPID")
    layer = ptr.in_dll(cg, "kCGWindowLayer")
    bounds = ptr.in_dll(cg, "kCGWindowBounds")
    onscreen = ptr.in_dll(cg, "kCGWindowIsOnscreen")
    # Include other Spaces. A full-screen Arena can have no on-screen
    # entries while the tracker is on the desktop. Exclude desktop elements.
    windows = cg.CGWindowListCopyWindowInfo(16, 0)
    if not windows:
        return None
    candidates = []
    try:
        for i in range(mac.call(windows, b"count", ctypes.c_ulong)):
            row = mac.call(windows, b"objectAtIndex:", ptr, ctypes.c_ulong(i))
            process = mac.call(row, b"objectForKey:", ptr, owner)
            if mac.call(process, b"intValue", ctypes.c_int) != pid:
                continue
            level = mac.call(row, b"objectForKey:", ptr, layer)
            if mac.call(level, b"intValue", ctypes.c_int) != 0:
                continue
            box = mac.call(row, b"objectForKey:", ptr, bounds)
            rect = (ctypes.c_double * 4)()
            if box and cg.CGRectMakeWithDictionaryRepresentation(box, rect):
                candidate = QRect(*(round(value) for value in rect))
                visible = mac.call(row, b"objectForKey:", ptr, onscreen)
                candidates.append((candidate, mac.call(visible, b"boolValue", ctypes.c_bool)))
    finally:
        mac.call(windows, b"release", None)
    return _mac_game_window(candidates)


def _mac_game_window(candidates) -> Optional[QRect]:
    # Unity also owns menu strips on every display and a 500x500 helper.
    # Prefer a visible game to a larger window left in a different Space.
    games = [
        (rect, visible)
        for rect, visible in candidates
        if rect.width() > 500 and rect.height() >= 180
    ]
    return max(games, key=lambda item: (item[1], _area(item[0])), default=(None, False))[0]


class _NSPoint(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


def _configure_mac_panel(mac: _Cocoa, panel: int) -> None:
    # Match overlay/src-tauri/src/lib.rs::raise_above_fullscreen. Qt.Tool
    # already provides an NSPanel subclass, which handles keyboard input.
    nonactivating_panel = 1 << 7
    style = mac.call(panel, b"styleMask", ctypes.c_ulong)
    if not style & nonactivating_panel:
        mac.call(panel, b"setStyleMask:", None, ctypes.c_ulong(style | nonactivating_panel))
    mac.call(panel, b"setHidesOnDeactivate:", None, ctypes.c_bool(False))
    # CanJoinAllSpaces | Stationary | IgnoresCycle | FullScreenAuxiliary.
    behavior = 1 | (1 << 4) | (1 << 6) | (1 << 8)
    mac.call(panel, b"setCollectionBehavior:", None, ctypes.c_ulong(behavior))
    # Qt's stays-on-top hint alone leaves the panel below full-screen Arena.
    mac.cg.CGShieldingWindowLevel.argtypes = []
    mac.cg.CGShieldingWindowLevel.restype = ctypes.c_int32
    mac.call(panel, b"setLevel:", None, ctypes.c_long(mac.cg.CGShieldingWindowLevel()))


def position_panel(dialog, top_left: QPoint, *, before_show: bool = False) -> None:
    """Bind the panel to Arena before showing it and correct any native relocation."""
    if before_show:
        screen = QGuiApplication.screenAt(top_left)
        if screen and dialog.screen() != screen:
            dialog.setScreen(screen)
    dialog.move(top_left)
    if QGuiApplication.platformName() != "cocoa":
        return
    try:
        mac = _Cocoa()
        # Qt's Cocoa winId is the NSView. Keep the original Qt NSPanel class.
        panel = mac.call(int(dialog.winId()), b"window")
        if not panel:
            return
        # Qt can reset the native style and level on every show, including resume.
        _configure_mac_panel(mac, panel)
        # AppKit can put the panel on another desktop while Qt still reports
        # the requested position. Cocoa's origin is the primary display's bottom left.
        height = QGuiApplication.primaryScreen().geometry().height()
        point = _NSPoint(top_left.x(), height - top_left.y())
        mac.call(panel, b"setFrameTopLeftPoint:", None, point)
        if not before_show and dialog.isVisible():
            mac.call(panel, b"orderFrontRegardless", None)
    except Exception:
        logging.exception("Could not position review over fullscreen Arena")
