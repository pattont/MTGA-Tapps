# Tapps Overlay

The in-game overlay for Tapps Tracker: a Tauri v2 app (Rust shell, Preact
page) that sits beside MTG Arena and shows the turn, the chance of a land on
the next draw, the library count, and — in its panel — the full decklist
with per-card draw odds. An optional second window, the opponent panel,
docks on the other edge during games with the opponent's played cards and
likely deck. Its library count, hand size, graveyard size and graveyard mana
value stay above the card list as it scrolls. A dash means the count is unknown.
When a deck rail expands during ranked play, current rank appears in the Full
Today footer or under the header if that footer is missing. Minimized it is a rail on each screen edge, or (the tracker's
Settings → In-game overlay → Minimized appearance) one small bar in place of both
rails, as pills or as one plain line of white text. It reads the tracker's local `GET /api/overlay`
and fetches card images from Scryfall on hover. The Rust shell sends bookmark
and Undo requests to the tracker's loopback address. The tracker enables it by default when its binary is available;
Settings and the tracker menu control its lifecycle.

## Layout

- `src/` — the page. `App.tsx` wires the rail, the panel, the ⚙ flyout and
  the poll loop; `model.ts` is the pure view-model (grouping, sorting,
  odds); `poll.ts` the ETag/backoff poller; `tauri.ts` the door to the Rust
  side (with a browser stand-in for tests and `vite dev`). `OpponentApp.tsx`
  is the opponent window's page (`OpponentRail`, `OpponentPanel`,
  `opponentModel.ts`) and `BarApp.tsx` the bar window's (`components/Bar.tsx`,
  the pure rules in `barModel.ts`: its items, their order, what a drag does,
  what each pill reads); `main.tsx` picks one when the shell marks the window
  (`window.__TAPPS_VIEW__`), or for `?view=opponent` / `?view=bar` in a browser.
- `src-tauri/` — the shell. `lib.rs` owns the windows (rail ↔ panel sizing,
  docking, hotkeys, click-through; no tray of its own — the tracker's menu bar
  drives it by launching a second instance with `--open-settings`, `--show`
  or `--hide`, which the single-instance guard hands over), `parent.rs` the
  `--parent-pid` watchdog that quits the overlay once the tracker that started
  it is gone (a tracker reusing a running overlay hands over its own pid the
  same way), `dock.rs` the pure geometry,
  `settings.rs` the persisted preferences (`overlay.json` in the app config
  dir), `arena.rs` the once-a-second "is Arena in front" probe.

## Develop

```sh
npm ci
npm test               # vitest: model, poller, hotkeys, components
npm run build          # type-check + bundle into dist/
# For the two picture scripts, install the renderer after npm ci.
npm install --no-save playwright@1.65.1
npx playwright install chromium
node scripts/screenshots.mjs   # render fixture states with Playwright -> shots/
node scripts/chooser-pictures.mjs  # the dashboard's rail, bar and minimal pictures -> ui/public/overlay/
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev      # the real window, against a tracker on 127.0.0.1:8765
```

`npm run tauri dev -- -- --api http://127.0.0.1:9000` points it at another
port. Preferences live in `overlay.json` under the platform's app-config
directory (`~/Library/Application Support/com.tappstracker.overlay/` on
macOS, `%APPDATA%\com.tappstracker.overlay\` on Windows).

## Build for the tracker

`scripts/build_overlay.sh` (macOS; also has a Linux staging branch) or `scripts/build_overlay.ps1`
(Windows) at the repository root builds the release binary and stages it in
`overlay/build-out/`. The spec includes the Windows executable as data; the
macOS app build copies the overlay app into `Contents/Helpers/` after
PyInstaller finishes. The tracker's own build scripts call them; with no Rust toolchain installed they
skip the overlay and the tracker still builds (the Settings page then says
the overlay is not in this build).

While iterating, pass `--fast` (`-Fast` on Windows): it builds the `fast`
cargo profile — release settings minus fat LTO and the single codegen unit,
incremental, in its own `target/fast/` so it never evicts the release
cache — and stages that binary instead. A rebuild after a CSS or Rust
change then takes seconds rather than a full relink, and Start/Stop Overlay
in the menu bar picks it up as usual. The first `--fast` build compiles
every dependency once. Both scripts also skip `npm ci` unless
`package-lock.json` changed. Ship the plain build.

## Behavior and diagnostics

The panel's pin keeps it open; click-through is a separate preference. The
panel window also covers a transparent gutter beside the panel, where the
hover card, sideboard and settings appear; it passes the mouse to Arena
there unless the sideboard or settings are open. An
unpinned open panel folds to the rail after its return delay. Final library
state remains marked FINAL through Arena's results screen. The shell follows
Arena's display and focus; macOS supports its fullscreen Space, while Windows
exclusive fullscreen can cover the overlay.

### Preview

Settings sends `--preview` or `--end-preview` to the running overlay. The shell
temporarily shows the selected windows without Arena, initially folded. Each page
displays `previewGame` from `src/preview.ts` while its layout says preview. The
deck page keeps polling the real tracker separately. Detecting a live game
ends preview even when Arena is in the background. Preview stays active without
a time limit while you adjust it, including over the Arena lobby. Customize opens
the overlay settings. Changes and positions save as you edit. Stop preview or
leave Settings to restore the previous visibility and panel layout.

### The bar

With the tracker's "Minimized appearance" choice on Bar or Minimal (it arrives as
`--minimized bar` or `--minimized minimal`, like `--panels`; both are "bar
style", `Minimized::is_bar` and `barModel.isBarStyle`), a third window,
`bar`, is built and
neither other window ever draws a rail: folded, the deck and opponent
windows stay up, transparent, and let every click through
(`dock::draws_nothing`), exactly as the deck window does with its panel
off. The bar is its content and nothing more: the page measures itself and
the shell sizes the window to it (`set_bar_size`), it always takes the
mouse and gets each `/api/overlay` body from the deck page like the
opponent window does.

Switching to Rail hides the bar for reuse. On macOS destroying its NSPanel
during a switch can crash WebKit. Both bar styles show just the logo and gear
at startup and on Home. Customize remains available, and game controls stay
through the result screen and sideboarding.

Drag the logo and release to place Bar or Minimal along the nearest top
or bottom edge. The bar starts at the bottom left and keeps the horizontal
position you choose as long as it fits. Customize opens toward the middle
of the screen. Windows waits for the mouse button to be released, even if
you pause during a drag.

On Windows and macOS, **Scale** starts at **100%**, the size previously
shown as 85%. The slider runs from 60% to 235% in 5% steps. It changes
the size of both panels, the rails, the bars and the sideboard popup.
The size changes when you release the slider. Use **Default** beside Scale
to return to 100% without resetting anything else. Upgrading keeps your
saved size. For example, the previous 100% now reads 118%.

Both expanded panels measure their fixed sections and full card list
directly. Rounding only the total keeps the panel still when Windows
display scaling puts a section boundary between pixels. The window rounds
the scaled height up so a fraction of a pixel cannot cause a scrollbar.
Max panel height defaults to 1,100 logical pixels. Short decks use only
the space they need. The list scrolls when it exceeds that limit or the
available screen height. Older settings at the previous 850 px default
move to 1,100 once. Other custom heights stay as saved.

The expanded Windows panels include Inter for consistent card names
and numbers even when the font isn't installed. At the default size,
mana symbols are about 11 pixels tall. Comfortable rows use the same
vertical padding as macOS. Compact fits more cards on screen. The turn sits beside
the matchup so the deck name has more room above it.

On macOS the overlay moves the bar with the pointer while you hold its
logo and snaps from the pointer position when you let go. This lets the
bar reach the full display edge, including the menu bar area. AppKit sets
the bar's window level directly. Tauri's queued always-on-top command
would lower it below the menu bar. After a top snap, resize or show, the
overlay checks the settled level and position once. The overlay log records
the level and gap in points before and after that check.

At the default size Bar and Minimal are about 44 logical pixels tall. Both styles use the eye icon to indicate
whether a panel is open. The bar shortens long opponent deck names to fit
the monitor. The button tooltip carries the full name. If the controls
or Customize tray still need more room, the bar scales down to fit.
Your panel size and saved Scale stay the same.

Left to right: the logo, the items of `barOrder` (`deck` and `opponent`
are the panel buttons, which open and fold the two panels where they dock
today; the rest are pills: `land`, `library`, `today`, `turn`, `flood`,
`oppLands`, `rank`), and a gear. A pill with nothing to show is not
drawn, and a pill not in `barOrder` is hidden, so one added later starts
hidden. The gear opens Customize: drag an item along the bar, or onto the
Hidden row (a click does the same; arrows, Enter and Esc from the
keyboard). The buttons can be moved, never hidden. The Hidden row opens
below the bar when there is room and above it otherwise
(`dock::bar_frame`), so the bar's own row does not move. Its "Overlay
settings" opens the ⚙ flyout in the deck window.

`minimal` is the same bar (same window, items, `barOrder`, Customize,
buttons, edges) drawn as one line of white icons and 22 px figures, no colour, on a black strip with its own opacity (`minimalOpacity`, 50% by default; the Minimal slider edits it while Minimal is chosen).
A mountain marks land odds and stacked cards mark the library. Turn and Today use a circular arrow and calendar. Customize keeps labels. Opponent colours
appear as letters until the deck has a name, the logo is a white line drawing, and a new
opponent card flashes the button white.
The `.bar-shell.minimal` rules in `styles.css` do it; nothing in them may
carry a colour. The panels it opens are the ordinary ones.

Bar and Minimal start with Deck, Opponent, Turn and Land. The deck rail starts
with Turn, Land and Library. The opponent rail starts with Library, Lands,
Hand and Graveyard. Lands counts their land plays. Settings version 3 updates
only orders that match the previous defaults. The opponent panel uses card
colors for types and shows just the card image on hover.

Games 2 and 3 start with the opponent's known deck and colors from this
match, even with the history tabs off. New plays can refine the name.
Only this game's plays count in the current list.

**Previous opponent games (Bo3)** is on by default. Select Game 1 or Game 2
to see plays and cards revealed only in that saved game. The header and zone
counts stay current. During sideboarding, Latest keeps the finished game's
plays and reveals available. Preview uses a sample third game so you can try
both earlier lists. Neither view shows tabs until a prior game has cards to
show. Stream Kit has a separate Previous games (Bo3) switch. Use Interact in
OBS to choose the game shown on stream.

### Rail customization and backgrounds

Open the gear and choose Customize rails. Pick My deck or Opponent, then
drag stats between Shown and Hidden or click to toggle. The visible list
runs from top to bottom. Use the up and down arrows to reorder a focused stat.
The two rails and the bar save their orders separately. Opponent offers lands
played, library remaining / observed starting deck size, hand size, graveyard
size and Grave mana (total mana value in the graveyard). Unknown values show a dash.

New users start with the flood meter above the full daily record, 84% Rail
and Bar opacity and 83% open panel opacity. The tracker supplies its current
address through `--api` on launch and handoff.

Background opacity applies to the current minimized style and to open panels
separately. Rail and Bar share a value. High contrast locks both sliders
at 100% until switched off. Settings version 2 converts saved percentages
between 0 and 100 to the old rendered alpha, so 85% keeps its appearance
at 82.5% (displayed as 83%). 100% now makes the background solid.

### The Deck tracker list

⚙ → Deck list → Deck tracker (`panelStyle: "tracker"`) draws the deck panel
as the Stream Kit `deck` widget: a two-line header, one plain row a card
(copies left, name, cost, next-draw odds, the type as a stripe), the lands
after a gap and one footer line. `model.ts` `trackerSections` mirrors
`ui/src/stream/deckRows.ts`, and the `.dt-*` rules the widget's `.sk-*`:
change both. It has no sort row, sideboard, flood meter or today's record;
the unseen-cards note and hover card are the full list's.

**Sideboard popup (Bo3)** (`sideboardPopup`, on by default) uses its own
always-on-top window, `sideboard`. The deck page forwards the saved plan or
previous swaps for a confirmed editor via `set_sideboard`. The window starts
beside the desktop review when `state.review_right` is present, centered
otherwise. It supports native title-bar dragging and minimizes to a small restore
button above the post-game review. Its position lasts for this editor only.
It hides on submission, game start, match exit, loss of connection or overlay
hide. Stream Kit and older trackers without the editor signal keep inline plans.

The page polls `/api/overlay` every 300 ms in game or sideboarding, 2 s idle, and
10 s while offline, with ETag/304 handling.

The opponent panel is a second window, `opponent`, built while it is on and
hidden for reuse when it is turned off. Which panels are on is the tracker's setting,
not the flyout's: the dashboard's Settings → In-game overlay → Which panels do you want? (Both,
My deck, Opponent; `settings.json` `overlay.panels`), which the tracker passes
as `--panels both|deck|opponent` on every launch and, on a change, through a
second launch. `overlay.json`'s `deckPanel` / `opponentPanel` only mirror it
(a standalone launch reads them, or takes `--panels` itself). With the deck
panel off its window stays up, empty and click-through: it still holds the
poller and the ⚙ flyout, which the tracker's menu or the opponent panel's ⚙
(shown only then) opens. The opponent panel docks on the edge opposite the
deck panel (the right edge beside a floating one); in opponent-only mode the
Dock setting uses its own preference (`opponentOnlyDock`, initially right) and the empty deck window takes
the other edge (`dock::pane_docks`). It has its own remembered offset, pin,
open state and hotkey (`Alt+Shift+O`; each panel's toggle is registered only
while that panel is on). It has no poller: the deck
page hands each new `/api/overlay` body to the shell (`share_payload`), which
forwards it to the opponent page and shows that window only while the body
carries an `opponent` block, that is, while a game is on screen. Scale,
background, rows, card-name colour, the Accessibility settings, the Lands
setting, the return delay and click-through when pinned are shared with the
deck panel. The ⚙ flyout's Accessibility group has Colors (Standard or
Colorblind: wins in blue, losses still in red, card types in colours told
apart without red and green) and High contrast (brighter text and lines on a
solid background; the opacity sliders wait while it is on). They are
`palette` and `highContrast` in `overlay.json`, set as `data-palette` and
`data-contrast` on each window's root; `src/styles.css` keeps every colour
that carries a meaning as a variable in its top block. Its list mirrors the
Stream Kit's opponent widget (`ui/src/stream/liveView.ts` `groupSeen`). Library odds use remaining card
composition; they do not condition on known scry top/bottom order. The
tracker publishes state even for game modes excluded from saved history.

The tracker passes `--api` with its actual dashboard address and writes
`overlay.log` and `overlay-stderr.log` in its data directory. A standalone
launch can use `--log <path>` for shell diagnostics. The preference file is
separate from the tracker's `settings.json` `overlay.enabled` flag.

The shell currently has macOS and Windows Arena probes. Its Linux probe is a
stub and Linux staging is not a complete packaged or validated integration.

### Mark a replay moment during a game

Press Alt+Shift+B (Option+Shift+B on macOS) or use the bookmark icon on the overlay. Uncheck **Show bookmark icon** in the overlay settings to hide it on both rails, both panels, Bar and Minimal. The shortcut and Undo still work. Change the shortcut under Bookmark live game. The confirmation shows the turn and offers Undo for two seconds. The saved moment is available in the game replay and Review page. Bookmarks are available only during a tracked live game that supports replay capture.
