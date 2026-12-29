"""Tray menu placement and replay lookup (no Qt here, so it can be tested cold).

The cursor is at the bottom edge of the screen when someone right-clicks a
Windows tray icon, and a menu opened downward from there runs under the
taskbar — its last item, Quit, becomes unreachable. Open it upward (and
leftward, at the right edge) whenever it would not fit.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Optional, Tuple
from urllib.parse import quote

Rect = Tuple[int, int, int, int]  # left, top, right, bottom (inclusive edges)


def tray_menu_origin(
    cursor: Tuple[int, int], menu_size: Tuple[int, int], available: Rect
) -> Tuple[int, int]:
    """Top-left corner for a menu of ``menu_size`` opened at ``cursor`` so that
    the whole menu stays inside ``available`` (the screen minus the taskbar).

    Below/right of the cursor when it fits, otherwise flipped above/left of
    it; a menu taller than the space is pinned to the top edge so at least
    its first items and the scroll arrows show.
    """
    cx, cy = cursor
    width, height = menu_size
    left, top, right, bottom = available
    x = cx if cx + width <= right else cx - width
    y = cy if cy + height <= bottom else cy - height
    x = max(left, min(x, right - width))
    y = max(top, min(y, bottom - height))
    return int(x), int(y)


def newest_finished_game_id(db_path: Path) -> Optional[str]:
    """Id of the latest finished game with replay events, or None.

    One read-only query, run only when the menu item is clicked;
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
            SELECT g.id FROM games AS g
            WHERE g.ended_at IS NOT NULL
              AND EXISTS (SELECT 1 FROM game_events AS e WHERE e.game_id = g.id)
            ORDER BY g.ended_at DESC, g.rowid DESC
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
