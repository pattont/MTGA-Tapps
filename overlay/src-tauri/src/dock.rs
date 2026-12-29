//! Dock geometry — pure functions over logical-pixel rectangles.
//!
//! The rail lives *in* a screen edge; the panel takes its place flush to the
//! same edge. Docked windows slide freely up and down the edge and are
//! clamped so they never leave the monitor's work area. Everything here is
//! in logical pixels (Tauri's `LogicalPosition`/`LogicalSize`), so a 4K
//! display at 150% and a 1080p display at 100% produce the same physical
//! rail.

use crate::settings::Dock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }

    fn overlap_area(&self, other: &Rect) -> i64 {
        let w = (self.x + self.width).min(other.x + other.width) - self.x.max(other.x);
        let h = (self.y + self.height).min(other.y + other.height) - self.y.max(other.y);
        if w <= 0 || h <= 0 {
            0
        } else {
            w as i64 * h as i64
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Size {
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layout {
    Rail,
    Panel,
}

/// Fixed rail footprint and the panel's width; the panel's height follows its
/// content and is capped to the work area by `fit_height`.
/// The page lays the rail out at 48×254 and draws it 1.2× larger than the
/// panel at the same Scale setting (App.tsx RAIL_BOOST); the window is that.
pub const RAIL_WIDTH: i32 = 58;
pub const RAIL_HEIGHT: i32 = 305;
/// 297 px of content plus 4 px of plain ground on the screen-edge side, so
/// the text never sits hard against the bezel (the page adds that padding).
pub const PANEL_WIDTH: i32 = 301;
/// Transparent strip beside the panel, on the board side, where the hover
/// card and the sideboard fly out to. Part of the window; clicks on the
/// fully transparent pixels fall through on macOS.
pub const PANEL_GUTTER: i32 = 282;
/// The same gutter beside the rail. The rail page is drawn a step larger
/// (RAIL_BOOST 1.2 — RAIL_WIDTH/HEIGHT already include it) and the page
/// counter-scales its gutter so the settings look the same beside the
/// rail as beside the panel; the window has to lend it 1.2× the pixels.
pub const RAIL_GUTTER: i32 = PANEL_GUTTER * 6 / 5;
pub const PANEL_MIN_HEIGHT: i32 = 160;
/// The opponent panel's rail: as wide as the deck rail (no logo,
/// no gear). Drawn at RAIL_BOOST like the deck rail: its content is 257 px
/// laid out (overlay/scripts/screenshots.mjs logs it), 309 px drawn.
pub const OPPONENT_RAIL_HEIGHT: i32 = 309;

/// Vertical gap kept from the work area's top and bottom when clamping.
const EDGE_MARGIN: i32 = 8;

/// `content_height` is the page's base (unscaled) measurement; `scale_pct`
/// grows the window with the page's transform. `max_height` is the
/// panel's cap in logical pixels (the Max panel height setting). With the
/// settings flyout open beside the rail, the rail window borrows the
/// panel's gutter and grows tall enough for the flyout (`content_height`
/// is then the flyout's measurement).
pub fn size_for(layout: Layout, content_height: i32, work_area: &Rect, max_height: u32, scale_pct: u32, flyout_open: bool) -> Size {
    let scaled = |v: i32| (v as i64 * scale_pct.clamp(50, 200) as i64 / 100) as i32;
    match layout {
        Layout::Rail if flyout_open => Size {
            width: scaled(RAIL_WIDTH + RAIL_GUTTER),
            height: fit_height(scaled(content_height).max(scaled(RAIL_HEIGHT)), work_area, u32::MAX),
        },
        Layout::Rail => Size { width: scaled(RAIL_WIDTH), height: scaled(RAIL_HEIGHT) },
        Layout::Panel => Size {
            width: scaled(PANEL_WIDTH + PANEL_GUTTER),
            height: fit_height(scaled(content_height), work_area, max_height),
        },
    }
}

/// The opponent window's size: its own rail, or a panel exactly
/// like the deck panel's. It never shows the settings flyout.
pub fn opponent_size_for(layout: Layout, content_height: i32, work_area: &Rect, max_height: u32, scale_pct: u32) -> Size {
    match layout {
        Layout::Rail => {
            let scaled = |v: i32| (v as i64 * scale_pct.clamp(50, 200) as i64 / 100) as i32;
            Size { width: scaled(RAIL_WIDTH), height: scaled(OPPONENT_RAIL_HEIGHT) }
        }
        // Give a 270 px card its full height even beside a short list.
        // Only the actual list takes clicks (see watch_pane).
        Layout::Panel => size_for(Layout::Panel, content_height.max(382), work_area, max_height, scale_pct, false),
    }
}

/// The bookmark button takes 30 px including its gap. Each rail cell adds 25 px and a separator with two 6 px gaps.
/// The library meter adds 8 px. Scale once after the 1.2x rail boost.
pub fn rail_height(opponent: bool, order: &[String], show_bookmark: bool, scale: u32, area: &Rect) -> i32 {
    let base = if opponent { 75 } else { 102 };
    let bookmark = if show_bookmark { 30 } else { 0 };
    let meter = if order.iter().any(|id| id == "library") { 8 } else { 0 };
    let height = base + bookmark + 38 * order.len() as i32 + meter;
    ((height * 6 * scale.clamp(50, 200) as i32 + 499) / 500).min(area.height - 2 * EDGE_MARGIN)
}

/// The opponent panel docks on the edge opposite the deck panel, so the two
/// never overlap; beside a floating deck panel it takes the right edge.
pub fn opponent_dock(deck: Dock) -> Dock {
    match deck {
        Dock::Left | Dock::Float => Dock::Right,
        Dock::Right => Dock::Left,
    }
}

/// Where each window docks: (deck window, opponent window). With the deck
/// panel on, the Dock setting is the deck panel's and the opponent takes the
/// other edge. With it off (opponent only), the setting places the panel the
/// player sees, the opponent's (the right edge for Float: it never floats),
/// and the empty deck window, which then only ever shows the settings, takes
/// the edge across from it.
pub fn pane_docks(setting: Dock, deck_panel: bool) -> (Dock, Dock) {
    if deck_panel {
        return (setting, opponent_dock(setting));
    }
    let opponent = match setting {
        Dock::Left => Dock::Left,
        Dock::Right | Dock::Float => Dock::Right,
    };
    (opponent_dock(opponent), opponent)
}

/// Click-through for the deck window while the deck panel is off: nothing is
/// drawn in it, so it never takes the mouse, except while the settings are
/// open in it.
pub fn hidden_click_through(flown_out: bool) -> bool {
    !flown_out
}

/// Whether a window draws nothing at all: a deck panel that is off, or, in
/// bar style (no rails anywhere), any folded window. Such a window stays up,
/// transparent, and lets every click through (`hidden_click_through`).
pub fn draws_nothing(pane_off: bool, bar_style: bool, layout: Layout) -> bool {
    pane_off || (bar_style && layout == Layout::Rail)
}

/// The panel's height: its content, between the minimum and the smaller of
/// the work area and `max_height` pixels — a long list scrolls inside
/// rather than running the length of the monitor.
pub fn fit_height(content_height: i32, work_area: &Rect, max_height: u32) -> i32 {
    let by_setting = max_height.min(i32::MAX as u32) as i32;
    let max = by_setting.min(work_area.height - 2 * EDGE_MARGIN).max(PANEL_MIN_HEIGHT);
    content_height.clamp(PANEL_MIN_HEIGHT, max)
}

/// Should the window let the mouse through to Arena? The panel window is wider
/// than the panel: its transparent gutter, where the hover card, the sideboard
/// and the settings fly out, lies over the board and the player's hand. So it
/// takes the mouse only while the cursor is on the panel (`cursor_on_overlay`),
/// something clickable is flown out into the gutter, or the window is being
/// dragged. `always` is the Click-through when pinned preference. The rail
/// window is exactly its rail and always takes the mouse.
pub fn click_through(layout: Layout, always: bool, cursor_on_overlay: bool, flown_out: bool, dragging: bool) -> bool {
    layout == Layout::Panel && (always || !(cursor_on_overlay || flown_out || dragging))
}

/// Top-left corner for a window of `size` docked to `dock` on `work_area`.
/// `y` is the remembered vertical offset (top edge, absolute), or None to
/// centre vertically. Float returns `float_at` clamped on screen, or the
/// centre of the work area when nothing was remembered.
pub fn docked_position(
    dock: Dock,
    size: Size,
    work_area: &Rect,
    y: Option<i32>,
    float_at: Option<(i32, i32)>,
) -> (i32, i32) {
    let centred_y = work_area.y + (work_area.height - size.height) / 2;
    let clamp_y = |value: i32| {
        let lo = work_area.y + EDGE_MARGIN;
        let hi = (work_area.y + work_area.height - size.height - EDGE_MARGIN).max(lo);
        value.clamp(lo, hi)
    };
    match dock {
        Dock::Left => (work_area.x, clamp_y(y.unwrap_or(centred_y))),
        Dock::Right => (
            work_area.x + work_area.width - size.width,
            clamp_y(y.unwrap_or(centred_y)),
        ),
        Dock::Float => {
            let (fx, fy) = float_at.unwrap_or((
                work_area.x + (work_area.width - size.width) / 2,
                centred_y,
            ));
            let lo_x = work_area.x;
            let hi_x = (work_area.x + work_area.width - size.width).max(lo_x);
            (fx.clamp(lo_x, hi_x), clamp_y(fy))
        }
    }
}

// ------------------------------------------------------------------ bar

/// The bar (the minimized style chosen in the tracker's Settings) is a third
/// window: exactly its content, always taking the mouse. It floats where it
/// was dropped, and within this distance of a screen edge it attaches to
/// that edge, flush, the way a rail lives in its edge.
pub const BAR_SNAP: i32 = 16;
// macOS may stop native titleless drags at the menu bar (30 px down).
pub(super) const BAR_VERTICAL_SNAP: i32 = 40;
/// Before the page has measured anything. Kept under the shortest bar (the
/// minimal style at Scale 50), so the window is never taller than its content.
pub const BAR_MIN_WIDTH: i32 = 20;
pub const BAR_MIN_HEIGHT: i32 = 10;

/// The bar window's size: the page's measurement of its content (base
/// pixels) at the Scale setting, never larger than the screen.
pub fn bar_size(content_width: i32, content_height: i32, scale_pct: u32, work_area: &Rect) -> Size {
    let scaled = |v: i32| (v as i64 * scale_pct.clamp(50, 200) as i64 / 100) as i32;
    Size {
        width: scaled(content_width).max(BAR_MIN_WIDTH).min(work_area.width.max(BAR_MIN_WIDTH)),
        height: scaled(content_height).max(BAR_MIN_HEIGHT).min(work_area.height.max(BAR_MIN_HEIGHT)),
    }
}

/// The screen edges the bar's own row is attached to (flush against).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct BarEdges {
    pub top: bool,
    pub bottom: bool,
    pub left: bool,
    pub right: bool,
}

/// Where the bar was last dropped: the top-left corner of its own row, and
/// whether it was attached to the right or the bottom edge. Those two are
/// remembered as such, because the corner alone would let go of the edge
/// when the bar changes size (a deck name, the minimal style, Scale); the
/// left and top edges are found again from the corner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BarAnchor {
    pub x: i32,
    pub y: i32,
    pub right: bool,
    pub bottom: bool,
}

/// Where the bar window goes, where its own row is in it, which edges the
/// row is attached to, and on which side of it Customize's second row opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BarFrame {
    /// The window's top-left corner.
    pub x: i32,
    pub y: i32,
    /// The bar's own row's top-left corner (what is remembered on a drop).
    pub row_x: i32,
    pub row_y: i32,
    /// Customize's row is above the bar's own row (no room below it).
    pub tray_above: bool,
    pub edges: BarEdges,
}

/// Place the bar. `saved` is where its own row was last dropped (None: the
/// bottom-left corner of the screen, attached); `row` is that row's size
/// and `window` the whole window's, which is taller and may be wider while
/// Customize shows its second row. The row is kept on the screen and
/// attaches to any edge it is within `BAR_SNAP` of. The second row opens
/// below it when it fits and above it otherwise, so the bar's own row never
/// moves when Customize opens; a row attached to the right keeps its right
/// end on the edge and the window grows to the left (the page puts the row
/// at the window's right end then).
pub fn bar_frame(saved: Option<BarAnchor>, row: Size, window: Size, work_area: &Rect) -> BarFrame {
    let (left, top) = (work_area.x, work_area.y);
    let (right, bottom) = (work_area.x + work_area.width, work_area.y + work_area.height);
    let anchor = saved.unwrap_or(BarAnchor { x: left, y: top, right: false, bottom: true });
    let mut edges = BarEdges::default();

    let hi_x = (right - row.width).max(left);
    let mut row_x = anchor.x.clamp(left, hi_x);
    if anchor.right || (hi_x - row_x <= BAR_SNAP && row_x - left > BAR_SNAP) {
        row_x = hi_x;
        edges.right = true;
    } else if row_x - left <= BAR_SNAP {
        row_x = left;
        edges.left = true;
    }

    let hi_y = (bottom - row.height).max(top);
    let mut row_y = anchor.y.clamp(top, hi_y);
    if anchor.bottom || (hi_y - row_y <= BAR_VERTICAL_SNAP && row_y - top > BAR_VERTICAL_SNAP) {
        row_y = hi_y;
        edges.bottom = true;
    } else if row_y - top <= BAR_VERTICAL_SNAP {
        row_y = top;
        edges.top = true;
    }

    let window_hi_x = (right - window.width).max(left);
    let x = if edges.right { window_hi_x } else { row_x.min(window_hi_x) };
    let extra = window.height - row.height;
    if extra <= 0 || row_y + window.height <= bottom {
        return BarFrame { x, y: row_y, row_x, row_y, tray_above: false, edges };
    }
    BarFrame { x, y: (row_y - extra).max(top), row_x, row_y, tray_above: true, edges }
}

/// Recover the bar's row from the dropped window. At the top edge the
/// tray will flip below the bar, so use the window's top for snapping
/// before adding any offset for a tray that was above it.
pub fn bar_anchor_from_drop(
    dropped: (i32, i32), tray_above: bool, row_at_right: bool, row: Size, window: Size, area: &Rect,
) -> (i32, i32) {
    let offset_y = if tray_above && dropped.1 > area.y + BAR_VERTICAL_SNAP {
        (window.height - row.height).max(0)
    } else {
        0
    };
    let wider = (window.width - row.width).max(0);
    (dropped.0 + if row_at_right { wider } else { 0 }, dropped.1 + offset_y)
}

/// Pick the monitor to dock on: the one containing the point (cursor at
/// game start, or Arena's window centre), else the one overlapping `hint`
/// the most, else the first. Returns an index into `monitors`.
/// The monitor that holds (at least 90 % of) `window`, by overlap. None
/// while the window straddles monitors — a fullscreen Space sliding across
/// during a swipe must not drag the overlay to another screen.
pub fn monitor_holding(monitors: &[Rect], window: &Rect) -> Option<usize> {
    let area = window.width as i64 * window.height as i64;
    if area <= 0 {
        return None;
    }
    let mut best: Option<(usize, i64)> = None;
    for (index, monitor) in monitors.iter().enumerate() {
        let left = window.x.max(monitor.x);
        let top = window.y.max(monitor.y);
        let right = (window.x + window.width).min(monitor.x + monitor.width);
        let bottom = (window.y + window.height).min(monitor.y + monitor.height);
        let overlap = (right - left).max(0) as i64 * (bottom - top).max(0) as i64;
        if overlap > best.map(|(_, o)| o).unwrap_or(0) {
            best = Some((index, overlap));
        }
    }
    let (index, overlap) = best?;
    (overlap * 10 >= area * 9).then_some(index)
}

pub fn choose_monitor(monitors: &[Rect], point: Option<(i32, i32)>, hint: Option<&Rect>) -> Option<usize> {
    if monitors.is_empty() {
        return None;
    }
    if let Some((x, y)) = point {
        if let Some(index) = monitors.iter().position(|m| m.contains(x, y)) {
            return Some(index);
        }
    }
    if let Some(rect) = hint {
        let (index, area) = monitors
            .iter()
            .enumerate()
            .map(|(i, m)| (i, m.overlap_area(rect)))
            .max_by_key(|(_, area)| *area)
            .unwrap_or((0, 0));
        if area > 0 {
            return Some(index);
        }
    }
    Some(0)
}

/// Where a drag should leave a docked window: only the y axis moves.
pub fn constrain_drag(dock: Dock, proposed: (i32, i32), size: Size, work_area: &Rect) -> (i32, i32) {
    match dock {
        Dock::Float => docked_position(Dock::Float, size, work_area, None, Some(proposed)),
        side => docked_position(side, size, work_area, Some(proposed.1), None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORK: Rect = Rect { x: 0, y: 25, width: 1920, height: 1055 };

    #[test]
    fn the_gutter_lets_the_mouse_through_to_the_board() {
        // Cursor off the panel (in the gutter, or elsewhere): Arena gets the mouse.
        assert!(click_through(Layout::Panel, false, false, false, false));
        // On the panel, with the sideboard or settings out, or mid-drag: ours.
        assert!(!click_through(Layout::Panel, false, true, false, false));
        assert!(!click_through(Layout::Panel, false, false, true, false));
        assert!(!click_through(Layout::Panel, false, false, false, true));
        // Click-through when pinned wins over all of it.
        assert!(click_through(Layout::Panel, true, true, true, true));
        // The rail has no gutter and always takes clicks.
        assert!(!click_through(Layout::Rail, false, false, false, false));
        assert!(!click_through(Layout::Rail, true, false, false, false));
    }

    #[test]
    fn rail_height_tracks_the_visible_cells() {
        let settings = crate::settings::Settings::default();
        assert_eq!(rail_height(false, &settings.rail_order, true, 100, &WORK), RAIL_HEIGHT);
        assert_eq!(rail_height(true, &settings.opponent_rail_order, true, 100, &WORK), OPPONENT_RAIL_HEIGHT);
        assert_eq!(rail_height(false, &settings.rail_order, false, 100, &WORK), 269);
        assert_eq!(rail_height(true, &settings.opponent_rail_order, false, 100, &WORK), 273);
        assert_eq!(rail_height(false, &[], true, 100, &WORK), 159);
        assert_eq!(rail_height(true, &["oppLibrary".into()], true, 100, &WORK), 172);
    }

    #[test]
    fn rail_and_panel_sizes() {
        assert_eq!(size_for(Layout::Rail, 9999, &WORK, 4000, 100, false), Size { width: RAIL_WIDTH, height: RAIL_HEIGHT });
        assert_eq!(size_for(Layout::Rail, 9999, &WORK, 4000, 150, false), Size { width: RAIL_WIDTH * 3 / 2, height: RAIL_HEIGHT * 3 / 2 });
        assert_eq!(size_for(Layout::Panel, 400, &WORK, 4000, 150, false), Size { width: (301 + 282) * 3 / 2, height: 600 });
        assert_eq!(size_for(Layout::Panel, 620, &WORK, 4000, 100, false), Size { width: 301 + 282, height: 620 });
        // Taller than the screen -> capped with the edge margin.
        assert_eq!(size_for(Layout::Panel, 3000, &WORK, 4000, 100, false).height, 1055 - 16);
        // The max-height setting (pixels) caps a long list.
        assert_eq!(size_for(Layout::Panel, 3000, &WORK, 800, 100, false).height, 800);
        assert_eq!(size_for(Layout::Panel, 500, &WORK, 800, 100, false).height, 500);
        // Never below the minimum.
        assert_eq!(size_for(Layout::Panel, 10, &WORK, 800, 100, false).height, PANEL_MIN_HEIGHT);
    }

    #[test]
    fn rail_with_settings_open_borrows_the_gutter() {
        // The flyout beside the rail: as wide as the panel's gutter, and as
        // tall as the flyout needs (never shorter than the rail, never
        // taller than the screen, ignoring the panel's own height cap).
        let open = size_for(Layout::Rail, 640, &WORK, 300, 100, true);
        assert_eq!(open, Size { width: RAIL_WIDTH + RAIL_GUTTER, height: 640 });
        assert_eq!(size_for(Layout::Rail, 100, &WORK, 300, 100, true).height, RAIL_HEIGHT);
        assert_eq!(size_for(Layout::Rail, 5000, &WORK, 300, 100, true).height, 1055 - 16);
        assert_eq!(size_for(Layout::Rail, 640, &WORK, 300, 150, true).width, (RAIL_WIDTH + RAIL_GUTTER) * 3 / 2);
    }

    #[test]
    fn opponent_only_puts_the_opponent_panel_where_the_dock_setting_says() {
        // Both panels: the setting is the deck panel's.
        assert_eq!(pane_docks(Dock::Left, true), (Dock::Left, Dock::Right));
        assert_eq!(pane_docks(Dock::Right, true), (Dock::Right, Dock::Left));
        assert_eq!(pane_docks(Dock::Float, true), (Dock::Float, Dock::Right));
        // Opponent only: the setting is the opponent panel's, and the empty
        // deck window (the settings' home) is never on the same edge.
        assert_eq!(pane_docks(Dock::Left, false), (Dock::Right, Dock::Left));
        assert_eq!(pane_docks(Dock::Right, false), (Dock::Left, Dock::Right));
        assert_eq!(pane_docks(Dock::Float, false), (Dock::Left, Dock::Right));
    }

    #[test]
    fn a_deck_window_with_its_panel_off_takes_the_mouse_only_for_the_settings() {
        assert!(hidden_click_through(false));
        assert!(!hidden_click_through(true));
    }

    #[test]
    fn in_bar_style_a_folded_window_draws_nothing() {
        // Rails: only a deck panel that is off (opponent only) is empty.
        assert!(!draws_nothing(false, false, Layout::Rail));
        assert!(draws_nothing(true, false, Layout::Rail));
        // The bar: there are no rails, so a folded window is empty; an open panel is not.
        assert!(draws_nothing(false, true, Layout::Rail));
        assert!(!draws_nothing(false, true, Layout::Panel));
        assert!(draws_nothing(true, true, Layout::Panel));
    }

    #[test]
    fn the_opponent_panel_takes_the_other_edge() {
        assert_eq!(opponent_dock(Dock::Left), Dock::Right);
        assert_eq!(opponent_dock(Dock::Right), Dock::Left);
        assert_eq!(opponent_dock(Dock::Float), Dock::Right);
        // Its rail is its own height; its panel is the deck panel's.
        assert_eq!(opponent_size_for(Layout::Rail, 9999, &WORK, 4000, 100), Size { width: RAIL_WIDTH, height: OPPONENT_RAIL_HEIGHT });
        assert_eq!(opponent_size_for(Layout::Rail, 9999, &WORK, 4000, 150).height, OPPONENT_RAIL_HEIGHT * 3 / 2);
        assert_eq!(opponent_size_for(Layout::Panel, 200, &WORK, 800, 100).height, 382);
        assert_eq!(opponent_size_for(Layout::Panel, 200, &WORK, 800, 150).height, 573);
        assert_eq!(opponent_size_for(Layout::Panel, 200, &WORK, 300, 100).height, 300);
        assert_eq!(opponent_size_for(Layout::Panel, 500, &WORK, 800, 100), size_for(Layout::Panel, 500, &WORK, 800, 100, false));
    }

    #[test]
    fn the_bar_window_is_its_content_at_the_scale_setting() {
        assert_eq!(bar_size(420, 38, 100, &WORK), Size { width: 420, height: 38 });
        assert_eq!(bar_size(420, 38, 150, &WORK), Size { width: 630, height: 57 });
        // Nothing measured yet: a small window, never an empty one.
        assert_eq!(bar_size(0, 0, 100, &WORK), Size { width: BAR_MIN_WIDTH, height: BAR_MIN_HEIGHT });
        // Never wider or taller than the screen.
        assert_eq!(bar_size(5000, 5000, 100, &WORK), Size { width: 1920, height: 1055 });
        // The minimal style at Scale 50 is shorter than a bar: the window is still its content.
        assert_eq!(bar_size(400, 24, 50, &WORK).height, 12);
        // The idle logo and gear must not intercept clicks in an empty margin.
        assert_eq!(bar_size(48, 26, 50, &WORK).width, 24);
    }

    const ROW: Size = Size { width: 420, height: 38 };
    const FREE: BarEdges = BarEdges { top: false, bottom: false, left: false, right: false };

    fn at(x: i32, y: i32) -> Option<BarAnchor> {
        Some(BarAnchor { x, y, right: false, bottom: false })
    }

    #[test]
    fn the_bar_starts_attached_in_the_bottom_left_corner() {
        let fresh = bar_frame(None, ROW, ROW, &WORK);
        assert_eq!((fresh.x, fresh.y, fresh.tray_above), (0, 25 + 1055 - 38, false));
        assert_eq!(fresh.edges, BarEdges { bottom: true, left: true, ..FREE });
    }

    #[test]
    fn away_from_the_edges_the_bar_floats_where_it_was_dropped() {
        let dropped = bar_frame(at(700, 300), ROW, ROW, &WORK);
        assert_eq!((dropped.x, dropped.y, dropped.row_x, dropped.row_y), (700, 300, 700, 300));
        assert_eq!(dropped.edges, FREE);
        // Just outside the snap distance on every side: still floating.
        let near = bar_frame(at(BAR_SNAP + 1, 25 + BAR_VERTICAL_SNAP + 1), ROW, ROW, &WORK);
        assert_eq!((near.x, near.y), (BAR_SNAP + 1, 25 + BAR_VERTICAL_SNAP + 1));
        assert_eq!(near.edges, FREE);
        let far = bar_frame(at(1920 - 420 - BAR_SNAP - 1, 25 + 1055 - 38 - BAR_VERTICAL_SNAP - 1), ROW, ROW, &WORK);
        assert_eq!(far.edges, FREE);
    }

    #[test]
    fn near_the_top_or_bottom_edge_the_bar_snaps_flush_to_it() {
        let top = bar_frame(at(700, 25 + BAR_VERTICAL_SNAP), ROW, ROW, &WORK);
        assert_eq!((top.x, top.y), (700, 25));
        assert_eq!(top.edges, BarEdges { top: true, ..FREE });
        let bottom = bar_frame(at(700, 25 + 1055 - 38 - BAR_VERTICAL_SNAP), ROW, ROW, &WORK);
        assert_eq!((bottom.x, bottom.y), (700, 25 + 1055 - 38));
        assert_eq!(bottom.edges, BarEdges { bottom: true, ..FREE });
    }

    #[test]
    fn near_the_left_or_right_edge_the_bar_snaps_flush_to_it() {
        let left = bar_frame(at(BAR_SNAP, 300), ROW, ROW, &WORK);
        assert_eq!((left.x, left.y), (0, 300));
        assert_eq!(left.edges, BarEdges { left: true, ..FREE });
        let right = bar_frame(at(1920 - 420 - BAR_SNAP, 300), ROW, ROW, &WORK);
        assert_eq!((right.x, right.y), (1920 - 420, 300));
        assert_eq!(right.edges, BarEdges { right: true, ..FREE });
    }

    #[test]
    fn the_bar_can_sit_in_a_corner() {
        let corner = bar_frame(at(1920 - 420 - 5, 25 + 4), ROW, ROW, &WORK);
        assert_eq!((corner.x, corner.y), (1920 - 420, 25));
        assert_eq!(corner.edges, BarEdges { top: true, right: true, ..FREE });
        // A spot off the screen (another monitor) is brought back on, attached.
        let off = bar_frame(at(1800, 5000), ROW, ROW, &WORK);
        assert_eq!((off.x, off.y), (1920 - 420, 25 + 1055 - 38));
        assert_eq!(off.edges, BarEdges { bottom: true, right: true, ..FREE });
        let before = bar_frame(at(-40, -40), ROW, ROW, &WORK);
        assert_eq!((before.x, before.y), (0, 25));
        assert_eq!(before.edges, BarEdges { top: true, left: true, ..FREE });
    }

    #[test]
    fn a_bar_attached_to_the_bottom_or_right_stays_there_when_its_size_changes() {
        // Dropped at the bottom right as a 420x38 bar...
        let anchor = Some(BarAnchor { x: 1500, y: 25 + 1055 - 38, right: true, bottom: true });
        // ...then it gets narrower between games and shorter in the minimal style.
        let small = Size { width: 200, height: 24 };
        let placed = bar_frame(anchor, small, small, &WORK);
        assert_eq!((placed.x, placed.y), (1920 - 200, 25 + 1055 - 24));
        assert_eq!(placed.edges, BarEdges { bottom: true, right: true, ..FREE });
        // And taller and wider at Scale 150.
        let big = Size { width: 630, height: 57 };
        let grown = bar_frame(anchor, big, big, &WORK);
        assert_eq!((grown.x, grown.y), (1920 - 630, 25 + 1055 - 57));
    }

    #[test]
    fn customize_opens_below_the_bar_when_there_is_room_and_above_when_not() {
        let open = Size { width: 600, height: 84 };
        // Room below: the window grows down and the bar's own row does not move.
        let below = bar_frame(at(700, 300), ROW, open, &WORK);
        assert_eq!((below.x, below.y, below.tray_above), (700, 300, false));
        // Attached to the top: the row opens below, the bar stays on the edge.
        let top = bar_frame(at(700, 25), ROW, open, &WORK);
        assert_eq!((top.y, top.row_y, top.tray_above), (25, 25, false));
        assert!(top.edges.top);
        // Attached to the bottom (where it starts): the row goes above, and
        // the window's top moves up by exactly what was added.
        let start = bar_frame(None, ROW, ROW, &WORK);
        let above = bar_frame(None, ROW, open, &WORK);
        assert!(above.tray_above);
        assert_eq!(above.y + open.height, start.y + ROW.height);
        assert_eq!((above.x, above.row_y), (start.x, start.row_y));
        assert_eq!(above.edges, start.edges);
        // Near the right edge the wider window is kept on the screen.
        let right = bar_frame(at(1400, 300), ROW, open, &WORK);
        assert_eq!(right.x, 1920 - 600);
        assert_eq!(right.edges, FREE);
        // Attached to the right, the window grows to the left of the edge
        // and the page keeps the bar's own row at its right end.
        let attached = bar_frame(at(1500, 300), ROW, open, &WORK);
        assert_eq!((attached.x, attached.row_x), (1920 - 600, 1920 - 420));
        assert!(attached.edges.right);
    }

    #[test]
    fn dragging_up_with_customize_open_snaps_the_bar_and_flips_the_tray_below() {
        let screen = Rect { x: 0, y: 0, width: 3200, height: 1800 };
        let row = Size { width: 644, height: 52 };
        let open = Size { width: 644, height: 108 };
        let start = bar_frame(None, row, open, &screen);
        assert!(start.tray_above);

        // macOS stopped the window at the menu bar with Customize above the row.
        let (x, y) = bar_anchor_from_drop((319, 30), start.tray_above, false, row, open, &screen);
        let kept = bar_frame(at(x, y), row, row, &screen);
        assert_eq!((kept.row_x, kept.row_y), (319, 0));
        let saved = at(kept.row_x, kept.row_y);
        for size in [open, row, open] {
            let frame = bar_frame(saved, row, size, &screen);
            assert_eq!((frame.y, frame.row_y), (0, 0));
            assert!(frame.edges.top);
            assert!(!frame.tray_above);
        }
    }

    #[test]
    fn a_drop_while_customizing_remembers_where_the_bars_own_row_is() {
        let open = Size { width: 600, height: 84 };
        assert_eq!(bar_anchor_from_drop((700, 300), false, false, ROW, open, &WORK), (700, 300));
        // With the row above, the bar's own row is at the window's bottom.
        assert_eq!(bar_anchor_from_drop((700, 300), true, false, ROW, open, &WORK), (700, 300 + 84 - 38));
        // The snap zone starts at this monitor's top, even on an offset display.
        let limit = WORK.y + BAR_VERTICAL_SNAP;
        assert_eq!(bar_anchor_from_drop((700, limit), true, false, ROW, open, &WORK), (700, limit));
        assert_eq!(bar_anchor_from_drop((700, limit + 1), true, false, ROW, open, &WORK), (700, limit + 1 + 84 - 38));
        // Attached to the right, it is at the window's right end.
        assert_eq!(bar_anchor_from_drop((700, 300), false, true, ROW, open, &WORK), (700 + 600 - 420, 300));
    }

    #[test]
    fn docked_right_is_flush_and_clamped() {
        let size = Size { width: 44, height: 300 };
        assert_eq!(docked_position(Dock::Right, size, &WORK, None, None), (1876, 25 + (1055 - 300) / 2));
        assert_eq!(docked_position(Dock::Right, size, &WORK, Some(-500), None), (1876, 33));
        assert_eq!(docked_position(Dock::Right, size, &WORK, Some(5000), None), (1876, 25 + 1055 - 300 - 8));
        assert_eq!(docked_position(Dock::Left, size, &WORK, Some(200), None), (0, 200));
    }

    #[test]
    fn float_remembers_and_clamps() {
        let size = Size { width: 301, height: 620 };
        assert_eq!(docked_position(Dock::Float, size, &WORK, None, Some((100, 100))), (100, 100));
        assert_eq!(docked_position(Dock::Float, size, &WORK, None, Some((-50, -50))), (0, 33));
        assert_eq!(docked_position(Dock::Float, size, &WORK, None, Some((5000, 5000))), (1920 - 301, 25 + 1055 - 620 - 8));
    }

    #[test]
    fn drag_on_a_docked_window_only_moves_vertically() {
        let size = Size { width: 44, height: 300 };
        assert_eq!(constrain_drag(Dock::Right, (400, 300), size, &WORK), (1876, 300));
        assert_eq!(constrain_drag(Dock::Left, (400, 300), size, &WORK), (0, 300));
        assert_eq!(constrain_drag(Dock::Float, (400, 300), size, &WORK), (400, 300));
    }

    #[test]
    fn monitor_holding_needs_the_window_inside_one_screen() {
        let monitors = [
            Rect { x: 0, y: 0, width: 3200, height: 1800 },
            Rect { x: 3200, y: 153, width: 2056, height: 1329 },
            Rect { x: -1800, y: -989, width: 1800, height: 3200 },
        ];
        let arena = Rect { x: 0, y: 0, width: 3200, height: 1800 };
        assert_eq!(monitor_holding(&monitors, &arena), Some(0));
        // Mid-swipe: the fullscreen window is sliding between screens.
        assert_eq!(monitor_holding(&monitors, &Rect { x: 1341, y: 0, width: 3200, height: 1800 }), None);
        assert_eq!(monitor_holding(&monitors, &Rect { x: -3237, y: 0, width: 3200, height: 1800 }), None);
        // A small windowed Arena on the second screen.
        assert_eq!(monitor_holding(&monitors, &Rect { x: 3400, y: 300, width: 1600, height: 900 }), Some(1));
        assert_eq!(monitor_holding(&monitors, &Rect { x: 0, y: 0, width: 0, height: 0 }), None);
    }

    #[test]
    fn monitor_choice() {
        let a = Rect { x: 0, y: 0, width: 1920, height: 1080 };
        let b = Rect { x: 1920, y: 0, width: 2560, height: 1440 };
        assert_eq!(choose_monitor(&[a, b], Some((2000, 10)), None), Some(1));
        assert_eq!(choose_monitor(&[a, b], Some((10, 10)), None), Some(0));
        let arena = Rect { x: 1800, y: 0, width: 2000, height: 1000 }; // mostly on b
        assert_eq!(choose_monitor(&[a, b], None, Some(&arena)), Some(1));
        assert_eq!(choose_monitor(&[a, b], Some((-5, -5)), None), Some(0));
        assert_eq!(choose_monitor(&[], None, None), None);
    }
}
