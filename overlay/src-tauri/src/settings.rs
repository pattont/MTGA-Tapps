//! Overlay preferences: `overlay.json` in the app's config directory.
//!
//! Everything the ⚙ flyout can change lives here and is written the moment
//! it changes. Hotkeys are stored per platform so a settings file copied
//! between machines never binds a Command chord on Windows.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dock {
    Left,
    Right,
    Float,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lands {
    Grouped,
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NameColor {
    /// Card names in their type colour (creature, instant, ...).
    Type,
    White,
}

/// The colours that carry a meaning (wins and losses, card types, the
/// flood meter): the usual ones, or a set told apart without red and green.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Palette {
    Standard,
    /// Wins in blue, losses still red, card types from the Okabe-Ito set.
    Colorblind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Density {
    Comfortable,
    Compact,
}

/// Today's record at the foot of the panel (`sessionRecord` in overlay.json,
/// named for the session record it replaced).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionRecord {
    Off,
    /// One line: record and win rate, Play / Draw win rates on the right.
    Scoreboard,
    /// Record over a win/loss bar, then the Play and Draw records.
    Split,
}

/// The flood meter (the Stream Kit Lands widget) at the foot of the panel:
/// above today's record (the default) or below it, at the very bottom.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FloodMeter {
    Off,
    Above,
    Below,
}

/// What the overlay looks like minimized: the rails on the screen edges
/// (one per panel), one small bar that toggles both panels, or that same
/// bar drawn as a plain black-and-white line of text. Chosen in the
/// tracker's Settings like the panels, never in the flyout.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Minimized {
    Rail,
    Bar,
    Minimal,
}

impl Minimized {
    /// The bar window is up and there are no rails: the bar and its
    /// minimal look are one style to the shell, drawn differently by the page.
    pub fn is_bar(self) -> bool {
        matches!(self, Minimized::Bar | Minimized::Minimal)
    }
}

/// The deck panel's list: the full one (land strip, sort, grouped lands,
/// sideboard, the foot of the panel), or the Stream Kit deck tracker's plain
/// rows of copies, name, cost and next-draw odds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PanelStyle {
    Full,
    Tracker,
}

/// The bar's items as a new file gets them: both panel buttons, then the
/// turn and land odds. Every other pill starts hidden.
pub fn default_bar_order() -> Vec<String> {
    ["deck", "opponent", "turn", "land"].iter().map(|id| id.to_string()).collect()
}

/// More entries than the bar will ever have pills; a file holding more is cut.
pub const BAR_ORDER_MAX: usize = 32;
const BAR_ID_MAX: usize = 24;

/// A stored bar order without blanks, overlong ids or repeats. Which ids
/// exist is the page's to know (`barModel.ts`): an id this build has no pill
/// for is kept here and simply not drawn.
pub fn clean_bar_order(order: Vec<String>) -> Vec<String> {
    let mut cleaned: Vec<String> = Vec::new();
    for id in order {
        let id = id.trim().to_string();
        if id.is_empty() || id.len() > BAR_ID_MAX || cleaned.contains(&id) {
            continue;
        }
        cleaned.push(id);
        if cleaned.len() == BAR_ORDER_MAX {
            break;
        }
    }
    cleaned
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hotkeys {
    /// Toggle rail ↔ panel.
    pub toggle: String,
    /// Hide / show the overlay.
    pub visibility: String,
    /// Toggle the opponent panel's rail ↔ panel. Absent from files written
    /// before the opponent panel; the struct default fills it in.
    pub opponent: String,
    pub bookmark: String,
}

impl Default for Hotkeys {
    fn default() -> Self {
        // Same physical chord on both platforms: the key left of the space
        // bar (Option / Alt) + Shift + letter. `Alt` is the accelerator
        // spelling the global-shortcut plugin maps to Option on macOS.
        Self {
            toggle: "Alt+Shift+T".into(),
            visibility: "Alt+Shift+H".into(),
            opponent: "Alt+Shift+O".into(),
            bookmark: "Alt+Shift+B".into(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Positions {
    /// Vertical offset of the top edge, per docked side (logical px).
    pub left_y: Option<i32>,
    pub right_y: Option<i32>,
    /// Free position when floating.
    pub float_x: Option<i32>,
    pub float_y: Option<i32>,
    /// The opponent panel's top edge, per side it docks on (it always docks
    /// on the side opposite the deck panel; see `dock::opponent_dock`).
    pub opponent_left_y: Option<i32>,
    pub opponent_right_y: Option<i32>,
    /// Where the bar was dropped (its own row's top-left corner); None
    /// until it has been dragged, which leaves it attached in the bottom-left
    /// corner (`dock::bar_frame`).
    pub bar_x: Option<i32>,
    pub bar_y: Option<i32>,
    /// A legacy floating bar has neither flag. Ignore its old barRight setting.
    #[serde(default)]
    pub bar_top: bool,
    #[serde(default)]
    pub bar_bottom: bool,
}

/// Revision of the defaults a settings file was written under. Bump it when a
/// default changes and files still holding the old one should follow it once
/// (`Settings::migrated`).
pub const SETTINGS_VERSION: u32 = 4;

/// The Max panel height default before revision 1. It cut a 16-row list
/// (an ordinary 60-card deck) off by a few pixels.
const PANEL_MAX_HEIGHT_V0: u32 = 800;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// `SETTINGS_VERSION` when the file was written; 0 (absent) in files from
    /// before the field existed. The field-level default overrides the
    /// struct's, so a missing value reads as 0, not as current.
    #[serde(default)]
    pub settings_version: u32,
    /// The background slider, 0.0–1.0. Text, lines and numbers are always
    /// fully visible; this only drives the charcoal ground, solid at 1 and gone at 0.
    pub opacity: f64,
    /// Rail and Bar share this slider; it is small enough that
    /// people want it darker (or lighter) than the panel.
    pub rail_opacity: f64,
    /// The minimal bar's own slider: it is plain text over the game, so it
    /// wants a lighter ground than the rail and the bar (half by default).
    pub minimal_opacity: f64,
    /// Window scale (50–200). The flyout shows 85 as 100%. Preserve all
    /// saved sizes, including the previous default of 100.
    pub scale: u32,
    /// The panel never grows taller than this (logical pixels, after
    /// Scale); the list scrolls inside it instead. Always capped by the
    /// screen as well.
    pub panel_max_height: u32,
    pub dock: Dock,
    pub opponent_only_dock: Dock,
    pub return_after_seconds: u32,
    /// The deck panel is "on": the player opened it (arrow / hotkey) and has
    /// not closed it (chevron / hotkey). Remembered across games and
    /// launches. Off means the rail is just a rail — hovering it does nothing.
    pub panel_open: bool,
    /// Pinned stays out; unpinned slides out when the rail is hovered and
    /// folds back after the cursor leaves. Toggled by the pin button,
    /// remembered.
    pub panel_pinned: bool,
    pub click_through_when_pinned: bool,
    pub lands: Lands,
    pub density: Density,
    pub name_color: NameColor,
    /// Accessibility: `data-palette` on both windows' root.
    pub palette: Palette,
    /// Accessibility: brighter text and lines on a solid background, whatever
    /// the opacity sliders say (`data-contrast` on both windows' root).
    pub high_contrast: bool,
    pub session_record: SessionRecord,
    pub flood_meter: FloodMeter,
    /// The deck panel (rail and panel) is drawn. Off, its window stays up
    /// but empty and lets every click through: it still holds the poller
    /// and the ⚙ flyout. Chosen in the tracker's Settings ("Panels"), which
    /// hands it over as `--panels`; the flyout never changes it.
    pub deck_panel: bool,
    /// The opponent panel: a second window on the side opposite the deck
    /// panel with the opponent's played cards and likely deck. On by
    /// default; while off its window does not exist. Owned by the tracker's
    /// Settings like `deck_panel`.
    pub opponent_panel: bool,
    pub opponent_history: bool,
    pub show_bookmark_icon: bool,
    pub sideboard_popup: bool,
    /// The opponent panel is "on" (open rather than folded to its rail),
    /// like `panel_open`; owned by its arrow, chevron and hotkey.
    pub opponent_open: bool,
    /// Like `panel_pinned`, for the opponent panel.
    pub opponent_pinned: bool,
    /// Rails on the screen edges, or the bar. The tracker's Settings choose
    /// it and hand it over as `--minimized`; the flyout never changes it.
    pub minimized: Minimized,
    /// The bar's shown items, left to right (`deck` and `opponent` are the
    /// panel buttons). A pill not listed is hidden. Written by the bar's
    /// Customize (`set_bar_order`).
    pub bar_order: Vec<String>,
    pub rail_order: Vec<String>,
    pub opponent_rail_order: Vec<String>,
    pub panel_style: PanelStyle,
    pub follow_arena: bool,
    pub hide_when_arena_not_in_front: bool,
    pub api_url: String,
    pub hotkeys_macos: Hotkeys,
    pub hotkeys_windows: Hotkeys,
    pub positions: Positions,
    /// Which monitor (by name) the overlay last docked to, for multi-monitor setups.
    pub monitor: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            settings_version: SETTINGS_VERSION,
            opacity: 0.83,
            rail_opacity: 0.84,
            minimal_opacity: 0.5,
            scale: 85,
            panel_max_height: 1100,
            dock: Dock::Left,
            opponent_only_dock: Dock::Right,
            return_after_seconds: 4,
            panel_open: false,
            // Pinned by default: an opened panel stays until it is unpinned.
            // (Unpinned it folds back to the rail seconds after the cursor
            // leaves, which reads as "it disappeared" the first time.)
            panel_pinned: true,
            // Off by default: with it on, the panel can only be driven by the
            // hotkeys and the tray (every click reaches Arena instead).
            click_through_when_pinned: false,
            lands: Lands::Grouped,
            density: Density::Comfortable,
            name_color: NameColor::Type,
            palette: Palette::Standard,
            high_contrast: false,
            session_record: SessionRecord::Split,
            flood_meter: FloodMeter::Above,
            deck_panel: true,
            opponent_panel: true,
            opponent_history: true,
            show_bookmark_icon: true,
            sideboard_popup: true,
            opponent_open: false,
            opponent_pinned: true,
            minimized: Minimized::Rail,
            bar_order: default_bar_order(),
            rail_order: vec!["turn".into(), "land".into(), "library".into()],
            opponent_rail_order: vec!["oppLibrary".into(), "oppLands".into(), "oppHand".into(), "oppGrave".into()],
            panel_style: PanelStyle::Full,
            follow_arena: true,
            hide_when_arena_not_in_front: true,
            api_url: "http://127.0.0.1:8765".into(),
            hotkeys_macos: Hotkeys::default(),
            hotkeys_windows: Hotkeys::default(),
            positions: Positions::default(),
            monitor: None,
        }
    }
}

/// The tracker's "Panels" choice as it arrives on the command line
/// (`--panels both|deck|opponent`): which of (deck panel, opponent panel)
/// are on. There is no "neither": that is the overlay turned off.
pub fn panels_from_arg(value: &str) -> Option<(bool, bool)> {
    match value.trim().to_ascii_lowercase().as_str() {
        "both" => Some((true, true)),
        "deck" => Some((true, false)),
        "opponent" => Some((false, true)),
        _ => None,
    }
}

/// The tracker's "When minimized" choice as it arrives on the command line
/// (`--minimized rail|bar|minimal`).
pub fn minimized_from_arg(value: &str) -> Option<Minimized> {
    match value.trim().to_ascii_lowercase().as_str() {
        "rail" => Some(Minimized::Rail),
        "bar" => Some(Minimized::Bar),
        "minimal" => Some(Minimized::Minimal),
        _ => None,
    }
}

impl Settings {
    /// What a save from the page (the ⚙ flyout) becomes. The page edits
    /// preferences, and its copy of everything else can be stale: which
    /// panels are on and the minimized style are the tracker's, each panel's
    /// on/off and pin belong to its arrow, chevron, pin and hotkey, and the
    /// remembered positions and monitor to the drags. Those stay as they are.
    pub fn merged_from_page(&self, from_page: Settings) -> Settings {
        let mut next = from_page.clamped();
        next.api_url = self.api_url.clone();
        next.deck_panel = self.deck_panel;
        next.opponent_panel = self.opponent_panel;
        next.minimized = self.minimized;
        next.panel_open = self.panel_open;
        next.panel_pinned = self.panel_pinned;
        next.opponent_open = self.opponent_open;
        next.opponent_pinned = self.opponent_pinned;
        next.positions = self.positions;
        next.monitor = self.monitor.clone();
        // The page's Restore defaults builds its own object without the
        // version; what is saved from here is always current.
        next.settings_version = SETTINGS_VERSION;
        next
    }

    /// The hotkeys for the platform this binary runs on.
    pub fn hotkeys(&self) -> &Hotkeys {
        if cfg!(target_os = "macos") {
            &self.hotkeys_macos
        } else {
            &self.hotkeys_windows
        }
    }

    /// Brings a stored file up to `SETTINGS_VERSION`: a default that changed
    /// replaces the old default once, and a value the player picked is kept.
    pub fn migrated(mut self) -> Self {
        if (self.settings_version < 1 && self.panel_max_height == PANEL_MAX_HEIGHT_V0)
            || (self.settings_version < 4 && self.panel_max_height == 850)
        {
            self.panel_max_height = Settings::default().panel_max_height;
        }
        if self.settings_version < 2 {
            // Keep the old rendered opacity except at 100%, now explicitly solid.
            for v in [&mut self.opacity, &mut self.rail_opacity, &mut self.minimal_opacity] {
                if *v > 0.0 && *v < 1.0 {
                    *v = (880.0 * v.powf(0.4)).round() / 1000.0;
                }
            }
            if self.bar_order == ["deck", "opponent", "land", "library", "today"] {
                self.bar_order = default_bar_order();
            }
        }
        if self.settings_version < 3 {
            if self.bar_order == ["deck", "opponent", "turn", "land", "library", "today"] {
                self.bar_order = default_bar_order();
            }
            if self.opponent_rail_order == ["oppLands"] {
                self.opponent_rail_order = Settings::default().opponent_rail_order;
            }
        }
        self.settings_version = SETTINGS_VERSION;
        self
    }

    pub fn clamped(mut self) -> Self {
        let defaults = Settings::default();
        if !(0.0..=1.0).contains(&self.opacity) || self.opacity.is_nan() {
            self.opacity = defaults.opacity;
        }
        if !(0.0..=1.0).contains(&self.minimal_opacity) || self.minimal_opacity.is_nan() {
            self.minimal_opacity = defaults.minimal_opacity;
        }
        if !(0.0..=1.0).contains(&self.rail_opacity) || self.rail_opacity.is_nan() {
            self.rail_opacity = defaults.rail_opacity;
        }
        self.return_after_seconds = self.return_after_seconds.clamp(1, 60);
        if self.scale == 0 {
            self.scale = defaults.scale;
        }
        self.scale = self.scale.clamp(50, 200);
        if self.panel_max_height == 0 {
            self.panel_max_height = defaults.panel_max_height;
        }
        self.panel_max_height = self.panel_max_height.clamp(200, 4000);
        if self.api_url.trim().is_empty() {
            self.api_url = Settings::default().api_url;
        }
        self.bar_order = clean_bar_order(self.bar_order);
        self.bar_order.retain(|id| !matches!(id.as_str(), "versus" | "seen"));
        self.rail_order = clean_bar_order(self.rail_order);
        self.rail_order.retain(|id| matches!(id.as_str(), "turn" | "land" | "library" | "today" | "rank" | "flood"));
        self.opponent_rail_order = clean_bar_order(self.opponent_rail_order);
        self.opponent_rail_order.retain(|id| matches!(id.as_str(), "oppLands" | "oppLibrary" | "oppHand" | "oppGrave" | "oppMana"));
        self
    }

    pub fn load(path: &PathBuf) -> Self {
        match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice::<Settings>(&bytes)
                .map(Settings::migrated)
                .map(Settings::clamped)
                .unwrap_or_default(),
            Err(_) => Settings::default(),
        }
    }

    pub fn save(&self, path: &PathBuf) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap_or_default())?;
        std::fs::rename(&tmp, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_from_before_the_bar_load_as_the_rail_with_the_default_bar() {
        let old: Settings = serde_json::from_str(r#"{"dock": "right", "positions": {"leftY": 40}}"#).unwrap();
        assert_eq!(old.minimized, Minimized::Rail);
        assert_eq!(old.panel_style, PanelStyle::Full);
        assert_eq!(old.bar_order, vec!["deck", "opponent", "turn", "land"]);
        assert_eq!(old.positions.bar_x, None);
        assert_eq!(old.positions.left_y, Some(40));
    }

    #[test]
    fn the_bar_settings_round_trip() {
        let s = Settings {
            minimized: Minimized::Bar,
            panel_style: PanelStyle::Tracker,
            bar_order: vec!["land".into(), "deck".into(), "opponent".into()],
            positions: Positions { bar_x: Some(16), bar_y: Some(900), ..Positions::default() },
            ..Settings::default()
        };
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains(r#""minimized":"bar""#));
        assert!(json.contains(r#""panelStyle":"tracker""#));
        assert!(json.contains(r#""barOrder":["land","deck","opponent"]"#));
        assert!(json.contains(r#""barX":16"#));
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.clamped().migrated(), s);
    }

    #[test]
    fn the_minimized_style_arrives_on_the_command_line() {
        assert_eq!(minimized_from_arg("bar"), Some(Minimized::Bar));
        assert_eq!(minimized_from_arg(" Rail "), Some(Minimized::Rail));
        assert_eq!(minimized_from_arg("minimal"), Some(Minimized::Minimal));
        assert_eq!(minimized_from_arg("strip"), None);
    }

    #[test]
    fn the_minimal_style_is_a_bar_too() {
        assert!(!Minimized::Rail.is_bar());
        assert!(Minimized::Bar.is_bar());
        assert!(Minimized::Minimal.is_bar());
        let s = Settings { minimized: Minimized::Minimal, ..Settings::default() };
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains(r#""minimized":"minimal""#));
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.minimized, Minimized::Minimal);
    }

    #[test]
    fn scale_defaults_to_the_recommended_size_without_resizing_saved_windows() {
        let missing: Settings = serde_json::from_str("{}").unwrap();
        assert_eq!(missing.scale, 85);
        assert_eq!(Settings { scale: 0, ..missing }.clamped().scale, 85);
        for scale in 50..=200 {
            let old = Settings { scale, settings_version: 3, ..Settings::default() };
            assert_eq!(old.migrated().clamped().scale, scale);
        }
    }

    #[test]
    fn the_edge_the_bar_is_attached_to_is_remembered() {
        // A legacy right-side placement carries no explicit top or bottom edge.
        let old: Settings = serde_json::from_str(r#"{"positions": {"barX": 16, "barY": 900, "barRight": true}}"#).unwrap();
        assert_eq!((old.positions.bar_top, old.positions.bar_bottom), (false, false));
        let s = Settings { positions: Positions { bar_x: Some(1500), bar_y: Some(1042), bar_top: false, bar_bottom: true, ..Positions::default() }, ..Settings::default() };
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains(r#""barTop":false"#));
        assert!(json.contains(r#""barBottom":true"#));
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.positions, s.positions);
    }

    #[test]
    fn migrating_backgrounds_and_turn_preserves_custom_orders() {
        let mut old: Settings = serde_json::from_str(r#"{"settingsVersion":1,"opacity":0.85,"railOpacity":1,"minimalOpacity":0,"barOrder":["deck","opponent","land","library","today"]}"#).unwrap();
        let new = old.clone().migrated();
        assert_eq!(new.opacity, 0.825);
        assert_eq!((new.rail_opacity, new.minimal_opacity), (1.0, 0.0));
        assert_eq!(new.bar_order, default_bar_order());
        assert_eq!(new.clone().migrated(), new);
        old.bar_order = vec!["today".into(), "deck".into(), "versus".into(), "opponent".into()];
        assert_eq!(old.migrated().clamped().bar_order, ["today", "deck", "opponent"]);
    }

    #[test]
    fn retired_seen_is_removed_from_all_saved_orders() {
        let saved: Settings = serde_json::from_str(r#"{"barOrder":["deck","seen","opponent"],"railOrder":["seen","turn"],"opponentRailOrder":["seen"]}"#).unwrap();
        let clean = saved.clamped();
        assert_eq!(clean.bar_order, ["deck", "opponent"]);
        assert_eq!(clean.rail_order, ["turn"]);
        assert!(clean.opponent_rail_order.is_empty());
    }

    #[test]
    fn migrate_only_previous_minimized_defaults_once() {
        let old: Settings = serde_json::from_str(r#"{"settingsVersion":2,"barOrder":["deck","opponent","turn","land","library","today"],"opponentRailOrder":["oppLands"]}"#).unwrap();
        let new = old.migrated();
        assert_eq!(new.bar_order, ["deck", "opponent", "turn", "land"]);
        assert_eq!(new.rail_order, ["turn", "land", "library"]);
        assert_eq!(new.opponent_rail_order, ["oppLibrary", "oppLands", "oppHand", "oppGrave"]);
        let custom = Settings { settings_version: 2, bar_order: vec!["deck".into(), "opponent".into()], opponent_rail_order: vec![], ..new }.migrated();
        assert_eq!(custom.bar_order, ["deck", "opponent"]);
        assert!(custom.opponent_rail_order.is_empty());
        let picked = Settings { opponent_rail_order: vec!["oppLands".into()], ..custom };
        assert_eq!(picked.migrated().opponent_rail_order, ["oppLands"]);
    }

    #[test]
    fn a_bar_order_is_kept_short_and_without_repeats() {
        let cleaned = clean_bar_order(vec!["land".into(), " ".into(), "land".into(), "deck".into(), "x".repeat(40)]);
        assert_eq!(cleaned, vec!["land", "deck"]);
        let many: Vec<String> = (0..80).map(|i| format!("pill{i}")).collect();
        assert_eq!(clean_bar_order(many).len(), BAR_ORDER_MAX);
        let s = Settings { bar_order: vec!["deck".into(), "deck".into()], ..Settings::default() };
        assert_eq!(s.clamped().bar_order, vec!["deck"]);
    }

    #[test]
    fn a_save_from_the_page_never_changes_what_the_shell_and_the_tracker_own() {
        let current = Settings {
            minimized: Minimized::Bar,
            deck_panel: false,
            opponent_panel: true,
            panel_open: true,
            panel_pinned: false,
            opponent_open: true,
            opponent_pinned: false,
            positions: Positions { left_y: Some(120), bar_x: Some(30), bar_y: Some(700), ..Positions::default() },
            api_url: "http://127.0.0.1:9200".into(),
            monitor: Some("Studio Display".into()),
            ..Settings::default()
        };
        // The page's copy: stale positions, the panels and style it started with, new preferences.
        let from_page = Settings { scale: 150, panel_style: PanelStyle::Tracker, bar_order: vec!["deck".into(), "opponent".into(), "turn".into()], settings_version: 0, ..Settings::default() };
        let merged = current.merged_from_page(from_page);
        assert_eq!(merged.api_url, current.api_url);
        assert_eq!(merged.scale, 150);
        assert_eq!(merged.panel_style, PanelStyle::Tracker);
        assert_eq!(merged.bar_order, vec!["deck", "opponent", "turn"]);
        assert_eq!(merged.minimized, Minimized::Bar);
        assert!(!merged.deck_panel);
        assert!(merged.panel_open && !merged.panel_pinned && merged.opponent_open && !merged.opponent_pinned);
        assert_eq!(merged.positions, current.positions);
        assert_eq!(merged.monitor, current.monitor);
        assert_eq!(merged.settings_version, SETTINGS_VERSION);
    }

    #[test]
    fn defaults_round_trip_and_clamp() {
        let json = serde_json::to_string(&Settings::default()).unwrap();
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back, Settings::default());

        let weird: Settings = serde_json::from_str(r#"{"opacity": 7, "returnAfterSeconds": 0, "apiUrl": " "}"#).unwrap();
        let fixed = weird.clamped();
        assert_eq!(fixed.opacity, 0.83);
        assert_eq!(fixed.rail_opacity, 0.84);
        // The minimal bar's own slider, half by default.
        assert_eq!(fixed.minimal_opacity, 0.5);
        let bad: Settings = serde_json::from_str(r#"{"minimalOpacity": -2}"#).unwrap();
        assert_eq!(bad.clamped().minimal_opacity, 0.5);
        assert_eq!(fixed.panel_max_height, 1100);
        assert_eq!(fixed.return_after_seconds, 1);
        assert_eq!(fixed.api_url, "http://127.0.0.1:8765");
        // Missing fields take defaults (a file from an older version keeps working).
        assert_eq!(fixed.dock, Dock::Left);
        assert_eq!(fixed.opponent_only_dock, Dock::Right);
        assert_eq!(fixed.lands, Lands::Grouped);
        assert_eq!(fixed.session_record, SessionRecord::Split);
        let off: Settings = serde_json::from_str(r#"{"sessionRecord": "off"}"#).unwrap();
        assert_eq!(off.session_record, SessionRecord::Off);
        assert_eq!(fixed.flood_meter, FloodMeter::Above);
        let below: Settings = serde_json::from_str(r#"{"floodMeter": "below"}"#).unwrap();
        assert_eq!(below.flood_meter, FloodMeter::Below);
    }

    #[test]
    fn the_accessibility_settings_round_trip() {
        let s = Settings { palette: Palette::Colorblind, high_contrast: true, ..Settings::default() };
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains(r#""palette":"colorblind""#));
        assert!(json.contains(r#""highContrast":true"#));
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.palette, Palette::Colorblind);
        assert!(back.high_contrast);
        assert_eq!(back.clamped().migrated(), s);
    }

    #[test]
    fn files_from_before_the_accessibility_settings_load_with_their_defaults() {
        // A file written before these fields keeps everything it has, and the
        // two new ones are off (a parse failure would reset the whole file).
        let old: Settings = serde_json::from_str(
            r#"{"settingsVersion": 1, "opacity": 0.4, "nameColor": "white", "floodMeter": "below"}"#,
        )
        .unwrap();
        assert_eq!(old.palette, Palette::Standard);
        assert!(!old.high_contrast);
        assert_eq!(old.opacity, 0.4);
        assert_eq!(old.name_color, NameColor::White);
        assert_eq!(old.flood_meter, FloodMeter::Below);
        // No default changed, so nothing migrates.
        assert_eq!(old.clone().migrated().opacity, 0.61);
        let standard: Settings = serde_json::from_str(r#"{"palette": "standard", "highContrast": false}"#).unwrap();
        assert_eq!(standard.palette, Settings::default().palette);
    }

    #[test]
    fn old_percent_height_files_fall_back_to_the_pixel_default() {
        // A settings file written before the height became pixels carries
        // panelMaxHeightPct, which is simply unknown now.
        let old: Settings = serde_json::from_str(r#"{"panelMaxHeightPct": 70}"#).unwrap();
        assert_eq!(old.clamped().panel_max_height, 1100);
        let tiny: Settings = serde_json::from_str(r#"{"panelMaxHeight": 10}"#).unwrap();
        assert_eq!(tiny.clamped().panel_max_height, 200);
    }

    #[test]
    fn the_old_default_height_follows_the_new_default_once() {
        // A file from before the version field still holds the old 800 default.
        let old: Settings = serde_json::from_str(r#"{"panelMaxHeight": 800}"#).unwrap();
        assert_eq!(old.settings_version, 0);
        let moved = old.migrated();
        assert_eq!(moved.panel_max_height, 1100);
        assert_eq!(moved.settings_version, SETTINGS_VERSION);
        let previous: Settings = serde_json::from_str(r#"{"settingsVersion":3,"panelMaxHeight":850}"#).unwrap();
        let updated = previous.migrated();
        assert_eq!(updated.panel_max_height, 1100);
        assert_eq!(updated.session_record, SessionRecord::Split);
        let selected = Settings { panel_max_height: 850, ..updated };
        assert_eq!(selected.migrated().panel_max_height, 850);
        let custom: Settings = serde_json::from_str(r#"{"settingsVersion":3,"panelMaxHeight":980,"sessionRecord":"scoreboard"}"#).unwrap();
        let custom = custom.migrated();
        assert_eq!(custom.panel_max_height, 980);
        assert_eq!(custom.session_record, SessionRecord::Scoreboard);
        // A height the player picked is kept.
        let picked: Settings = serde_json::from_str(r#"{"panelMaxHeight": 600}"#).unwrap();
        assert_eq!(picked.migrated().panel_max_height, 600);
        // 800 chosen after the change (a current file) stays 800.
        let current: Settings = serde_json::from_str(r#"{"settingsVersion": 1, "panelMaxHeight": 800}"#).unwrap();
        assert_eq!(current.migrated().panel_max_height, 800);
        // What is written carries the version, so the move never repeats.
        let saved = serde_json::to_string(&Settings { panel_max_height: 800, ..moved }).unwrap();
        let back: Settings = serde_json::from_str(&saved).unwrap();
        assert_eq!(back.migrated().panel_max_height, 800);
    }

    #[test]
    fn the_panels_choice_reads_from_the_command_line() {
        assert_eq!(panels_from_arg("both"), Some((true, true)));
        assert_eq!(panels_from_arg("deck"), Some((true, false)));
        assert_eq!(panels_from_arg("Opponent "), Some((false, true)));
        // Nothing else turns a panel off: an unknown word changes nothing.
        assert_eq!(panels_from_arg("none"), None);
        assert_eq!(panels_from_arg(""), None);
        let saved: Settings = serde_json::from_str(r#"{"deckPanel": false}"#).unwrap();
        assert!(!saved.deck_panel && saved.opponent_panel);
    }

    #[test]
    fn hotkeys_are_stored_per_platform() {
        let mut s = Settings::default();
        s.hotkeys_windows.toggle = "Ctrl+Alt+T".into();
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("hotkeysWindows"));
        assert!(json.contains("hotkeysMacos"));
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.hotkeys_windows.toggle, "Ctrl+Alt+T");
        assert_eq!(back.hotkeys_macos.toggle, "Alt+Shift+T");
    }

    #[test]
    fn files_from_before_the_opponent_panel_keep_their_settings() {
        // Hotkeys without the opponent chord, positions without its offsets:
        // everything the file has is kept and the new fields take defaults
        // (a parse failure would reset the whole file).
        let old: Settings = serde_json::from_str(
            r#"{"dock": "right", "scale": 130, "hotkeysMacos": {"toggle": "Alt+Shift+K", "visibility": "Alt+Shift+H"}, "positions": {"leftY": 40, "rightY": null, "floatX": null, "floatY": null}}"#,
        )
        .unwrap();
        assert_eq!(old.dock, Dock::Right);
        assert_eq!(old.scale, 130);
        assert_eq!(old.hotkeys_macos.toggle, "Alt+Shift+K");
        assert_eq!(old.hotkeys_macos.opponent, "Alt+Shift+O");
        assert!(old.show_bookmark_icon);
        assert!(old.sideboard_popup);
        assert!(!serde_json::from_str::<Settings>(r#"{"showBookmarkIcon":false}"#).unwrap().show_bookmark_icon);
        assert_eq!(old.hotkeys_macos.bookmark, "Alt+Shift+B");
        assert_eq!(old.positions.left_y, Some(40));
        assert_eq!(old.positions.opponent_right_y, None);
        // New in 0.7.8, so no released file holds it: everyone starts with it on.
        assert!(old.opponent_panel);
        assert!(old.deck_panel);
        assert!(!old.opponent_open);
        assert!(old.opponent_pinned);
    }
}
