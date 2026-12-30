# AGENTS.md

Guidance for coding agents working on this MTGA tracker. Keep this file current when tracker behavior, database schema, or test commands change.

This is the single source of truth for agent instructions — there is deliberately no
`CLAUDE.md`; do not add one.

## Project Overview

This is a Python log-only gameplay tracker for Magic: The Gathering Arena. It tails MTGA `Player.log`, parses GRE game-state messages, prints a readable console log, and persists dashboard-friendly analytics to SQLite. A React/TypeScript dashboard (`ui/`) is built to static assets and served by the Python dashboard server — there is no separate web backend, no account, and no cloud. The optional collection exporter separately reads Arena process memory on macOS/Windows.

Repo layout:

- `src/mtga_tracker/`: tracker runtime, analytics store, dashboard server, desktop app.
- `src/mtga_deck_downloader/`: the bundled Deck Finder companion tool.
- `ui/`: React/Vite dashboard frontend (built to the gitignored `ui/dist`).
- `overlay/`: the in-game overlay, a Tauri v2 app — Rust shell in `overlay/src-tauri/`
  (window, docking, hotkeys, Arena probe; no tray — the tracker menu drives it via a
  second launch with `--open-settings`/`--show`/`--hide`) and a Preact page in `overlay/src/`.
  It polls `GET /api/overlay`. The Rust shell's `live_bookmark_write` sends
  local JSON POSTs to `/api/replay-bookmarks/live` and `/remove` only (loopback,
  no proxies or redirects). The Python side that launches
  it is `src/mtga_tracker/overlay_launcher.py`. See `overlay/README.md`.
  The payload's `today` (`live_api._overlay_today`: the Stream Kit record's totals
  for the games started since local midnight plus a play/draw split from
  `participants.went_first`, memoised per day and totals) feeds the panel footer
  (`TodayRecord.tsx`, ⚙ "Today's record"), styled by the overlay setting
  `sessionRecord` (the name it had as the session record, kept so `overlay.json` needs
  no migration; `off`/`scoreboard`/`split`, default `split`, mirrored in
  `settings.rs`). `scoreboard` ("One line") keeps digits
  sized to the rows. `split` ("Full") is the Stream Kit Record widget at the panel's
  width: the record over a rank chip and a Deck chip, Play and Draw columns on the
  right (each side's win rate over its record from the first game, a side with no games
  left out). `build_overlay_payload` adds the chips' data to `today`: `rank`
  (`_rank_context`, None outside ranked queues) and `deck` (`_today_deck_record`,
  today's results with the deck on screen), read from the live row during a
  game and the frozen last game between games (`_frozen_game`). The overlay memo
  key carries their inputs, including the local date and that day's totals
  (`_day_totals`, so the footer zeroes at midnight) and the newest `rank_snapshots`
  id, because Arena reports a rank change after the game's result.
  Max panel height (`panelMaxHeight`) defaults to 1100 logical px after scaling.
  Settings version 4 moves the previous 850 px default once in `Settings::migrated`.
  Scale is relative to the recommended size on both platforms. Only the
  flyout converts percentages (`scale.ts`, 60–235% in 5% steps). Keep
  `overlay.json`, CSS and native window calculations in the original
  50–200 units. Default to 85 (shown as 100%) and keep every saved size.
  The Default button beside Scale resets only that preference.
  Round scaled content height up before applying the user and display caps.
  Keep the card name's vertical padding and matching negative margins in
  both overlay and Stream Kit so the ellipsis does not clip descenders.
  Only the Windows overlay panels use `overlay/src/windowsPanel.css`, scoped
  by the shell's `platform` command. Use the reports' local Inter fonts
  with their license. Comfortable rows keep 14.5 px card names, 13 px
  mana symbols and 5 px vertical padding per side before scaling. Size
  mana digits independently. Put the turn beside the matchup, below the controls.
  At fractional Windows DPI reserve one base pixel before scaling to cover
  the native window rounding down to a physical pixel.
  Keep macOS, Stream Kit and minimized views on their existing typography.
  Check `node scripts/screenshots.mjs panel-fit` from overlay after a build.
  The panel window is the panel plus a transparent gutter (hover card, sideboard,
  settings) that lies over the board and the player's hand. The window ignores the
  mouse (`dock::click_through`, applied by the 100 ms cursor watch) unless the
  cursor is on the panel, the sideboard or settings are open, or it is being
  dragged. Never leave the gutter taking clicks; the rail window has none.
  The opponent panel (overlay setting `opponentPanel`, default on) is a second
  window, `opponent`, built by `lib.rs` `sync_opponent_window` while the setting is
  on and hidden for reuse when it is off (never built on the caller's thread:
  WebView2 deadlocks, so `set_panels` hands it to a thread).
  Which panels are on belongs to the tracker, not the ⚙ flyout: Settings →
  In-game overlay → Which panels do you want? (`settings.json` `overlay.panels`: `both` / `deck` /
  `opponent`, never neither; `OverlayManager.set_panels`, `POST
  /api/settings/overlay {panels}`). The tracker passes `--panels` on every launch
  and handoff and sends it through a second launch on a change; `lib.rs`
  `set_panels` applies it and `overlay.json`'s `deckPanel` / `opponentPanel` only
  mirror it (`update_settings` keeps them, so a flyout save cannot change them).
  With `deckPanel` off (opponent only) the deck window is NOT hidden or destroyed:
  it holds the only poller and the flyout, and a hidden webview's timers are
  throttled. Its page draws nothing, the shell keeps it a rail that lets every
  click through (`dock::hidden_click_through`) except while the flyout is open in
  it, its toggle hotkey is not registered, and the opponent panel shows a ⚙
  (`open_settings`). The Dock setting then uses `opponentOnlyDock` (right by default) and the deck
  window takes the other edge (`dock::pane_docks`), so the page reads its edge from
  `layout.dock`, not `settings.dock`. Shared state
  (visibility, monitor, Arena) lives in `Runtime`; each window's layout, size,
  drag and click-through in its `PaneRuntime`, and its open/pinned/edge/offset in
  `pane_prefs` (`opponentOpen`, `opponentPinned`, `positions.opponentLeftY/RightY`,
  edge `dock::opponent_dock`: opposite the deck panel, right beside a floating one).
  Commands take the calling `WebviewWindow` to know which window they act on, and
  events go to one window with `emit_to`, so the page listens with
  `getCurrentWebviewWindow().listen` (a global `listen` never hears `emit_to`).
  The opponent page has no poller: the deck page sends each body to
  `share_payload` (only while the setting is on), which forwards it and shows the
  window only while the body has an `opponent` block. That block
  (`live_api._overlay_opponent`) is null unless a game is on screen and names the
  deck from the commander (with the deck-names file's role/makeup name as
  `deck.type`), then a `list`/`rule` name from `_live_match`, then `_archetype_guess`
  over the Deck AI-labelled history (with `cache_scope`, an in-memory index kept two
  minutes or until a new participant row), then a `role`/`makeup` name, then the
  colour name (`deck.source` says which; `stream/liveView.ts` `opponentDeckName`
  mirrors the order). Its list (`overlay/src/opponentModel.ts`
  `groupSeen`) mirrors the Stream Kit opponent widget's (`stream/liveView.ts`):
  change both. The flood meter (overlay setting `floodMeter`: `off`/`above`/`below`, default
  `above`, in the ⚙ flyout's framed "Bottom of the panel" group with Today's record) is the
  Stream Kit Lands widget at the panel's width (`components/FloodMeter.tsx`; its math in
  `overlay/src/floodMeter.ts` copies `stream/liveView.ts` `landZones`/`drawStatus`: change
  both). It reads the payload's `draw_quality`, the live row's `draw_quality` column the
  tracker already writes (the frozen game's between games; in the memo key), so it costs
  no extra tracker work, and shows only with a game's library on screen.
  Accessibility (the ⚙ flyout's framed "Accessibility" group, after "Bottom of the panel"):
  `palette` (`standard`/`colorblind`, default `standard`; Colors, Standard | Colorblind) and `highContrast`
  (default off), both in `overlay.json` with serde defaults (no `SETTINGS_VERSION` bump).
  `App.rootLook` puts `data-palette="colorblind"` / `data-contrast="high"` on both windows'
  `.root` only when chosen; high contrast passes 1 for `--tint-alpha` / `--rail-alpha`,
  never sets `no-bg`, and the flyout disables both opacity sliders with one line saying why.
  Every colour that carries a meaning (wins/losses, card-type names, play/draw/FINAL, the
  flood meter's `--zone-*`, the plan's chips, the rank chip) is a variable in the top block
  of `styles.css`, tints through `-rgb` triplets; a new one goes there, with its colourblind
  and high-contrast values in the `[data-palette]` / `[data-contrast]` blocks at the end
  (keep 4.5:1 against `--panel`, dimmed rows included). The Stream Kit does not mirror these
  yet.
  In an unfinished tracked Bo3, `tracker_event_client_actions` marks the local
  editor open on GRE SubmitDeckReq after game end. Ignore IntermissionReq and
  embedded pending messages. Clear on deck submission, confirmation, concession,
  match end, menu return or new game. `Sideboarding(game_id)` keeps the matching
  review in place. While expanded, `live_api.reserve_review_space` supplies
  its edges relative to the display in `state.review_left` and
  `state.review_right` for the matching plan only. Include both in
  the overlay memo key and clear it on minimize, hide or game start. `state.sideboarding` in /api/overlay holds
  that finished game's id while open and null otherwise. Only a matching frozen
  game can supply `sideboard_plan` (saved plan for this deck and opponent group,
  else swaps from their last finished match, else null). No live AI request.
  The deck poller forwards confirmed plans via `set_sideboard` regardless of panel
  choice. `sideboardPopup` defaults on in the flyout. The separate Tauri window
  (`sideboard.rs`, `SideboardApp.tsx`) opens to the right of an expanded review
  (`reviewRight`) when possible, otherwise on the roomier side using
  `reviewLeft`. Without an expanded review it opens centered. It can move or minimize and never persists its position. Keep it hidden
  outside sideboarding and in preview. In the popup, `sideboardNotes.ts` extracts
  up to four bullets locally from `suggestedNote` in `ui/src/ai/sideboardSuggestion.ts`.
  Keep play/draw swaps together, the remaining points under Show all, and
  the player's own note intact. Older trackers without an editor signal
  retain the inline deck panel view (`sideboardPlan.ts`, `components/PlanView.tsx`).
  The Stream Kit `overlay` widget mirrors that inline view (`stream/overlayView.ts`
  `showsPlan`/`gameChips`/`planFooter`, `OverlayWidget` `PlanView`, the `.sko .plan-*`
  CSS, its pips from the deck like the overlay's, `planColors`): change both. The memo
  key adds `_sideboard_inputs` (the frozen match's opponent rows,
  `sideboard_plans.generation()` and the plan table's newest `updated_at`, stored to the
  microsecond, and count). During Games 2 and 3 include the match's opponent
  rows alone so late Deck AI names and manual edits reach the panel. Plan deck and opponent names are
  stored and matched exactly as given (no trimming: games keep `deck_name` as Arena
  sends it).
  A request from the tracker (a second launch with flags) can arrive before `setup` has
  built `AppState`: the single-instance plugin hands it over as soon as it is registered.
  `startup.rs` `StartupGate` (`lib.rs` `STARTUP`) keeps such a request and `setup` applies
  it at its end; calling `handle_request` before that panics, and release builds abort on
  a panic, so the overlay quit (a style picked in Settings seconds after launch did this).
  Customize rails in the flyout uses RailEditor.tsx. Drag, click or use the arrow
  keys for independent `railOrder` and `opponentRailOrder` lists in overlay.json.
  RailCells.tsx uses the bar's readings for My deck. OpponentRail.tsx has its
  own choices (`OPP_RAIL`), land plays, library remaining / observed starting
  size, hand count, graveyard count and total graveyard mana value.
  `overlay_zones.py` adds `state.opponent_zones` to the existing overlay JSON.
  Hand identities never enter it. A summarized message invalidates zone counts
  until relisted. Missing card metadata leaves graveyard mana value unknown.
  OpponentPanel keeps the four zone figures above the scrolling list independently
  of rail choices. In Rail mode Panel shows today.rank below the header when
  the Full Today footer is absent, including the compact Deck tracker.
  The Stream Kit opponent widget reads the same public counts from
  /api/live now.opponent_zones and now.opponent_lands. WIDGET_PARTS.opponent
  controls landPlays, library, hand, graveyard and graveyardMV separately from
  the played lands list. Unknown readings use a dash, never a guessed zero.
  The launcher supplies `--api` on startup and handoff. Both the desktop app
  and `app._run_without_gui` configure the manager with the URL returned by
  `start_dashboard()`, including a fallback port. Headless mode leaves starting
  the overlay to Settings. The flyout cannot override the tracker's URL.
  New defaults are 84% Rail/Bar, 83% panels,
  50% Minimal, Flood above Full Today. Keep `dock::rail_height` in sync with CSS
  (38 px per stat plus 8 for the library meter before the rail boost). The default
  opponent rail is 257 px before the boost. Both rails reserve 30 px for
  the bookmark button only when showBookmarkIcon is on (default).
  Its SVG is 22 px in the rail and 26 px in the bars (34 × 42 px target). The flyout
  checkbox controls the button across both panels, rails and bar styles.
  Keep the shortcut listener, confirmation and Undo active with the icon hidden. `liveBookmark.tsx` uses the payload's optional
  `live_bookmark` (game_id and turn) for the button and Alt+Shift+B
  (Option+Shift+B on macOS, editable per platform). A press targets one
  visible window, the Bar for both bar styles, else Deck or Opponent when
  Deck is off. Preview never creates marks. Keep Undo inside the window
  for two seconds, paused on hover or focus. Preserve pinned click-through
  and hold auto-folding while the player reaches for Undo. Settings version 3 replaces the
  previous default orders once. My deck starts with Turn, Land, Library.
  Opponent starts with Library, Lands, Hand, Graveyard. Bar and Minimal share
  Deck, Opponent, Turn, Land. OpponentPanel keeps type sorting and colors,
  omits the group headings and uses CardTooltip without children for image-only
  previews. Stream Kit retains its own headings. A short screen scrolls the rail.
  Both expanded panels use `panelHeight.ts` to sum the fractional heights
  of fixed blocks and the full list body with padding before rounding once.
  Never subtract rounded viewport and flex-list heights. At fractional
  Windows scaling those readings can drive a one-pixel resize loop.
  The opponent window reserves up to 382 scaled px for a borderless card
  preview on short lists. Keep the visible panel content-sized and pass clicks
  below it through in watch_pane.
  opponent_history.py reads earlier saved games of the same Bo3 match by game
  number from opponent game_card_summary rows and explicit public reveal lines.
  /api/overlay opponent and /api/live now carry optional opponent_history
  (game, cards, count zero means revealed only) and opponent_revealed for
  the frozen game's reveals. Only plays increment counts. Never infer hidden
  cards. OpponentPanel switches lists with Current/Latest and Game 1/2 tabs
  while zone stats stay live. The overlay setting opponentHistory and Stream
  Kit WIDGET_PARTS.opponent history default on independently. Both views
  show game buttons only with earlier cards. The widget uses OBS Interact
  to switch the single scrolling list, resetting on game changes. Both views
  group card count and total mana value under Graveyard. Keep the Stream Kit
  toggles independent even when only one graveyard figure is visible.
  Settings → In-game overlay → Preview overlay uses the existing POST
  /api/settings/overlay request channel (preview / end-preview). The running shell
  saves temporary visibility and layout in Runtime.preview and sends preview via
  LayoutInfo and BarInfo. Each page uses src/preview.ts locally. Never send the sample
  through share_payload or the tracker. The deck page keeps polling during preview.
  A real live tracker or active game (including a 304 confirming the last body)
  calls end_preview. There is no timer and Arena focus alone keeps preview running.
  Customize beside Stop preview opens the live settings flyout via open-settings.
  Stop preview and leaving Settings (including pagehide) restore visibility and
  layouts. Close the flyout and customization tray when preview ends so they do
  not cover a live game. Settings polls /api/overlay while the preview tab is
  visible to reset the red Stop preview button on game detection. Panel toggles during preview do not overwrite
  open preferences. Style changes, customization and position edits still persist.
  The minimized style belongs to the tracker like the panels: Settings → In-game
  overlay → Minimized appearance (`settings.json` `overlay.minimized`: `rail`, the default,
  which a missing or unknown value reads as, `bar`, or `minimal`, the bar in black and
  white; `overlay_launcher.OVERLAY_MINIMIZED`,
  `OverlayManager.minimized` / `set_minimized`, `POST /api/settings/overlay {minimized}`,
  400 for an unknown value; Restore defaults puts it back to `rail`). The tracker passes
  `--minimized` beside `--panels` on every launch and handoff and sends it through a
  second launch on a change; `lib.rs` `set_minimized` applies it and `overlay.json`'s
  `minimized` only mirrors it (`Settings::merged_from_page` keeps it, with the panels,
  each panel's open/pin, the positions and the monitor, so a flyout save cannot change
  them). With `bar` or `minimal` a third window, `bar` (`Pane::Bar`, `sync_bar_window`, built on a
  thread like the opponent's), replaces both rails: neither other window ever draws
  one, and a folded deck or opponent window stays up, transparent, letting every
  click through (`dock::draws_nothing`, the opponent-only path), the settings still
  opening in the deck window. Hovering does not unfold a panel in bar style. The bar
  window is exactly its content (the page measures `.bar-shell` and calls
  `set_bar_size`; nothing in its CSS may depend on the window's width), always takes
  the mouse, follows Scale, the rail opacity and the accessibility looks, keeps the
  horizontal drop position (`positions.barX`; until then it sits attached in the
  monitor's bottom-left corner; never write the clamped spot back) and gets each body through `share_payload`
  (the deck page shares while the opponent panel or the bar exists). Its page is
  `BarApp.tsx` / `components/Bar.tsx`, its rules `barModel.ts`: the logo (drag handle,
  offline badge), then `barOrder` (`deck` and `opponent` are the panel buttons,
  `toggle_pane`, absent for a panel that is off, the opponent's disabled outside a
  game; pills `land`, `library`, `today`, `turn`, `flood`, `oppLands`, `rank`),
  then a gear. A pill with nothing to show is not drawn; one not in `barOrder` is
  hidden, so a pill added later starts hidden (add it at the end of `BAR_PILLS`). The
  gear opens Customize: pointer-event drags (never HTML5 drag and drop, which Tauri
  intercepts on Windows) along the bar or onto the Hidden row, a click or Enter/Space
  to show or hide, arrows to move, Esc to close; the two buttons move but never hide.
  `set_bar_order` saves and emits `overlay-settings` to every window. The Hidden row
  opens below the bar when it fits and above otherwise (`dock::bar_frame`,
  `BarInfo.trayAbove`), so the bar's own row does not move. There is no Bo3
  match-score pill: the payload has none. Turn follows Opponent by default. The opponent rail flashes its Opp label on new cards.
  Bar and Minimal have a base height of 52 px (about 44 px at the default size). In Customize both rows use
  42 px pills and action buttons. Bar uses smaller stacked labels and figures
  inside the pills. Check both styles with `node scripts/screenshots.mjs customize`.
  Both styles show open state with the
  eye alone. Bar separates adjacent buttons and stats with the same hairline
  in any saved order. Newly seen cards pulse only the name on Bar.
  The opponent name grows with its text, limited by the monitor
  width at the selected scale (`--bar-limit`), never the current window.
  `BarApp.fitBar` shortens the name first. If the controls or Customize
  tray still exceed the display, reduce only the bar's effective scale.
  Report the proportionally reduced dimensions to the native shell,
  which still multiplies by the saved scale. Never persist that reduction.
  `minimal` is the same bar window (items, `barOrder`, Customize, buttons, edges) drawn
  as one line of icons and 22 px text (including draw status, rank, percent
  signs and library totals, via `--minimal-text-size`) on a
  black strip with a slider of its own (`minimalOpacity`, default 0.5).
  Rail and Bar share `railOpacity`. Open panels share `opacity`. All use literal
  alpha like the Stream Kit overlay. Settings version 2 migrates earlier intermediate
  values to their old rendered alpha, makes 100% solid, and adds Turn only to the
  old default bar order. High contrast temporarily forces both sliders to 100%.
  Minimal uses a mountain for land odds and stacked cards for the library.
  "Bar style" is `bar` or `minimal`
  everywhere (`Minimized::is_bar` in settings.rs, `barModel.isBarStyle` on the page:
  never compare with `bar` alone). The page draws it from `settings.minimized`
  (`.bar-shell.minimal` in styles.css: labels only in Customize,
  opponent color letters until a deck name is known; `Icons.CardMarkMono`
  for the logo; a white flash for newly seen cards; nothing in those rules may carry a colour,
  and the `!important` ones are what keep toned figures white). Switching between
  `bar` and `minimal` keeps the window; the page measures itself again.
  The shell keeps both secondary windows once built. Hide and reuse them on
  live style or panel changes. Destroying an NSPanel during a switch triggered
  an uncaught WKWindowVisibilityObserver exception on macOS. Only enabled views
  receive payloads. Switching to Rail ends Customize. Outside a game both bar
  styles keep just the logo and gear unless Customize is open. Keep controls
  for game_active, game_over (results) and sideboard_plan.
  Bar and Minimal always snap to the nearer top or bottom edge on release.
  Use the visible row for the midpoint calculation, accounting for Customize
  above it. Clamp x only to keep the bar on screen. Left and right in
  `BarInfo.attached` are visual contact flags for corners and tray alignment.
  On Windows only the logo initiates bar movement. Wait for the primary
  mouse button to be released even if movement pauses. On macOS `start_bar_drag` tracks the pointer
  from the logo grab until release. Disable system dragging for this panel
  and ignore its Moved events. A native drag can stall at the menu bar
  and leave the window constrained after release. Use the pointer drop for
  the saved anchor. Other platforms still use the native window drag.
  Only the bar uses the ivar-free
  `bar_macos::BarPanel` subclass to allow a flush top. After a top placement
  or show, `check_bar_top` checks the settled native frame once against the
  full NSScreen frame. Keep `set_pane_always_on_top` off for the Mac bar
  on setup and show. Tao's queued level 5 overrides the shielding level
  and forces a menu-bar gap even on a borderless panel. Verify the settled
  level in `check_bar_top` before moving. Never correct a drag in progress.
  Remember `positions.barTop` / `barBottom` across monitor and size changes.
  Legacy positions with neither edge use the nearest edge from barY.
  Ignore old barRight. The page
  reports its own row's width and height (`set_bar_size` `rowWidth` / `rowHeight`).
  Every bar rule in styles.css sits under `.bar-shell`: the rail's deck meter is a
  `.bar` too (a test reads the sheet for a bare `.bar` selector).
  ⚙ → Deck list (`panelStyle`: `full` / `tracker`, serde default) draws the deck
  panel as the Stream Kit `deck` widget (`model.ts` `trackerSections` mirrors
  `stream/deckRows.ts` `deckSections`, the `.dt-*` CSS the widget's `.sk-*`, the
  `--stripe-*` variables its stripes: change both): no sort row, sideboard, flood
  meter or today's record; the unseen note, hover card and between-games plan stay.
  `scripts/chooser-pictures.mjs` remakes the dashboard chooser's three pictures
  (`ui/public/overlay/minimized-rail.png` / `-bar.png` / `-minimal.png`, close-ups, 960x540); `scripts/fixtures.mjs`
  holds the fixtures it shares with `screenshots.mjs`.
- `tests/`: pytest suite, including `tests/deck_downloader/`. `tests/deprecated/` holds
  non-test debug scripts and is not part of the suite.
- `packaging/` + `scripts/`: PyInstaller specs, entry points, and OS build scripts.
- `docs/`: reference guides, research notes and the removal ledger; `docs/plans/` holds
  only unfinished implementation plans and related validation notes. README and
  release screenshots live in `docs/images/`. `docs/plans/INDEX.md` records plan status;
  completed behavior belongs in reference docs, and the README links only to current
  features and reference guides. `docs/RELEASING.md` covers releases. `CHANGELOG.md` tracks releases.
  The version comes from the git tag (setuptools-scm writes `_version.py`); there is no
  hand-edited version string anywhere, and a release is cut by pushing a `v*` tag.
  Source runs from a git checkout read it live at import (`source_version.py`, one
  `git describe`, setuptools-scm's format: `0.7.2.dev9+g<sha>[.dYYYYMMDD]`), so the dev
  version follows each commit without a reinstall; frozen builds and the PyInstaller
  spec still use `_version.py`. The dashboard prints a version through
  `updateStatus.displayVersion`, which drops what follows the "+" ("v0.7.9.dev260"); the
  sidebar footer keeps the whole version in its tooltip and Settings' tile puts the commit
  under it (`versionCommit`). Never
  bump or invent a version in code. For pre-tag screenshots, the dashboard accepts
  `?screenshotVersion=<version>` before its hash route (`ui/src/screenshotVersion.ts`):
  the sidebar footer, Settings' Tracker version tile and the Updates card (Installed,
  Latest, its tag and status line, as up to date unless a newer release is published)
  show it. Labels only: the actual package version, update check and actions are unchanged.

### Best-of-3 review

- `match_context.py` adds batched, identity-free Review match summaries and
  Game Detail's previous-game and Game 1 comparisons. Sideboard decisions
  on Game Detail and in Review always uses consecutive games (match row
  `changes`). Keep `from_first` available for the AI Coach. Use the stored result
  first. Missing lists give null and equal lists give empty swaps. Review's
  `GameSummary.tsx` uses buttons to select games within the recap and links on
  Game Detail. Both use `MatchContext.tsx` for swaps. Keep the queue anchored
  to the original game and writes keyed to the displayed game.
- `ai_match.py` is the fourth user-started Coach kind (`match`,
  `ai.match_review`, default on). Both hosts default to Entire match for
  completed consecutive Bo3 games starting at Game 1, at least two. One
  request covers all games. Default to Full log (level 0). Only explicit
  `short_log: true` uses levels 1–3 under the hosted input budget or the
  configured local context. Enforce that context on full local logs too.
  `estimate` prices both with one read. `alternative` has the other log's
  own `estimate_id`. Keep preview and start tied to the selected option in
  `SecondOpinionSection.tsx` and `MatchLogChoice.tsx`. Keep the log controls visible during
  re-estimates. A server without `alternative` needs a restart before match
  submissions. Never enable preview or send against a stale quote. Reuse the preview, usage, name
  and spending guards. Store the answer once against Game 1 and read it
  through any sibling. Keep game reviews, notes and reviewed flags separate.
  The Whole match PDF offers the saved match answer once after the summary.
- `MatchDecisions.tsx` starts on the displayed game. Its tabs change only
  the decision cards and sideboarding in the saved answer. Keep one visible
  tab border on keyboard focus and consume tab arrows inside Review. Reuse
  `KeyMoments` with that game's evidence. Read sibling timelines on demand
  through `fetchGameDetail` and `timelineWithoutNames`. A sibling timeline
  opens in a new tab with `focus=game-timeline&turn=N`. The initial highlight
  uses token 0 to scroll immediately. Replay links use that game's row and turn.
  Hide empty alternatives and avoid repeating saved swaps that match the chosen plan.
- Check moments per game, retrospective swaps against Game 1, and future
  swaps against the current registered list. Show actual changes from the
  previous game. Require explicit keep or a complete checked alternative
  per comparable transition. For matchup history combine matching games
  with every sibling from the guide's completed matches, once per game.
  The future plan requires Sideboard plan, with aggregate own-deck versus
  group history on by default. In
  `MatchAnswer.tsx` save only the chosen, valid variant by explicit click.
  Confirm replacement, check the suggestion digest and expected_updated_at
  inside the plan write. Never overwrite a plan during a review. See
  `docs/AI_COACH.md` and `docs/SIDEBOARD_GUIDE.md`.

### Deck and history features

- Deck Finder shows a compact `WildcardStrip` immediately right of Surprise Me
  in the Browse Decks heading. Read GET `/api/deckfinder/inventory` on entry
  and when the tab becomes visible. Use `dashboard._latest_inventory` from
  the selected database, as on Overview. Hide the strip without a reading.
  Keep collection scans, ownership estimates and inventory polling out of
  Deck Finder. The card-info POST needs only the deck text.
  A single creator gets the heading "<name> Decks" and Refresh, with the name
  omitted from rows and deck details. YouTube and Moxfield use plain source
  names, AetherHub and TCGplayer prefix them with "Creator: ". Mixed Moxfield
  results keep the creator per deck. Compare sources by name and URL since
  TCGplayer uses one URL for three sections. Show format, player and notes
  under the title, date at right, win rate, matches and placing in sortable
  columns. Keep the complete notes in the dashboard API so they can wrap.
  Deck Finder orders each result set before numbering, paging and opening
  the first deck (deckFinderDates.ts). Use the displayed date, newest first,
  with stable ties and undated entries last. Untapped archetypes and variants
  and AetherHub meta lists lack posting dates and keep their source ranking.
  A manual sort belongs only to the current result set. Moxfield compares
  updates across all requested profiles before the combined limit. TCGplayer
  deck listings use Created when available and keep event_date for events.
- All Games reads `gameSearch.ts` through `rowsInView` before grouping, including
  other periods in Games Report. The search is in the hash only. Keep its
  free text out of the report, which can hide names.
- Dashboard text fields and native selects match the top card search on focus
  (1px `--accent` over the existing border in `ui/src/styles.css`). Keep game notes,
  Timeline and Live Feed filters, and Settings review reasons on this rule.
  Filter hovers use `--control-hover-border`, the same 1px gold by default.
  Use the sidebar tile's `--review` violet for game notes and reasons across
  Game Detail, Review, Replay and Settings. Reuse `ReasonChips` for hover,
  keyboard focus and selection, and keep the desktop post-game choices in sync.
  Review filters, navigation, Game details, the tags notice, progress and selected games
  use the same violet. In The tracker saw, keep the heading, count bars and
  weekly bars violet. Deck names and row labels use the theme's text color even on hover,
  focus and selection. Preserve the colors of counts, changes and play/draw rates.
  Keep Settings' From your tags badge, bookmarks and Share
  gold, AI Coach blue, Replay teal, Nothing to learn red and the result switch
  in its win and loss colors.
- Dashboard tables share the base table styles in `ui/src/styles.css`. Headers
  start at 36px and body and total rows at 40px. Let artwork, controls and
  wrapping grow a row. Keep the shared row chevron tight against its label
  without shrinking the button. Align Personal Meta details with the label.
  Keep both Land Availability tables aligned when
  side by side, with the custom source fields below the odds table.
  In Habits & Schedule, keep all three tables inset 10px from the outer
  edges, including when the two upper tables stack or scroll horizontally.
- Deck page Mulligans shows the three most frequently bottomed cards and
  offers the full list (`components/BottomedCards.tsx`). The deck payload’s
  optional `bottomed` field comes from `dashboard._deck_bottomed_cards` over
  the same filters. Each player copy flagged `game_mulligan_hands.bottomed = 1`
  counts once. Skip unknown cards and rejected hands. Count distinct games
  with named choices for coverage and omit the field when there are none.
- Game Detail's `components/GameSummary.tsx` draws the header and backdrop from the
  commander or a card from the game via `ArtLayer`. Keep the selected game's result
  separate from the match record and keep the game links' return route intact.
  Each BO3 tab pairs the game number and result above its own `went_first`,
  turn count and duration. Only the selected game can fall back to
  `player.went_first`. Omit the starting order when unknown.
- Game Detail's `GameCombat.tsx` uses the shared `interactionGroups` with game totals,
  deck size and mana values. Keep every row when comparison bars are off and show
  drawn breakdowns for the player only. `LifeChart.tsx` spaces changes within each
  turn and preserves all raw points in the table. Biggest turn drop links to the
  start of that replay turn and returns to `game-life`. `GameOpponentCards.tsx` keeps plays
  and other reveals on one row per observed card. Revealed only excludes played cards.
  Copy Opponent Decklist uses the whole selected game regardless of table filters.
  Include known commanders once and public timeline reveals from the opponent.
  Estimate quantities by the highest count per source, never summing plays and reveals.
- Game Detail memoizes its `TimelineList` and keeps the replay link callback
  stable so edits to notes and mana cost lookups can reuse the event list.
  Keep the BO3 match description at the same size as the format line above
  it. The match score retains its larger bold type.
- Decklist Changes (`deck-versions`, `VersionComparison.tsx`) shows one table of
  registered versions and records. With two or more versions, Compare Versions
  in the header defaults to each row's previous version in play order. Picking
  a fixed baseline updates the net card changes (`versionDiff.ts`) and win-rate
  differences in percentage points before the table sorts the rows.
- Overview’s Constructed Ranked season dropdown updates the rank chart
  and season stats together. RankProgressChart uses `rankRows.ts` for normalized
  steps, promotion markers and the zoomed and full ladder scales. Keep Mythic
  percentiles separate from numbered places (lower is better for places).
  Rank always spans the selected season. Only the match records and streaks
  follow the Overview filters. Label the expandable totals accordingly.
  With `chart_context=1` the snapshots include the stored match result when
  available. Never present a Bo3 game's outcome as its match result.
- `LandAvailability.tsx` renders Land Statistics on Overview and deck pages.
  Use `--mana-screw` for Mana Screw status indicators (#f5a052 dark,
  #a34700 light) in both palettes. Match the overlay's `--zone-screw`,
  Stream Kit's `--sk-screw`, desktop review and report `drawScrew`.
  Keep the Minimal bar monochrome.
  Show the `mana_readiness` count once. Use `land_profile.with_turns` for
  Normal, Flood and Mana screw. In `dashboard._land_statistics`, pass the
  same player participant IDs from the milestones to the profile. Include
  wins and losses with a recorded opener and known turns for every land draw.
  Keep the full profile for Draw Quality and reports. An older tracker's
  full split is usable only when its counts add up to the milestone total.
  Keep the On time
  bars on a 0–100% scale and the two win rates beside each other. Show the
  registered land count and calculator only on the deck page.
- GET `/api/mana-odds` takes size, sources, need and turn. It calls
  `draw_quality.hypergeom_tail_at_least` with a random seven plus normal draw
  steps. The deck page's Land Availability (`LandAvailability.tsx`) pairs
  recorded games with `ManaOdds.tsx`. Keep the time bases explicit. History
  uses global Arena turns across all versions in view. Odds use the player's
  own turns and only the newest registered main deck, excluding commanders
  and sideboards. Show the difference in percentage points between modeled
  counts only. The Overview keeps the historical table alone.
- `automatic_backup.py` starts beside the updater in the unified launcher only.
  POST `/api/backup/schedule` takes frequency (off, daily, weekly) and keep
  (7, 14, 30). GET `/api/backup` includes `automatic`. The schedule is local
  to the backup settings, install, selected database path and destination.
  The last run and errors live beside the database in `<db>.automatic.json`.
  Restore and merge share the operation lock. Verify before publication and
  prune only this database's tagged automatic archives. No automatic keys.

### Entry points

`pyproject.toml` defines these console scripts (all runnable as `python -m` equivalents):

- `mtga-tracker-app` → `app.py`: unified launcher (tracker + dashboard + menu-bar app).
- `mtga-tracker` → `main.py`: console tracker only.
- `mtga-tracker-dashboard` → `dashboard.py`: dashboard server only.
- `mtga-tracker-audit-db` → `db_audit.py`, `mtga-tracker-draw-quality` → `draw_quality.py`.
- `mtga-deck-downloader` → `mtga_deck_downloader.__main__`.

Primary code paths:

- `src/mtga_tracker/main.py`: console-tracker CLI entry point.
- `src/mtga_tracker/app.py`: unified launcher that wires one `AnalyticsStore`/`--db` into both
  the tracker thread and the dashboard server, with or without the GUI (`--no-gui`). It holds
  the process-wide `single_instance.py` guard before starting any of them: a named mutex on
  Windows and a per-user advisory lock on macOS/Linux. Deck Finder mode bypasses this guard.
  Once it holds the guard it calls `app_nap.stay_awake()`: macOS naps a menu-bar app with
  no window (every thread drops to the background band and the efficiency cores, which made
  each dashboard page about five times slower inside the app than the same code in a
  terminal). The call is `NSProcessInfo.beginActivityWithOptions:reason:` through ctypes,
  with idle system sleep allowed, held for the life of the process; any failure leaves the
  app as it was. Time dashboard work in the running app, not only in a script: check the
  process with `ps -o pri= -p <pid>` (4 is napped; the app holds 20 with the opt-out, a terminal script 31).
- `src/mtga_tracker/tls_certs.py` runs `ensure_ca_bundle()` first in the unified launcher,
  console tracker and standalone dashboard. The packaged Mac app can lack the build
  machine's OpenSSL paths. Use certifi for `urllib` only when neither a certificate
  file nor a populated certificate directory exists. Keep an existing `SSL_CERT_FILE`
  and leave Windows unchanged. See `tests/test_tls_certs.py`.
- `src/mtga_tracker/menu_app.py` builds the shared PyQt6 menu once. Keep entries
  and order fixed across games. No record or bookmark action. Live Scoreboard opens
  `#/live`. Help → View Tracker Log opens the Qt diagnostic window. Browser failures
  include a false return value. Watch Last Replay uses `tray_menu.py` to find the
  latest ended game with game_events, falling back to the replay list. GUI tests
  require the `gui` extra and run offscreen.
- `src/mtga_tracker/post_game_dialog.py`, `post_game_widgets.py` and `post_game_review.py` implement the
  desktop Post-game review prompt. Only the menu app supplies the launcher's
  `review_callback` (a queued Qt signal). `tracker_summary` sends the game id
  after a successful win/loss save, including each Bo3 game. Home, EventLanding,
  and Decks send None to release the sideboard reservation and dismiss only
  untouched prompts. Keep a review with unsaved edits on any tab visible
  in the lobby, preserving its expanded or minimized state and text cursor.
  `GameStarted()` clears the sideboard reservation only. Preserve the review,
  focus and edits through sideboarding and game starts. `ReviewDrag` moves the
  title bar or the minimized Resume review button in Bo1 and Bo3. Keep separate
  positions clamped to the display through the match, including untouched tabs.
  The next recorded result opens the full review on its own tab. _GameTab
  colors Win green and Loss red.
  Show the match score across consecutive recorded results, with duration
  and player mulligans for the selected game when known. Use
  dashboard._draw_summary_batch and review_store.draw_status for Flood or
  Mana screw. Show the Recent Games status pill beside "What decided it?"
  on wins and losses. Append "Detected by Tracker" to the matching loss
  reason from review_store.suggestions and give it a neutral dashed outline until selected.
  Keep the normal selected style and never preselect a chip. Stage Nothing to learn and new reasons
  per tab until Save. Keep hidden reasons hidden when picked. Confirm before
  discarding a dirty draft via Skip, × or Escape, including edits on other
  tabs. Never interrupt a new game with that confirmation.
  Games → Resume Game Review stays in place and enables only when a hidden draft
  can be resumed. It reopens the newest draft.
  Live Scoreboard's Review game beside Watch replay uses the desktop-only
  `review_game_id` on GET /api/live (omitted for events=0 and status=1).
  Local JSON POST /api/live/review with game_id checks the same idle, frozen
  win/loss again before queuing `reopen_review_callback`. An explicit reopen
  works with automatic prompts off, reuses an open review or its hidden draft
  and otherwise loads the saved game. SuggestionList is a child of the dialog
  so suggestions stay within the native panel on every display and Space.
  For Best-of-3, post_game_review.series selects finished wins and losses with
  the same match ID and opponent display name. Show tabs only for multiple
  results, selecting the requested game. Each _ReviewPage owns its note and
  reasons. Merge unfinished drafts from the same match into the next prompt
  with their original conflict baselines. Save all uses one review_store._write
  transaction for all edited games and one shared opponent correction.
  Ignore backfill scene changes. A return in the same log batch as the result
  suppresses the deferred prompt only. `arena_window.py` centers the frameless
  tool window on Arena using Core Graphics across macOS Spaces or Win32
  window bounds adjusted for Qt screen scaling. Prefer a visible game over
  other Spaces and exclude Unity helper windows. Select the Qt display before
  show. Keep `_configure_mac_panel` in sync with the overlay's
  `raise_above_fullscreen` in `overlay/src-tauri/src/lib.rs`. Qt.Tool already
  provides an NSPanel. Preserve its subclass for text input, add the
  nonactivating style, keep it visible on deactivation and apply the overlay's
  Space behavior and CGShieldingWindowLevel before and after show, including
  on resume. Recheck once after 500 ms on macOS and cancel on hide. Fall back to
  the pointer's display only on initial placement or resume. Never poll history or
  open a browser automatically. Read the selected DB and the existing review
  reasons in the GUI. Save changes together through `review_store._write` and
  `change_reason`, preserving legacy tags and other picks, refusing conflicting
  notes and clearing the dashboard cache. Skip writes nothing.
  The You and Opponent rows show the full recorded Arena deck name and the
  opponent's shown name, with mana symbols for each. Read the player's colors
  from the game's submitted list and the opponent's from the shown name or
  public cards. The gold pencil opens the constructed opponent editor. Save applies
  only an explicit edit via `deck_name_edits.change_game_name` in that same
  transaction, refusing a conflicting manual correction. A later Bo3 game
  inherits the match's manual name in `deck_names_games.name_game` even
  without a deck file. Never create a global rename from the prompt.
  Settings → Features → Post-game review (`settings.json` `review.post_game`,
  default on, restored by Restore defaults) uses GET `/api/settings`
  `post_game_review` and local JSON POST `/api/settings/post-game-review`
  `{enabled}`, independently of overlay settings. The same endpoint accepts
  `{sleeves: [player, opponent]}` separately. Ignore obsolete
  `review.minimize_sideboarding` values. Dashboard startup and Replay
  sleeve changes mirror only those two keys to review.sleeves via
  replay/reviewSleeves.ts. Keep settings.REVIEW_SLEEVE_INK aligned with
  SLEEVE_COLORS. New dialogs use readable sleeve shades for You and Opponent
  and dashboard teal and purple for play and draw. Test the window with
  `QT_QPA_PLATFORM=offscreen venv/bin/python -m pytest tests/test_menu_app.py -q`.
- `src/mtga_tracker/paths.py`: cross-platform discovery of `Player.log`, the data dir, and
  Arena's raw card DB (macOS, Windows Steam libraries via `libraryfolders.vdf`, Epic,
  `MTGA_DATA_DIR` override). All path logic belongs here — do not inline OS checks elsewhere.
- `src/mtga_tracker/log_entry.py`: groups raw file lines into complete log entries (Arena
  writes some events as a header plus continuation JSON).
- `src/mtga_tracker/log_json.py` / `log_timestamp.py` / `log_sanitize.py`: JSON extraction,
  timestamp parsing, and privacy scrubbing of raw log text before archival.
- `src/mtga_tracker/log_parser.py`: JSON extraction and ordered game-state/client-message parsing.
- `src/mtga_tracker/event_router.py`: lightweight log-entry routing plus parser health counters.
- `src/mtga_tracker/client_actions.py`: normalizes client-to-GRE actions.
- `src/mtga_tracker/annotations.py`: dataclass helpers for parsed GRE annotation details.
- `src/mtga_tracker/opening_hand.py`: opening-hand payload helpers.
- `src/mtga_tracker/state.py`: mutable tracker state and event models (`CardEvent`, etc.).
- `src/mtga_tracker/rendering.py`: low-level console rendering helpers (terminal/stream level);
  game-facing formatting lives in `tracker_rendering.py`.
- `src/mtga_tracker/rank_progress.py`: parses and normalizes MTGA rank snapshots.
- `src/mtga_tracker/tracker.py`: thin `CardTracker` composition/init class. Keep it small.
- `src/mtga_tracker/tracker_runtime.py`: startup banner, live polling loop, stop/cleanup.
- `src/mtga_tracker/tracker_lifecycle.py`: game start/end, match lifecycle, winner/outcome handling.
  During the concession grace period a hand update alone cannot start another
  game. Keep final GRE actions with the conceding game until a result or timeout.
  A new match, later game number, mulligan prompt or return to turn one can
  still establish the next start.
- `src/mtga_tracker/tracker_events.py`: core GRE event orchestration and annotation dispatch.
- `src/mtga_tracker/tracker_event_*.py`: focused event helpers for abilities, client actions, hidden (summarized) activations, life, reveals, targets, and turns.
- `src/mtga_tracker/tracker_zone_transfers.py`: zone-transfer handling for draw/discard/mill/exile/destroy/return/play/cast.
  Use the departing permanent’s controller for sacrifice actions, payment
  checks, token sacrifices and forced removal losses. Pair the exact IDs via
  the batch’s ObjectIdChanged map. Keep the owner for the graveyard and
  replay payload. A pending spell or activation can accept a cost only
  before ResolutionStart. See `tests/test_parser_costs.py`.
- `src/mtga_tracker/tracker_zone_transfer_extras.py`: the rarer categories (surveil, warp, manifest, copy, library to graveyard).
- `src/mtga_tracker/tracker_casts.py` holds numbered CastSpell/PlaySpell transfers
  while Arena asks for targets or payment. Accept once on the action, resolution
  or stack departure. A full state restoring the source cancels the proposal.
  Hold modal choices on that exact proposed stack instance until confirmation.
  Cancellation discards them. Independent triggered choices remain immediate.
  A public proposal still listed at concession is replay-only for either seat.
  A new source object after a return gets a new stack ID under the
  same replay root. A stack copy resolving never adds a play to the deck.
- `src/mtga_tracker/tracker_stack.py`: stack lifecycle tracking and resolution/fizzle/counter display.
  ResolutionComplete alone closes a pending ability once. Preserve the usual
  suppression of routine single resolutions. Spells keep their own exit rules.
  An explicit exile from the stack closes a pending spell on the existing move.
  The replay emits `stack_exiled` before that move unless a confirmed outcome exists.
- `tracker_event_reveals._return_departures` pairs a public battlefield departure
  with a same-message hand transfer through ObjectIdChanged. Consume only one
  matching owner, zone and card proxy per return. Keep that identity local to
  the move. Use the arrival ID to count repeat bounces and the root for replay.
  Exclude self-returns paid for a pending spell. Preserve face-down moves silently.
  Both feed and replay accept a private RevealedCardCreated only with an
  explicit RevealedCard proxy and the local seat among this message's viewers.
  Never recover the viewer list or the proxy face from a snapshot.
- `card_visibility.visible_object` guards object identity before display and
  storage. Keep target text as observed at the time. Never patch an earlier
  hidden target from a later reveal. The current visible fact can supply its
  own Live Feed or saved timeline link. DisqualifiedEffect alone cannot
  establish a recipient or quantity. Never derive life changes from card text.
- `src/mtga_tracker/tracker_combat.py`: attack/block/combat damage handling.
- `src/mtga_tracker/tracker_opening_deck.py`: opening hand, mulligan, format, commander, deck metadata.
- `src/mtga_tracker/tracker_analytics.py`: SQLite persistence helpers.
- `src/mtga_tracker/format_normalizer.py`: single source of truth for raw queue/format labels and best-of inference. Unknown identifiers with an `Event` token or a terminal YYYYMMDD date are generic events: preserve and humanize them instead of guessing a constructed or Brawl format.
  Arena's Explorer and Pioneer identifiers both display as Pioneer. Keep
  the original queue and deck values and the `explorer` family and deck pool.
  `is_pioneer_queue` accepts queue names only. Deck Manager's `deckFormatLabel`
  and the sideboard prompt use the same display name.
  `deck_pool(raw_format)` maps a match to its deck-names pool (`standard` / `explorer` /
  `historic` / `timeless` / `alchemy` / `brawl`, events by the format word in their id) or
  None (limited, Midweek Magic, Jump In!, Color Challenge, unknown); deck naming and the
  matchup reads (`_matchup_rows`, `_matchup_deck_info`, `matchup_detail`) read nothing else.
- `src/mtga_tracker/removal_classifier.py`: text-based card-role classification (removal /
  board wipe / bounce / counter) from Arena rules text, cached per grpId. Roles feed the
  played/drawn interaction stats; behavioral stats (things actually destroyed, countered,
  bounced) come from game events and work without the Arena card DB.
- `src/mtga_tracker/revealed_cards.py`: cards made public without being played — milled,
  discarded, or exiled from the library/hand (never tokens, face-down or private cards).
  The tracker records them per seat (`GameState.revealed_card_events`) and persists only
  the opponent's into `game_card_summary` `milled_count`/`discarded_count`/`exiled_count`
  (Opponent Revealed Cards; the player's own would skew deck-page games seen). Migration 36
  backfills them from replay `move` rows, or from console text (mills/discards) for older games.
  An opponent's card the player casts from exile that the opponent's cards do not already
  hold (by name; it was exiled face down) is recorded here as an `exile` of its owner
  (`tracker_stack._reveal_borrowed_card`).
- `src/mtga_tracker/events_backfill.py`: recomputes behavioral interaction stats for
  historical games from the `game_events` timeline (used by migration v19 — fills NULL
  columns only, never overwrites live-tracked values).
- `src/mtga_tracker/db_audit.py`: SQLite consistency audit and safe repair CLI.
- `src/mtga_tracker/interrupted_games.py` checks for interrupted games at tracker
  startup after event reassignment and before reading Arena. Never run cleanup
  from a generic database connection. Database health reports `INTERRUPTED_GAME`
  through the same read-only scan. Skip the current and online sessions, saved
  games, tombstones, ambiguous overlaps and evidence of a result (including
  replay `game_end`). Preserve completed-game reconstruction. Startup and
  `db_audit --repair` require a SQLite online backup before cleanup. Recheck
  under `WRITE_LOCK` and `BEGIN IMMEDIATE`. Remove only the unfinished game's
  events, turns, live bookmarks, keyed payloads and matching console block.
  Keep the match and earlier games intact, preserve rank history and recalculate
  the session's play time when durations are known. No tombstone or inferred
  loss. Keep the newest two automatic `<db>.backup.<timestamp>.interrupted`
  copies beside the database. See `tests/test_interrupted_games.py`.
- `src/mtga_tracker/dashboard.py`: dependency-free local SQLite dashboard. Read paths are
  set-based on purpose: `_draw_quality_batch` classifies every game in a handful of queries
  (the overview and All Games use it — never call the per-game `_game_draw_quality` in a loop
  over history), `_split_card_index` replaces per-row LIKE lookups, and All Games gathers
  opponent colors in one grouped query. Profile with a copy of a real database before
  adding a correlated subquery that runs once per game.
  Never bind one SQL parameter per game, deck or participant in a single statement: the
  Windows build's SQLite binds at most 32,766 (macOS allows 500,000, so a Mac hides it),
  and past that the page fails with "too many SQL variables". Id lists go through
  `_in_chunks` (`_SQL_IN_CHUNK` ids a statement); `tests/test_scaling_tools.py` reads every
  page's endpoint over more games than a pinned limit allows.
  `_card_mana_map` looks a two-part card up in a fixed order (front face, joined name,
  other faces), never by walking a set.
  A page costs what it shows, not the whole history: a query filtered by `{where}` starts
  `FROM games g CROSS JOIN participants p ... CROSS JOIN <card table>` (left to itself the
  planner scans the card table and tests each row's game, or starts from every player
  row and looks its game up, which under a date filter joins the whole history); the
  Overview's and the deck page's recent games pick their 30 games first
  (`_NEWEST_GAMES_CTE`) and only then read the per-game subqueries; the deck filter is an id list
  from the `(role, deck_name)` index; `_deck_color_map` and `_deck_visuals` take the deck
  names a page shows; `_games_filter(..., db_path=...)` leaves the Jump In / Midweek test
  out when the database holds no such match (and when both modes are on in Saved game
  modes: `_untracked_match_sql`). Check any query change with
  `scripts/dashboard_payloads.py` (dump before and after on a database copy, then diff:
  it must print `0 differ`) and time it on a `scripts/build_scaled_db.py` copy.
  The response cache keys on the event log only for `_EVENT_LOG_PATHS` (the game page and
  its share extras, `/api/game/share`), so
  a game in progress does not rebuild the Overview on every poll; its TTL is 60 s or 30
  times the page's build time, capped at ten minutes. A page is built by one request at a
  time (`_response_builds`; others asking for it wait and take that body), and the cache
  holds at most 64 bodies and 64 MB, oldest dropped first.
  Nobody waits for a slow page that was built before. Slow means a build of
  `_WARM_MIN_BUILD_SECONDS` (0.25 s) or more, which a normal history never reaches, so none
  of this runs for one. Such a page past its TTL with the fingerprint unchanged is sent as
  it is and rebuilt behind the request (`_refresh_behind`). A page reads the clock only
  through `_games_filter`'s "last N days", which reports each window to the cache
  (`_note_clock_window`). The window is whole calendar days (see Tracker Invariants), so
  it moves only at local midnight; `_clock_valid_until` works out the midnight that drops
  the day of the window's oldest game, the old body is sent until then, and from then on
  the request waits for the rebuild. Add any new clock read to a page the
  same way, or the cache will send it stale.
  The Overview sends an ETag over the assembled snapshot and trend.
  `App.tsx` keeps the last successful response per effect and reuses the
  snapshot object on 304. Keep the refresh status outside the memoized
  Dashboard. The main secondary pages load through `importOrReload` inside
  AppShell. Keep the Vite dashboard group out of `stream.html`. Verify
  both production entry points after changing shared imports.
  See `docs/PERFORMANCE.md` for measurements and checks.
  When a game is saved the tracker calls
  `dashboard.note_game_finished` (`_tell_dashboard_game_finished`, returns at once): the
  slow pages of `_WARM_PATHS` asked for in the last four hours, at most four
  (`_warm_views`), are rebuilt on a daemon thread once the fingerprint has stopped moving
  (a rank change and an AI archetype are written seconds after the game; it watches for
  90 s). Rebuilds nobody waits for run one at a time and hold back while a request is
  building a page (`_build_behind`). A `compute` passed to `cached_response` may be called
  again later from another thread, so it must read only the database and its own values.
  In a long history (`_SIDE_BY_SIDE_MIN_GAMES`, 2,000 games recorded) the Overview runs its
  statements side by side (`_PageReads`): the sums (`reads.rows` / `reads.call`) go to three
  more threads, each with a read-only connection of its own, while the request's thread
  does the parts that take a row per game into Python. Same statements, same rows. Two
  threads taking rows at once wait on each other for the interpreter at every row, so a
  per-game read stays an ordinary call on the request's thread, never `reads.call`. A
  function handed to `reads` runs on another thread and connection: build `_games_filter`
  before it, not inside it (clock windows are recorded per thread). A normal history, a
  machine with one or two cores, and a build nobody waits for (`_unhurried`: game-end
  rebuilds, the launch warm-up) build the page in line, as written.
  `tests/test_dashboard_side_by_side.py` holds the page to the in-line answer.
  Where a section only counts games, SQLite counts them: `_opponent_color_tallies` groups
  the stored colour letters (and takes a row per game only for games with no current
  `game_derived` row; its `group_sql` adds keys. Because a pass can take a row per game,
  the Overview's two passes, by the player's deck and by opponent deck name, stay on the
  request's thread),
  `_brawl_summary` groups by format and outcome, and
  `_deck_land_profile` reads each game's stored summary in the same statement as the game.
  The trend's range (`trend_days` / `trend_games`) changes the `trend` rows and nothing
  else, so `snapshot_body` (what `/api/snapshot` serves) caches the Overview once per set of
  filters and each range's games (`snapshot_trend`) separately, and joins them: choosing
  another range never rebuilds the Overview. At launch, once the stored per-game values
  are in place (`game_derived.start_backfill(path, then)`), the tracker calls
  `dashboard.warm_overview`: in a long history, when this process serves a dashboard for
  the database, it builds the page the dashboard opens on, so the first open does not wait.
  The card page finds a card's rows by name first (`CROSS JOIN` from the card table) through
  `_card_name_clause`: the exact name, or the name before a " (Type)" suffix in any case.
  Both halves are written for the `display_name COLLATE NOCASE` indexes
  (`game_derived.CARD_NAME_INDEXES`); a plain `display_name = ?` cannot use them and turns
  the page back into a table scan (`tests/test_card_lookup.py` checks the plan). Without the
  indexes the same rows come from a scan, so never branch on whether they exist.
  `_card_multiplicity` reads per-game totals only for the games the card was in, and
  `_card_opponent_playable` reads opponent colours through `_opponent_letters`.
  Card search (`search_cards`) answers from `_card_search_index`: `game_card_summary` summed
  once per display name (games, plays, last seen, the rowids of its games and of the
  players who had it, from which a result's decks are counted) and kept in memory under the response cache's fingerprint and TTL, built once however many
  requests arrive (`_card_search_lock`), and ahead of the first search: serving the
  Overview calls `warm_card_search`, which brings it up to date on a daemon thread. A keystroke compares the query with those names
  the way `LIKE '%query%'` does (ASCII letters without case). A card's names ("Opt",
  "Opt (Instant)") merge per query, counting a game once; the test file keeps the old
  row-by-row search as the answer the summary must give.
- `src/mtga_tracker/game_derived.py`: each finished game's derived values, stored once in
  the `game_derived` table: the draw-quality dict exactly as `draw_quality_metrics`
  returned it, the submitted deck's colours, and the opponent's colour letters.
  `_draw_quality_batch`, `_participant_deck_color_map` and `_opponent_letters` read a
  current row and call their `_compute_*` twin for any game without one, so every page is
  identical with the table empty, part filled or full.
  A row also carries the few numbers pages read for every game in view
  (`SUMMARY_COLUMNS`): opening-hand cards and lands and the turn of each land drawn
  (`_opener_land_rows`, `_mana_readiness_rows`), and the dict's counts and flood / screw /
  land-streak verdicts (`_draw_summary_batch`: All Games, `_deck_land_profile`). A reader of
  a whole list uses those, never `_draw_quality_batch` (decoding 38,000 dicts was a third
  of All Games). In SQL a stored column is read as `_stored_or(join, column, live_sql)`
  with `_derived_join`, which is `COALESCE(gd.column, <the live subquery>)`: one statement,
  the same number with or without a row. `columns_ready` is false for a table made before
  these columns (until the tracker next opens the database); readers then compute live and
  the pass writes nothing. `store` is the only writer and
  calls those same `_compute_*` functions: the tracker runs it at game end, after the
  game's card rows are saved, and a daemon thread (`start_backfill`, after "Now ready to
  track") runs it for games with no current row, 500 a transaction, newest first. Both
  hold `WRITE_LOCK`, so the pass never stores an answer from a half-saved game. A failed
  derived write is reported and never costs the game.
  Only what belongs to the game alone is stored: a game with no decklist of its own
  borrows another game's for its land rate, so its draw quality is stored as NULL and
  computed live. Anything that changes a stored row's inputs must drop the row:
  `_backfill_card_metadata` (a colour or cost learned for a card: `invalidate_for_cards`),
  the "Card #N" label repair and `db_audit --repair` (`invalidate_all`). Change what
  `draw_quality_metrics`, `score_deck_colors` or `normalize_colors` return, how the
  opening hand's lands or a land draw are counted (`_OPENING_LANDS_SQL`,
  `_compute_land_draw_turns`), or which columns a row holds, and bump
  `RULES_VERSION` (rows of another version are ignored and recomputed;
  `tests/test_game_derived.py` holds a digest that fails without the bump). The table is
  created empty by the schema baseline, never filled by a migration; it is in
  `RESET_TABLES` and `MERGE_SKIP_TABLES`, and an older build ignores it.
  The same pass then builds the card-name indexes a database lacks
  (`build_card_name_indexes`, one transaction each under `WRITE_LOCK`). They are not in
  the schema baseline on purpose: on a long history they take seconds, which the baseline
  would spend on the launcher's main thread before tracking starts.
  The handler speaks HTTP/1.1 with keep-alive: every response must carry a
  Content-Length (`_send_bytes`) or be bodiless (304, `send_error`); POSTs close the
  connection because not every branch drains its body. Built files under `assets/` are
  served immutable for a year (Vite content-hashes them), `index.html` and icons revalidate
  by Last-Modified; API responses stay `no-store`.
- `src/mtga_tracker/live_api.py`: `/api/live` payload — current game, frozen previous-game
  scoreboard, records vs. deck / opponent / opponent commander, local archetype guess.
  Close request-owned SQLite readers with `contextlib.closing` on every path.
  The connection context manager only commits or rolls back. Live polls
  can exhaust the macOS file limit before garbage collection. Keep just
  one shared poll reader per database under `_poll_lock` until reset.
  Everything but the tracker block and the event feed is memoised per database on
  `PRAGMA data_version` (read on the poll connection before the live row, so a body is
  never older than its key), the live/idle/offline state and the local date, with a 30 s
  rebuild as a safety net. Game Detail and Live Feed resolve bracketed names
  through `dashboard._timeline_cards` using bounded ranges on the summary name
  index. Without it or with missing types, use the original scan. Live Feed
  memoises that fallback on row count, max rowid and filled types. `/api/overlay`'s memo key
  deliberately leaves out `live_status.updated_at` (the heartbeat) and includes the
  day and its totals and the opponent panel's live fields; neither payload carries a timestamp the clients read.
  Both memo keys also carry the deck-names file's `built` (`deck_names_file.version()`)
  and `deck_name_edits.renames_generation()` (rename rules written in this process).
- `src/mtga_tracker/sideboard_plans.py`: the player's sideboard plans (Sideboard guide;
  tables `sideboard_plans` / `sideboard_plan_cards`, migration 43). A plan is keyed by own
  deck name and the opponent's archetype group (`opponent_kind` `group`, `side` `any`;
  the columns allow exact-name and play/draw plans later), and `own_deck_id` finds it
  after an Arena rename. `GET /api/sideboard-plans?group=[&deck=][&deck_id=]` (`{ready,
  plan}`, or `{ready, plans}` without `deck`; read-only, outside the response cache);
  `POST /api/sideboard-plans` (a whole plan) and `/remove`: local-origin JSON only (403),
  `clean_plan` bounds (400: names 1–200, quantity 1–60, 40 lines a side, no card on both
  sides, note 2,000), 409 without the tables, `WRITE_LOCK` + `BEGIN IMMEDIATE` (503 when
  busy). Plan POSTs do not clear the response cache (no cached body reads plans). A
  backup merge calls `merge_plans` (the local plan wins). Card names are cleaned as
  decklists are. An AI suggested plan (`ai_sideboard.py`) is saved here only by the
  player's click (Use as my plan, or Save in the editor after Edit first), through this
  same POST: nothing writes a plan on its own. Reference: `docs/SIDEBOARD_GUIDE.md`.
- `src/mtga_tracker/matchup_sideboard.py`: the Sideboard guide's evidence, `GET
  /api/matchup/sideboard?opponent_deck=|group=&deck=&...` through `cached_response`.
  Names resolve through `dashboard._matchup_asked` / `_matchup_scopes`, which
  `matchup_detail` shares, over the page's filters without its deck filter (`decks`, the
  picker, comes from that). Constructed Bo3 games only; a match counts when it is over
  by `match_results`' rule (`match_finished`), else it is `left_out`; `inferred_matches`
  counts the counted ones settled from a 1-0 stop. The matches with a
  game in view are picked first, then all their games read (a match is judged whole).
- `src/mtga_tracker/coach_report.py`: the deck report's data, `GET /api/coach-report?deck=&format=&days=&since=&until=&hide_names=1|0&reviews=1|0&results=losses|wins|both&newest=10|25|50|100`
  (`handle_get` answers `(status, bytes)`: the body is encoded once, through
  `cached_response`; read-only; `hide_names` defaults to 1). No AI: it works with every AI
  switch off, and only its saved answers follow the switches. One deck
  or every deck over `_games_filter`'s games (calendar days), or with `newest` (`NEWEST`;
  any other value is ignored, as an unknown `results` is) the newest N games of all time
  with the deck and format, whatever their result: picked first by `_newest_where` (a
  `LIMIT` subquery over `_games_filter` without a period, so no parameter per game) and
  then read by every reader below; the period is then ignored, in the cache key too, and
  `period` adds `newest` and `of` (every game with the deck and format). Without
  `newest` the payload and key are what they were. From the pages' own readers so
  the report never disagrees with them: the record and game length are `_games_summary` /
  `_games_profile` (split out of `deck_detail`, which calls them too), the matchups
  `_matchup_rows` merged over the player's decks (`MATCHUP_ROWS` 6, the rest summed in
  `matchups_rest`), flood / screw games and losses `_deck_land_profile` (the deck page's
  split; once more over the losses), each loss's lands seen against expected
  `_draw_quality_batch` (losses only) and its colours `_opponent_letters`. `standouts` (at
  most three, no AI: a play/draw gap of 10 points over 10+ decided games a side, the best
  and toughest named matchup with 2+ decided games, what mana did to the losses) carry a
  bold `title` and a `text`. The loss list is `loss_games` (the count stays `losses`),
  newest first, every loss in view. No display name is ever in the payload: with
  `hide_names` each loss's note, tags and opponent deck name pass through `name_scrub.scrub`
  with that game's two display names, and the player's own name always. A period with no
  games answers zeros, not 404. With `reviews=1`, and only while Game review is on
  (`ai_settings.feature_enabled("game")`), `reviews` holds each loss's newest saved game
  review (`ai_reviews.latest_for_games`; verdict, answer, moments, takeaways or a plain
  text, question, model and date), through the same name rule as the notes;
  `reviews_available` counts them while the feature is on and is left out at 0, so a
  history without reviews answers byte for byte as before. For one deck, while Losses
  review is on, `losses_review_available` (1, else left out) says the deck has a losses
  review against every opponent (`ai_reviews.latest_losses`), and with `reviews=1`
  `losses_review` holds the newest: summary, patterns with their game letters, luck note,
  next steps (or a plain text), model and date, and `games` (each letter's date, opponent
  deck, colours, play/draw, turns and ending, read by `_loss_rows`), its words through the
  name rule with the names of the losses it read. The dialog offers "Saved AI Coach
  answers" when either is there; the PDF prints the losses review first on the AI Coach
  page (its heading "Your N newest losses of M, read together", "An AI opinion
  from game summaries, <model>, <date>", the patterns, luck, next steps and the key to the
  letters), and on page 1 when no game review is in it.
  `tests/test_scaling_tools.py` reads it over more games than SQLite binds, and
  `scripts/dashboard_payloads.py` dumps it (`coach.deck`, `coach.days-30`, `coach.both-30`).
  `results` (`RESULTS`; left out, or anything but `wins` / `both`, is the losses, and the
  payload and cache key are then byte for byte what they were) `wins` or `both` adds
  `results`, `win_games` (`_loss_rows(outcome="win")`, the losses' reader: same fields,
  name rule and tags with picked win reasons), `win_reviews` (with `reviews=1`) and
  `win_reviews_available` (left out at 0), the wins' saved game reviews by
  `_saved_reviews`; `loss_games` stays. Every listed game (`loss_games`, `win_games`) also
  carries its match (`_loss_rows(with_match=True)`, `MATCH_FIELDS`): `match_id` (the
  tracker's id), `match_games` / `match_wins` / `match_losses` (every recorded game of the
  match) and `match_result` (`match_results.match_outcome`, the stored result read only
  when `columns_ready`), one grouped read per slice of match ids (`_match_tallies`,
  `_in_chunks`). The Review page and `ai_losses` call `_loss_rows` without it, so
  `/api/review` and the losses prompt are unchanged.
  `_loss_rows`' `tags` are the game's tags, then its picked review reasons that no tag
  already says (`review_store.tags_with_reasons`, by `fold`), through the same name rule
  (`with_reasons=False` leaves them out; the Review page does); with no reasons the
  payload is what it was. A row of a game where either seat has a `participant_commanders`
  row (Brawl) also carries `commanders` and `opponent_commanders` (card names in stored
  order, either may be `[]`; `commanders_by_game`, one statement per slice of ids through
  `_in_chunks`); every other row is what it was. `/api/review`, `/api/coach-report` and
  `ai_review_lists.losses_list` carry them through.
  `deck_list` (one deck with a registered list in view, else left out; `_deck_list`) is
  the deck page's Copy Arena Deck list (`dashboard._deck_export_snapshot` over the same
  `where`, so with `newest` the newest N's list), the Brawl commanders added back
  (`dashboard._deck_commanders`, shared with `deck_detail`, and `_commander_card`, shared
  with Game Detail's `_game_deck_cards`), each card `{display_name, quantity,
  type_category (as stored with the list), deck_zone deck|sideboard|commander, mana_cost,
  mana_value}` (the cost from `_card_mana_map`, the deck page's `card_mana`; null when the
  card table has none, never a network lookup), plus `source_game_id`. `interaction`
  (left out when None) is `dashboard._interaction_deck_profile` over the same games, the
  deck page's Combat & Resources with its `damage_basis` / `damage_games`, for one deck or
  every deck. Card names only: neither can hold a player's name.
- `src/mtga_tracker/personal_meta.py` and `ui/src/components/PersonalMeta.tsx`
  serve Matchups → Personal Meta on the Overview and constructed deck pages.
  Load the tab on demand. Cached GET `/api/personal-meta` takes deck, raw_format
  (exact queue), days, since, until, format (constructed deck pool excluding
  Brawl), queue (all/ranked/casual), rank (Ranked only, Bronze through Mythic
  or unknown) and best_of (1/3). Use the latest constructed snapshot at or
  before game start in the same tracker session. Include local today in the
  key. Compare adjacent equal calendar periods, default 30 days. Group shown
  names with `deck_names.group_of` using one source and spelling across both
  periods. Count all games for shares and only wins and losses for win rates.
  Both changes are percentage points. Under five decisions in either period,
  mute and bracket the win rate change. Best deck needs five decisions.
  Search by group or variant without changing totals. Keep tab filters by
  page scope in sessionStorage. Matchup links carry dates, deck and a single
  raw queue when available. Expanded rows pair the current deck records
  with opponent variants grouped by queue, stacking below 860 px. Mark
  previous-only links separately. Show a gold focus ring on keyboard
  navigation and a gold chevron when open.
  `insights=1` adds `meta_insights.py` week totals and per-row counts, shared
  name colors, representative nonland card and current named Bo3 pairings'
  plan states. Include `matchup_overview.plan_version` in that cache key only.
  Read both windows in one transaction. End each set of seven-day buckets
  at its period end with a short first bucket when needed. Over 91 days use
  multiples of a week to cap each period at 13 buckets. Keep empty weeks
  distinct from zero share. Keep weekly charts off the cards and table.
  Show the unnamed count and share in each period's review button. Include
  those games in the totals and field share denominator. Only named rows
  enter the table and highlights. Scale gold Field share bars to the largest
  named current game count before search and pagination. In `MetaInsights.tsx`,
  Faced more often and Faced less often show the share and game counts for
  each period. Keep the current record separate. Require five games in the
  period with the larger share. Trouble matchup requires a rising share and
  a losing record over at least five decided games. Skip shifts and New or
  Disappeared badges across an empty period. Best deck links to the pairing.
  Ladder comparison (`comparison=ladder`, `ladder_meta.py`, `LadderMeta.tsx`)
  compares ranked matches by format, best-of and known pregame rank from
  Bronze through Platinum. Use the latest dated queue sample in the active
  deck-names file or bundled `assets/ladder_reference.json`. The builder
  uses reported archetype totals before filtering or combining deck lists.
  Intersect only the player's dates with the sample window. Count Bo3 once
  by game 1, stored match result first. Keep unnamed matches in share totals,
  missing ladder counts null and Best deck at five decisions. The unnamed
  dialog uses the same comparison scope. No new network request.
  GET `/api/personal-meta/unnamed` takes the same filters for one period
  (no dates means all time). Use `shown_name_sql IS NULL`, observed colours
  and all distinct public card names from the opponent's summary in id
  chunks. Keep `cards` as names and send known types in `card_types`.
  `UnnamedGames.tsx` opens from Decks or either comparison period. Filter
  before paging by strictly more than the cutoff (default 2, blank for
  all games). Exclude lands from count is optional and off initially.
  When the filter hides every game, explain sparse evidence only if each
  game has at most two distinct cards including lands. Keep Show all games
  available even with no cards recorded.
  Show known lands last even when excluded from the count. The dialog uses
  `DeckNameEditor` and the existing one-match `POST /api/game/deck-name`,
  then rereads the dialog and its parent. No schema change.
- `src/mtga_tracker/review.py` / `review_store.py`: the Review page's data and storage
  (payload contract: `docs/REVIEW_API.md`; reference: `docs/REVIEW.md`). `GET /api/review?days=|since=&until=&deck=&format=` (`review.handle_get`,
  through `cached_response` with today's date in the key; read-only; no period = all
  time; a period with no losses answers zeros) gives every loss in view as the deck
  report's loss row (`coach_report._loss_rows`, names hidden, `with_reasons=False`) plus
  `reasons`, `suggested`, `nothing_to_learn`, `state`, `reviewed`, `quick` (ended by turn
  1), `after_two_losses`, `has_second_opinion` (only while Game review is on), `replay`
  (`dashboard._replay_availability`, as All Games rows carry it), `bookmarks` (its replay
  bookmark count, only once the `replay_bookmarks` table exists, so a database without it
  answers byte for byte as before; a nonpending bookmark counts as `note`),
  optional `pending_bookmarks` (when positive) and `note`
  as stored; the counts, `strip`, `you_said` (per reason: the period, the period before,
  by week), `tracker_saw` (after two losses in a row in a sitting, conceded by turn 6,
  after a mulligan, mana screw / flood / land streak by the pages' Draw Status
  using the listed games' existing flags and `_draw_summary_batch` for comparison games, play and draw loss rates, `lost_to_most`), `older_tags` (always
  `[]` now: every tag became a reason, see `review_tags.py` below), `tags_converted`
  (`{shown, hidden}`, the own reasons made from tags and not renamed since; left out at
  zero) and `notes_without_reason`, and `filter_options` (`dashboard._filter_option_lists`, the
  Overview's Deck and Format choices, which the snapshot reads too). `result=win` (also
  `wins`; anything else is the losses) gives the same payload over the wins
  (`_loss_rows(outcome="win")`, which the deck report never asks for): `result: "win"`,
  the win side's `reasons`, `suggested` and `after_two_losses` always empty and false,
  `older_tags` empty, each row's `worth_a_look` (`_worth_a_look`, the one rule: `low_life`
  at `LOW_LIFE` 5 or less, `mulligan`, `toughest_matchup` against `toughest_matchup`, the
  deck lost to most in the period by `_lost_to_most`'s rule with `TOUGHEST_MIN_LOSSES` 3;
  none on a quick win), `worth_a_look_count` (unreviewed flagged wins) and `tracker_saw`
  from `_tracker_saw_wins` (`beat_most`, `opponent_conceded_by_turn_6`, `after_mulligan`,
  `won_at_low_life`, play and draw `{games, wins, win_rate}`). Without the parameter the
  payload is the losses', byte for byte as before (no `result` key). A Brawl loss or win
  with the opponent's commander known counts in `lost_to_most`, `beat_most` and
  `toughest_matchup` under its commander(s), joined " / " (`_matchup_key`: never the same
  key as a deck of that name); such an answer carries `commander: true` (absent
  otherwise), `opponent_deck` the joined names and `colors` the row's. Without Brawl the
  payload is byte for byte what it was. The period before is the same number of calendar days ending
  the day before; by week = 7-day buckets counted back from the last day; "this week" =
  the last 7 calendar days. A sitting breaks at `SITTING_GAP_MINUTES` and runs over every
  decided or drawn game whatever the deck or format filter (one `LAG` statement). Reads
  go through `_in_chunks`; the clock through `dashboard.datetime` (the dump pins it).
  `review_store`: `STARTER_REASONS` (the losses': Attacks and blocks, Bad keep, Bad
  matchup, Card and life management, Flood, Mana management, Mana screw, Misclick, Misplay,
  Missed lethal, Play sequencing, Reading the opponent, Rushing, Sideboarding, Tilted,
  Unlucky, Use of removal; an own reason a starter names is no longer offered beside it,
  `own_reasons`) and `WIN_STARTER_REASONS` (Attacks and blocks, Card and life management, Good
  matchup, Got lucky, Great win, Mana management, Opponent Early Concede, Opponent mana trouble, Opponent
  misplayed, Play sequencing, Played well, Reading the opponent, Sideboarding, Use of
  removal: the six that name a part of the game are on both sides, and a side's picks
  count only on that side), each alphabetical
  (`_alphabetical`) with the own reasons after them, alphabetical too, Sideboarding Bo3 only on both; own reasons (1 to 30 printable
  characters, at most 50 per outcome). `catalog(conn)` returns a separate
  `Reason` (label, builtin, side, hidden, deleted, origin) per outcome, even
  for shared built-in names. Compare labels by `fold` within one outcome.
  Before migration 54 the legacy lists can be read and picked from but cannot be
  edited. `reason_options(conn, side)` (`hidden` is that side's switch; `builtin` only on
  a renamed built-in reason), `suggestions(conn)` (draw status to the reason's name now;
  none for a deleted reason or one off on losses), `fold` (case, spaces and punctuation
  aside: the key labels are compared by), `reasons_by_game` (the catalog's order),
  `live_tags_sql` (a row's tags that are still tags, see `review_tags.py`),
  `nothing_to_learn`,
  `game_fields` (Game Detail's `reasons`, `reason_options` of the game's side, with
  `suggested` on a loss only, `nothing_to_learn`, added only with the tables), the writes
  and `merge_review`. Writes: `POST /api/game/reasons` (`{game_id, reason, on}`,
  `{game_id, nothing_to_learn}`, or `{game_ids, nothing_to_learn: true}` up to 500),
  `POST /api/review/reasons` (`review_edits.save_own_reason`, below). A game takes reasons only
  from the list for its outcome. Local-origin JSON of at most 64 KB (403 / 400), `WRITE_LOCK` + `BEGIN
  IMMEDIATE` (503), 409 without the tables, 404 for an unknown game, 400 for a pick on a
  draw or unfinished game, for the other side's reason (a loss takes loss reasons, a win
  win reasons) and for Nothing to learn on a game that is neither a loss nor a win; each
  clears the response cache. The dashboard fingerprint folds the three tables in (a
  digest, before the deck-name term, with each own reason's side once the column
  exists, and with migration 51 each side's switch, the built-in edits and the rename
  rules) only when they exist. `scripts/dashboard_payloads.py` dumps `review.all`,
  `review.days-30`, `review.deck` and `review.wins-30`; `tests/test_scaling_tools.py`
  reads the losses and the wins over more games than SQLite binds.
  `POST /api/game/annotation` changes the note alone and keeps the stored tags
  (`save_game_annotation(keep_tags=True)`), whatever a page sends: no page has a Tags box.
- `src/mtga_tracker/review_edits.py`: editing the reason list and merging it (reference:
  `docs/REVIEW.md` Reasons). `POST /api/review/reasons`, `side` `loss` (default) or `win`,
  one of `{label}` (creates, shows or restores on that list alone), `{label, hidden}` (the side's
  Shown switch, any reason), `{label, rename_to, merge?}` (a name another reason has
  answers 409 `error_code` `exists` with `target`, `losses`, `wins` unless `merge`: then
  its games move to that reason and it leaves the list; 400 for a deleted built-in reason's name), `{label, delete:
  true}` (off the list and off its games; `removed.undo` is a token) and `{undo: token}`
  (puts it back with its games, switches and the rules as they were, for `UNDO_SECONDS`
  60; what was removed is kept in memory, `_UNDO`, so a restart ends it). `list: true`
  adds `reason_list` to any answer. `GET /api/review/reasons[?label=&side=]`
  (`review_store.handle_get`, read-only, never cached): `{ready, editable, reasons:
  [{label, builtin, own, sides, hidden_loss, hidden_win, deleted, origin, bo3_only,
  suggested, losses, wins}], own, max_own, max_label}`, with `label` also `detail`
  (`losses`, `wins`, `back_to_review`: the games it alone marks reviewed, `suggested`).
  `game_reasons` stores names, so a rename rewrites its rows (`_move_picks`; NOCASE-equal
  spellings by UPDATE) and adds a rule to `review_reason_renames` (`from_key` the `fold`
  of the old name, `to_label` NULL for a delete; no chains: what led to the old name
  leads to the new one, and adding a reason drops the rule that leads from its name). A
  built-in reason that is as the code has it keeps no row (`_save_edit`). Each
  entry has a singleton `sides` array. Count custom reasons per side for
  `max_own`. The other outcome's count is zero. Edits need migration 54
  (`independent`, else 409 "Restart the tracker to edit your reasons"). Picking a reason
  does not. `restore_builtin_defaults` (Settings → Restore defaults, step "Review
  reasons": names back with their games, switches on, deleted ones back without the games
  they were removed from; own reasons untouched). `merge_review`: built-in reasons this
  database has not edited take the backup's edits (a rename that would take a local name
  is left out, a delete only when no game here has the reason), its rules are added
  unless a reason with that name lives here. `review_merge.merge_catalog` keeps
  local switches and resolves backup picks through each outcome's own rules.
- `src/mtga_tracker/review_tags.py`: the old free-text game tags became reasons
  (`convert(conn)`, inside the caller's transaction after migration 54 splits the lists, and
  `backup.merge_snapshot_into` after `merge_review`; twice changes nothing). Per game with
  tags, on its side: a tag that is a reason of that side (by `fold`: a built-in one under
  its name now or its built-in name, an own one, or a name a rule leads from) gives the
  game that reason; every other tag becomes an own reason grouped by outcome and `fold`
  (named by the spelling on the most games, the oldest on a tie; `origin` `tags`;
  on each side shown from `SHOWN_MIN_GAMES` 3 games of that side, off under that; the
  groups on the most games first, up to the 50 cap); what cannot be a reason (a draw or
  unfinished game, a Bo3 reason on a Bo1 game, over
  30 characters, past the cap) is added to the game's note as a last line `Tags: a, b`.
  A reason keeps the annotation's time (so Reviewed this week does not jump) and clears
  the nothing-to-learn flag, as a pick does. The `tags` column is never changed: the row
  gets `tags_moved_at` and every reader shows only `review_store.live_tags_sql` (NULL
  once moved; the column as it is before migration 51), so an older build still sees the
  tags. A row whose leftover tags do not fit the 4,000-character note stays unmoved and
  its tags stay tags (one stderr line). Readers: `coach_report._loss_rows`,
  `review._loss_facts` / `_reviewed_this_week`, `review_store._game_state`,
  `dashboard.game_annotation`, `game_delete._attached_counts`.
- `ui/src/review/`: the Review page (`#/review`, `routes.reviewRouteHash` /
  `parseReviewRoute`: `result=wins` for the wins (left out for the losses), `deck`,
  `format`, `days=7|90|all`, 30 days left out, and `opp=<WUBRG letters>`, the opponent-color
  filter: a `ColorSelect` beside Deck and Format, applied in the browser to the list, its
  tabs and the quick-concessions row only (the summary and What repeats stay the whole
  view's, and a line above the cards says "Showing losses against <colors>: N of M"); opened from the violet Review tile above
  Replay in the sidebar (`--review`, `.sidebar-review`, AppShell's `Launcher`, "Review your
  games: losses and wins"; shown at every width, not in `dashboardNavItems`),
  `reviewNavItems` the way back only, on the losses and the wins; the Losses | Wins switch reads in the loss red and the win green (`--danger` /
  `--success`, the W/L badges' colours: the selected side filled and outlined, the other
  its colour as text);
  App keys the page by its address, so another filter is another page). `reviewApi.ts`
  (types and the writes), `reviewModel.ts` (pure, tested: periods and words, `fold`,
  `offeredChips` (hidden own reasons out unless picked, Sideboarding on Bo3 only, a
  `suggested` chip marked and never picked), `ownReasonSuggestions` (an existing reason,
  one switched off on this side said so, then a new one), `builtinLabel` (the name a
  built-in reason has now: `agreeCards` and the Unlucky fact filter follow a renamed
  Tilted or Unlucky), `withChanges` (a write's state, strip and
  counts before the page reads again), `tabList` (To review leaves out quick concessions
  and keeps cards changed since the tab opened, for Undo; Worth a look is the unreviewed
  flagged wins, quick wins aside, keeping changed cards the same way), `defaultTab` /
  `tabsFor` (wins: Worth a look when it has any, else All wins), `worthTexts` (a win's
  flags in words; the mulligan flag stands in for the Mulligan badge), the tracker fact
  filters as review.py counts them (wins' too), `trackerRows` / `winTrackerRows` (0 now
  and 0 before left out), `winSideText`, `agreeCards`),
  `useReview.ts` (one read per page; a write shows at once over the last read, then reads
  again; a failed one is taken back and read again), `ReviewPage.tsx` (the Losses | Wins
  switch beside the Deck and Format filters; Your losses: the count, one strip mark per
  loss, Left to review and Reviewed this week; To review / Reviewed / All losses over
  `LossCard.tsx`, Newest/Oldest first, 6 cards then 10 more, the folded quick-concessions
  row with one bulk write, caught up, no losses and `ready: false` states; on the wins,
  with no backlog wording anywhere: "N of M wins reviewed", Worth a look and Reviewed this
  week, Worth a look / Reviewed / All wins, the quick wins row, "No wins flagged ... All
  wins has every one.", "Won with" and the flags on the card, "Win over" in the recap; each card's Game details / Share / Replay pills: `ReplayLink`
  over the row's `replay` with `newTab`, Share through `useReviewShare.ts`, which reads
  the game with `gameLoads.ts` (the page's one cache of `/api/game` and `/api/game/share`)
  and opens `components/LazyShareDialog.tsx`, the game page's lazy Share dialog with
  `components/shareLauncher.ts`' extras and time limit, over the page), `GameRecap.tsx`
  (Game details: a `DeckModal` over the page, read through `gameLoads.ts`; in the header,
  beside the title, the stepper between the games of the list on screen ("Loss 2 of 63" /
  "Win 2 of 8", Previous loss / Next loss or Previous win / Next win, arrows alone with
  those names under 900 px; the arrow keys step too); the dialog is 1240 px wide; the body:
  `LossFacts` while loading, then Game Detail's art banner and metrics
  (`GameSummary` in review mode and `GameMetrics` with Lands Seen).
  Use the Review row's deck names, never the player links or account flag.
  In the Review banner, put each deck's mana symbols to the right of its name.
  Use the displayed game's `--success` or `--danger` for the title's Win or Loss,
  the soft glow and the fading underline. Keep the deck name and controls neutral.
  Follow with the game page's AI Coach
  (`ai/SecondOpinionSection` in `.review-gd-coach`, above the game's own record: the saved
  answer, or the Ask row when a provider is set up; left out while Game review is off and
  when there is neither a provider nor an answer. `useRecap` reads it with the game through
  `ai/coachStart.readCoachStart` and hands it over as `start`, so the recap is whole on its first paint;
  its note is the card's (`loss.note`, a takeaway added through the page's `onSaveNote`),
  its log the recap's own with names taken out, its replay links open a new tab, "Show in
  timeline" scrolls the Timeline below, and a saved answer reads the page again for the
  card's badge. The card's **AI Coach** badge is a plain label, not a link), the
  opening hand through the game page's `MulliganHistory` (when recorded, bottomed cards
  crossed out, else the mulligan count when known) and `OpeningHandCards` in preview-only
  mode. Type counts cover just the kept cards. Their pictures use `opening_hand_images`,
  then the share extras' urls, then the batched `ai/cardImages` lookup in a grid of nine columns
  (never a fixed card size: the body's scrollbar wrapped the seventh; four columns under
  640 px), each inside a `CardLink previewOnly` for the site's hover preview, then a rule and Their
  cards (`TheirCardsSection`, `.review-gd-theirs`, the same nine columns and card size:
  Cast, every nonland card they cast as a picture by its first turn with "Turn 3 · ×2"
  under it; their lands on one line of `CardLink`s; Revealed, not cast, the game page's
  Opponent Revealed Cards (discarded, milled, exiled, seen drawn) with how under each),
  then the shared `GameInsights` (Turn Timing and Draw Quality), `GameCombat`
  (collapsed initially, only with stats), and `LifeChart` with replay links in
  new tabs. Ignore handled arrows when stepping between reviews. Keep
  max-content rows in the scrolling grid so collapsed and expanded sections
  retain their height. Then bookmarks and the game page's own Timeline (`TimelineList` over `timeline` with `cardPreviewOnly` and
  `replayInNewTab`, so card names are hover previews and its replay links open a new tab;
  its filter bar stays pinned in `.review-gd-timeline`). Here and on Game Detail,
  `TimelineList` shows a left-aligned Search Card or Text field up to 420 px wide,
  the event type menu and an Everyone / You / Opponent / Game switch (Everyone by
  default and after Show in timeline). Controls have accessible labels and no headings. Then the
  note; a foot with `ReasonChips` through the page's
  own writes and Open game page / Share / Replay in a new tab; focus back to the pill, or to
  the card of the game it ended on; no display name anywhere), `recapModel.ts` (pure,
  tested: `gameRecap` (hand, life from `life_curve` with `lifeSeries` fallback, the timeline, their
  cards through `theirCardsOf`: played / lands / revealed, "Card #N" left out, a card cast
  and later discarded in both, a reveal's turn named only for a card never cast and shown
  one way once), `timelineWithoutNames` (both players' display names out of every line under
  `share/names.ts`' rule, the opponent's as "Opponent", the player's as "You"; card names
  in brackets untouched), `recapStep`, `arrowStepsRecap`; its name differs from
  `GameRecap.tsx` in more than case; `share/chunk.test.ts` holds the Review page off
  @react-pdf, the report's turn table and the Share dialog chunk), `WhatRepeats.tsx` (You said rows filter Reviewed by a reason,
  paged locally in groups of 10 with Show all. Keep the selected filter, count
  bar scale and tracker position across pages. Merged reasons count each game once
  under the surviving title in the current period, previous period and weekly bars.
  Tracker rows filter All losses by a fact, Lost to most links its matchup page, play and
  draw loss rates; on the wins Beat most, its rows and the win rates, the change against
  before in a neutral colour; the empty state as two blocks (the message in its own box, then A
  note without a reason under its own heading and rule), Manage reasons a link to
  Settings → Review reasons (`reasonSettings.reasonSettingsHash(side)`: the one editor);
  `TagsConvertedNote.tsx` once after the update, from the payload's `tags_converted`
  ("Your tags are now reasons: 3 shown, 14 hidden.", a link to Settings, closed for good in
  localStorage `tapps.review.tagsConverted`); a Lost to most or Beat most
  with `commander: true` reads "Lost to most (commander)", its name a `CardLink` per
  partner and a Show these losses button in place of Open matchup, the filter matching by
  `commanderNames.isOpponentCommander`), `CommanderMatchup.tsx` (a Brawl row, one carrying
  `commanders` / `opponent_commanders`: the card, on a full-width row of its own under the
  "Lost with" line and the date, and Game details under the game's line show your
  commander against theirs, `.review-cmdr-*`, each a 56x40 art crop from
  `useCommanderArt` over a plain tile, a small-caps You / Opponent (the opponent's colour
  pips beside theirs) and the names as `CardLink`s, a two-faced commander by its front
  face (`frontFace`), one line when it fits and a second for a long name, partners joined
  " / ", an unseen one "Commander not seen"; the card's hidden heading is "<yours> vs
  <theirs>" and the opponent deck's name sits under the strip as "Opponent's deck: <name>";
  the recap is titled by the opponent commander; the ending chip of a win with no recorded
  reason reads "Won on turn N" (`endingText(loss, wins)`);
  pure words in `ui/src/commanderNames.ts`, which the losses strip and the deck report
  share, and `worthTexts` says "Against the commander you lose to most"; a row without the
  keys renders as before), `ReasonChips.tsx` (the chips and the
  Add loss reason / Add win reason button and picker shared with Game Detail
  and Replay Notes. Keep creation inline and Replay edits staged until Save.
  Keep dialog input margins off the picker so Cancel stays level with it.
  On narrow screens expanded navigation stacks above Review and Game Detail) and `GameReasons.tsx` (Game Detail's Review on a loss or a win
  with `reason_options`, that side's: the chips and Nothing to learn, saved per click (Nothing to learn is a chip in the
  loss red, `.review-chip-nothing`: red text before the click, filled with a check once
  marked, on the game page, the Review cards and Game details; the add button is a
  dashed chip, `.review-chip-add`);
  none on a draw). Picking games for a report: every card has a checkbox, top left
  (`.review-card-check` in a 44 px `.review-card-select` target; a ticked card gets the violet
  `review-card-selected` edge), kept by `reviewSelection.ts` (pure rules and
  `useReviewSelection`: ordered game ids in sessionStorage `tapps.review.selection`, at most
  `MAX_SELECTED` 100, so it survives the Losses | Wins switch, filters and periods and a
  report can hold both). With a game ticked `ReviewSelectionBar.tsx` shows "3 selected ·
  Clear all · Games Report" at the right end of `.review-filters-row` (nothing with none
  ticked; it must fit that line at a 1366 px window, which is why the row's gaps and the
  Format select are tight) and the row sticks to the top of the window
  (`review-filters-sticky`, `review-filters-stuck` once stuck; `useStickyFilters` keeps the
  cards still when the row's height changes, with `overflow-anchor: none` on the page).
  Games Report reads `/api/games` for every game, keeps the ticked rows (ids no longer in
  the history leave the selection) and opens the lazy `SelectedGamesReportDialog`; the
  selection stays afterwards. Styles: the `.review-*` block at the end of `styles.css`, a container
  query on `.review-page` (under 1080 px What repeats moves above the list, its halves side
  by side; under 640 px one column), and the recap's `.review-gd-*` rules (its body
  scrolls between a fixed head and foot; under 640 px the whole dialog scrolls). `.review-gd-body`
  is `position: relative` so visually hidden content stays in the scroller. Left to the
  dialog they made it scrollable under its hidden overflow, and a `scrollIntoView` inside
  it moved the header away. Violet highlights picked reasons and notes,
  gold highlights bookmarks and Share, `--ai` only the AI
  Coach badge, `--replay` only the replay link.
- `src/mtga_tracker/replay_bookmarks.py`: replay bookmarks, the moments the player marks
  during play or in a replay with an optional note (table `replay_bookmarks`, migration 48; reference
  `docs/REVIEW.md` Bookmarks, anchor `docs/REPLAY_FORMAT.md` Bookmarks). The anchor is
  `event_id` (the `game_events.id` of the nearest stream event at or before the moment
  that has a `row_id`) plus `step` (events after that row's first event), with `turn` and
  `elapsed_seconds` beside it; it opens through the replay's `?row=&step=&turn=` deep link
  (`scrub.momentSeq`), at the turn's start when the row is gone (a read answers `row_id:
  null` then). Event ids are not kept by `backup.merge_snapshot_into` (it copies
  `game_events` without their autoincrement ids), so `merge_bookmarks` finds each row
  again by game, event type and subtype, text, visibility, turn and its place among
  identical rows (one window-function statement per side), skips a moment already here
  (same row and step, or with no row the same turn and creation time) and keeps
  `MAX_PER_GAME` (50). Migration 53 adds live capture. Before the game row
  exists, POST `/api/replay-bookmarks/live` with `{game_id}` checks the online
  live row, bookmarkable flag and game id in the same transaction as choosing
  the latest committed game event (silent rows included, step zero). Save
  pending. POST `/api/replay-bookmarks/review` with `{id}` after game save
  clears pending and timestamps the review. Preserve pending through Undo
  and backup merge. `LiveBookmarks.tsx` uses `/api/live` now.live_bookmark and
  now.bookmarks (omitted with events=0) for Bookmark now, a two-second Undo
  and removal on the current and frozen last game. Keep the controls in
  TimelineList's sticky filterActions beside Live Feed search, including
  before the first event. The count opens a scrollable list outside the
  feed scroller. Keep Undo available when the list closes. Dashboard writes signal
  other readers through `bookmarksApi.ts`. Review, Game Detail and Replay
  offer Mark reviewed and Remove with Undo.
  `GET /api/replay-bookmarks?game_id=` (`{ready, game_id,
  bookmarks, max}`, read-only, outside the response cache; 400 without an id, 404 for
  an unknown game); `POST /api/replay-bookmarks` `{game_id, row_id?, step?, turn?, t?,
  note?, pending?}` (the same moment twice answers the bookmark it has, `created: false`; `row_id`
  must be an event of the game), `/note` `{id, note}` and `/remove` `{id}` (answers the
  bookmark, which Undo adds again): local-origin JSON of at most 64 KB (403 / 400), a note
  of at most 200 printable characters (trimmed, whitespace collapsed, empty is none), 404
  for an unknown game or id, 409 without the table, `WRITE_LOCK` + `BEGIN IMMEDIATE`
  (503), and each clears the response cache (`/api/review` carries counts). The
  dashboard fingerprint folds in each bookmark's id, game and pending state only when the
  table exists. `counts_by_game` reads through `_in_chunks`. UI: `ui/src/bookmarks.ts`
  (pure: types, `cleanBookmarkNote`, words, `bookmarkReplayHash`), `bookmarksApi.ts`,
  `useGameBookmarks.ts` (one game's list, kept current by its writes; Remove offers Undo
  for `BOOKMARK_UNDO_MS`), `components/BookmarkList.tsx` (`BookmarkList`, and
  `GameBookmarks`: Game Detail's "Bookmarks (N)" disclosure in Review, a hint in its place when the game has a replay
  and none, nothing without the table; Open in replay returns to `focus=game-notes`), the
  Review card's gold `BookmarkPill` and Game details' "Your bookmarks" above the
  timeline (read only when the row carries `bookmarks`; Open in replay in a new tab), and
  in the replay `replay/bookmarks.ts` (pure: `anchorAt`, `pinPlacements`,
  `neighbourPin`), `replay/hooks/useReplayBookmarks.ts` and
  `replay/components/BookmarkControls.tsx` (Bookmark at the far right after the counters, B through
  `useReplayKeyboard`'s `bookmark` action, never while typing or while the video export
  is open. Opening the note field pauses and captures the anchor without a write.
  Enter or Save writes the bookmark with its optional note. Escape anywhere,
  Cancel, toggling Bookmark or clicking away discards the draft. The note field
  and list open above the bar. Pins in `ScrubBar` are buttons with a hover/focus
  note in a separate row below the track, clear of the playhead and clip handles).
  Replay transport controls and Open in replay links are `replay-wide-only`.
  Keep bookmark lists, removal and review actions available at every width. Gold is the player's mark, teal stays
  for the replay links.
- `src/mtga_tracker/game_delete.py`: deleting games and decks, the one place a game
  leaves the database. `delete_games(conn, ids, *, tombstone=True,
  drop_empty_sessions=False)` takes whole matches (`expand_to_matches`: a Bo3 never
  loses one game), removes every row that hangs off a game (`GAME_TABLES` by
  `game_id`, `PARTICIPANT_TABLES` by participant, `MATCH_TABLES`' match-level rows of an
  emptied match, then `participants`, `games`, the emptied `matches`), sets
  `rank_snapshots`' game and match ids to NULL (rank history stays), fixes the kept
  matches' `games_played`, recomputes the touched sessions' totals from their games,
  clears `live_status.last_game_json` when it names a deleted game, and writes a
  `deleted_games` tombstone a game. It never commits; callers hold `WRITE_LOCK` +
  `BEGIN IMMEDIATE`. `tests/test_game_delete.py` reads the schema and fails when a table
  with a `game_id`, `participant_id` or `match_id` column is in none of the lists: add a
  new per-game table to one. The purge migrations (`_delete_games_and_recompute_sessions`,
  no tombstones, empty sessions dropped) and `db_audit`'s empty-game repair use it too.
  `live_refusal` (409) while the tracker is online (`live_status` newer than
  `live_api.OFFLINE_AFTER_SECONDS`) and the game or match on screen, or the deck on
  screen, is asked for, a game ended under `JUST_ENDED_SECONDS` (120) ago, or a Bo3
  still being played (no result, no later game, last game under `SETTLE_AFTER`). Routes
  (`handle_post`): `POST /api/games/delete/preview` `{game_ids}` and
  `/api/decks/delete/preview` `{deck_names}` (read-only; the games that go, newest first,
  each `selected` or pulled in by its match, the counts of notes, review reasons,
  bookmarks and AI answers that go with them, `blocked`; decks add per-deck games,
  matches, sideboard plans and AI answers and `other_deck_games`), and `POST
  /api/games/delete` / `/api/decks/delete` with `confirm: true` (up to `MAX_GAMES` 5,000
  ids or `MAX_DECKS` 500 names; 404 for an unknown game or a deck without games). A
  delete checks, takes a `pre-delete` `.tappsbackup` in `<db folder>/backups`
  (`backup.pre_delete_backup`, the newest `BACKUPS_KEPT` 3 kept; a failed backup deletes
  nothing), checks again inside the write and answers `{ok, deleted, backup}`. A deck
  delete takes every game whose player `deck_name` is the name (`(unknown)` for none),
  then that deck's `sideboard_plans` / `sideboard_plan_cards` and `ai_reviews` by
  `own_deck`; it never touches Deck Manager's `managed_*` tables or Arena. UI: All Games
  and All Decks (`#/decks`, `components/AllDecksPage.tsx`, the Overview's Decks table
  through `deckColumns.tsx`, sidebar entry after All Games) have an Edit button that
  turns on `SortableTable`'s `selection` checkboxes (`components/EditSelection.tsx`'s
  `SelectionBar`; ticking a Bo3 game ticks its match, `editSelection.ts`; on All Games a
  Bo3 match is one row, so its box is on the match row and stands for every game of it,
  its nested game rows have none (a single game of a Bo3 is never deleted), the request
  carries every loaded game of a ticked match, and the bar counts games with the Bo3
  matches among them and any game of them the filters hide (`selectionTally`,
  `gameSelectionText`: "2 games selected · Includes 1 Best-of-3 match"); Edit reads in
  the loss red, `.edit-mode-button`, because it leads to deleting), and
  `components/DeleteDialogs.tsx` confirms from the preview. On All Games the bar also has a
  Games Report button left of Delete (`SelectionBar`'s `actions` slot, shown with a game
  ticked): it opens `SelectedGamesReportDialog` over every loaded row the selection holds,
  the set Delete would send, and the ticks stay when it closes. Both pages use
  `list-page-main` for compact spacing. Replay (`replay-list-main`) shares their
  page position and keeps its own intro, filter and toolbar spacing. Scope
  teal hover, focus and selection colors to `.replay-list-page`. Wins and
  Losses keep their result colors when selected.
  A titleless collapsible `Section` puts
  the description beside the collapse button. All Games places Advanced search
  under the dates with the same 16px inset as the filters. Both pages start with
  the filters (`FilterBar`, hidden in edit mode: the searchable deck picker,
  `wideDeck`, then the page's own filters through `extra` (All Games: `ColorSelect`s for
  your deck's colors and the opponent's; All Decks: one for deck colors and the sort
  menu), then, on a line of their own, Period / From / To), then
  `.list-toolbar`, the row right above the table: the format pills (`FormatQuickFilters`)
  on the left and the table's own actions on the right (`.list-toolbar-actions`: Edit,
  Deck Report, and on All Games the Games Report), bottoms level with the pills; in edit mode the `SelectionBar` takes the actions' place, directly
  above the table. Never put a table's actions back in the filter row. All Games' table
  is Recent Games' (`recentGameColumns.makeRecentGameColumns`, rolled up by
  `matchRollup.groupRecentGames` after the row filter, the expander and the match's
  `components/MatchRecordDetail.tsx` line); 30 rows a page count a match once, a match
  sorts by its rollup's values, the count above it stays games, and the Games Report
  still gets one row a game. All Decks has no
  search box of its own: picking a deck (`filters.deck`, in the address) shows that
  deck's row alone, filtered in the browser. The color filters are in the address too and
  filtered in the browser, exact combinations (`colorOptions.hasColors`): `mine=`
  (`filters.deckColors`, both pages) and `colors=` (`filters.colors`, the opponent's, All
  Games; the picker replaced the "Showing games vs" line a Matchups link used to show),
  and `FilterBar`'s Clear filters takes them off with the rest. All Games' row filter is
  `gamesReport/viewRows.rowsInView`, which the Games Report shares. A format pill (`filters.quick`, `q=`)
  is sent as the raw formats of its family (`quickFilters.quickFilterFormats` over the
  payload's `filter_options.formats`, kept between visits in `AllDecksPage`'s
  `knownFormats`).
  `GET /api/decks` (`dashboard.deck_list`, cached, in `_WARM_PATHS`) is the page's list:
  every deck with games in view, the Overview's rows plus `matches`. `formats=` once per
  raw format keeps only those formats' games (`deck_list(formats=)`, at most
  `_DECK_LIST_FORMATS_MAX`); one blank `formats=` is a pill no recorded format belongs
  to (no deck); without the parameter the payload is what it was.
- `src/mtga_tracker/name_scrub.py`: the name rule in Python (`scrub(text, *,
  opponent_names, player_names)`, `find_names(text, names)`, `NameLeft`), the same rule as
  `ui/src/share/names.ts`: NFC, apostrophe forms, whitespace runs, case with Turkish İ/ı,
  whole words plus a possessive in spaced scripts, anywhere in unspaced ones; text in
  `[...]` (a card name), links and domains, the product name and `@tappstracker` are never
  touched (names.ts protects brackets too). The opponent's name becomes "Opponent" (its
  possessive kept), the player's "you" / "your" (capital at a sentence start); a name under
  two characters is ignored (names.ts does not ignore it). `find_names(text, names)` gives
  the names still in a text under the same rule, outside the same protected ranges, so a
  name that is a word of the product name is left only where it stands inside "Tapps
  Tracker" (elsewhere it is matched, as the fixture's "Tapps won" case shows). Callers that
  fail closed (the AI prompts' `_check_names`) raise `NameLeft`. Both sides read
  `tests/fixtures/name_rule_cases.json` (`expected` writes `{opponent}`, `{you}`, `{your}`,
  each side in its own words); `ui/vite.config.ts` lets the vitest suite read that folder
  (`server.fs.allow`). Change the rule in both, with a shared case. Reference:
  `docs/AI_COACH.md` (Names).
- `src/mtga_tracker/ai_settings.py`: Settings → AI, settings.json section `"ai"`
  (`DEFAULTS`: `enabled`, `game_review`, `match_review`, `sideboard_plan`, `losses_review` on;
  `local_context_tokens` 4096 of `CONTEXT_CHOICES`, `local_timeout_seconds` 600 of
  `TIMEOUT_CHOICES`). `load` fills defaults and reads a bad value as its default; `save`
  takes any subset and raises ValueError on an unknown key or bad value (`POST
  /api/settings/ai`, local-origin JSON only, 400 otherwise). `master_enabled` and
  `feature_enabled(kind)` (`"game"`/`"match"`/`"sideboard"`/`"losses"`: the master and its own
  key). The provider, keys, models and Deck AI's own switch stay in `"deck_ai"`: nothing
  migrates, and a missing section means AI on. Restore defaults' "AI" step
  (`restore_defaults`) preserves `enabled` and `monthly_limit_cents` (integer
  0–99,999,999 across hosted keys, null by default for no limit, zero pauses hosted use).
  `AiSpendingLimit.tsx` offers $10 on opt-in. Save sends whole cents, Remove sends null.
  `GET /api/settings` carries `ai`, the section plus `provider_ready` / `provider_missing`
  (`deck_llm.diagnose()`), this month's `usage_month` (`ai_usage.month_summary` without
  rows) and `prices` (`ai_prices.status()`, each entry with `typical_usd` /
  `typical_at_most_usd` for a typical game review, `TYPICAL_GAME_REVIEW`).
  `deck_name_usd` is the separate per-game Deck AI estimate (`ai_prices.deck_name_cost`,
  600 input and 12 output plus 600 if reasoning, replaced by the model's median input
  and billed output after five successful reported deck names, `deck_name_calibrated`).
  The provider form previews the selected model when a hosted key is entered. The
  Deck AI switch card shows the saved model's rate. Both show one and 100 games.
  Saving a key preserves the Deck AI switch (off by default). Price refreshes pass
  the dashboard database to retain both calibrations. When requests overlap, the
  price worker checks any additional models in `_PENDING` after its current lookup. While AI is off `POST
  /api/settings/deck-ai/models` answers 400 (a model list is a request to the provider).
  The page: `components/settings/AiSettings.tsx` (`AiSettingsGroup`: the master card
  "AI in Tapps Tracker" with the month's total and See requests,
  `AiUsageDialog.tsx`, which links to each hosted provider's usage page
  (`ai/providerHelp.ts` `usageLinks`); then the AI provider card, the old Deck AI form moved there as
  `DeckAiForm`, with the model price table (`ModelPriceTable`: the model in use first, then
  the cheapest typical review up, `aiModel.modelsByCost`; beside the feature cards it draws
  as many rows as end the card where the last feature card ends, `useFillRows.ts` over the
  pure `aiModel.fitRows`, whole rows with the leftover pixels spread over them; `PRICE_ROWS`
  6 when the cards stack, a feature card is collapsed past it, or nothing can be measured),
  beside a column of AI feature cards, Deck
  AI first, then Game review, Sideboard plan and Losses review (`ReviewDetails`, one per kind: its
  switch, `review_counts.<kind>` saved answers, this month's requests and cost, and Delete
  through `POST /api/ai-review/remove {kind}`)). For a local provider the form
  shows Local model context and Wait for a local model (saved at once through `POST
  /api/settings/ai`). Beside the Provider list (which marks a hosted provider whose key
  is saved, "· key saved": each provider keeps its own key and model; an `<hr>` separates
  the hosted providers from the local ones) a pill opens `ProviderKeyHelp.tsx` for a hosted
  provider ("How to get a key": a tab a hosted provider, opened on the one picked; the
  steps with links, and that the key has its own bill apart from the provider's chat
  subscription, as three rows: plans with free monthly API credit and how to claim it,
  plans with no API use, the free tier) or the local-model notice ("What to expect"). Every
  tab's panel sits in one grid cell (the others `visibility: hidden` and `inert`), so the
  dialog is as tall as the longest and keeps one size; its links keep their arrow on the
  last word's line. After changing its words, look at every tab for a line that wraps to
  one word. The words and links are `ui/src/ai/providerHelp.ts`
  (`PROVIDER_HELP` by provider key, no prices or amounts, `CHECKED` the month the
  providers' pages were last read: update both when a provider changes its plans; a new
  hosted provider in `deck_llm.PROVIDERS` needs an entry or gets no tab). A review card's
  Delete confirmation is two buttons of one shape (`.settings-ai-confirm-button`). Every
  saved answer's line beside its date names its model (`secondOpinion.answeredBy`). With the master off every card under it is `aria-disabled`, its body
  `inert`, and it says "AI is off. Nothing is sent to any AI provider."; the form asks
  the provider for nothing, not even its model list. `GET
  /api/settings` `ai` also carries `review_counts` (saved answers per kind), and each
  price entry's typical review uses the model's own medians once it has five reported
  game reviews (`ai_usage.calibrations`, `calibrated: true`). `#/settings?section=<id>`
  scrolls to that element once Settings has loaded (the AI Coach's "Set up in Settings
  → AI" links to `settings-ai-group`). Pure helpers in
  `ui/src/ai/aiCost.ts` (`formatCost`: "under 0.1¢", "about 0.4¢", "about 2¢", "about
  $1.25", ", at most …", "Local provider · no hosted fee tracked") and `ui/src/ai/aiModel.ts`
  (`priceOf`, which matches as `ai_prices.price_for` does); requests in
  `ui/src/ai/aiApi.ts`. The Settings page's shared helpers live in
  `ui/src/components/settings/` (`settingsShared.ts`, `StatusBadge.tsx`), and
  `FeatureSwitch` takes `disabled`. Reference for the whole feature (the four parts,
  what is sent, cost, checks, routes, local models): `docs/AI_COACH.md`.
- `src/mtga_tracker/ai_prices.py`: what AI requests cost, from public price lists; no
  price file is bundled or kept by anyone. Sources per model: xAI's own model list when
  Settings loads it (`note_api_prices`, cents per 100 million tokens: 20000 is $2.00 per
  million; wins over the lists), `MODELS_DEV_URL` (providers mapped by
  `MODELS_DEV_PROVIDERS`, `cost.input` / `.output` per million, `cache_read`, the first
  context `tiers` entry as `long_from` / `long_input` / `long_output`), then
  `LITELLM_URL` for a model models.dev fails or lacks (the `openai/`, `anthropic/`,
  `gemini/`, `xai/` key, else the bare id only when its `litellm_provider` is the
  provider's own; per-token prices × 1,000,000, `input_cost_per_token_above_<N>k_tokens`
  as the long tier). Both lists' reasoning flags (`reasoning`, `supports_reasoning`) say a
  model CAN reason; `counts_reasoning` counts it only where the request lets it. Claude follows
  `deck_llm.adaptive_claude`. `review_allowance` adds 3,800 tokens there until a
  measured median already includes thinking.
  Stream-parsed with ijson (only the wanted providers or keys are built; models.dev stops
  once it has them), `MAX_BYTES` 16 MB, a price must be a number from 0 to 1,000 per
  million. `open_list` sends a GET with only a generic User-Agent (`TappsTracker
  (prices)`) and Accept, no query string. The cache `<data dir>/ai_prices/prices.json`
  (gitignored for source runs) keeps only each cloud provider's configured model, the
  last loaded Settings model list (`note_model_list`) and a just-picked model, at most
  `MAX_ENTRIES`, each `{input, output, cached_input, reasoning, long_from, long_input,
  long_output, source, looked_up}`; a failed list keeps the old prices, and a model no
  list had is not asked for again for an hour (`missed`). `price_for` matches the exact id,
  then the id without a trailing date. `refresh_async` (a daemon thread, one at a time,
  only models without a price under 24 h old) runs when Settings is read, on `POST
  /api/settings/ai/prices {provider, model}` (a pick in the form; the page polls it while
  `running`), when a model list loads or a provider is saved; `start_daily` (one thread,
  hourly wake) is started beside the deck-names updater (`tracker_analytics._start_deck_name_work`).
  A lookup nobody asked for (Settings read, AI switched on, the daily check) also needs the
  chosen provider's key (`provider_set_up`); the form's own acts pass `asked=True`.
  `estimate` / `estimate_with` (a price already read: a page pricing many models) /
  `cost_usd` / `rates` (the per-million rates as used, the long tier from `long_from`):
  about = input × in + (expected output, plus
  the reasoning allowance for a reasoning model) × out; "at most" (reasoning models only)
  = input × in + max_tokens × out for OpenAI, Gemini and Claude.
  For Grok leave `at_most_usd` null, since reasoning
  can take billed output past the requested cap (see the live checks in
  `docs/AI_COACH.md`). The long tier starts at `long_from`. A local
  provider is free; `free_tier` for Gemini is a note; no price is `priced=False` with
  the provider's `models_url`. Tests never fetch: `tests/conftest.py` replaces
  `_default_fetch` and `start_daily` and gives each test its own cache folder; fixtures are
  slices of the real lists in `tests/fixtures/ai_prices/`.
- `src/mtga_tracker/ai_store.py` / `ai_usage.py`: the AI tables (migration 45, also in the
  schema baseline; `tables_ready(conn)` checks both) and the usage log. `log_usage(db,
  kind=, provider=, model=, local=, completion=, input_chars=, price=)` writes one
  `ai_usage` row per request (kinds `deck_name`/`game`/`match`/`losses`/`sideboard`) under
  `game_derived.WRITE_LOCK` with `BEGIN IMMEDIATE`, waiting at most
  `WRITE_WAIT_SECONDS`; it never raises (one stderr line, the row dropped) and writes
  nothing without the tables. A reported row stores the provider's counts; otherwise
  `reported = 0` and input tokens are characters / 3.8. Cost is NULL for a local model,
  for no price, and for a failed request that counted nothing. `created_at` is local time
  without a zone, so `month_summary(db, "YYYY-MM")` is the calendar month (`requests`,
  `by_kind`, `cost_by_kind`, `cost_usd`, `unpriced`, `local`, `estimated`, the newest 200
  `rows`; `ready: false` without the tables), served read-only at `GET
  /api/ai-usage?month=`. `calibration(db, provider, model, kind)`: characters per token,
  median visible reply and median reasoning from reported rows, None under 5;
  `calibrations(db, kind)` is the same for every model at once, plus `median_input`
  and, for Deck AI, `median_billed_output` including reasoning.
- `src/mtga_tracker/ai_reviews.py`: saved AI Coach answers (`ai_reviews`).
  `save_review`, `remove` (one id, a kind, or all; the usage log keeps its rows) and
  `merge_reviews` (a backup merge adds answers it lacks by `(kind, game_id, own_deck,
  opponent, created_at, model)`, usage_id NULL; called from `backup.merge_snapshot_into`)
  write under `WRITE_LOCK` with `BEGIN IMMEDIATE`, raising `NotReady` (409) without the
  tables and `DatabaseBusy` (503). `list_reviews(db, kind=, game_id=, own_deck=,
  opponent=)` (`opponent` is `COLLATE NOCASE`; newest first, each
  with `reply` (the checked JSON), `text`, `scope` and `usage` from its `ai_usage` row,
  `provider_label` short: "OpenAI"), `latest_for_games(conn, ids)` (the deck report,
  `_in_chunks`), `latest_losses(conn, deck)` (the deck's newest losses review against
  every opponent, `opponent IS NULL`; the deck report) and `counts` read only when the
  tables exist.
- Coach prompt v4 adds optional `highlight` on checked moments. Keep at
  most one titled good play and one mistake highlighted across the whole
  review. Ignore ambiguous picks. Never infer rankings for older answers.
  `DecisionHighlights.tsx` opens the exact article through `useDecisionFocus`.
  `combinedPlan.ts` compares complete play and draw swaps by card and count
  per direction. Share that rule across match answers, guide, saved notes
  and match PDF. Preserve different reasons and independent save checks.
  In Why these swaps, use the shared Play and Draw badges for side-specific
  advice in both the summary and the individual card explanations.
  The overlay keeps shared swaps together in Show all and prioritizes
  other advice in Key points when available.
  Coach numbers detailed events within each game after cuts and merging.
  Keep `_log_text` and `ai_replies._decision` aligned. A prior citation must
  precede the action even within a turn. Map recorded opening choices to
  turn 1. Derive log gaps from the original timeline via `ai_evidence.log_gap`
  before shortening. Keep the event map private to the request.
  The Coach uses `ai_evidence.py` to merge observed moves, copy origins and combat facts
  in row order. Never backfill an identity with a later reveal. Keep marked turns detailed.
  `ai_comparison.py` reads scoped win and loss denominators and matches registered main
  lists, carrying game 1 through a Bo3. Keep wins aggregate only and reject patterns with
  fewer than two eligible letters. Scope selectors affect new requests. Saved answers
  keep their own scope. The dashboard sends explicit note opt-ins (off initially) and
  passes the estimate's `estimate_id` to preview and start. Changed inputs return 409.
  A direct suggestion save checks list digest, copies and balance in the write transaction.
  Validate play and draw variants separately. The selected swaps drive the overlay and
  the note summarizes valid alternatives. See `docs/AI_COACH.md`.
- `src/mtga_tracker/ai_prompts.py`: what a game review sends. `build_game_prompt(db,
  game_id, question, budget_tokens=, chars_per_token=, max_tokens=)` reads
  `dashboard.game_detail` and `game_deck_cards` into one user message (GAME, YOUR LIST with
  the swaps from the recorded baseline, OPENING with hands, the kept hand,
  bottomed cards and draws by turn, MANA, OPPONENT CARDS SEEN, the LOG by turn with life
  after each turn, CARD TEXT, PLAYER'S NOTE, QUESTION) under `SYSTEM_GAME` (JSON reply:
  verdict, answer, moments with turn/decision/prior/highlight/title/card/what_happened,
  assessment and advice, takeaways, confidence), and cuts it level by level until it fits (`MAX_CUT_LEVEL` 6: resolved
  lines and rules text out of the log, the opponent's draws out and repeats merged, less
  card text, the middle turns one line each (first 4, last 6 and any 5-life swing kept),
  card text only for cast cards, no draws by turn); over budget at 6, `fits` is False.
  A game where either seat has a commander (`_commander_names`, `game_detail`'s
  `card_name`) adds to GAME a "Commanders: you ..., opponent ... (or not seen)." line and
  `BRAWL_NOTE`, keeps both commanders' card text at every level, and from level 3 writes
  YOUR LIST's main deck lands as a count ("...; and 38 lands", lands by the stored type
  Land or the card text's `land`, only when that is shorter; the cut text adds "your lands
  as a count"). A game without commanders is byte for byte as before.
  `mana_curve_line(cards, label=)` writes one line of a main deck's curve (nonland copies by
  mana value, 7 and up as "7+", the average, lands of all cards, unknown costs counted at
  the end; None without a known cost; costs from the card table only, never a lookup). YOUR
  LIST ends with it at every cut level, the Brawl commander counted; the sideboard prompt's
  YOUR MAIN DECK ends with it too, and the losses prompt carries the curve of the deck's
  newest registered list under its DECK line (`ai_losses.newest_list_curve`, over
  `coach_report._deck_list`, a fixed number of statements).
  The hosted and local budgets are shared with the other reviews below.
  Names: actors are the tracker's "You"/"Opponent", card names come from the card
  table and lists; the free-text parts (note, tags, question, both deck names) lose links
  and brackets, go through `name_scrub.scrub` with the game's two display names, then
  `find_names`, and a name left raises `NameLeft` (nothing is sent). A stored name that is
  the tracker's placeholder ("Opponent", "You": Arena never gave one) is not a name
  (`_real_names`), or every note saying "my opponent" would be refused. Known limits
  (stated in the guide): a name that is a word of the product name is left where it stands
  inside "Tapps Tracker"; a person named in a note who is not one of the game's players is
  not known; the printed log and the game's ending are the tracker's own text and are not
  scrubbed. The question is capped at 600 (whitespace collapsed; stored as typed, sent
  scrubbed). A question that is the game's saved note (`question_is_note`: whitespace
  collapsed, case ignored; legacy callers may reuse the note) leaves the note out
  of PLAYER'S NOTE (its tags stay; no tags, no block), so the words go once; the names
  check still reads the note, and every other prompt is byte for byte as before (the
  snapshots hold it).
  Card text is `CardDatabase.rules_text_by_name(names)` (`CardText`: cost, power,
  toughness, texts, land): Arena's local card DB only, read-only, a " (Type)" suffix and a
  back face allowed, `{oT}`/`{o2oW}` written as `{T}`/`{2}{W}`, CARDNAME replaced; it never
  takes the 17lands, Scryfall or MTGJSON paths. Tests stub the card DB
  (`tests/conftest.py`) and load the anonymized replay fixtures into a database with
  made-up names (`tests/ai_game_fixtures.py`); `tests/fixtures/ai_prompts/` holds one
  snapshot per cut level (rewrite with `UPDATE_AI_PROMPT_SNAPSHOTS=1`).
  `SYSTEM_SIDEBOARD` (JSON reply: summary, in / out lines of card, count, why,
  on_play_vs_draw, at most 3 watch_for `{card, why}`, confidence) and
  `build_sideboard_prompt(db, deck, group_or_names, ...)` (a string is a group, a list exact
  names), built in `ai_sideboard.py`; `preview_text` heads it "the matchup".
  `SYSTEM_LOSSES` (JSON reply: summary, patterns of title, games (letters), explanation,
  kind play / deck / matchup / luck, advice; luck_note, next_steps, confidence; at most 4
  patterns asked) and `build_losses_prompt(db, deck, opponent, n, ...)` (`opponent` None
  for every opponent, a string for a group, a list for exact names), built in
  `ai_losses.py`; `preview_text` heads it "the losses". `budget_for(kind, local=,
  context_tokens=, ...)` gives hosted reviews `HOSTED_COACH_TOKENS`
  (16,000) each for input and output, including Claude. Full hosted match
  logs bypass the input budget only (`budget_tokens: null`). Settings prices the same
  reply cap. `ai_review_api._prompt` reserves each hosted system message through
  `hosted_user_budget` before building the user message. Local uses the context
  less `LOCAL_REPLY_RESERVE` (1,000) and
  `LOCAL_SYSTEM_RESERVE` (400), replies 1,000 / 800 / 1,000. A builder's `fits` compares
  the user message's tokens at the model's characters per token with that budget.
- `src/mtga_tracker/ai_losses.py`: what a losses review sends. `scoped_games` picks the
  deck's games (`_games_filter` on the deck, no page filter by default) and, against one opponent
  deck, only constructed games against it through `_matchup_scopes` (a group with no
  name among them raises LookupError); the record and the losses newest first. Under
  `MIN_LOSSES` (3) `TooFewLosses` (a ValueError, "needs 3 losses"; 422
  `too_few_losses`). The newest `n` (`LOSS_COUNTS` 5 / 10 / 20, default 10) are read in a
  fixed number of statements, never per game: the deck report's `_loss_rows` (so each
  loss reads exactly as its `loss_games` row), `game_card_summary` for both seats and the
  printed `game_events` casts and life rows, all through `_in_chunks`. Each loss is a
  block lettered A (newest) on (`letter`): date, format, opponent deck and colours, play
  or draw, mulligans, the end and final life, lands seen against expected with the flags,
  life every few turns, the player's spells by the turn first cast (the log's `cast`
  rows; an older game without them lists its played cards without turns), the opponent's
  nonland cards by plays ("Card #N" and lands left out), the note and tags. A loss with
  commanders is headed "vs <their commander(s)> (commander) [colours]; deck <name>" and
  adds "Your commander: ...", and the message carries `BRAWL_NOTE` once under its head
  when any loss sent has one; other losses read as before. Free text (the
  deck's name, the opponent deck asked for, each loss's opponent deck name and ending,
  notes, tags) goes through `_free_text` with every real display name of the losses sent,
  then `_check_names`. Cut levels to `MAX_CUT_LEVEL` 3 (`LIFE_POINTS`, `SPELLS`,
  `OPPONENT_CARDS`, `NOTE_CHARS` per level); over budget at 3 `fits` is False. `scope`
  carries `opponent` (`opponent_key`: the group, the name, several joined " / ", None for
  every opponent), `asked`, `n`, `game_ids` (the letters' order), `losses_sent`,
  `losses_total`, `games`, `wins`. Its statement test counts statements on every
  connection: the same number for 5 and 20 losses.
- `src/mtga_tracker/ai_sideboard.py`: what an AI sideboard plan sends. `sideboard_facts`
  reads `matchup_sideboard.matchup_sideboard` with no page filter (the deck's newest
  registered list, its Bo3 record before and after boarding, each finished match's swaps
  against game 1), the opponent's `game_card_summary` over every constructed game against
  the opponent deck, any of the player's decks (`_matchup_scopes`, one statement per name
  slice; cards by games seen and plays, "Card #N" dropped), both seats' display names of
  those games, the name's colours (`_matchup_deck_info`) and the saved plan
  (`sideboard_plans.read_plan`). The user message: MATCHUP (format pool, opponent name
  "from the tracker, not certain", the record, "thin evidence" under 3 matches), YOUR MAIN
  DECK / YOUR SIDEBOARD with counts, OPPONENT CARDS SEEN (games, plays), SWAPS YOU MADE
  BEFORE (newest first, each later game's result and play/draw), YOUR SAVED PLAN (when
  one exists; asked to suggest changes), CARD TEXT (nonland main deck, sideboard, their
  cards; no basics or mana-only lands). Free text is the own deck's name, the opponent
  deck's name and the plan's note: scrubbed with every real display name of those games
  (`_real_names`), then `_check_names` (`NameLeft`). Cut levels to `MAX_CUT_LEVEL` 4:
  their lands out and at most 40 of their cards (60 at level 0), cards shown once out and
  swaps of the 5 newest matches, shorter card text, no main-deck text (15 cards); over
  budget at 4 `fits` is False. `NoDecklist` (no list, or no sideboard) answers 422
  `no_decklist`. `scope` carries `plan_group`, `deck_id`, `asked`, `decklist_digest`,
  `match_ids`, `bo3_matches`, `post_games`, `games`, `cards_seen`, `had_plan`, and
  `decklist` / `opponent_cards` for the reply check (`PRIVATE_SCOPE`, never stored).
- `src/mtga_tracker/ai_replies.py`: `parse_reply(raw, kind, total_turns=, known_cards=,
  decklist=, letters=) -> Optional[ParsedReply]` (`status` `structured` / `plain`, `data`,
  `text`, `dropped`) strips `<think>` blocks (an unclosed one, or a lone `</think>` cut), code fences, takes
  the first `{` through its matching `}`; a game reply's moments outside turns 1 to
  `total_turns`, or naming a `card` not in the game (`clean_card_name`, case folded, each
  face), are dropped and listed in `dropped`; an unknown assessment becomes "unclear"; at
  most 6 moments and 3 takeaways. Prose is `plain`. Empty replies, thinking alone
  and malformed JSON objects at the start of a line return None. A
  sideboard reply (`decklist=`, `known_cards=` the opponent's cards) keeps a card in only
  from the sideboard and out only from the main deck (by name, any face, case aside;
  written back as the list spells it), adds up a card's lines and drops one over the
  list's copies, drops a card on both sides and a watch-for card they were never seen
  with, lists every drop in `dropped`, and keeps `in_total` / `out_total` as given (an
  unbalanced plan is shown, never evened out); unusable JSON is rejected. A losses reply
  (`letters=` the losses sent, A, B, ...) keeps a pattern's game letters only when they
  were sent (upper case, each once; "Game C" reads as C) and lists the others in
  `dropped`; a kind outside play / deck / matchup / luck becomes null; at most 5 patterns
  and 3 next steps. Every text field is cut to `MAX_FIELD_CHARS` (2,000); JSON with
  nothing usable left after the checks is rejected. Nothing retries.
- `src/mtga_tracker/ai_review_api.py`: the AI Coach's routes and its one job, for the
  kinds `game` (`{kind, game_id, question?}`), `sideboard` (`{kind, deck, group |
  opponent_deck}`) and `losses` (`{kind, deck, n?, group? | opponent_deck?}`, `n` 5, 10
  or 20, 10 when left out; neither opponent field for every opponent). `GET
  /api/ai-review/status` (always answers: switches, provider, `context_tokens`,
  `timeout_seconds`, the running `job` with its `game_id` or `deck` / `opponent`), `GET
  /api/ai-review?kind=game&game_id=` (`{ready,
  reviews, images}`: local cards.scryfall.io urls from `card_art.card_images` for each
  moment's card and the hands, no request) and `?kind=sideboard&deck=&group=` (the
  suggestions for that deck and plan group, each `stale` when the deck's newest list
  digest is not the one in its `scope`; images of the cards they name) and
  `?kind=losses&deck=[&group= | &opponent_deck=]` (`losses_list`: the reviews for that deck
  and opponent key, every opponent's only without one; `loss_count` and `record` over the
  games in scope; `loss_games`, the deck report's rows of the losses the newest reviews
  read, by game id); the lists live in `ai_review_lists.py`. `GET /api/ai-review/job?id=`,
  `POST
  .../estimate` (size, cut and `cost` from cached prices and `ai_usage.calibration`; no
  network; a sideboard estimate adds `evidence` (`bo3_matches`, `post_games`, `games`,
  `cards_seen`) and `plan_group`; a losses estimate `losses` (`n`, `losses_sent`,
  `losses_total`, `games`, `wins`) and `opponent`), `.../preview` (`{text}`, exactly what
  is sent), `.../start` (202; 409 `busy` / `no_provider` / `NOT_READY`, 422 `too_long` /
  `name_left` / `no_decklist` / `too_few_losses`), `.../cancel`, `.../remove`.
  Every route but status answers 403 while the master or the kind's switch is off (cancel,
  and remove by id or all, check the master only; `job` checks the job's kind); POSTs
  are local-origin JSON of at most 64 KB (`dashboard.py`: 403 for another origin or
  content type, 400 for a bad body), and only remove and a saved
  answer clear the response cache (the deck report reads answers). Refusals are
  `Refused` subclasses with `status` and `code` (`Disabled` 403 `disabled`, `Busy` 409
  `busy`, `NoProvider` 409 `no_provider`, `NotReady` 409 `NOT_READY`, `TooLong` 422
  `too_long`, `NameRefused` 422 `name_left`, `NoDecklist` 422 `no_decklist`, `TooFew` 422
  `too_few_losses`, `Refused` itself 400 `bad_request`), answered as `{error, error_code,
  hint?}`; `ai_reviews.NotReady` / `DatabaseBusy` answer 409 / 503. `start_job` checks the
  tables, builds the prompt on the request's thread (a local read, so a refusal answers at
  once), then checks the provider, the fit and a running job, and one daemon thread sends it:
  `deck_llm.complete(purpose=<kind>)` streamed with a `CancelToken`, `CLOUD_TIMEOUT` (120 s)
  for a cloud provider, `ai.local_timeout_seconds` for a local one. Job steps `sending`,
  `reading`, `writing` (with `chars_received`), `saving`, `done`; states `running`, `done`,
  `error`, `cancelled`. `ai_usage.log_usage` when a request
  went out (after a cancel only if the provider counted tokens); `parse_reply`;
  `ai_reviews.save_review` (a sideboard plan under `own_deck`, `own_deck_id` and the
  plan group as `opponent`, the key the player's plans use; never a plan itself; a losses
  review under `own_deck` and the opponent key, NULL for every opponent). Errors
  are worded for the page (`user_error`: "OpenAI did not
  accept the API key (401)", "No answer from LM Studio at localhost:1234 after 10
  minutes"). One job at a time; a finished job is kept 15 minutes. `job_running()` adds
  `second-opinion` to `updater_gate.busy_reasons("auto")` only.
- `src/mtga_tracker/ai_review_lists.py`: the saved answers as the pages read them (`GET
  /api/ai-review`), read-only, no request made. `game_list(db, game_id)` (400 without an
  id): `{ready, reviews, images}`. `sideboard_list(db, deck, group)` (400 without both, or
  a name over `MAX_NAME` 200): `{ready, reviews, decklist_digest, images}`, each review
  `stale` when its `scope.decklist_digest` and the deck's newest list digest
  (`matchup_sideboard._newest_decklist`) are both known and differ. `losses_list(db, deck,
  group, names)`: the reviews saved under `ai_losses.opponent_key` (every opponent's only
  when no opponent is asked), `loss_count` and `record` from `ai_losses.scoped_games` (a
  group with no name in scope leaves them 0), and `loss_games`, the deck report's rows
  (`ai_losses.loss_rows`) of the losses the newest reviews read, by game id, so the strip
  shows current data, never the model's. `images` are local cards.scryfall.io urls
  (`card_art.card_images` by Arena id from the `cards` table, at most 80 names from the
  newest 10 reviews: each moment's card and the game's hands, or the cards a plan names).
  `tables_ready(db)` opens read-only; without the tables every list is empty with `ready:
  false`.
- `ui/src/ai/`: Game Detail's AI Coach (`SecondOpinionSection.tsx`; the Review page's
  Game details hosts the same component, see `ui/src/review/`, with `start`,
  `replayInNewTab` and `onAnswerSaved`; on the game page it is the
  first part of the section `game-notes`, titled "AI Coach and Review" while the part is drawn
  (`onAvailable`) and "Notes & Reasons" otherwise; sidebar entry "Coach & Review" uses
  the same id and standard section navigation colors; not
  rendered while `status.features.game` is false). The section is one column at one width
  (`.coach-notes`, every part and state inside its 16 px inset): the AI Coach part
  (`#game-second-opinion`, a blue Sparkles icon and "AI Coach" heading,
  the saved line or the wait on its right), a rule, then **Review**
  (`components/YourTake.tsx`, violet SquarePen icon and heading only while the AI part is drawn):
  `GameReasons`, the note (separate from the Coach question), then one wrapping row of
  `GameBookmarks` (a "Bookmarks (N)" disclosure, `aria-expanded`, closed unless the page was
  opened with `focus=game-notes`; its list takes a row of its own under the fields) and the
  save status. There is no Tags box: tags became reasons (`review_tags.py`), and an Edit
  reasons link at the end of the chips' row opens Settings → Review reasons. The
  note saves on its own (`useGameNote.ts`: on the box's blur with a change, before
  an Ask or What is sent, when a takeaway is added, and on `pagehide` or unmount through a
  keepalive `saveGameAnnotationOnLeave`; one save at a time; never per keystroke; "Saved" or
  the old "Save failed — ..." alert under the note; no Save button; the same
  `POST /api/game/annotation` with the note alone). Pure rules in `coachNote.ts`
  (`appendToNote`: a takeaway on its own line, never twice, never past `NOTE_MAX` 4,000;
  `FULL_ANSWER_STORAGE_KEY` `tapps.aiCoach.fullAnswer`). `CoachQuestion.tsx` holds an optional
  question (600 characters). Both scopes start with Example questions closed.
  Review options summarizes the choices when closed. Inside, show matchup
  history for eligible matches, Notes and reasons (Private by default) and one
  Replay bookmarks selector (Off / Turns only / Turns + notes). Only the last
  sends bookmark text. Examples fill the question for editing. Use the same typography
  for the question and note. The question and selected example use `--ai`, the note
  uses `--review`. Save the note before preview and start. Keep note and reason sharing
  separate from bookmark focus and bookmark text. Re-estimate after changes.
  States: no provider (`ProviderMissing`, one sentence and a link to
  `#/settings?section=settings-ai-group`; "To ask again ..." under a saved answer); ready
  (Example questions, `CostLine` beside the button, "What is sent" opening the exact text,
  `CutNotice` for a cut or too long prompt, an optional question and bookmark focus);
  running (`JobProgress`: steps, the wait, Cancel; `useAiJob` polls every 1.5 s while the
  page is visible and picks up `status.job` on arrival); saved (the verdict card with evidence coverage and decision links, `KeyMoments.QuestionAnswer` under "You wrote" with the hands as cards for an
  opener question, `CoachTakeaways.tsx` with "Add to my note" / "Added" per takeaway, then
  "Show the full answer" / "Hide the full answer" (`aria-expanded`, closed by default,
  remembered in `tapps.aiCoach.fullAnswer`) over Key moments (`KeyMoments.tsx`: `LifeRace`
  SVG with numbered pins, one card per moment with the game's own log lines from
  `momentLogLines`, Show in timeline (the Timeline's `highlightTurn` scrolls to and
  outlines the turn) and Replay turn N (`replayRouteHash(gameId, {row:
  turnHeaderRowId(...), returnHash})`, `replay-wide-only`)) or Written (`WrittenReview`,
  the moments as prose; the answer and takeaways are above), remembered in localStorage
  `tapps.secondOpinion.view`. With no moments skip the fold and show all takeaways.
  Separate closed disclosures hold Review notes (game-specific limits and omitted
  moments through `secondOpinion.reviewNotes`) and Earlier answers, each only when
  present. Ask again with its cost line stays outside the fold); plain (`PlainReview`, turns linked by `linkTurns`);
  error (the job's message and hint, Try again). Pure helpers in
  `secondOpinion.ts`; card pictures in `cardImages.ts` (`useCardImage`: the local url,
  else `useBatchedCardImage` over `ui/src/cardImageBatch.ts`: the cards a page asks for
  within `BATCH_WINDOW_MS` (25 ms), less those remembered, go to Scryfall as one
  `POST /cards/collection` per 75 through `scryfallFetch`, as `{set, collector_number}`
  when a printing is known, else `{name}` (front face), matched back by set and number or
  any face name, case aside; a card not found gets the old single named lookup through
  the replay's `scryfallResolver` (`single: false` callers draw their own fallback
  instead); a failed request leaves its cards unresolved for the page, never retried on
  its own. Found cards are kept in `ui/src/cardImageStore.ts`, localStorage
  `tapps.cardImages.v2` (v1 read once): one entry per card, `n:<front face>` or
  `p:<set/number>` (a printing also fills its name when that has none), every size
  (`normal`, `large`, `art_crop`, derived from one stored address) and `wide` (layout
  split), cards.scryfall.io only, 30 days, 3,000 cards at most, oldest dropped first).
  Deck Manager tiles without `art_url`, the commander art (`commanderArt.useCommanderArt`:
  CommanderPanel, the Overview's Brawl cards, the deck page's commander, the Live
  Scoreboard) batch the same way; the hover preview (`CardLink`) and the card page
  draw a remembered address (the hover takes its orientation from it) and otherwise ask
  as before. The backend's deck visuals (`/cards/arena/<id>`, which the collection
  endpoint cannot be asked by) and the Stream Kit are unchanged. `src/test/setup.ts`
  makes an unstubbed Scryfall request fail as offline. `--ai` (soft blue,
  both themes) is reserved for AI answers; `--life-you` / `--life-opp` draw the life race.
  The Sideboard guide’s **Your plan** uses `components/SavedPlanNote.tsx` and
  `ai/planNote.ts` to summarize notes saved by `suggestedNote`. Show all bullets
  by default, with Show less for the brief view. Collapse play
  and draw into a single pill only when both match the saved cards and counts.
  Preserve earlier personal notes, and keep the original note for editing and
  optional Coach requests. The ledger table aligns with its heading.
  The Sideboard guide's suggestion (`useSideboardSuggestion.ts`: the status per deck and
  group, the saved suggestions, the estimate, the job; `SuggestedPlan.tsx`; pure
  `sideboardSuggestion.ts`): with Sideboard plan on and a list with a sideboard,
  "✦ Suggest a plan" sits beside Start empty (no plan) and "✦ Suggest changes" in the plan
  header. Keep the cost, provider, model and tokens visible in the footer.
  Show Include saved plan note only with a note, unchecked for each new save.
  What is sent includes the card breakdown and privacy reminder with the exact
  preview. Link to Settings → AI without a provider.
  The Suggested plan card (running, failed, plain or the newest suggestion, with
  × to hide it) sits beside the evidence: the guide then lays out plan, record and ledger
  on the left and the card on the right (`.sbg-with-ai`, one column under a 1000 px
  container). The card: confidence from the evidence sent (`confidenceOf`, never the
  model's), the date and actual cost, the summary, In / Out lines with art, count, cost and
  why, "N cards after swaps" (an unbalanced plan says so), the comparison with the last
  boarded game (`suggestionDiff`), Watch for, what the checks left out, then Use as my plan
  (`planFromSuggestion`: one `POST /api/sideboard-plans`, the note "Suggested by AI,
  <date>." first, capped at 2,000), Edit first (the editor with the lines) and Ask again;
  a stale suggestion says the list changed. `JobProgress` takes `subject` and `leaveNote`.
  The losses review (`LossesReviewSection.tsx`, `useLossesReview.ts`, pure
  `lossesReview.ts`; the pure module's name differs from the component's in more than case,
  which macOS would not tell apart): on the deck page after Matchups (`deck-losses-review`,
  titled "AI Coach", with an Against select of All opponents and the groups of the deck's Matchups
  rows with 3 or more losses, `lossOpponents`) and on a matchup page's Overview tab when
  the filters name your deck, after "Your decks against it" / "What they played" and
  before Latest games (`matchup-losses-review`, that group or name, titled "AI Coach on your
  losses to <name>"). Absent while Losses review is off or with fewer than
  3 losses in scope. A Last 5 / 10 / 20 losses select (the saved review's number until
  changed). On the deck page keep the review scope, optional notes, price and Preview data
  with Analyze losses or Analyze again. Show Key findings, linked patterns and What to try
  next first. Expand Games reviewed for the lettered strip and Draws, comparisons and
  review limits for the supporting evidence. On the matchup page keep the following layout.
  Ready (what it reads, the cost line, What is sent, ✦ Ask the AI Coach);
  running (`JobProgress`, "your losses"); saved: the badge with the date and actual cost,
  the selects and Look again in the header, "The 10 newest of 19 losses, as short
  summaries. Point at a pattern to light up its games. Looking again: <cost>", the strip of
  loss cards lettered A on (`lossCards`: opponent deck, colours, play/draw, final life,
  turn and ending, lands seen against expected; each a link to its game page; a Brawl
  loss whose row carries `opponent_commanders` names the commander there instead,
  `chipOpponent`, its deck name only in the tooltip), the short
  version with the confidence, the pattern cards (kind tag, game letters, explanation,
  Try:) whose hover or focus lights their cards and gives the rest muted text (`patternGames`,
  `cardTone`, the first pattern with games lit at first), the luck card with Next steps
  (each number centers on the first line even for a wrapped step)
  and a lands-seen-against-expected chart per letter, and what it cannot see with what the
  checks left out.
- `src/mtga_tracker/match_results.py` + `tracker_match_result.py`: how a match ended.
  Arena ends every match with one `MatchGameRoomStateChangedEvent` (`stateType`
  `MatchGameRoomStateType_MatchCompleted`) carrying `finalMatchResult`; its
  `MatchScope_Match` entry names the winning team and the reason. A conceded game does
  not end a Bo3 (game 2 follows game 1's concession); a conceded or abandoned match
  does, and the event can come during sideboarding with no game on. The tracker
  (`_capture_match_result`, called from `_process_line` for every line) maps the
  winning team to the player through the room's `reservedPlayers`: the local seat
  (`game_state.player_seat_id`, for this match or right after its last game) and the
  room's addressee (`Match to <userId>:`) must agree when both are known; otherwise
  nothing is stored and one diagnostics line says so. It writes `matches.match_result`
  (`win`/`loss`/`draw`), `match_result_reason` (Arena's) and `match_result_source`
  `arena` by `raw_match_id` (else the tracker's id), at once when the row exists, else
  after the game save (`_after_game_saved_match_results`, under `WRITE_LOCK`, never
  costs the game). `settle` works out the result of every Bo3 match without Arena's:
  two game wins (`games`); one side ahead and certainly over, that is a later game of
  another match or a last game `SETTLE_AFTER` (2 h) past, so a tracker restarted
  between game 1 and game 2 settles nothing (`inferred`, the side ahead); level stays
  NULL. It reworks `games`/`inferred` results each run (a merged or repaired game can
  change them) and never touches `arena`. It runs in migration 44, at every store
  connect (after the migrations) and after each saved game. The one rule
  (`match_outcome` / `outcome_sql`): stored result, else two game wins, else not
  finished; readers check `columns_ready` (the dashboard never migrates) and without
  the columns answer as before. Readers: the evidence, the overlay's
  `_overlay_sideboard_plan` (its memo key reads the match's stored result) and
  `dashboard._matchup_bo3_matches` use the rule; `top_opponents`, `opponents_list`, the
  opponent page's match summary, `_match_level_results` (the match record and streaks)
  and the ranked match rows take a stored result first and otherwise answer exactly as
  before (`won_sql`/`lost_sql`/`stored_join`; with no columns the SQL is the old SQL).
  The per-game rows the browser rolls a Bo3 up from (the snapshot's `recent`,
  `all_games`, `_matchup_recent` and the opponent page's `games`) carry the match's
  `match_result` (`dashboard._match_result_column`, only when the columns exist, so an
  older database's payloads are byte-identical); `match_wins`/`match_losses` stay game
  counts. Challenges' per-friend record (`dashboard.challenges`) uses
  `stored_or_ahead` (stored result, else more game wins, as before); the UI's rollups
  (`ui/src/matchRollup.ts`: `groupRecentGames` for Recent Games and All Games,
  `rollUpMatches` under the opponent page's `groupOpponentGames`) use
  `ui/src/matchResult.ts` `matchOutcome`, the same rule
  (change both). A match still being played has no stored result and reads as before.
  When the stored result is not what the game score says (won game 1, then quit at the
  sideboard screen), the Recent Games and All Games flyout reads "Game score: 1–0.
  Match lost: it ended early." (`matchScore`, `components/MatchRecordDetail.tsx`)
  instead of "Match record: 1–0". The Challenges list shows one row a game, so it has no
  rollup to switch; the Challenges page's
  streaks and Bragging rights count games or the per-friend rows.
  Swaps are each later game's main deck against game 1 of the same match by
  `game_number`. One statement per name or participant-id slice, never per game.
  Unlike the deck page's older Sideboarding (Bo3) section, which diffs against the game
  before and takes game 1 by position.
- `src/mtga_tracker/draw_quality.py`: CLI/report helpers for land flood/screw and repeated-card draw audits.
- `src/mtga_tracker/tracker_summary.py`: end-game and session summary rendering.
- `src/mtga_tracker/tracker_rendering.py`: console formatting, actor labels, mana/text cleanup, runtime strings.
- `src/mtga_tracker/tracker_state_lookup.py`: object snapshots, identity/copy-state, card type, zone/seat lookup helpers.
- `src/mtga_tracker/tracker_diagnostics.py`: unhandled annotation and parser diagnostics text logging.
- `src/mtga_tracker/card_database.py`: local Arena card ID to card name/type resolution, plus
  color-identity lookup from Arena's local card DB.
- `src/mtga_tracker/analytics.py`: `AnalyticsStore` — schema, numbered migrations, and startup
  maintenance (card-color backfill, imported-deck-name canonicalization).
- `src/mtga_tracker/analytics_persistence.py`: focused persistence helpers split out of the
  store; put new write helpers here rather than growing `analytics.py`.
- `src/mtga_tracker/colors.py`: WUBRG normalization and community color-combo naming
  (Mono-X, guilds, shards/wedges, 4c names, 5c). The UI mirrors this in `ui/src/colorCombos.ts`.
- `src/mtga_tracker/payload_codec.py` / `payload_dump.py`: zlib codec for the raw payload
  archive and the CLI to print archived payloads as readable JSON.
- `src/mtga_tracker/deck_llm.py`: opt-in AI opponent-deck identification (OpenAI/Claude/Gemini/Grok,
  or a local Ollama / LM Studio server).
  `PROVIDERS` is the one provider list (labels, setting names, default models, model-page
  links); the Settings page, Qt dialog and console lines read it. Grok uses xAI's
  OpenAI-style chat completions through the same code path as OpenAI, and so do the
  `local` providers (`ollama`, `lmstudio`): no key required (an optional one is sent only
  when set, and never read from the environment), a base address setting
  (`DECK_LLM_<X>_URL`; `normalize_local_url` adds `http://` and `/v1`, blank = the
  default), no default model (nothing is sent until one is chosen), `max_tokens` instead
  of `max_completion_tokens`, no `reasoning_effort`, and a 180 s timeout (a model loads on
  its first request). `_parse_reply` strips `<think>` blocks. `diagnose()["missing"]`
  (`"API key"`, `"model"` or None) is what every "not configured" message reads. Picking a
  local provider on the Settings page first shows `LocalModelNotice.tsx` (running,
  accuracy, speed, memory, thinking models); the Qt dialog has the same text
  (`_LOCAL_MODEL_NOTICE`): change both. `list_models` fills
  the Settings model dropdown (`POST /api/settings/deck-ai/models`, free list calls made
  only when the Settings page asks, never by the tracker).
  Config resolution order: `settings.json` ("deck_ai" section) → `config.py` → env. One cheap
  call per completed game, fired from `_start_opponent_archetype_lookup` on a daemon thread —
  it must NEVER block live tracking. Every request goes through `complete(prompt, *,
  purpose, system=None, max_tokens=1024, timeout=None, stream_progress=None,
  cancel=None) -> Completion` (never raises): `purpose` is one of `PURPOSES`;
  `"deck_name"` needs `is_deck_llm_enabled()` (Settings → AI on AND Deck AI's own switch,
  `deck_ai_switch()`, which the Settings card and the Qt dialog show and save, so turning
  AI off and on leaves Deck AI as it was), a review purpose `feature_enabled(kind)`;
  otherwise nothing is sent and `error` is `"deck LLM disabled"` / `"disabled"`. The system
  message goes in each provider's field (OpenAI-style first message, Claude `system`,
  Gemini `systemInstruction`). `Completion` carries the provider's counts (`output_tokens`
  is every billed output token, Gemini's `thoughtsTokenCount` added in;
  `reasoning_tokens` the reasoning part; both requests summed after the token-starvation
  retry), `reported`, `finish_reason`, `requests`, `input_chars`, provider and model.
  `stream_progress` streams the OpenAI-style path (`stream_options.include_usage`).
  `CancelToken.set()` shuts the connection's socket (urllib's opener, so proxies and TLS
  are unchanged; the socket is kept aside because urllib drops `conn.sock` once headers
  arrive) and the call ends `"cancelled"`. Without `cancel` requests still go through
  `urllib.request.urlopen`, and Deck AI's bodies, URLs, headers, timeouts and retry
  (2,048 tokens) are what they were, except for Gemini and Claude (below).
  Hosted reviews never retry a token limit. A local review can retry an empty
  length-limited response once, up to 4,000 tokens, limited by
  `local_reply_room` (context less estimated input) and skips it when that
  gives no more room than the original cap. Grok's reasoning tokens are added
  only when the usage total confirms they are outside completion tokens.
  Every Coach provider drops partial replies at a limit or refusal, and uses
  `ai_replies.incomplete_reason` to reject thinking alone and broken leading
  JSON before logging usage. Preserve counts even on failure.
  `_complete_raw` is `complete(purpose="deck_name").text`, and
  `identify_deck(..., on_usage=)` hands the request's `Completion` to the caller once,
  which `_start_opponent_archetype_lookup` logs (`ai_usage.log_usage`, priced from
  `ai_prices.price_for`) on the same thread after the name is stored (through a
  thread-local record of the last `_complete_raw` call, so tests that replace
  `_complete_raw` keep working). Reasoning-class OpenAI models (gpt-5/o-series) and
  Grok models other than `-non-reasoning` ones get `reasoning_effort: low` (a model
  that refuses it with HTTP 400 gets the request once more without it). Only Deck AI
  retries an empty hosted reply with `finish_reason` length. Gemini follows the same rules
  (`_gemini_complete`): its thinking is billed as output and counts against
  `maxOutputTokens`, so a model that thinks past the cap answers with no text
  (`finishReason` `MAX_TOKENS`, often no `content` at all; `_gemini_text` reads any shape).
  Every Gemini model but the `-lite` ones is asked for `thinkingConfig.thinkingLevel`
  `low` (`_wants_low_effort`; the lite ones already think minimally or not at all, and a
  model that refuses it with HTTP 400 gets the request once more without it). Only Deck AI
  retries an empty `MAX_TOKENS` reply. Its key goes in the
  `x-goog-api-key` header, never the URL, and its timeout is `_CLOUD_TIMEOUT` (30 s).
  Claude 5 and Mythos Preview think by default (`adaptive_claude`). Request low
  effort and allow 16,000 output tokens per Coach request including thinking. Deck AI
  keeps its cap. Never retry a Claude token limit. On `stop_reason=max_tokens`
  keep reported usage, discard partial text and report `output_limit` with a
  billing warning. Check all providers for the same failure when changing one
  (docs/AI_COACH.md, Hosted provider checks). Deck AI alone (`purpose`
  `deck_name`, any provider) asks once more `_UNAVAILABLE_RETRY_SECONDS` (2 s) after an
  HTTP 503, which generated and billed nothing; a review reports the 503 (Try again is
  the player's click) and no other HTTP error is ever repeated.
  The prompt lists the deck colors each card supports (the live scoreboard's
  `_live_card_evidence`). Pure hybrid cards are marked `hybrid` and contribute
  no fixed colors to `fits_seen_colors`. The prompt names no sample archetypes: models copied the old
  examples ("Selesnya Enchantments" for a W/U/R game). It asks for "<color word>
  <type>": `identify_deck(card_names, colors_by_name, types)` lists at most
  `MAX_PROMPT_TYPES` (40) of the format's types (`deck_names.deck_types`, looked up on
  the worker thread by `tracker_analytics._deck_ai_types`; the roles left out of that
  list), then the six `ROLE_TYPES` as the fallback; the color guide writes four colors
  as "4c". A reply in that shape with another type is kept. `fits_seen_colors` drops a
  reply whose color word names a color no seen card had (skipped when a card's
  color is unknown); the label then falls back to the color label.
- `src/mtga_tracker/deck_names.py` / `deck_names_file.py` / `deck_names_games.py`:
  opponent deck names from one published file (guide: `docs/DECK_NAMES.md`).
  `deck_names.py` is pure: the schema-1 file's strict reader (`parse_file`/`parse_bytes`,
  8 MB cap, `DeckFileError` for anything outside its limits), `normalize_card` (lower
  case, front face) and `match(deck_file, pool, seen, colours, started_at, card_info)` →
  `Match(name, source, period)`. Under `MIN_CARDS` (3) nonland cards nothing; then the
  ladder lists of the period holding the game (`list`; a colours-only name, `plain`,
  lends its colours and period to the later steps instead), rules (`rule`), role card
  lists (`role`), makeup cut-offs (`makeup`); Brawl runs only the last two. The
  thresholds are module constants from the design's measurements, and the builder's
  checks run this same `match`, so rerun a build after changing one. A name is a
  colour word and a type: `split_name(name, source=None) -> (colour word or None,
  type)` (colour words: `color_combo_label`'s one to three colours, "Mono X", 4c/5c and
  their spelled forms, Colorless, No-Color; Dune/Glint/Ink/Witch/Yore and their long
  forms only when `source == "list"`), `group_of` (the type, except the six
  `ROLE_TYPES`, which keep their colour word, written canonically), `colour_word`,
  `compose_name(colors, type)` and `deck_types(deck_file, pool)` (the newest period's
  list types by play, then rule types, then the roles, each once). `match` puts the
  match's colour word in front of a name that has none (four colours as "4c"); with no
  colour known the name stays bare. `deck_names_colour_words.add_colour_words` corrects
  names stored before that once, from `launch_work` after the history pass
  (`maintenance_state` `deck_names_colour_words`, by opponent `participants.rowid`,
  batches under `WRITE_LOCK`), reading only the matcher's sources.
  `TYPE_ALIASES` names types that are another type under another name (Lifedrain is
  Lifegain; one line each) and `canonical_name` writes a name's type under its one name
  (whole types only). `parse_file` reads every list and rule name through it (so no file,
  bundled or downloaded, offers the old type), the builder's `ladder_decks` merges such
  lists, and `deck_llm.identify_deck` stores its reply through it.
  `deck_names_aliases.apply_type_aliases` writes over stored matcher and Deck AI names in
  every period, never `user` ones, and moves rename rules on them (`launch_work`, before
  the colour-word pass; `maintenance_state` `deck_names_type_aliases` by opponent
  `participants.rowid`, at a version worked out from the table, so an added alias reads
  every row again).
  `deck_names_file.py` picks the file in use (the valid one with the newer `built` of
  `<data dir>/deck_names/deck_names.json` and the bundled
  `assets/deck_names.json`; `current()`, `version()` for memo keys, `status()`) and runs
  the daily check (`start_updates`, one daemon thread, ETag, a new file parsed before
  it replaces the old; `MTGA_TRACKER_DECK_NAMES_URL` overrides the URL,
  `MTGA_TRACKER_DISABLE_UPDATES=1` keeps the thread off; switch `settings.json`
  `deck_names.update`, off stops the download only). `deck_names_games.py` is the
  database side: one set of evidence rules for stored, live and report naming
  (`evidence`, `evidence_from_names`, `name_from_evidence`: the opponent's nonland
  `game_card_summary` names, lands and "Card #N" dropped, colours from `cards`, in Brawl
  the commanders'), `game_start` (a stored start is local time with no zone: give it
  this machine's zone before comparing it with a period), the write `name_match` /
  `name_game` (inside the caller's transaction, never commits), the history pass
  (`start_history` → `launch_work` → `fill_history`) and the re-match on a new file
  (`rematch_current`: matches of each pool's open period that no list named; a download
  starts it through `start_rematch`, and at launch `launch_work` runs it after the
  history pass when the file's `built` is newer than `maintenance_state`
  `deck_names_rematch`, the file the last completed re-match used), both stopped by
  `stop_work` from the run loop's `finally` and `stop()`; each match of a batch is named
  in a savepoint (`_name_one`), so one that raises is reported once, its untried rows
  marked `none`, and the batch goes on; and `shown_name` /
  `shown_name_sql` / `shown_source_sql`, the one rule every reader shows: a `user`
  name (`USER_SOURCE`, the player's, ranked above every matcher source in
  `_SOURCE_RANK`, so no pass replaces it, and `rematch_current` skips its match), then
  `list`/`rule` name, then the AI name (`deck_archetype`), then `role`/`makeup`, then
  the colour label; a rename rule (`renames(conn)`, keys `fold`ed: ASCII letters only,
  as SQLite's NOCASE) on any but a `user` name shows the rule's name with source
  `renamed` (`automatic_name` / `automatic_name_sql` is the name before the rule).
  Pass `has_renames` from `name_sql_flags(conn)`: with no rule the SQL never reads the
  rules table, and with one it costs an indexed lookup a row. The tracker
  wires it in `tracker_analytics._start_deck_name_work` (after "Now ready to track",
  beside the `game_derived` backfill) and at game end after `game_derived.store`.
  Game Detail's payload carries `deck_label` / `deck_label_source`
  (`user`/`renamed`/`list`/`rule`/`ai`/`role`/`makeup`/`colors`), `deck_label_renamed_from`,
  `deck_label_type` (the editor's starting type) and `deck_name_editable` (a
  constructed game in a database with the columns). Game Detail's opponent pips,
  tooltip and editor follow the colors in a manual name or rename rule. A generic
  4c name keeps the observed colors. Keep card-based color statistics unchanged.
  Replays use `shown_name` with the
  rules (`load_replay_rows` adds `deck_name_renames` only when there are rules), and
  `/api/live` `now.deck_match` and `/api/overlay` `opponent.deck` name the live game from
  its current cards (`live_api._live_match`, a failure memoised as no name).
  In Games 2 and 3, `live_api._opponent_identity` uses
  `opponent_history.previous_deck` for the same Bo3 match's prior shown name
  and colors. Send a carried name as `now.opponent_deck` and overlay source
  `match`. Keep manual corrections and let fresh matches refine automatic names.
  Without a saved name, prior public plays can restore a live guess.
  Keep counts, zones and card lists per game. Both memo keys include the file's
  `built`. Live names follow rename rules but keep the file's
  source (the pages order names by it), read from `deck_name_edits.cached_renames`
  (no query per poll; a rule made through this dashboard shows at once, one from
  another process within `RENAMES_MEMO_SECONDS`, 60), and both memo keys carry
  `renames_generation()`. The overlay's `opponent.record` is null beside a
  `list`/`rule`/`role`/`makeup` name (the overlay's `opponentRecord` drops one too), as
  the Stream Kit and Live Scoreboard show none.
- `src/mtga_tracker/deck_name_edits.py`: opponent deck names the player sets. Change
  (one match): `set_game_name` / `reset_game_name` (`POST /api/game/deck-name`
  `{game_id, colors, type}` or `{game_id, reset: true}`), the name on every opponent
  row of the match with source `user`; reset clears it and runs `name_match` at once
  (no file: left NULL for the history pass). Rename (everywhere): `create_rename` /
  `remove_rename` (`POST /api/deck-renames` `{from, colors, type}`, `POST
  /api/deck-renames/remove` `{from}`), standing rules in `deck_name_renames`, applied
  when shown, never a rewrite. `_add_rule` keeps one lookup and no chains (B→C
  repoints A→B; A→B with B→C stores A→C; A→B removes B→A; a rule onto itself is
  refused or dropped), and a new name takes an existing spelling that differs only in
  case (`_spelling`). `GET /api/deck-renames[?name=]` (`list_body`: `{renames: [{from,
  to, games}], used_types, ready}`, plus `games` for `name`; `ready: false` without the
  table). `clean_colors` (WUBRG letters, "" colourless) and `clean_type` (trimmed,
  spaces collapsed, 1 to `MAX_TYPE_LENGTH` 30 printable characters) answer 400. Every
  write answers 409 (`NOT_READY`) on a database without the columns or table, holds
  `game_derived.WRITE_LOCK` with `BEGIN IMMEDIATE` (503 when busy), and the handler
  takes only local-origin JSON (403 otherwise) and clears the response cache. A
  backup merge calls `merge_rules` (the local rule wins). `GET /api/deck-types?format=`
  (`dashboard.py`, no database) gives the editor `deck_types` for the format's pool:
  `[]` for none, the six roles without a file. Unnamed opponent decks adds
  `by_color=1` for the newest ladder types by exact color combination in play
  order, preferring the archetype's named colors over splashes. Fall back to
  types seen for those colors in the page's Matchups. Keep Non-Meta, the
  full list and free typing available. In DeckNameEditor, Show all sorts
  format and custom types together A–Z. Keep the shortlist ranked.
  Leave the type blank until the player picks or types one. Save only
  on explicit submission.
- `src/mtga_tracker/own_deck_names.py`: the player's own deck names follow Arena's deck id
  (a deck renamed in Arena; see MTGA Log Gotchas on renamed decks), at game save and once
  over the history.
- `scripts/build_deck_names.py` + `scripts/deck_names_builder.py`: the maintainer's daily
  builder of `deck_names.json` (untapped.gg ladder lists through the Deck Finder's
  `UntappedScraper`, paced a second apart; MTGOFormatData's zip; `deck_rules/`). Never
  run by a tracker or CI, never packaged. Only `fetch_ladder`, `download_formatdata`,
  `publish_git`, `update_clone` and `build_deck_names.read_previous` (a URL `--previous`;
  the default is the published file, the publish clone's copy after a pull under
  `--publish`, else a download) touch the network; the rest is pure and tested with made-up payloads.
  It checks before writing: per pool a new period that fails the 85% known-answer test,
  is empty, is not computed yet, or is a new period id with under half the previous
  names is held back (previous periods kept); Brawl lists that fail the source checks are
  left out (Brawl takes the provisional cut-offs). It refuses the whole build (writes and
  uploads nothing, exit 1) when no non-Brawl pool has a new period with decks, a pool's
  same period loses over half its names, over 5% of lists fail to decode or of card
  entries have no name, (no previous periods) unnamed lists hold over half the play, or
  the tracker's reader (`parse_bytes`, 8 MB cap) refuses the text. `--bundle` writes the app's copy
  (the release workflow instead bundles the published file:
  `scripts/fetch_deck_names_bundle.py`, a warning and the committed copy on any failure), `--publish` commits the file
  and `SOURCES.txt` to a clone of the public `pattont/MTGA-Tapps-DeckNames` repository
  (`--repo`, default `~/.config/tapps-tracker/MTGA-Tapps-DeckNames`, pushed with a
  deploy key) and pushes; GitHub serves it, so nothing can bill for downloads.
  `scripts/deck_names_job.py` is what launchd runs (daily at 06:00, in the background at low
  priority, `PYTHONUNBUFFERED` for the log; a run exits in minutes): the builder with
  `--publish`, three tries 15 min / 1 h apart (`--tries`; exit 2, a setup problem, is not
  retried; the next day is the next retry), skipped once today (local date) has published
  (`deck-names-job.json`; `--force`), Pushover alerts from `~/.config/tapps-tracker/pushover.env`
  by kind (`success`, `notes`, `recovered`, `failure`, `setup`, `crash`; `PUSHOVER_ALERTS` picks,
  all by default) (`--test-alert`); stdlib only. `scripts/setup_deck_names_studio.sh` sets
  the Studio up (venv, deploy key, clone, Pushover, first publish through the job with
  `--tries 1`, launchd job installed without a run), skipping what is done. `scripts/deck_names_report.py` names a database's matches read-only
  and prints the shares; `deck_rules/` holds our own rules and `aliases.json`.
- `replay_fidelity.py` records public battlefield face and type changes,
  ability changes and observed mana payments. Keep temporary stats and
  mana options on the individual object. `replay_cast_recovery.py` links a
  local exile request across an Arena summary to a confirmed matching
  resolution. Preserve the original card root and mark the stack move
  inferred. No invented taps. Unknown battlefield-to-hand categories use
  the return handler. Only a public or locally visible reciprocal reveal
  can supply a new face from a proxy. Match it once within that message.
- `src/mtga_tracker/replay_capture.py` / `replay_capture_events.py`: live replay capture.
  Tracker mixins attach a `ReplayFact` to the lines they already print and write silent
  (`visible = 0`) `game_events` rows for facts the console never prints (taps, counters,
  tokens, blocks, attachments, hidden-card moves, phases). Rows from one message go in one
  transaction; silent rows store `game_id` only. `games.replay_version >= 1` marks a recorded
  game. Version 4 uses `GameplayEvent` with explicit actor and optional
  `ReplayFact`. Keep established console wording for unchanged actions
  (`tests/fixtures/replay_capture_baseline.json` guards this). Confirmed
  assignments print one row per pair. Replay keeps a list of attackers per
  blocker. A missing resolution is unknown, with `uncertain` on the close.
  The printed batch, console lines and live snapshot share the message commit. Every hook called from a
  mixin is wrapped in `@replay_safe()` (a failure logs one diagnostics line and drops the
  fact), and a failed batch never loses its printed rows.
- `src/mtga_tracker/replay_stream.py` / `replay_builder.py` / `replay_reconstruct.py`
  (row handlers; `_grammar.py` regexes and stack pairing, `_board.py` objects/zones/setup) /
  `replay_dump.py`: the replay stream served by `GET /api/replay?id=` — built from
  structured rows for recorded games, reconstructed from the text timeline for older ones
  (`fidelity: reconstructed`, with a `limitations` list). `docs/REPLAY_FORMAT.md` is the
  binding contract for rows, stream and UI module APIs; change it first. Fixtures in
  `tests/fixtures/replay/` are exported read-only and anonymized by
  `scripts/export_replay_fixture.py`. `python -m mtga_tracker.replay_dump <game_id>` prints a
  stream. `ui/src/replay/effects.ts` keeps the current action's effect window
  (damage, life, removal, counters, P/T, discards, mills, each with its source)
  until the next action, or any event in a new step or phase (`applyEvent`);
  removed permanents stay dimmed in their slot meanwhile (not a card
  sacrificed for its own ability, such as a fetch land: it leaves at once),
  and moves carry `by` (Arena's affector root) for recorded games.
  From `replay_version` 3, the capture reads battlefield creature abilities from
  the current gameObject (`uniqueAbilities[].grpId` or legacy `abilities[]`).
  The entry move payload carries `ability_ids` when observed in that message.
  Subsequent changes are silent `abilities` rows. The builder maps the ids via
  `REPLAY_KEYWORD_ABILITY_IDS` and Ward variants from the local DB. Per-object
  `abilities` replaces the full displayed set until exit, even when empty.
  Without a snapshot use printed keywords (tokens by grpId), counters and
  estimated grants from face-up battlefield attachments. Arena's local
  `Abilities.ReferencedAbilityIds` and the full English text of a static
  effect must agree (`CardDatabase._attachment_keywords`). The stream card's
  `attachment_keywords` apply only to the wearer. Layout passes them through
  `UnderCard.grants` while attached, never for cards held in exile. The hover
  marks them estimated. Never add an attachment bonus to recorded P/T.
  Keep the ability icons (`scene/abilities.ts`, bundled Mana glyphs), hover,
  video export, token stacking and flying height (`FLYING_LIFT`) in sync.
  Battlefield `move` and face-up `identity` events carry the object's current
  power and toughness when both are recorded. They already include counters.
  Keep them separate from printed stats and clear them on exit. Attackers
  stay in their row with combat arrows and a glow. `projectLabel` places
  colored icons at the visible lower left, raising them clear of the centered
  stats on narrow cards in both the replay and video export.
  Summoning sickness is Arena's `hasSummoningSickness` object flag (creatures
  only; already off for printed or granted haste), captured as silent
  `sick`/`unsick` rows from `replay_version` 2; older games are estimated by
  `replay_sickness.py` and say so in `limitations`. A sick battlefield card
  gets a thin purple edge, a `Zzz` badge centered just above its top edge (clear of the
  name) and a hover note. Tokens never take the
  `set|collector` image cache (Arena's token number names another card in the
  set); they carry `token_print` (`t<set>/<number>`, Scryfall's token set).
  A card the cache misses carries `print` (`<set>/<number>`), tried before the
  Arena id (Scryfall maps a new set's Arena ids late). Replay image lookups use
  `scryfallFetch` (named/search held to 2/s), and an unanswered lookup is
  retried after a minute instead of leaving the generated face for good.
  A hand reveal (Thoughtseize) arrives as Arena proxies with new ids; capture stores the
  proxy's zone in `zone_from` and the builder gives each to a card in that hand
  (`_hand_card_for`), so it shows face up with Hindsight off.
  With summarized messages, only an explicit departure of an unseen object from
  an empty hand permits an anonymous inferred arrival in replay. Never infer
  a draw or change library counts. Parser Validation retains independent
  action checks when the replay validator reports a structural error.
  The builder moves a `token_create` row ahead of earlier rows of its turn that
  name the token (Mobilize attackers print before their creation).
  Identical tokens and lands stack in one battlefield slot (`layout.stackKey`),
  and identical abilities next to each other on the stack show as one preview
  card (`stackView.groupStack`/`foldResolved`); counters the tracker records as
  `counter_<n>` are named from Arena's `Enums` CounterType at build time.
  An exile's host (`with`) comes from Arena's affector; Arena usually deletes
  the exiling ability in the same message, so capture falls back to
  `ability_instance_sources`, and the builder (`_tuck_orphan_exiles`) repairs
  older rows from the card facts' `exiles_until_leaves` (abilities whose text
  exiles "until ... leaves the battlefield").
  More than two cards exiled by a noncreature artifact or enchantment show as
  a pile with an `N under` corner badge (`layout.pilesTucked`); hover lists them.
  A move onto the battlefield printed after rows the card itself is the source
  of at the same moment (its enters trigger) is moved ahead of them
  (`_hoist_battlefield_entries`), and a silent move repeating the card's
  previous move exactly is dropped (`_drop_repeated_moves`).
  A card cast inside a message Arena only summarized reappears under a new id
  no row moved; when one same-card copy sits in that seat's exile, the builder
  renames it back and moves it out of exile, not marked inferred (`_reconnect_lost_arrivals`,
  `LOST_ARRIVAL_LIMITATION`). Exiled cards whose own text lets them be cast
  from exile (card keywords `cast_from_exile`, `cast_while_exiled`, from
  `card_database.CAST_FROM_EXILE_TEXT`) sit beside the hand like plotted cards.
  Keep inferred moves in the replay state. Mark the move once in Actions
  and the optional video log. Keep inference markers off the cards.
  Labels are DOM over the canvas, so a label of a card behind a hand card is
  hidden by its screen outline and depth (`projection.handOccluders`/`isCovered`),
  live and in the video export.
  A token entry whose Arena id is a real card's (card facts `grp_ids`) is a
  token copy of it and keeps the card's own image (`attach_card_facts`).
  A draw whose card next leaves the other seat's hand was that seat's
  (`_reassign_misread_draws`, older rows from the reused-id bug), and a
  mulligan's bottomed cards are dealt into the opening hand (`_add_bottomed`).
  Use the total drops across a seat's mulligan rows. With a full seven,
  `_mulligan_steps` allocates observed bottoms from the last step back so
  a free first mulligan preserves the entire hand.
- `ui/src/replay/`: The timeline shows keyboard focus on the playhead only
  (`replay-controls.css`). Keep `scrubSegments` boundaries at the same midpoints where
  `indexAtFraction` changes turns. In `ReplayControls` the event count excludes the
  opening deal and the time counter uses the original timestamps through the last event.
  A blank Go to turn keeps the position. Space toggles a focused checkbox in Replay
  Options or Export video without starting playback.
  `replayActions.ts` supplies the hover preview and clip picker descriptions, and
  includes silent phase and combat steps in search and clip logs. A search jump
  pauses playback. `export/videoRange.ts` gives the estimate and encoder the same
  plan. Custom clip bounds include both events and use stream indices internally,
  with playable event numbers on screen and in the file name. `useReplayClip`
  keeps the last valid selection in the loaded viewer across export closes and
  retries. Clip opens on that range or the current turn. Drag on `ScrubBar`
  in either direction to select, click to seek, or trim with its two separate
  sliders. I/O mark the playhead, Esc exits editing, Clear drops the draft.
  Clip this turn stops before the next header. Bookmark pins and Coach markers
  only navigate. `PlaybackClock.preview` pauses on the inclusive last event.
  Export pauses on open and remembers uninterrupted play for resume. During rendering
  `useVideoExport` pauses the viewer and supplies a separate clock on the same
  timeline. Keep the URL unchanged, controls inert, shortcuts off and Cancel
  available until completion, cancellation or error returns the viewer to its
  previous position and play state. In exported video, `frameComposer.drawHud`
  measures the remaining width for the phase and puts seat stats on a second
  line below 1,000 CSS px of table width to avoid covering the clock.
  `combat.ts` groups attackers, blocks and combat damage into one stop per
  fight for Next combat in Actions (C even when collapsed). The jump pauses
  and skips empty phases. `useReplayCoach` reads the latest saved review
  through `readCoachStart` on a wide replay and when its tab becomes visible.
  Never start a review from Replay. `coachMarkers.ts` groups moments by turn,
  `CoachTick` shows the advice above the timeline and jumps to the matching event or the turn's start. The blue markers stay separate from gold bookmarks and out of
  the video. Replay Options remembers `coachMarkers` (default on) in the
  viewer's existing replay preferences.
  Replay Options (`components/TablePopover.tsx`, `prefs.ts`) keeps ten felt
  and ten sleeve colors. `tableStyle` defaults to `textured` (one shared neutral
  grain map tinted per color). `smooth` has no grain. Both use 512×716 sleeves,
  tighter shadows and the saved `tableBorder` (thin `wood` by default, `black`,
  `carbon` or `none`). Pass the same `railWidth` to layout and camera fitting,
  including zero for None, which draws no rail meshes. `feltDepth` extends the
  felt without moving either hand. Retired values fall back to the defaults.
  Restore original colors applies the pre-update colors (`originalColors`,
  captured before the first save), preserving all other settings.
  Keep the sleeve, unknown card and library textures in sync across styles.
  Replay's Notes button or N pauses playback for the whole game's note
  and review reasons (`components/ReplayGameNotes.tsx`). Read Game Detail on open,
  stage edits locally including custom reasons, and write only changes through
  the existing annotation and review APIs on Save. No turn, bookmark or clip
  state belongs in the draft. Cancel and Escape discard it.
  The Replay page — pure reducer/layout/playback-clock/image-queue/prefs
  modules with tests, bookmarks (see `replay_bookmarks.py` above; the deep link's
  `?step=&turn=` in `routes.ts`), `export/` (pure video plan, Canvas 2D frame composer, WebCodecs +
  mp4-muxer encoder for the in-browser MP4 export; each codec is probed with one frame and
  H.264 without a reported `decoderConfig` is skipped for VP9, whose config is filled in; the
  dialog's Format picks which codec is tried first (`candidatesFor`: H.264 default, VP9 the
  sharper choice, since Chrome's software OpenH264 ignores bitrate and every rate mode and
  offers no quantizer mode)). The replay list requests `GET /api/replay/warm` for
  the process's Arena card facts. `exportArt.exportFaces` selects the clip's visible
  art, including its starting board. Only the canvas follows the export clock,
  with its stage size fixed and its damage fades in video time. Constant 30 fps
  is the default. Faster export extends only settled pictures within an event
  (`frameTiming.frameDuration`), keeping every two-second keyframe and the last
  two ticks. `FrameTiming` rejects dropped, reordered or retimed output and
  `useVideoExport` retries that job once at constant 30 fps. `EncodedFrames` holds
  compressed data in Blob batches and `Mp4Output` patches the fast-start header.
  `muxChunks` uses decode times from `decodeTimestamps` (sorted presentation times)
  because Windows Firefox's Media Foundation H.264 emits B-frames in decode order.
  The export driver waits for the canvas's own reconciler to commit each clock step
  (`state.seq === clock.snapshot.seq`) before drawing, or frames lag an action and
  the closing hold misses the ending card. Firefox's VP9 ignores bitrate and can
  stamp the first chunk a frame late, so the muxer uses `firstTimestampBehavior: 'offset'`.
  The dialog estimates file size from the target bitrate, so
  progress shows the encoded size so far and its projection, and `sizeNote` explains a smaller file; in Firefox only, the dialog probes the codec
  (`encoderCodec`) and greys out Quality when it is VP9 (`qualityIgnored`). The
  `components/` folder holds the `@react-three/fiber` scene (lazy-loaded
  route `#/replay/<id>`, list at `#/replay`: `components/ReplayListPage.tsx` over the All
  Games rows, its rules in pure `ui/src/replayList.ts` (text over your deck, the
  opponent's name and a Brawl opponent's commander (`opponent_commanders`, any face; the
  list shows no commander), All / Wins / Losses, your deck's colors and the opponent's as exact
  combinations offered from the games on record (`components/ColorSelect.tsx`, a button
  that opens a search box over a list of each choice's mana symbols, name and count, most
  used first, since a native select cannot draw the symbols; the search
  (`searchColorOptions`) reads a name, a color's name or the letters, and Enter takes
  the first match; `ui/src/colorOptions.ts` counts the combinations, and the same picker
  filters the Overview's Decks table, beside its sort menu (kept only while the page is
  open), and All Decks and All Games from their filter rows. The custom dropdowns'
  hovered option uses a text-colour tint, never `--hover-tint`, which in the dark theme
  is the popup's own colour), the format pills; `replayRecord` words
  the games listed), each side's colors in a column of its own with the opponent's before
  their name, and the view (filters, sort, page) kept in sessionStorage
  `tapps.replayList.view` so Back from a replay lands on the same list; the table must
  fit its box at a 1240 px window, since a scrolling table lets the Watch column's hidden
  label stretch the page). Teal `--replay` is reserved for replay
  affordances; everything replay-related carries `replay-wide-only` and is hidden below
  900 px. `ReplayLink` uses a hollow teal button on game pages, Review and Live
  Scoreboard. The round replay icons in tables and Today's Games use the same
  outline with a light tint. A dashed edge marks reconstructed games on both.
  Export video (`.share-export`) shares the hollow button style.
  On Live Scoreboard, show the waiting status once beside the format and
  one ResultBar for the finished game with its reason, turns, duration,
  Review game when offered and Watch replay. Keep the feed at the bottom
  when the result arrives after the last event unless the user scrolled up.
  Jump to latest counts newer event IDs excluding turn headers and corrections.
  LiveLogPage polls every 500 ms through three seconds after play, every two
  seconds while idle and never while hidden. Ignore heartbeat-only changes.
  Always merge the correction tail and let LiveClock tick independently.
  Today's Games uses 28 px replay buttons centered above the time and one-letter W/L/D results
  in filled rounded squares (the Stream Kit recent-games style)
  (full word on hover and for screen readers) to preserve space for deck names.
  Show Flood or Mana Screw beside the player's deck using the same cached game IDs
  as the Today totals (`_draw_luck` supplies optional `is_flood` / `is_screw` flags).
  Center the teal Play or purple Draw pill (`participants.went_first`) beneath the result
  in a fixed-width column, keeping replay and time on the right. Truncate deck
  names before badges and omit unknown turn order.
  Group Today's Games by Bo3 match ID in `liveToday.ts`, newest first.
  Keep every game visible with its own result, number and replay. Today
  counts games. For Bo3, `_games_payload` reads whole-match tallies in
  one batch even across midnight or the row limit. Use `match_results.match_outcome`
  so an early match result wins over the game score and a lead alone
  stays undecided. For older servers use only the tracker’s session-scoped
  match prefix in game IDs, never the opponent name.
  In /api/live games, _games_payload uses shown_name_sql for constructed
  opponent_deck and colors_in_name for opponent_colors, falling back to
  normalized _opponent_letters in one batch for names without specific colors.
  Keep the row compact when no name is available.
  The Today box (`LiveTodayPanel.tsx`, pure view in `ui/src/liveToday.ts`) shows
  the record with a win/loss bar, On the play / On the draw tiles, streak, Flood and
  Mana screw game counts and the Our Decks list for today (see Tracker Invariants: records
  count calendar days). `/api/live`'s `today` (`live_api._today_record`) carries
  `decks` (`_deck_breakdown`, wins/losses per deck, most played first) and
  `flood_games` / `screw_games` (`_draw_luck`: the dashboard's `_draw_summary_batch`
  over the day's games, Flood before Screw like Draw Status, memoised for a minute
  per set of games); the streak comes from the payload's `games`. The games list under
  the box, "Today's Games" (`todayGames`), holds exactly the games the record counts:
  the payload's `games` also holds the most recent game of any day (the scoreboard's
  "Last game" line reads `games[0]`), which is not listed under Today.
  The frozen constructed game reads `now.opponent_deck` via `shown_name` and
  uses its named colors for the pips and color record. Fall back to the
  overlay's live match and history guess from the frozen evidence. Refresh
  the snapshot on every poll while retaining later life totals from the feed.
  During a game the scoreboard also shows a land meter on the player's side
  (`LiveLandMeter.tsx`; numbers in `ui/src/liveScoreboard.ts`, zones and status from
  the Stream Kit's `landZones`/`drawStatus`, so both read a game alike; a tracker
  without `draw_quality` keeps the plain count), the Bo3 match score in the game chip
  (`matchScoreText`, Bo3 only), and "N–M vs <colours> decks" from `now.color_record`
  (`live_api._color_record`: the Overview's `_opponent_color_rows` over the whole
  history, built once per set of games, never in Brawl). While playing, the rail
  shows compact expandable Today, Opponent and Today's Games. Between
  games expand Today and keep Opponent above Today's Games. Key Opponent
  by game ID so the selected card list survives the end of the game.
  LiveOpponentCards shows the deck name from `stream/liveView.opponentDeckName`
  with the current color pips above the stats, including on earlier game tabs.
  It groups plays by type and keeps public opponent_zones
  independent of the Bo3 card list selection. Use opponent_history and
  opponent_revealed like the Stream Kit opponent widget. Only plays count.
  Both views use useFreshCards for four-second highlights on increased counts.
  The rail scrolls on a short window. The feed shows `TimelineList`'s
  filter bar as a sticky compact row (`compactFilters` keeps the narrow search
  field and dropdowns for event type and actor). The page's main area is one window tall and the
  panels fill what the header leaves (the Replay page's pattern); `.live-games` is
  `position: relative` so its rows' visually-hidden labels cannot stretch the page.
- `ui/src/share/` + `src/mtga_tracker/game_share.py`: **Share this game**. Game Detail's
  gold Share button (beside Watch replay, shown at every width; both sit in the header's
  `.game-header-row`, right-aligned on the bottom line of the game's details, and take no
  row of their own) opens a lazy `DeckModal`
  (`ShareDialog.tsx`, one fixed size, 700 px wide) with Hide opponent's name (on every
  time it opens, never remembered) below the tabs. Settings → Sharing → Share options
  (`SharingSettings.tsx`, `share/sharePrefs.ts`) saves each social tab in this browser
  (`tapps.share.show.<id>`, on/off). Keep Settings and Share in `DESTINATIONS`
  order, X, Bluesky, Threads, Instagram, YouTube (games only), then PDF.
  Only Threads defaults off. PDF always comes last. Keep YouTube beside PDF
  when tabs wrap. `ShareTabs.tsx` starts on the first enabled
  choice and uses arrows, Home and End over visible tabs. Keyboard focus replaces
  the selected tab's border with one inset gold outline. With PDF alone skip
  the replay read and open the deck report immediately. Both dialogs keep
  separate drafts in `usePostDrafts.ts`. Hiding names again must clear identifying
  edits in inactive tabs too. Keep the X handle on X only. Bluesky and Threads
  composer links include the text. Instagram gets a copied caption. Users
  attach all media themselves. On those three game tabs, Export clip adds
  `&clip=1` to a valid export route. `useReplayClip` starts with the full playable
  range for trimming, preserving the Share privacy and speed choices. `#/game/<id>?share=1` opens the page with
  the dialog showing and is dropped from the address once it has opened; arriving at it
  again from the same game page opens the dialog (a `hashchange` listener, since the page
  is keyed by game). The Share button is busy (`aria-busy`, a spinner) until the dialog
  is on screen (`onReady`); `ShareErrorBoundary` keeps the page and shows a reload hint
  if the dialog cannot load. Hide opponent's name and Light / Dark are disabled while a
  PDF is being made. Nothing is sent anywhere: Open X is a link to
  `x.com/intent/tweet?text=` with the post in the address, Open YouTube a link to
  `youtube.com/upload`, "2:20 limit" a link to X's video help, each opened only by a click.
  - Pure modules hold every rule, with tests: `templates.ts` (up to three suggested
    posts, the default first: the two that stand out, your note first, then the recap;
    "Watch it" only after the recap, never the default, only with a replay and an agreed
    turn count, and it never claims the whole game; "Your note" is cut at a word with
    "…" so the default post fits 280 with both lines on; YouTube title ≤ 100 characters,
    description ≤ 5,000 UTF-8 bytes, never `<` or `>`), `xPost.ts` (X's weighted length:
    emoji and CJK 2, any `http(s)://` link 23 whatever its ending, a bare domain on a
    known ending 23 with a country suffix (`example.co.uk`), trailing `).` not part of a
    link (`links.ts`); the `Full game:` link line, the `@tappstracker` line and
    `#MTGArena`, added and taken off without touching your words; the composer link),
    `shareGame.ts` (the facts, read once from `/api/game`; `formatInfo`: "Standard BO1 ·
    Casual", never "Unranked"), `videoLengths.ts` (with the speeds the 20-minute cap
    cuts, which the video block then says instead of "Whole game"). The tests prove the
    opponent's name, in every hostile form below, is in no template, title,
    description, report or file name while hidden; turning the switch back on resets a
    box that names them. The X product line and hashtag switches are the only
    remembered composer choices (`tapps.share.brandLine` / `.hashtag`). Each switch's accessible
    name contains its visible text (`FeatureSwitch labelledBy`); the counters are not
    live regions; the over-limit line keeps one wording so it is announced once.
  - One rule each for the dialog, the report and the video, so a game reads the same in
    all: `fileName.gameFileBase` (over `shareGame.fileFactsOf` or
    `videoPlan.streamFileFacts`) is the one base name
    (`<your deck>-vs-<their deck, else colours' name, else opponent>-<date>`, every
    trailing tag in parentheses dropped, accents removed, the opponent's name out of
    their deck name while hidden); the dialog shows it and hands it to the export it
    opens (`&name=`, made safe by `safeFileBase`), so the name shown, the `.mp4` and the
    `.pdf` are identical; a video exported straight from the replay uses the stream's
    own data through the same function. `names.ts` is the name rule: the name and the
    text composed (NFC), apostrophe forms alike, any whitespace run between the words of
    a name, case ignored with Turkish İ / ı matching i / I; in spaced scripts a whole
    word with a possessive (`'s`, `’s`, a trailing `'`) and nothing else, so "Tim" never
    touches "time"; in unspaced scripts (Han, kana, Hangul, Thai and their neighbours)
    anywhere; the product name, `@tappstracker`, links and domains never altered; the
    opponent and player names replaced in one pass. `scrubNames` takes them out of the
    note and tags (the opponent's becomes "my opponent" while hidden, the player's own
    "me" always), `deckWithoutName` out of the opponent's deck name while hidden (the
    colours' name when nothing is left), `containsName` is the dialog's leak check.
    Tapps never adds the player's Arena name to anything; it is taken out of the note,
    and left in the player's own deck name, which is theirs. `endReason.ts` words how it ended after the replay's
    ending card, the tracker's older combined reasons as "conceded or disconnected" /
    "conceded or left the game" (the report says "Opponent …", a post "They …" / "I …");
    `matchGameText` ("Game 2 of 3"), `opponentDeckName`, `deckName.cleanDeckName`.
    Change a rule there, never in one half. In Brawl "their deck" is their commander:
    `opponentDeckName` gives `opponentCommanderName` (`opponent.commanders` by front face,
    partners joined " / ") before the shown name, and `videoPlan.streamFileFacts` the
    stream seat's `commanders`, so posts, the YouTube title, the report and the file name
    (`slugPart` turns the slash into a hyphen) name the commander; the report then has no
    "Named by" note and no "Their commander" line beside it. A post over X's 280 with both
    lines on cuts the opponent's deck at a word with "…" (`templates.fittedPost`, after
    the note's own cut), and a post that still cannot fit is left out (the Recap stays).
  - One turn number per game (`shareGame.turnFacts`): `games.total_turns`, checked
    against the last turn of the printed event log. When they differ by more than one,
    no sentence in the dialog or the report says "on turn N" and nothing counts turns
    (Fast, Long game, So close and Watch it are not offered); the report keeps the turn
    table when the log stops early and adds one line ("The log for this game stops at
    turn N."), and leaves the turn pages out when the log runs past the game's turns
    (another game's events filed under it), saying "Turn by turn is not available for
    this game." The PDF tab's drawing follows. Keep the solid Review purple
    Download PDF button at the bottom right below the preview, alongside the
    palette explanation and full width on phones.
  - The game payload merges older "conceded/disconnected" reasons into "conceded";
    `GET /api/game/share` (`game_share.py`, read-only, no network) gives the reason as
    stored, the last turn in the event log (`ended_turn`, no longer read by the report,
    which takes it from `/api/game`'s timeline), the submitted deck's colours, cards.scryfall.io
    urls for the hand and the two backdrop cards from the local id cache (else the
    printing's `set/number`), recorded games' replay facts and `match_result` (the match's
    stored result, None without one or without the columns). The page asks for it
    when Share is clicked (`api.fetchGameShare`; a failure, or no answer within
    `SHARE_EXTRAS_TIMEOUT_MS`, is null and the dialog uses the page's own wording) and the dialog
    waits for it with `use()` inside the page's Suspense, so its text starts from the
    stored reason. Tests render the dialog inside `await act(async () => render(...))`.
  - Video: only X and YouTube read the replay to estimate duration. The lengths at 1×, 2×
    and 4× come from `buildVideoPlan` with the export's defaults (whole game from turn
    1, the viewer's pacing), against X's 140 s. Export video opens
    `#/replay/<id>?export=<speed>&anon=1&name=<base>` in a new tab (the suggested speed
    from X, 1× from YouTube; `anon=1` while the name is hidden): the replay opens with
    the export dialog at that speed, its Hide opponent's name checkbox ticked, and drops
    the parameters from the address; without them the page is unchanged and the box
    starts unticked. With it ticked the job's stream is `export/anonymize.withoutOpponentName`:
    the opponent's seat reads "Opponent" (the HUD and the ending card read the seat), and
    their name is out of every action's text (captions, log column) and their deck name,
    under the same name rule; the on-screen replay keeps the original. Export video is
    `replay-wide-only`. The exported video's ending card ends with
    `Tapps Tracker · tappstracker.com` (`frameComposer.VIDEO_BRAND_LINE`); the replay's
    own card does not.
  - PDF: `pdfLoader.downloadGameReport` imports `share/pdf` on the first Download PDF.
    Keep `share/pdf/index.ts` reachable only through that dynamic `import()`:
    @react-pdf/renderer and the fonts are a 1.3 MB chunk the game page and the dialog
    must not load (`share/pdf/theme.ts`, `layout.ts`, `text.ts` and the shared modules
    above are pure and may be imported statically). The report (`pdf/model.ts` builds a
    view model from `/api/game` + `/api/game/share`; `Report.tsx`, `PageOne.tsx`,
    `TurnPages.tsx`) is page 1 (result, decks, opening hand, life chart, numbers, draw
    tiles, notes; the ending too when there is no timeline), then the turn table on as
    many pages as it needs, light or dark (the dark page 1 has a card-art band). Card
    images: the tracker's cards.scryfall.io urls first, else one Scryfall
    `/cards/collection` batch through `scryfallFetch` by printing, else by name; a card
    without one is a named placeholder and the report works offline. The PDF tab's
    drawing (`SharePdfPreview.tsx`) is an illustration in the report's own palette
    (`THEMES`, as CSS variables) and shows only what the report will have for the game;
    change it with the report. `share/chunk.test.ts` reads the sources: only the loader
    imports `share/pdf/index`, and nothing the dialog or the game page imports reaches
    @react-pdf.
    Whole match: for a game of a Bo3 with two or more recorded games (`match_games`;
    `share/matchReport.matchChoiceOf`, else nothing changes) the PDF tab has a This game
    ("Game 2 of 3") | Whole match ("3 games") radio group, Whole match on every open, never
    remembered, disabled while a PDF is made, with "Saved as <file>" beside it. Whole
    match passes `wholeMatch: true`. Read the match and other games' saved answers
    once when the match PDF is first shown, including when PDF is the only tab.
    Show one AI Coach switch if any selected review exists. It controls `matchReview`
    (after the summary), `review` and `otherReviews` together in the preview and download.
    This game uses only `review`. The whole-match file is `matchFileBase`:
    the game's `gameFileBase` + `-match`. `share/pdf/index.ts` then reads the other games'
    `/api/game` + `/api/game/share` four at a time (an unreadable game is null, never an
    error) and `pdf/matchModel.ts` builds the match: each readable game's own
    `buildReportModel`, unchanged, plus a summary (`matchResultText`: the stored result
    first, else two game wins, else "Game score 1–1"; a stored result the score does not
    show says the match ended early; `matchGameLine` per game, "details not available"
    for one that could not be read, its turns only when `turnFacts` agree, the game's
    `sideboard_changes`). `MatchReport.tsx` is a summary page, then each game's page 1,
    AI Coach pages and turn table headed "Game N · …", every header "MATCH REPORT" with
    page numbers through the file; one image lookup for the whole file (the shares'
    cards merged). The drawing shows the summary and a stacked sheet per game. The
    one-game report and its options are unchanged.
  - The saved AI Coach answer in the PDF: the dialog reads `GET
    /api/ai-review?kind=game&game_id=` (`ai/aiApi.fetchGameReviews`) once as it opens, in
    the background (4 s limit; a Download clicked first waits for it), and takes the
    newest answer; any failure (403 while AI or Game review is off, 404, an empty list,
    no reply) is none, and the dialog works as before. With one, the PDF tab shows an
    **AI Coach** switch, on every time the dialog opens and never
    remembered; ticked, `downloadGameReport` gets `review` and the report adds
    `ReviewPages.tsx` after page 1 and before the turn table (the verdict card with evidence coverage, what the player wrote ("You wrote") and its answer, a card per moment with its turn chip,
    whose turn it was from the log's turn headers, and a good / mistake / unclear /
    unlucky tag, the takeaways and optional Review notes from `ai/secondOpinion.reviewNotes`,
    skipping empty sections, a plain answer by paragraph), and the
    drawing adds the page. Unticked or with none, the options and the report are what
    they were before. `pdf/review.ts` (pure) shapes the row: every free-text part goes
    through the note's name scrubber in `model.ts` (`nameScrubber`: `scrubNames`, then
    `printable`). `pdf/reviewParts.tsx` draws a review and the deck report's AI Coach
    pages use it too; the AI colour is the theme's `ai` / `aiTint` /
    `aiBorder`, an unlucky tag `unlucky`. No AI request is made for the report.
  - react-pdf, worth knowing: `@react-pdf/renderer` is pinned to 4.9.0 exactly and
    `package.json` `overrides` hold its `@react-pdf/*` sub-packages and `jay-peg` at the
    August releases it shipped with (4.9.1/4.9.2 moved to fontkit 3 and pdfkit 0.21);
    bump them together, and render a light and a dark report before and after. Fonts
    are registered once, globally (`registerReportFonts`), with hyphenation turned off.
    Text is only what the embedded Inter subset can draw (`text.printable`; a name with
    nothing left falls back to "Opponent"). SVG gradients with `stopOpacity` draw nothing
    and `fillOpacity={0}` reads as opaque (`parts.Fade` stacks rectangles instead). A
    `Text` beside a mana cost in a wrapping row measures itself against the whole row:
    give it `flexGrow: 1, flexBasis: 0` on a line of its own (`TurnPages` does for a
    play with a target). Use `wrap={false}`, `fixed` and `minPresenceAhead` for page
    breaks, as the report does.
  - Fonts: Inter (Latin subset, 400/600/700/800, from @fontsource/inter 5.3.0) and the
    Mana symbol font cut to the cost symbols, in `ui/src/share/pdf/fonts/`, both SIL OFL
    1.1 with their licence files beside them; Vite emits them as separate assets fetched
    only when a report is made.
- `ui/src/deckShare/` + `src/mtga_tracker/deck_share.py`: **Share this deck**. The deck
  page's gold Share button (`deck-export-button game-share-button`, the game page's look,
  first in the row, before Copy Arena Deck and Buy on Paper) opens a lazy
  `DeckModal` (`DeckShareDialog.tsx`, `components/LazyDeckShareDialog.tsx` through
  `staleBuild.importOrReload`, `ShareErrorBoundary`, busy until `onReady`, "Couldn't open
  Share" on a failed chunk) on the game dialog's styles (it loads `share/share.css` and adds
  `deckShare.css`) but wider and shorter, 940 by 660 px, with each tab in two columns so
  neither scrolls in a 1366x768 window (X: the post on the left, the deck's picture and
  its actions on the right; PDF: Which games, Privacy and Look on the left, Include on
  the right; under a 1000 px window the columns stack and the body scrolls). A rule that
  shows a `.share-panel` must carry `:not([hidden])`, or the hidden tab is drawn under the
  open one. After changing either tab's content, measure both for overflow at 1366x768.
  Tabs follow Share options without YouTube. Keep one picture canvas
  across social tabs and focus back to the button. The post
  composer is shared with the game dialog: `share/PostField.tsx` (`PostField`,
  `Counter`, `CopyButton`, `FieldWarning`; ids by `idPrefix`, the game's "share") and
  `share/useCopied.ts`; the game dialog's markup and behaviour are unchanged. The words come
  from the deck page's payload as loaded, read once (no request): `deckFacts.ts` (pure:
  `deckShareFacts(detail, filters, grouping)`: the record, `formatOf` (one format's
  `formatInfo` words, else the base every label shares, "Standard", else none), `periodOf`
  (the page's days or From–To in words), best and toughest from `buildSingleDeckGrid` +
  `matchupHighlights` at `DECK_HIGHLIGHT_MIN_GAMES` with the page's stored grouping
  (`readGrouping`), the deck payload's `play_draw` (`dashboard._play_draw_record`:
  `{play, draw}` games, wins, losses by `participants.went_first`), `cleanDeckName`;
  `winRate` is null under `RATE_MIN_DECIDED` 5 decided games) and `deckTemplates.ts`
  (pure: Record (default), Matchups (only with a best), Play and draw (5 decided games a
  side); under `RECORD_MIN_DECIDED` 3 decided games only "I've been playing <deck>"; each
  fits 280 with both lines on, the deck name cut at a word with "…", a post that cannot fit
  is left out; draws in no rate; `deckSummaryParts` for the subtitle and the picture's line).
  The picture (`DeckPictureBlock.tsx`, "The deck" under the composer): a 1600×900 canvas,
  always the dark palette, previewed at 352 px; **Copy picture** (`navigator.clipboard.write`
  with a promised `image/png` `ClipboardItem`, hidden where `canCopyPicture()` is false),
  **Save picture** (`<deckPictureFileBase>.png`: `share/fileName.deckPictureFileBase`,
  `<deck>-deck-<list day>`, tags kept, accents removed, "Saved as" shown) and **Copy deck
  list** (the page's Arena export through `copyText.copyPlainText`, which Copy Arena Deck
  uses too); both picture buttons wait at most `PICTURE_WAIT_MS` (3 s) for card images and
  draw what has loaded; a failure is a plain line, never an alert. `pictureLayout.ts` (pure,
  tested: every box inside `PICTURE_MARGIN` 48, nothing overlapping): stacks as
  `gameDeck.ts` groups and orders them (`deckStacks`, `splitColumns`), only the title bar
  showing (`STRIP_RATIO`, the page's `--deck-strip`) and the last card whole, the count in a
  gutter, one-column groups sharing a column when the height allows, the card width the
  largest over every column cut (at most `MAX_CARD_WIDTH` 236); the sideboard beside them
  as a list of name strips (pictures that small cannot be read). Under `MIN_CARD_WIDTH`
  (165, a 100-card Brawl deck or a draft pool) the whole picture is a list: the commander
  whole on the left, then name strips (count, name, cost, the card's art behind) under the
  type headings, the largest row that fits, a group kept whole when it fits a column. A name
  comes before its cost: the cost is dropped before the name is cut. `pictureComposer.ts`
  draws it (`canvas2d.ts`' `roundRect` / `ellipsize` / `drawCardImage`, shared with the
  replay's `frameComposer.ts`; mana symbols from `/icons/*.svg`), loading cards.scryfall.io
  images with CORS: the payload's local urls, else `cardImageBatch.requestCardImage`
  (batched, never a request a card); a card without an image is a name-and-cost strip.
  Data: `GET /api/deck/share?deck=&format=&days=&since=&until=` (`deck_share.py`,
  read-only, no network, through `cached_response`; 400 without `deck`): the deck's list as
  Copy Arena Deck picks it (`_deck_export_snapshot`'s `source_game_id`), read with the game
  page's `_game_deck_cards` (commanders from `participant_commanders`) and
  `_local_card_images`, plus `card_mana` and `list_date`; an empty list for a deck without
  one. Asked for only when Share is clicked (`components/deckShareLauncher.ts`, the game's
  `SHARE_EXTRAS_TIMEOUT_MS`, null on failure). The PDF tab is `DeckReportTab.tsx`: the
  Deck Report's own choices and Download row (`coach/CoachReportDialog.tsx`
  `CoachReportForm` with `fixedDeck`, no deck picker, started from the page's filters),
  mounted only once the tab is first opened (it reads `/api/coach-report`) and kept
  while the X tab is looked at; the choices scroll and the Download row stays at the
  dialog's foot (`.deck-share-report`, `coach.css` rules under `.coach-host`). While a
  PDF is being made the other tab and the close button are held (`onBusyChange`). Keep the dialog reachable
  only through the lazy wrapper's dynamic `import()` (`deckShare/chunk.test.ts`).
- `ui/src/coach/`: the **Deck Report** (no AI of its own). `CoachReportDialog.tsx` holds `CoachReportForm`
  (every choice and the Download row, no dialog around them: the PDF tab of the deck
  page's Share hosts it with `fixedDeck`) and `CoachReportDialog` (a `DeckModal` around
  the form, 940 px wide, `.coach-modal-wide`; the form is two columns, `.coach-form-split`:
  Deck, Which games, Privacy and Look on the left, Include (`.coach-include`) on the right,
  so neither host scrolls in a 1366x768 window; one column under a 1000 px window; the
  Games Report keeps its 560 px single column and must not scroll there either: measure
  all three after adding an option), opened by a Deck
  Report button in the row right above the table on All Decks and All Games, the shared export button in Deck
  Manager's orange, `.deck-report-button` (`--deck-manager-accent`): the deck page's Copy
  Arena Deck wears the same orange, `.deck-arena-copy-button`; gold is Share's, green Buy on Paper's; the deck
  page's row reads Share, Copy Arena Deck, Buy on Paper): deck (`components/DeckSelect.tsx`, FilterBar's
  searchable picker, "All decks" first, with `floating`: its list is `position: fixed`
  under the button so the dialog's scrolling body cannot clip it, and Esc while it is open
  closes the list, never the dialog), Which games, the Games Report's By period | Newest
  games switch with only the chosen one's choices under it in `.coach-nested` (By period
  first on every open: 7 / 30 / 90 / All / From–To, the page's period when it has one, else
  the last 30 days, and when those hold no games the first answer moves it to All, once,
  unless a period was picked first (`widenOnce`); Newest games: 10 / 25 / 50 / 100 games, 25 first, sent as `newest=`
  with no period; when they leave games out (`model.newestCut`) the box says "Newest 25 of
  140 games with this deck: <span> · …", the PDF's sub line "Newest 25 games · <span>" and
  `coachFileBase` adds `newest-25`, else it reads as All; the page's format is passed
  through), Include (Summary and matchups;
  Deck list ("The cards in the deck, by type", offered only for one deck whose answer has
  `deck_list`) and Combat & Resources ("Per-game averages, you and your opponent", offered
  when the answer has `interaction`), both ticked on every open; the listed games with
  notes and tags, with a Both | Wins | Losses switch under it (the Games Report's order;
  Both on every open, so the dialog sends `results=both`; the server's default without
  `results=` stays the losses) and its wording following the choice ("Wins, with your
  notes and tags", "All wins", "Each win's turn-by-turn table"), all or only noted; each
  game's turn table, ticked on every open; Saved AI Coach answers, offered only when the listed games
  have some (`reviews_available` with the losses, `win_reviews_available` with the wins,
  the losses review with the losses) and ticked on every open: every read sends
  `reviews=1` until it is unticked), Privacy (Hide
  opponents' names, on every time it opens and never remembered), Light/Dark (Dark first), Download PDF. Nothing in it is remembered. Both
  report dialogs share `coach.css`: small-caps section headings (`.coach-field-label`; a
  `legend` carries its own gap), what the choices cover in a `.coach-summary` box, options
  that hang off another (which losses, their turn tables) in `.coach-nested`, and a foot
  with the file's name on the left and Download on the right. It reads
  `/api/coach-report` (`coachApi.ts`) whenever the choices change and only the answer to
  the choices on screen counts, so a PDF never carries names the switch hid. The file is
  `share/fileName.coachFileBase({deck, until})`: `<deck>-report-<yyyy-mm-dd>` (the deck's
  tags kept), the period's last day. The PDF (`coach/pdf/`: `model.ts` pure
  `coachReportModel`, `CoachPageOne.tsx`, `CoachDeckPages.tsx`, `CoachLosses.tsx`,
  `chrome.tsx` footer and running header, `CoachReport.tsx`, `render.ts`, `index.ts`
  `downloadCoachReport`)
  reuses `share/pdf`'s theme, fonts, `parts` (`Wordmark` is exported for it) and
  `TurnPages` (which takes `heading`, `chrome` and `top` for it; the game report passes
  none). Letter, like the game report. The listed games are `include.results` (`losses`
  when left out: the report as it was): the model's `games` / `latestGames` /
  `notedGames` / `gameCount` and `words` (every heading per choice: "Latest wins",
  "Every win and loss"); with `both` the two lists merge newest first, `marks` adds a W / L
  column in `success` / `danger` and "Won vs" / "Lost vs" to headlines, review headings
  and turn-table headings. On the full list (`listItems`, `listItemsOf` over
  `matchRollup.rollUpMatches`) a Best-of-3 match's listed games sit together where its
  newest listed game is, G1 / G2 / G3 in playing order behind a thin rule (`GameTable`
  `items`, `MatchGroup` with `wrap={false}`, so a match line never ends a page alone),
  under a line with the day, the opponent deck and colours and the whole match's result
  (`matchResultText`: `matchResult.matchOutcome` over the payload's `match_result`,
  `matchScore`'s ended early, the game score alone with no result) and "2 of 3 games
  listed"; filters and counts stay per game. Page 1's table tags a Bo3 game G1 / G2 /
  G3, and its headline ("game 2 of a Bo3"), turn-table heading and review heading
  ("… · game 2") name the game. Page 1: header, six tiles, What stands out, the
  matchups with win bars beside the listed games with notes (cards tinted by result: red a
  loss, green a win), draw quality, the
  ten newest listed games (with saved AI Coach answers included, the newest one's teaser under
  What stands out, `CoachReviews.tsx` `ReviewTeaser`); then every listed game (head
  repeated on each page, a noted row tinted among the others), the AI Coach pages
  (the losses review only with the losses; game reviews of the listed results, merged
  newest first with both;
  each headed with an AI mark and "An AI opinion from the game log, <model>, <date>",
  a game review drawn with the game report's `share/pdf/reviewParts.tsx`),
  and, when ticked, each listed game's turn table read from `/api/game` and
  `/api/game/share` (four at a time; an unreadable game loses its table only). Footer:
  "Opponents' names hidden" (or shown) and "Tapps Tracker · tappstracker.com · n / N". No
  links and no images anywhere: the dashboard is on this computer only.
  The Draws column is one word a game by `drawStatus.ts`' rule (`drawStatusOf` over the
  row's flags: Flood, else Screw, else Land streak, else a faint dash; `CoachGameRow.draw`
  / `drawWord`), coloured as the dashboard's Draw Status badges through the themes'
  `drawFlood` (`--draw`), `drawScrew` (`--mana-screw`) and `drawStreak` (the flood blue
  70/30 with `--muted`, normal weight); red and green stay a loss's and a win's.
  A listed Brawl game with `opponent_commanders` names the commander in the opponent
  column (and the headlines); its deck name follows in muted text (`CoachGameRow.opponentDeck`)
  only when `commanderAndDeckFit` finds both fit the narrowest column (`OPPONENT_ROOM`,
  from `GAME_COLS`, which `CoachLosses.tsx` draws), so a row stays one line.
  Between page 1 and the listed games (`include.deckList` / `include.combat`, false when
  left out), `CoachDeckPages.tsx` draws the deck pages that pure `deckPages.ts` worked out:
  the deck list (`deckListModel`: "60 cards · 23 lands · 15 in the sideboard", type tiles
  in Creatures / Instants / Sorceries / Artifacts / Enchantments / Planeswalkers / Lands
  order with cards only, a mana curve 0–6 and 7+ of nonland copies with the commander in,
  drawn as `View` rectangles, "N cards with no known cost are left out"), then the cards
  in `gameDeck.deckStacks`' groups and order (the dashboard's `TYPE_GROUPS`: commander
  first, lands last, by mana value then name; the sideboard under its own full-width
  heading), each row copies, name (one line, an ellipsis when long) and `parts.ManaCost`,
  in two columns, or three when two would not hold the list on its page (a Brawl deck).
  Every line has a fixed height (`CARD_LINE_H`, `GROUP_HEAD_H`, ...) used both to cut
  pages (`layoutDeckList`: a heading never ends a column, a column that starts inside a
  group repeats its heading "(continued)", the columns of a page's last section evened
  out) and to draw them, so `render.test.ts` holds the page count exactly and fails when a
  page runs over. Combat & Resources (`combatModel`) is three columns of the deck page's
  groups (`ui/src/combatResources.ts`, shared with `DeckDetailPage.tsx`), each a small
  You / Opp table whose value columns are as wide as their content ("(2.31 drawn)" and a
  scry share on a second line), a long label broken in two by `textWidth.labelLines`
  (Inter 400 advance widths, never one word alone; `textWidth.test.ts` measures every
  line with the font itself through fontkit), and the sample size for partial damage averages; it
  sits under the deck list's last page when it fits (`combatFitsUnder`), else on a page of
  its own (always for every deck). The model's `listPage` is where the listed games
  start, and `pageNote` / page 1's "N more with notes on page N" say so ("Pages 2–3: the
  deck list and Combat & Resources. Page 4: all 19 losses."). The deck page's two mana
  rows under Cards are left out of the report: the page fills missing costs from
  Scryfall. Keep
  `coach/pdf/index.ts` reachable only through `coachPdfLoader.ts`'s dynamic `import()`
  (`coach/chunk.test.ts` reads the sources to hold it; `model.ts` is pure and may be
  imported statically, as the dialog does for `periodText`).
- `ui/src/gamesReport/` builds Games Report in the browser from All Games
  rows. `GamesReportModal.tsx` shares PDF (default) and CSV across filtered
  and handpicked reports. Keep selections and the privacy choice across
  format changes. `gamesReportCsv.ts` uses the PDF list order and file base,
  one row per game with a shared Bo3 match ID. Omit the opponent name column
  by default. Never export notes, Coach answers or search text in CSV.
  Keep UTF-8 with BOM, CRLF, quoted fields and spreadsheet formula protection.
  PDF sections, Look and Colors apply only to PDF.
  `GamesReportDialog.tsx` (`{rows: AllGamesRow[], scope:
  {deck?, formatLabel?, days?, since?, until?, opponentColors?}, loadRows(period, signal),
  onClose, returnFocus}`; a `DeckModal` on the coach dialog's classes, `coach.css` plus
  `gamesReport.css`). Which games and Result share one line (`.games-report-which`, the
  chosen way's choices under both), which is what keeps every state of the dialog from
  scrolling at 1366x768. Which games is one filter, two ways, never both: a By period |
  Newest games switch with only the chosen one's choices under it (`.coach-nested`). By
  period: 7 / 30 / 90 days / All / From–To (the Deck Report's control; it starts there, on
  the page's period when it is one of those or a From/To range, else on 30 days), every
  game of it. Newest games: 10 / 25 / 50 / 100 (starting on 25), the newest N of ALL time
  that match the page's filters, read with `loadRows({})` (no read when the page is all
  time). Result: Both / Wins / Losses (Both: every game, draws and unfinished ones
  included; Wins or Losses: that outcome alone), applied before the cut
  (`selectGames` = `rowsWithResult` then `cutNewest`), so Newest 25 with Losses is the last
  25 losses; the newest buttons read "25 losses". The page's deck, format pill and
  opponent colors always apply. On the page's own period the dialog uses `rows` and asks
  for nothing; another period comes
  from `loadRows`, which GamesPage answers with `fetchAllGames({...filters, days, since,
  until})` and then `viewRows.rowsInView` (the format pill and color filter: the table's
  own rows go through the same function, so the report never disagrees with it). Only the
  answer to the period on screen counts (a late older answer is dropped); while reading
  the line says "Reading your games…", a failed read shows its message, and Download waits
  for the rows. PDF offers Include (Summary, Every game, with at least one section
  and one game required), Hide opponents' names (on every time it opens), Light/Dark starting on Dark,
  "Saved as <file>.pdf"; nothing is remembered. The scope (`GamesReportScope`) carries the
  period, `result` (`win` / `loss`, absent for both) and `cut` (`{newest, of}`, set only when
  the newest N leaves games out; a Newest choice that leaves nothing out reads as All
  time). The line (`scopeLine`) names what the report holds ("25 games: All decks · Newest
  25 losses · 12 Oct – 1 Dec 2026", "Last 30 days · wins only", "All time"), and "in view"
  only while it is exactly the table (page period, Both, no cut). The file is
  `share/fileName.gamesFileBase`: `games-<deck>-<range>-<result>-<yyyy-mm-dd>`, the deck
  only when the page has one (never "all-decks"), the range `last-30-days` / `all-time` /
  `newest-25` / a From–To range's dates (`2026-03-01-to-2026-04-02`, `from-…`, `to-…`), the
  result only for `wins` / `losses`, and the newest game's day in the report, left out
  after a From–To range. `gamesReportModel.ts` is pure and holds every
  figure and word, over the games the report holds: tiles (draws and unfinished games out
  of every win rate, unknown turn order out of play and draw), the form strip
  (`FORM_GAMES` newest results), breakdowns by deck, format and opponent colors
  (`BREAKDOWN_ROWS` 8, the rest summed in one line, colors named by `colorComboLabel`),
  draw quality in `drawStatus.ts`' order, with a cut its warning on page 1 (`cutNote`:
  "over your newest 25 losses, not all 108") and the list's heading ("Newest 25 losses",
  "25 of 108 losses · newest first"; "Every win" for a wins-only period). The PDF's heading
  is the deck, else "Your games" / "Your wins" / "Your losses" (the sub line starts "All
  decks"). A one-sided report (`summary.side`) has no record, win rate or form strip: its
  tiles are Games, On the play, On the draw, Mulliganed (each a count with its share,
  "33% of 3 losses") and Game length; its breakdowns show Games and Share (of the
  report's games) with a bar in the side's colour, no W–L or Win column; draw quality
  shows each status's count and "12% of losses". The game
  list groups a Best-of-3 match (`listBlocks`: `matchRollup.rollUpMatches` over the rows
  newest first, so a match sits where its newest game in the report is, its games by game
  number): a `MatchLine` (date, deck, format, the games' opponent colours, the name only
  when shown, and `matchResultText` by `matchResult.matchOutcome` / `matchScore`: "Won
  2–1", "Lost 0–2", "Lost · game score 1–0, ended early", "Game score 1–1" without a
  result; `shown` "2 of 3 games shown" when the result filter or the cut left games out,
  a match's games counted as its decided games or its highest game number), then a
  `GameLine` a game (`inMatch`, `when` its time, `lastInMatch`), tied to the line by a thin
  rule at the left; a Bo1 game is one line as before. Filters still pick games: counts and
  words count games. Page 1's `summary.matches` (Result Both with a Bo3 game only):
  "Best-of-3 matches: 8–4 in 12" over the matches whose every game is in the report, a
  match once by the same rule, with how many were left out. The list comes already cut
  into pages (`ROWS_FIRST_PAGE` / `ROWS_TITLED_PAGE` / `ROWS_PER_PAGE`: each line is one
  line of a fixed height, a match line too, so a row never splits and each page draws the
  table head; a match's line and games move to the next page whole when they do not fit;
  `listPageCount(rows, titled)` makes the same cut, which the dialog's "One row a game,
  newest first, a Best-of-3 match together: N pages" reads; change the counts with the
  row height, `pdf/render.test.ts` fails when a page overflows and renders many Bo3
  matches at page boundaries, light and dark). With names hidden the opponent's name is in no part of the model. The
  PDF (`gamesReport/pdf/`: `SummaryPage.tsx`, `GameListPages.tsx`, `GamesReport.tsx`,
  `render.ts`, `index.ts` `downloadGamesReport`) reuses `share/pdf`'s theme, fonts and
  parts and the deck report's `coach/pdf/chrome.tsx` (its footer and running header take
  a `label`). Keep `gamesReport/pdf/index.ts` reachable only through
  `gamesReportPdfLoader.ts`'s dynamic `import()` (`gamesReport/chunk.test.ts`). 1,400
  games take about 4 to 5 seconds to draw (measured in `pdf/render.test.ts`), during which
  the page waits.
  Games picked by hand get the same report through `SelectedGamesReportDialog.tsx`
  (`{rows, onClose, returnFocus}`, the picked games as All Games rows; opened by the Review
  page's selection bar and by All Games' Edit bar): no Which games or Result, a line saying
  what is in it ("4 selected games: 3 losses, 1 win · 12 Oct – 1 Dec 2026"), Include (Summary,
  Every game, and for up to `SELECTED_DETAIL_MAX` 25 games "Each game's own pages" with Turn
  by turn and, when a picked game has one, Saved AI Coach answers, read in the background
  through `savedReviews.ts`, four at a time, any failure none), Hide opponents' names, Look
  and Colors; nothing remembered. Pure rules in `selectedGames.ts` (words, `selectedScope`:
  `GamesReportScope.picked`, the file base `games-[<deck>-]selected-N-<newest day>`,
  `gamePagesOrder`). The PDF (`pdf/selected.ts` `downloadSelectedGamesReport`, through the
  same loader; `pdf/selectedModel.ts`, `pdf/SelectedGamesReport.tsx`) is the summary and list
  over exactly those rows, then each game's own pages in the list's order
  (`gamesReportModel.listGameOrder`), composed as the whole-match report composes a game:
  the game report's `PageOne`, `ReviewPages`, `TurnPages` from `share/pdf` over
  `buildReportModel`, unchanged, headed "GAMES REPORT · GAME 2 OF 4", page numbers through
  the file. Each game's `/api/game` and `/api/game/share` are read four at a time; a game
  that cannot be read loses its own pages only. One image lookup for the file. In both 560 px
  dialogs the foot's file name is one line with an ellipsis (`.games-report-file`), over
  "Made on this computer".
- `ui/stream.html` + `ui/src/stream/`: the Stream Kit, OBS/Streamlabs browser-source
  widgets (`overlay`, `deck`, `scorebug`, `record`, `games`, `deckstats`, `matchup`,
  `opponent`, `lands`, `result`, `spotlight`, `break`) built as a second Vite entry and
  served by the dashboard at `/stream.html?widget=<id>`. No app shell, no `styles.css`,
  transparent page (`stream/stream.css`, sized in em from `--sk-scale`). Every option
  lives in the URL (`stream/options.ts`: `streamUrl` writes only the widget's own
  non-default options), so the tracker stores nothing; the Stream Kit page
  (`#/stream-kit`, a topbar icon between Feedback and Settings;
  `StreamKitSettings.tsx`, widgets grouped by `options.WIDGET_GROUPS`, headings on the
  page; its sidebar is only the way back) builds the links and keeps its choices in localStorage.
  Size, background and credit are set per widget (`readsOption`; the full overlay has its
  own background slider); the saved `shared` choices from before are each widget's starting point.
  A `preview=1` page follows those choices live (`stream/previewSync.ts`: the
  `storage` event rebuilds its options and address); OBS sources never do.
  `palette` (`standard` / `colorblind`) is read by every widget and set once, by the
  "Colors for every widget" select under Getting started's tips (beside it the "What
  Colorblind changes" bubble, `PaletteBubble` with `dark`, whose swatches are `stream/paletteSwatches.ts`, held to
  stream.css by a test; the copy-the-links note under it); it is saved as `palette`
  beside `shared` / `widgets`, and until picked there it follows the dashboard's
  `readPalette()` (`previewSync.streamPalette`). `colorblind` puts `data-palette` on `.sk`:
  wins blue, losses red, the overlay's Okabe-Ito type colors for the `.sko` names and the
  `.sk-type-*` stripes, a neutral normal zone in the lands widget (stream.css, end of file;
  change it with `overlay/src/styles.css`). A link without it is the standard look. No
  high-contrast option here.
  `overlay` is the in-game panel plus its sideboard (right/left/below/off) with the
  overlay's background slider (`opacity`, not the shared `bg`); `stream/overlayView.ts`
  mirrors `overlay/src/model.ts` and its CSS mirrors `overlay/src/styles.css` in px under
  `zoom`, so change both when the in-game panel changes. Stream widgets draw mana costs
  with `stream/widgets/ManaCost.tsx`, a copy of the overlay's (the `/icons/*.svg`
  vectors plus grey badges), never the dashboard's mana-font `ManaCost`. Credits sit top right, never on
  a line of their own.
  Widgets read only existing endpoints: `overlay` and `deck` poll `/api/overlay` with its ETag (`stream/useOverlay.ts`),
  the rest but `spotlight` poll `/api/live?events=0` (skips the event feed; `games`
  lists its `games`, Live Scoreboard's Today's Games, capped by `count`), `spotlight`
  polls `/api/live?since=`. Their pure logic sits in `stream/liveView.ts`. For them
  `/api/live`'s `now` carries `match_score`, `deck_record` with Deck Manager's
  ranked/unranked/play/draw splits, `today_wins`/`today_losses` and `recent` results,
  `rank.start` (the rank at local midnight), `opponent_seen` and `draw_quality`; the
  payload's `today` carries the `play`/`draw` split the record widget shows; the
  last two of `now` are live_status
  columns the tracker writes (`_live_opponent_seen`, `_live_draw_quality`, which runs
  `draw_quality_metrics` on the opening hand and draws, cached on the draw sequence).
  Between games records count the frozen game; during one they exclude it. `record`,
  `games`, `result` and `break` show today (`liveView.todayRecord` / `todayGames`);
  a link's `period=session|today` from before is ignored, and `break`'s Record part
  keeps its link name `session`. Every widget's optional parts
  are listed in `options.WIDGET_PARTS`; the link's `hide` names the ones turned off
  (`shows(options, part)`), so new parts show on old links, and Settings draws them as
  one Show list with the `opponent` name toggle. Recent games' 0.7.5 `record=0` still
  parses as `hide=record`. `result`
  shows only games that finish while it is open. Its setup card links to the desktop
  Post-game review setting for entering reasons and notes. Keep the editor and its
  contents out of the OBS browser source. Card lists taller than the source
  (`overlay`, `deck`, `opponent`) fit the viewport and scroll themselves
  (`stream/autoScroll.ts`, `widgets/AutoScroll.tsx`; the loop runs only on overflow). The spotlight never replays history: `stream/spotlight.ts`
  catches up silently until a poll brings nothing newer, and resets on a new tracker
  session or after an error. `demo=1` uses `stream/demo.ts` and makes no requests;
  `preview=1` paints a checkerboard. Widgets stop polling while the page is hidden.
  Game widgets hide between games unless `idle=show`. The dashboard listens on
  127.0.0.1 only; a LAN listener for two-PC streaming is planned in
  `docs/plans/STREAMING.md`, which also holds the later streaming phases.
- `ui/src/staleBuild.ts`: a page left open across a dashboard update (a release, or a
  rebuild of `ui/dist`) runs the old build, whose lazy chunks (the Replay page, the Share
  dialog, the three PDF makers) no longer exist: Vite names them after their content.
  `buildChanged()` fetches the page (`no-store`) and compares its entry script with the one
  this page runs (`loadedEntry`; null in development and tests, so nothing is fetched
  there). App checks when the hash moves to another page (`reloadIfBuildChanged`, at most
  every `CHECK_EVERY_MS`) and reloads then, since the address says where to land;
  `importOrReload` wraps the lazy routes and reloads when the chunk is gone for that
  reason (never the replay warm-up); the PDF loaders never reload (the dialog's choices
  would be lost) and say "Tapps Tracker was updated while this page was open. Reload the
  page, then download again." (`pdfMakerError`). `reloadForNewBuild` never reloads twice
  within `RELOAD_GUARD_MS` (sessionStorage). Wrap any new lazy route in `importOrReload`.
- `ui/src/nav.ts`: each page's sidebar entries. An entry with `page: true` is the page
  itself (All Decks, All Games, Challenges, Opponents, Matchup, Settings): AppShell keeps
  it lit (`aria-current="page"`), a click goes to the page's top, and the scroll-spy leaves
  it out. The pages a sidebar tile opens (Live Scoreboard, Review, Replay's list, Deck
  Finder, Deck Manager), and the Stream Kit page, list only "← Back to dashboard": their tile is lit while they are
  open, so they get no entry of their own. A section entry scrolls to its
  section; only on the Overview does the click also write `#<section>` into the address
  (on a `#/...` page that would replace the page's own address).
- `ui/src/components/FeedbackButton.tsx` opens the Feedback dialog from the top bar
  between the theme toggle and Stream Kit and from the desktop menu (`/?feedback=1`, removed on open).
  The public GitHub draft uses the real `/api/version` version and platform key
  when available, plus App's static page name. Never include a personalized
  heading, URL, game data or logs. Questions and ideas use a mailto link to
  admin@tappsai.dev with the subject `[Tapps Tracker] Feedback – <page>`.
  Copy copies the address alone. Star on GitHub opens the
  repository. Nothing is posted or starred automatically.
- `ui/src/supportLink.ts`: the Buy Me a Coffee username for the pink (`--coffee`) sidebar
  tile below Deck Manager (expanded and collapsed). Empty hides the tile; it opens
  `buymeacoffee.com/<username>` in a new tab and is covered by `ui/src/SupportLink.test.tsx`.
- `src/mtga_tracker/settings.py`: shared `settings.json` — top level of the repo next to
  `config.py` for source runs, per-user data dir for frozen builds (legacy `data/settings.json`
  migrates automatically). Startup preferences are stored in its `startup` section.
- `src/mtga_tracker/startup.py`: per-user Windows Run / macOS LaunchAgent registration. Frozen
  builds register the app/executable; source runs register the active Python environment.
  `--login-start` marks OS launches so an already-running app exits quietly; it does not override
  the saved browser preference.
- `src/mtga_tracker/settings_api.py`: dashboard settings for Settings → AI and Deck AI, Deck Finder creators,
  startup behavior, the saved game modes, overlay control, platform capabilities, and resolved tracker paths. The menu
  "Tracker Settings" action opens this dashboard page. `settings_dialog.py` retains
  the PyQt Deck AI settings implementation.
  If the overlay status check raises, `_overlay_status` logs the exception and
  keeps GET /api/settings available. Only `overlay.running === null` shows
  Status unavailable and hides the overlay controls. A stopped or missing
  overlay still has a known status, even after an intentional quit.
  On Settings only, `SettingsPage` renders `settings/SettingsSearch.tsx` in the
  top bar through a portal. It searches the mounted card headings and group
  names locally. Mark specific destinations with `data-setting` and optional
  `data-keywords` using static labels only. Never index user values or send
  the query to the server. Selection expands the card and focuses the result
  without changing a setting or discarding drafts.
  `ui/src/components/SettingsPage.tsx` layout: a full-width Tracker card (MetricCard
  tiles for games captured, last game, version and Deck AI from `_tracker_info`, then
  the paths, with small Database health | Reset tracker data links on the Log DB row (`#/audit` and
  `#/reset`, two separate pages whose sidebar is only the way back; the links never reset
  anything themselves, and `ResetPage.tsx` lists what a reset deletes and keeps); there is no
  Database Health section), then `SettingsGroup`s General (Startup with Appearance under it in a left column, `.settings-column`, that ends level with Updates on the right; `components/settings/AppearanceSettings.tsx`: Theme, Dark | Light, the topbar toggle's own state passed down from App as `theme` / `onThemeChange` so either moves both, and Colors, Standard | Colorblind, each a label and a two-way radio switch in the Matchups switch's style; both browser choices saved on click), Tracking (the full-width Saved game modes card,
  `SavedGameModes.tsx`: one tile per mode with the feature cards' `FeatureSwitch`, three by
  two, saving each switch as it flips; labels in `ui/src/savedGameModes.ts`), Features (overlay, Post-game review, Buy on Paper, creators, Deck naming),
  AI (`components/settings/AiSettings.tsx`, see `ai_settings.py` below),
  Review (the full-width Review reasons card, `settings-review-reasons`, `components/settings/ReviewReasons.tsx`, pure rules in `ui/src/review/reasonSettings.ts`: the Review page's Losses | Wins switch (`&side=win` in the address opens on wins), an All / Hidden / From your tags / Look alike filter shown only when one of the last three holds any, then the side's reasons under Built-in and Yours headings, each group two lists side by side read downwards (`inColumns`), a row its name, a tag beside it (From your tags, Best-of-3 games, Tracker suggests it), its games on that side with a bar against the side's most used, a Shown switch for that side alone, Rename (a box under the row; a name another reason has asks "Flood already exists. Move SUPERFLOOD's 1 loss to Flood?" before merging), Merge (a select of the side's other reasons, "Move its games to", a look-alike first, then the same question; it sends `rename_to` the target with `merge: true`) and Delete (a confirmation from `GET ?label=`: the games it comes off, how many go back to To review, that the tracker stops suggesting it; then Undo for `UNDO_VISIBLE_MS` 10 s); a reason of yours that looks like another of the side says so on a line under its row, "Similar to Flood" with Merge into Flood (`reasonSettings.similarTo`, worked out in the browser from the list: its name holds the other's, from 4 letters, or the two are a letter apart, two from 9 letters; only an own reason is pointed at another, a built-in target first, and of two of yours the one on fewer games; never merged without the confirmation); a long name wraps, never an ellipsis; deleted built-in reasons offered back under the list, an Add box, and what a change did (Undo, a status, an error) in a strip that sticks to the window's foot because the card is tall; every write sends `list: true` and the card takes the answer's list; independent add drafts per side, read-only with a note until the tracker has run migration 54; Beside the card's collapse button a (?) (`ReviewReasonsHelp.tsx`, `Section`'s `headingAction`, the collapse button's look) opens "How review reasons work" in a `DeckModal` 920 px wide: what a reason is, a labelled row per control (Losses | Wins, Built-in and Yours, Shown, Rename, Merge, Delete, Add a reason), then "If you used the old Tags line" with four steps; it must not scroll at 1366x768 and no row may wrap to one word (measure after changing its words).),
  Sharing (Share options for this browser, preserved by Restore defaults),
  Streaming (a Stream Kit card that only links to `#/stream-kit`) and
  Your data (Backup beside Export at 60/40, `columns="split"`, stacking under 1240px), then
  Defaults: Restore defaults (`RestoreDefaults.tsx`, a confirmation listing what goes back and
  what stays) posts `POST /api/settings/restore-defaults` `{"confirm": true}`
  (`settings_api._restore_defaults`, local origin and JSON only). It puts startup,
  update preferences, saved game modes, the overlay, Buy on Paper, Deck naming, the
  Deck AI switch, the AI section's review switches and local-model limits (step "AI",
  `ai_settings.restore_defaults`), Post-game review and the built-in review reasons (step "Review reasons",
  `review_edits.restore_builtin_defaults` on the dashboard's database) back to their defaults, step by step (a failing step is listed in
  `errors`, the rest still run), and keeps Settings → AI's switch (a consent choice), Deck AI keys/provider/models/local server addresses, Deck Finder creators, the backup folder,
  Stream Kit choices and the review reasons the player added. Change a default and keep the dialog's lists in step. The page then reads
  the settings again and rebuilds every card above Defaults from them (`cardsKey`).
  Two-column groups drop to one under 940px of group width (container queries).
  Each card's state tag is `Section`'s `badge`; forms report saves upward
  (`onChange`/`onSaved`) so the tags stay current. The overlay, Buy on Paper and Deck naming
  use a `FeatureSwitch` (role="switch") in that slot, and the page owns their
  saves (the AI group saves its own and reports upward). Two cards of a two-column group are
  one height: the shorter keeps its closing line (`.feature-keys`) at its foot, and a card's
  reference rows (`.feature-how` / `.feature-rows`: Buy on Paper's "Where the prices come
  from", one row a priced store from `PAPER_VENDORS`; Deck Finder Creators' "What to enter",
  `CREATOR_HELP`) are sized so neither card of a row is left with a blank foot at a
  1420 to 1730 px window; the creators' YouTube box takes what height is left. After
  changing a Features card's words, measure both cards of its row again. In Features the
  In-game overlay, Post-game review and Buy on Paper cards each take a full row
  (`components/settings/overlayCard.css`); Deck Finder Creators and Deck naming share the
  next. Post-game review stays directly below In-game overlay. Keep
  `settings-post-game-review` for the desktop and Stream Kit links.
  `PostGamePreview.tsx` shows read-only Bo3 win and Bo1 loss examples with
  either feature off. Render the editor's latest saved reasons between the
  desktop header and footer captures. Respect each side's hidden and deleted
  reasons and omit Bo3-only choices for the loss. Keep draw status independent
  of the reasons. Suggest the visible Mana screw built-in under its current
  name on the loss only. Refresh the captures in `ui/public/review/` after
  desktop layout changes with `venv/bin/python scripts/post_game_pictures.py`
  (offscreen Qt and fictional games). Capture the window interior for the
  viewer, which supplies its own frame. The separate thumbnail ends below
  the matchup, with the preview button in its own row. Edit review reasons and Settings search
  use `revealSetting` to expand and focus the destination.
  The overlay card holds its status line with Preview overlay at the right while running, the panel chooser and Minimized appearance
  (`components/settings/OverlayMinimized.tsx`, `overlayMinimized.css`: a radio group of
  three picture cards, Rail, Bar and Minimal), then the hotkeys. It has two layouts by the
  group's width. Under 1240 px (a 1366 or 1440 px window) Panels is three across and the
  three pictures take the card's full width under it; three pictures beside Panels there
  would be under 230 px each. From 1240 px (1730 px and wider) Panels is three stacked rows
  on the left and the pictures sit on the right (64% of the card, at most 355 px each); the
  rows stretch to the pictures' height so both halves end level. After changing the card's
  words or pictures, measure at 1366, 1440, 1730 and 1920 px in Chrome and Firefox: no
  picture under 230 px wide, no note ending on one word, and `.overlay-panels` and
  `.overlay-min` bottoms equal in the split layout. While a save runs the chooser is
  `aria-disabled` and ignores changes; it never takes the `disabled` attribute, which
  would drop the keyboard's focus. Deck naming (`GET /api/settings` `deck_names`, `POST /api/settings/deck-names
  {enabled}`) switches only the daily download and shows the file's date and sources;
  under it the player's rename rules ("Renamed decks", each with its games and Remove).
  The Deck AI switch saves only on/off with the last saved provider, keys and models
  (the provider form has no enable checkbox; Save keeps the switch's state), and a "No API key"
  tag sits beside it while it is on without a key. A finished update check that found
  no update file (the newest release predates the updater) reads as up to date.
- `src/mtga_tracker/deck_manager.py` / `deck_manager_api.py`: general local deck library,
  `#/deck-manager` and `/api/deck-manager/*`, using the same selected `--db` as analytics.
  The collection uses a full-page responsive tile grid; details/revision editing and
  new imports open native dialogs. CardLink previews portal into their containing
  dialog so the browser’s top layer does not obscure them.
  Saved/Arena tiles are cards (`deck-manager-tile-wrapper` draws the border) with the
  deck button beside a status column under the checkbox. The record has the
  full bottom row. Grid columns have a 342px minimum or the available width,
  with 76px artwork (60px on compact tiles). Arena presence and backup status
  buttons filter on click. Changing a filter clears selection. Pills only tell decks apart: a saved
  deck shows green In Arena (Not in Arena is a filter option, no pill) and its kind,
  **Exact copy** (`native_restorable`) or **Deck list** (text, Deck Finder and
  log-captured lists alike). Both kinds are passive labels. Filter by kind
  using the status dropdown. Trash shows no
  In Trash pill and Arena tiles no In Arena pill. Before Arena is read, saved decks
  show no presence pill or filter: never infer Not in Arena from a missing read.
  On the Arena tab, an exact backup shows Changed in Arena when both
  `arena_modified` values are known and the roster's is newer. Otherwise
  it shows Backed up. Use the saved revision's `saved_at` in the Arena dialog,
  since `updated_at` includes notes and collection changes.
  The ? dialog (`DeckManagerHelp.tsx`) explains the local library first, then
  freeing a slot or, without direct transfers, log capture and manual import.
  It stays dismissible during a job. Clear the previous detail on reopening a
  saved deck or saving a revision so an old list cannot be copied or restored
  while the new read is pending.
  Clean up beside ? (`DeckCleanup.tsx`, Saved Locally and loaded Arena with
  no tile selected) respects the tab filters. GET `/api/deck-manager/cleanup?scope=arena|saved`
  reads the cached private `_roster` and local database only. `deck_cleanup.preview`
  compares the latest Arena and tracked play days by deck id with the latest
  known change (including local changes on Saved). Skip unknown plays, known
  favorites and pending saved backups. Offer 30/90/180/365 local calendar days,
  default 180. Sort by last played (oldest first initially) or name in either
  direction, keeping exclusions by ID. Trash Selected (Local) and Delete Selected
  (Arena) open a separate confirmation with the same scope label and only the
  checked decks. Recheck the
  per-deck keys in the local Trash transaction or against the fresh Arena roster
  before the first transfer, then compare each archive to its reviewed snapshot.
  Arena cleanup defaults to `store` without a collection override. Turning off
  backups requires a distinct `delete_arena` job with `DELETE_WITHOUT_BACKUP`
  confirmation and cleanup keys. This choice resets each time the dialog opens.
  Moving a deck to Trash opens a recoverable-action confirmation; native Restore
  to Arena (or Add to Arena for text-only revisions) appears as a yellow button
  in the deck dialog header beside Copy deck list and Close, hidden when Arena has the deck.
  Every tile (saved, trash and Arena) has a top-right 24px checkbox in a separate
  44px target (hover tints it; a click draws no ring, Tab rings the box itself);
  selection never opens details, and clicking an Arena tile opens its
  dialog (`ArenaDeckDetail.tsx`) with the deck's cards from the last roster read:
  `_public_roster` keeps each deck's piles under the private `_cards` key (left out
  of the status poll) and `GET /api/deck-manager/native/deck?id=` names them from
  that cache without contacting Arena. Both lists carry `commanders` when
  present, in pile order. Use the first as tile art and show hover previews
  beside the colors. `DeckCardLists` puts full commander pictures before the
  main deck using `useBatchedCardImage`, keeping names available offline.
  Without a commander the Arena tile card is the summary's `DeckTileId`
  (a GrpId); `DeckArtId` is an *art* id, mapped through
  `CardDatabase.grp_ids_by_art_id` and never used as a card id.
  The top is two rows: tabs with a compact Arena status chip (`ArenaStatusChip`,
  full text in its tooltip; hidden before the first read, when a green
  `deck-manager-load-arena` Load Arena decks button stands alone), a labeled Rescan Arena button
  (`deck-manager-rescan`, re-reads the roster), Back up all and Back up changes
  (once Arena is read, on every tab, or Capture Arena lists when native reads are
  unavailable), Find duplicates and Clean up on Saved and loaded Arena with no
  selection, and a ? help button. There is no overflow menu. Then one bar. With nothing ticked
  the bar holds, in this order, search (it stops growing at 340px), sort, the deck color
  picker (`ColorSelect`: exact combinations counted from the tab's decks by
  `colorOptions.ts`, filtered in the browser, kept between tabs and read as All colors on
  a tab with no deck of it; hidden while the tab's decks have no colors; styled as one of
  the bar's selects), status and, on Saved, collection; then, on the right and never
  closer than 28px to the last dropdown, the tab's adds (Saved: New collection, Add
  deck; Arena: Add deck); ticking a deck swaps it for the selection
  (✕ = Select none, count, Select all) and its actions (Saved: Move to collection,
  Restore to Arena, Compare, Move to trash; Arena: Back up, Move to collection,
  Compare, Move to trash; Trash: Delete permanently). The `DeckManagerStatus` banner
  renders only for warnings, running jobs and results. A result is the banner's headline (its Arena summary stays beside it; a plain line under a warning or job), never a boxed message; after a load or rescan the usual "Arena decks loaded" title stands alone. Only errors get a box, and dialog notices are plain lines. Arena's Add deck (`add` job
  from pasted text) names a blank import from its `Name` line or "DeckManager Import
  Deck". Arena's Move to
  trash is a `store` job with `trash: true`: `deck_transfers.transfer` trashes the
  saved entry only after the journal records a verified removal.
  Compare (`DeckCompare.tsx`, pure diff in `ui/src/deckCompare.ts`) takes two
  selected decks from one tab, pinning the revision or Arena read time.
  Compare revisions in DeckDetail reuses the open list and reads only the other
  revision, initially the preceding one when available. Keep the notes draft.
  Find duplicates (`DeckDuplicates.tsx`, GET `/api/deck-manager/duplicates?scope=saved|arena`,
  `deck_duplicates.py`) runs on demand over the whole tab, ignoring filters.
  Use current nontrashed revisions or the cached roster. Skip partial lists and
  unresolved cards. Compare quantities by section and name regardless of printing.
  Group exact copies even under different deck names. Also show same-name conflicts
  and the closest earlier list in name order at 90% or more of the larger main
  deck, counting commanders and companions. No automatic merging or deletion.
  In Find duplicates only, show a removal action per side after both lists load.
  deckDuplicateGroups.ts collects exact matches by the first copy's ID and
  name conflicts by name. Render and page whole groups, with every copy once
  in its group, including renamed copies. Keep similar percentages per pair.
  Assign letters per repeated name by deck ID for the life of the dialog.
  Keep them through Swap sides and refreshes after removal. Show save kind and
  time or Arena favorite and edit time next to the names. For three or more
  entries choose any two before loading their cards. Confirm the chosen deck
  and keeper, then refresh groups on completion, retaining the filter and
  showing remaining copies.
  Send duplicate_pair (both IDs mapped to their compared versions) with one
  saved Trash selection or on one Arena store selection. Check both active
  revisions in the Trash transaction. For Arena check the cached read time,
  account and both fresh snapshots, then verify the selected archive against
  that read. Keep the backup in Saved Locally with no collection override.
  A blank-name Arena import sends `rename_if_taken`, and `add_import`
  numbers the name past the roster's names (`unique_name`). Saved Locally has a
  collection filter, and its search matches collection names. Arena's deck
  `LastUpdated`/`LastPlayed` attributes (JSON-quoted text, any fraction length,
  `0001-01-01` = never) become `arena_modified`/`arena_played` UTC ISO via
  `deck_manager.arena_time`: on roster decks, and for saved decks from the current
  revision's native snapshot (`list_decks`, deck detail). Both tabs sort by them,
  undated decks last. The Arena tab's sort is its own (`tapps.deckManager.arenaSort`,
  default `modified-desc`). Roster decks carry `is_favorite` (Arena's `IsFavorite`
  attribute); favorites get gold tiles in a foldable Favorites section above
  My Decks (Arena's name; a search or filter keeps both open). Tile art never
  bursts Scryfall's API: `card_art.tile_art` gives roster and library decks an
  `art_url` (cards.scryfall.io art crop via the replay `set|collector` id cache,
  `replay_builder.cdn_image_url`) and an `art_print` (`set/number`); a tile without
  `art_url` asks the page's batched collection request (`useBatchedCardImage`, by
  `art_print`, else by name; one request for a page of tiles) and only when that has no
  answer tries `/cards/<set>/<number>`, `/cards/arena/` and the 2-per-second `/cards/named`.
  `DeckModal` closes only with its close button or Esc, never from a click outside it.
  Tile color pips sit under the format line; an Arena tile's star sits left of its
  checkbox. A tile's bottom left shows its record from tracked games
  (`DeckRecordBadge`: a small table with Played first, then Ranked and Casual
  (every unranked queue and event) wins–losses and win rate, each only when played;
  Play / Draw win rates from `participants.went_first` (heading in the app's teal
  `--on-play` / purple `--on-draw`); a faint "No games logged" when
  never played. The same table (`.deck-record`) shows under the dates in both deck
  dialogs (`deck-record-dialog`) and under each deck in Compare (`CompareSide.record`). Ranked = a queue whose `normalize_match_format` label says
  "(Ranked)", like the deck page's splits. "Casual", not Arena's "Play" queue
  name, so it can't be confused with on the play),
  counted by Arena deck id (`participants.deck_id`) so renames keep it
  (`deck_manager.played_records`, games not Bo3 matches, like the Overview). The
  library response carries `records` by Arena id for the Arena tab; a saved deck's
  `record` adds up every Arena id it has been (`saved_arena_ids`: bindings,
  backup snapshot `DeckId`, log captures' `metadata.arena_deck_id`). The star (tile and Arena dialog) runs a `favorite` job for exactly one deck:
  `arena_decks.js` `setFavorite` mirrors Arena's `WrapperDeckUtilities.setFavoriteInternal`
  (loads the deck with `GetFullDeck`, `Client_DeckSummary.set_IsFavorite`, then
  `DecksManager.UpdateDeck(deck, DeckActionType.Updated = 6)`), refreshes the cache and
  reads the deck back, failing unless only the star changed (name, piles, skins equal).
  It needs the Decks screen, is idempotent and is not journaled (no create/delete).
  Validated live on macOS (IL2CPP) on 2026-11-03; Windows (Mono) is not yet validated. The deck payload's `card_info` (mana cost,
  mana value, type per name, from Arena's local card DB) orders spells by mana
  value with lands last. Both deck dialogs (`DeckCardLists.tsx`, grouping in
  `ui/src/deckCardGroups.ts`) group the main deck under type headings (lands last)
  in up to three columns, each row with its cost on the right. Deck Manager's
  costs (these dialogs and Compare) use the in-game overlay's symbols through
  `stream/widgets/ManaCost.tsx` (vectors plus grey badges, styled by
  `.deck-card-cost .mana`), not the dashboard's mana-font `ManaCost`. Types come from
  `CardDatabase.list_type_indexes` (by id, then by name for pasted lists), which
  places multi-type cards (`Types` "1,2" = Creature, land creatures = Land); the
  analytics `get_card_type_category` keeps its single-code answer. A two-faced
  card shows its front face's cost (Arena joins a Room's costs). Deck Info
  edits notes only. Omit tags on save to preserve legacy tags in storage.
  Search includes commander names and notes (also from a linked Arena backup).
  The tile tooltip shows the notes or the deck name when empty.
  `DeckDetail.tsx` keeps a draft and prompts before closing, changing
  revisions or taking an action that leaves the deck. Route header actions
  that leave through `leaveDeck` (`DeckEditGuard.beforeLeaving`). Escape on
  the warning keeps editing. Save and continue waits for a successful write.
  Only a dirty draft registers a browser `beforeunload` warning.
  Local bulk removal supports all saved deck types,
  including decks still in Arena. Both bulk Trash and permanent-delete dialogs list
  every selected deck; `/api/deck-manager/remove-selected` validates explicit
  confirmation and applies the entire selection in one transaction. Permanent
  deletion still requires Trash and protects pending transfer backups.
  A card line's printing is read by `deck_manager._PRINTING` ("Opt (STA) 19"; the set code
  may hold an underscore, "(MPS_AMONKHET) 34"). Before 0.8.0 an underscore was not
  allowed, and such a card was saved with the printing in its name. `validate_deck`
  compares a saved list with a fresh parse of its text, so both sides go through
  `_with_printing_split`: change the pattern and a list saved under the old one must
  still validate, or its backups stop merging. `repair_import_names` (run from
  `apply_pending_migrations`, so on every tracker launch and library connection; one
  small query when nothing needs it) saves the corrected list as a new current
  revision. A stored revision is never rewritten: its hash is what a backup merge
  checks ("A deck revision UUID has conflicting contents").
  Migration 33 creates independent `managed_decks`, `managed_deck_revisions`,
  `managed_deck_cards` and `managed_deck_bindings` tables. Library trash/reset
  never deletes Arena decks; gameplay reset preserves the library. Permanent local
  deletion requires a trashed entry and explicit confirmation, and removes its cards,
  bindings and revisions in one transaction. `.tappsbackup` carries
  decks and revisions; merge unions verified snapshots and skips Arena bindings. Restore
  previews count deck/revision losses even when no games are lost.
- `deck_native_api.py` / `deck_transfers.py` / `native_deck_bridge.py` /
  `native_deck_archive.py` + `assets/arena_decks.js`: direct native Deck Manager
  jobs, explicitly started from the dashboard. GET/status polling never attaches.
  The Arena tab supports bulk backup/move; Saved supports direct native restores.
  Deck Finder's Add to Arena uses explicit `add` jobs. Arena's TryImportDeck parses
  text in memory with live Decks providers; validate complete pile/card-name counts
  before persisting a native archive and calling the existing journaled restore.
  Reject inventory clamping/unresolved names/Maybeboard instead of creating a partial
  list. Import request IDs retain text/name/format provenance and must not replay as
  different lists. The localization provider is the verified static field
  `Wotc.Mtga.Loc.Languages.ActiveLocProvider`, not a getter; CurrentLanguage is a getter.
  Do not attach or restart Arena/tracker while the user plays. Wait for the user to explicitly report
  being out of a match on Decks before any live validation; app restarts still
  require explicit approval.
  Runtime support is Unity `6000.3.14f1` on Apple Silicon macOS (IL2CPP, validated)
  and x64 Windows (Mono, validated), gated by `paths.native_deck_platform_supported`
  and the adapter's `ARENA_ARCH` build check. Windows Arena ships no `GameAssembly.dll`;
  it embeds `mono-2.0-bdwgc.dll`. `arena_decks.js` picks `il2cppRuntime()` or
  `monoRuntime()`, which expose the same helper names; keep deck logic runtime-neutral
  and put any new runtime call in both. Object/array/string/struct layouts match on
  64-bit, so the layout checks are shared. Mono pitfalls (both seen live): its JIT
  uses hardware faults for null checks, so `mono_runtime_invoke` must keep Frida's
  `exceptions: 'propagate'`; `mono_field_set_value` takes a reference value
  itself but a value type by pointer; and Mono's invoke takes a `Nullable<T>`
  argument as a boxed `T` or null, where IL2CPP takes the raw struct. The bridge attaches to `MTGA` or `MTGA.exe`. Frida is pinned per OS (macOS 17.26.2, Windows 17.9.0) and lazily imported. A macOS update can break attaching: every job then fails with the generic "lost its connection" message and stderr shows `frida.TransportError: timeout was reached` at `device.attach` (macOS 27.2 did this to 17.9.0). Test a newer Frida in a scratch venv with a read-only `nb.attach()` + `roster(refresh=False)` before suspecting the adapter; the asset and
  extension are included in both platforms' packaging configuration.
  Check the active-game row before attachment and between transfers, and check the
  live Decks controller, same native service and authenticated account for writes.
  Only AccountInformation.AccountID is read/hashed; never read credentials.
  Migration 35 adds `managed_deck_collections` and nullable `managed_decks.collection_id`.
  Named collections render collapsed and Unsorted open; search/status filters expand
  all, and creating or moving decks into a collection expands it.
  Saved decks belong to one named collection or Unsorted. Store jobs take one optional
  top-level `collection_id` (null = Unsorted) that also reassigns an earlier backup. Collection removal moves
  all members (including Trash) to Unsorted; it never deletes decks/revisions.
  An explicit Arena backup or move that reuses a bound entry returns it from
  Trash in the same transaction as the backup. Move to trash puts it back in
  Trash only after verified Arena removal. Log captures never untrash decks.
  `deck_collections.py` owns atomic moves and collection merge mapping; backup merge
  combines equal collection names and gameplay reset preserves memberships.
  Deck Finder passes the saved entry ID to native add so its full native revision
  upgrades the same entry, retaining notes, collection and earlier text revisions.
  Back up changes (`backup_changed`, no selections) uses a fresh roster. Skip only
  active, account-bound current native revisions whose validated snapshot matches
  exactly, including skins and dates. Use the existing backup batches and cancellation.
  Jobs expose verified step counts for progress bars. Connecting stays indeterminate.
  `nativeDeckPolling.ts` keeps one request in flight per visible watcher. While a job
  runs pause status and ask `/native/job?wait=1&id=...` to wait for completion or 1.5 s.
  At most four requests wait across tabs. Responses without `waited` use a 700 ms
  fallback. Keep handlers free of DB handles and Arena calls while waiting.
  Status `since=<refreshed_at>` suppresses unchanged tiles. Deck Finder asks for
  `summary=1`. A response with `roster_omitted` keeps existing tiles.
  Deck Manager's status banner shows the bar without the job's detail line (its
  title already names the job; `DeckTransferProgress showDetail={false}`); Deck
  Finder keeps the line. Each job prints cumulative timings to stderr, with the
  connection steps (`frida`, `find`, `attach`, `script`, `open`) and Arena's
  `ForceRefreshCachedDecks` (`refresh`) vs `GetAllDecks` read (`read`, the
  roster's `timing_ms`). The first status poll warms the card-DB indexes a roster
  read uses (`_warm_caches`), and `deck_colors` rebuilds its expired index in the
  background instead of on a read. A plain Load/Rescan (`connect`) reads the deck
  list Arena already holds (`roster(account, false)`, no `ForceRefreshCachedDecks`):
  Arena loads every deck at login and updates its copy on each edit, and only one
  Arena session can be signed in. It falls back to the server refresh when that
  copy is empty or any deck's cards aren't loaded (`contents_loaded`). Every other
  job starts from a server-refreshed roster, and checks after writes keep it.
  `deck_native_cards.py` shares a single card reader keyed by file path, mtime and
  size. Resolve interchangeable names only if counts disagree. Build public
  rosters outside the job lock, once per report. `createPrepared` returns the
  refreshed report with the full deck. Check the account, freshness and other
  deck ids, then verify by fetching the new deck independently. Refuse a bound
  deck already in Arena before promoting an import draft. A final import archive
  differing from the verified deck leaves the transfer uncertain for reconciliation.
  After a job that sent a create/delete, closing the attachment calls `refreshscreen`:
  it starts Arena's own `DeckManagerController.Coroutine_LoadDecks(_selectedBucket,
  deckId)` on the open Decks screen, selecting the last created deck (`Guid?` is a
  HasValue byte plus the Guid at +4); skipped while Arena is loading or a request is
  pending. Selection does not scroll, so `scrollToSelectedDeck` then centers that tile
  via the `ScrollRect` on the `DeckViewSelector` (content pinned at the top) once the
  rebuilt tile exists, skipping a collapsed folder. It is display only and best effort,
  and never fails a verified transfer.
  Not-on-Decks failures use the bridge's single `DECKS_SCREEN` message; the job API
  strips Frida's `Error:` prefix and script stack before showing adapter reasons.
  Migration 34 adds `managed_deck_transfers` with one pending intent per account.
  Migration 52 adds nullable `recovery_archive_json` for Arena cleanup without a
  retained backup. That removal uses a store intent with empty deck_id/revision_id
  and a committed, read-back archive in the journal alone. Leave all library
  entries, revisions and bindings alone. Clear the temporary archive atomically
  at complete or cancelled, including on reconciliation. Keep it while uncertain.
  Commit/read back exact native archives before any removal; write intents commit
  before single native calls. Interrupted outcomes stop; reconciliation is read-only,
  never a create/delete retry. Pending journals protect their local backups from
  permanent deletion. Full backups carry journals; merge skips journals/bindings.
  Use all four piles and explicit native deserialization types; preserve Int64
  model JSON as text and exclude computed summary setters. Source/restore comparison
  ignores JSON object-key order and permits only null/empty-description equivalence;
  array order and all values remain checked. Native preparation is a separate RPC
  before write intent; preparation errors cancel locally with no create dispatched.
  A dispatched timeout remains uncertain and cannot be cancelled from absence alone.
  Native revisions with edited
  lists/name/format cannot restore stale model data. Native portable backups retain
  the hashed account provenance. No queue, crafting or gameplay calls are allowed.
  Tests: `tests/test_deck_transfers.py` and `node --test tests/native_decks.test.cjs`
  are offline and must never attach to Arena. UI checks remain the normal four commands.
  `scripts/preview_deck_manager.py --db <separate-library> --tracker-db <active-db>`
  runs only a dashboard on port 8880 by default, with live Arena actions. Its game
  guard reads the active DB in read-only mode on each check, fails closed when
  unavailable, and rejects sharing that database with the test library. Other
  dashboard POST routes are disabled except read-oriented Deck Finder fetch,
  hydrate, variants, surprise and job cancellation. It starts no tracker or desktop app.
  `tests/test_deck_manager_preview.py` covers isolation and fresh game-status checks.
- `src/mtga_tracker/deck_capture.py`: the existing log-entry pipeline archives available
  `DeckUpsertDeckV3` / `EventSetDeckV3` outgoing lists for any format before game-exclusion
  gates. They are unconfirmed observations, not a complete roster or successful save.
  A capture for an Arena deck tied to an entry by a binding or transfer row (the row
  commits before Arena logs its create) goes to that entry, and adds nothing when any of
  its revisions has the same name and list; a native backup adopts the log-captured
  `captured_deck_id` entry unless it is trashed. One Arena deck keeps one saved entry.
  Replay must not move the current revision backward; unresolved IDs remain intact in
  full backups. Do not infer slot usage/account/presence or enable native writes from logs.
  See the README's Deck Manager section, `docs/plans/INDEX.md`, `tests/test_deck_manager.py`
  and `ui/src/components/DeckManagerPage.test.tsx`.
- `deck-manager-bridge/poc/`: explicit development-only Frida/IL2CPP experiment,
  never auto-loaded or packaged. Mac Unity 6 native folder and bulk cache capture
  are demonstrated; one disk-reconstructed duplicate persisted across an Arena
  restart, was fetched with matching metadata/piles/skins, and was removed.
  The initial verification probe crashed Arena; borrowed-thread detach was fixed
  before recovery. This is feasibility evidence, not production reliability.
  Attach to an explicit running PID; never restart Arena or modify its installation.
  Reports contain private decks and belong outside git. Capture targets a new,
  separate database only. Temporary UI tests require an agreed out-of-match Decks
  session; `disposable_copy.py --execute` and `disk_restore.py --execute` require
  approval for their specific account
  create/delete test. It may delete only its new verified test copy after durable
  read-back, never the source. Unknown outcomes stop without retry.
  `disk_restore.py --resume` adopts only the journaled existing copy; it cannot
  create another deck. Typed archives keep Int64 JSON as text and restore only
  physical summary fields, excluding computed setters. Never detach an existing
  Arena-owned IL2CPP thread; release only attachments made by the probe.
  See its README (the old `docs/plans/deck-manager/NATIVE_POC.md` results are in git
  history, last in 8bd52b7); offline checks:
  `PYTHONPATH=src venv/bin/python -m pytest tests/test_native_deck_poc.py -q`
  and `node --check deck-manager-bridge/poc/probe.js` followed by
  `node --test deck-manager-bridge/poc/probe.test.cjs`. Read polling allows a
  temporary native UI rebuild but retains service identity; writes still require
  Decks open. Snapshot comparison treats only null/empty descriptions as equivalent.
- `src/mtga_tracker/deckfinder_api.py` and `deckfinder_jobs.py` run user-requested Deck Finder jobs.
  GET /api/deckfinder/job?id=…&wait=1 waits up to 1.5 seconds, four waiters
  at most. Use the 700 ms fallback only without waited. POST /api/deckfinder/cancel
  with job stops further batches on a new request or unmount. Check cancellation
  before more site reads and cache writes. In-flight HTTP reads can finish.
  Keep bounded in-memory lists and variants keyed by provider generation,
  format, source and limit or parent. Refresh retires that site's scraper
  and generation. Surprise Me tries recent detail rows first and skips
  indexes requiring another pick. Keep site reads on demand.
  `mtga_deck_downloader/fetching.py` runs small ordered batches with the
  job's cancellation context. Use separate sessions for concurrent reads.
  Share Untapped tag and period reads. Match TCGplayer events by event name
  and event date, checking missing fields against the individual deck.
  MTGO validates only enough candidates to fill three published slots.
  The browser's Performance panel records results ready and deck ready
  by site only. Request counts are tested offline in test_fetching.py.
- `src/mtga_deck_downloader/providers/base.py`: constructs each scraper lazily
  on first use, under a per-provider lock. Site/source picker metadata must not
  import scraper libraries, create HTTP clients, or fetch remote decks. Dynamic
  scraper imports are covered by the packaging spec's package-wide collection.
  The dashboard's provider cards use compact subtitles with full descriptions
  in tooltips, bundled site icons on tinted backgrounds, and a responsive grid
  sized for all seven sites on desktop. Provider cards have subtle site-colored
  fills, stronger on hover and selection; the picker omits the redundant Site
  label. Surprise Me sits beside the section collapse control in the Browse
  Decks heading. AetherHub uses a 228px asset; Magic.gg
  uses a vector Planeswalker mark. Lists of events and archetypes take the
  full width. The selected deck sits beside the list in a 40/60 layout
  (up to half the width for lists with extra stats) that stacks on narrow
  screens. Detail results open the first deck.
  The main-deck count sits beside the format, and filter pills hover in the
  provider's selection color. Deck names and titles share that provider hue,
  with a subtle matching selected-row tint and darker text in the light theme.
  Source and Copy Deck List sit together at the far right of the deck-name
  row. Add to Arena and Save to collection sit below the description in a
  fieldset whose legend links to Deck Manager, styled in its orange accent; a
  right-aligned accent pill notes that Arena must be on Decks, filled in after that failure. The heading wraps on narrow screens.
  The selected deck's card names use `CardLink previewOnly`: a hover image with
  no link to the card page (images load only on hover).
  Stale hydration responses cannot replace a newer selection or clear its
  loading state.
  An open deck with a readable list asks `POST /api/deckfinder/card-info
  {deck_text}` (`deckfinder_api._handle_card_info`: the list parsed by
  `deck_manager.parse_import`, `deck_colors.deck_colors` and
  `deck_manager_api._card_info`, Arena's local card DB only, no network) for
  `{colors, card_info}`: pips beside the title, the main deck under
  `deckCardGroups.groupByType`'s type headings and each card's cost with
  `stream/widgets/ManaCost.tsx` (`DeckFinderDeckList`), the answer kept only for
  the text on screen; a failure leaves the site's order without costs. Every
  serialized deck that carries `deck_text` also carries `colors` (`_serialize_deck`),
  which the results list shows beside the name. A deck listed without its cards
  keeps the `DeckEntry.colors` its site's results gave. AetherHub uses
  `data-color` for meta lists and per-color counts for tournaments and creators.
  Moxfield uses `colorPercentages`. TCGplayer uses `deckData.colors` or
  `deck.stats.colors.color`. Untapped uses WUBRG bits in `color_byte` and
  `cb` (variant first, then parent). For Untapped variants, prefer
  `deck_colors.colors_from_title_ids` from the encoded main deck, commanders
  and companions. Match Arena TitleId to name in the existing color index
  and use the opened deck's scoring. Keep the listed colors on missing
  titles or invalid deckstrings. Leave unknown colors blank and never
  fetch decks for colors. Once a deck is opened, the page shows its
  card-info colors on its row (`listColors`). The list merges a card named twice
  in a section (`deckFinderImport.mergeCards`) and flows the type groups, and the
  other sections, into CSS columns. `ui/src/deckFinderImport.ts` parses import text for display,
  retaining separate Deck/Sideboard/Commander/Companion sections; clipboard
  export uses the original text. Unrecognized imports fall back to raw text.
  `DeckFinderRoute` in `ui/src/App.tsx` loads the page on demand through
  `importOrReload` with its own loading state so the shared Suspense fallback
  cannot delay the site and inventory reads. Skip the Overview snapshot.
  Deck Finder reads Arena status (`/api/deck-manager/native`) only while a deck is
  open and the tab is visible (`usePageVisible`), and the saved library only when
  the collection picker first opens. Dashboard pollers skip hidden tabs.
  Its slots-full state is only the last job's read, so it is a note, not a
  disabled button; every job publishes its roster read before acting on it.
  `native_deck_bridge.availability()` locates Frida with `find_spec` and must not
  import it; only an attach loads its native library.
- `src/mtga_deck_downloader/providers/youtube.py` + `scrapers/youtube.py` /
  `youtube_decklist.py`: YouTube creator decks from the latest 15 Videos-tab
  entries sorted by Latest. Use keyless filtered player metadata, three worker
  sessions, and a watch-page fallback; never download media or require cookies
  from a signed-in browser. HGG/Sloth are defaults in `YouTubeCreators`; preserve
  these entries when old settings payloads omit `youtube`. Normalize Deck/Decklist
  headings to `Deck`; a complete 60-card list without a heading can also be
  imported when it contains at least ten card rows. Headerless Brawl lists are
  skipped because the commander cannot be identified. Strip title emoji with
  the bundled `emoji` dependency.
  One or the other per video: a list the parser accepts wins; otherwise the
  first Moxfield deck link (`moxfield_deck_url`: `moxfield.com/decks/<id>`, never
  a `/users/` profile) lists the video with no `deck_text`, the link and import
  name carried in `notes` (`moxfield_note` / `moxfield_from_notes`), and
  `YouTubeProvider.hydrate_deck` fetches it only when the deck is opened, through
  the Moxfield provider's `MoxfieldScraper.fetch_deck_text` (no second client),
  so listing a creator makes no Moxfield request. A failed fetch raises
  `ScrapeError` on open and the Source link (the video) stays. A video with
  neither is skipped (a rejected list raises its error, as before).
  Reuse verified video deck entries for up to 30 minutes across normal list
  expiry and retries. Refresh rereads descriptions. Keep the 10-minute
  dashboard list cache. Failed or partial fetches
  show warnings and are not cached. UI uses a simple loading message, no progress
  bar. The README covers creator setup; regression fixtures live in
  `tests/deck_downloader/fixtures/youtube/`.
- `ui/src/components/BuyPaperDialog.tsx` + `cardPrices.ts` / `paperDeck.ts` /
  `paperVendors.ts` / `scryfallQueue.ts` / `storePrices.ts`: Buy on Paper (no
  schema). A green button sits between Source and Copy Deck List in Deck Finder,
  in the Deck Manager deck dialog header, and at the top of the deck page, right of Copy Arena Deck (the row's last button).
  Prices are Scryfall TCGplayer-market prices: one collection pass, then batched
  `(!"A" or !"B")` searches sorted by `usd`, with basics searched separately.
  Scryfall allows 2 requests per second on search/collection and locks the caller
  out after a 429 (seen as a CORS error in the browser), so every price call
  goes through `scryfallFetch`, which spaces calls and backs off for a minute.
  Never add per-card requests. Settled results cache in localStorage for 24 h.
  Card Kingdom and Mana Pool price from their own public lists:
  `src/mtga_tracker/paper_prices.py` downloads each (50–70 MB) on a background
  thread at most daily. It stream-parses with
  ijson, keeps the cheapest in-stock copy per name and face (Card Kingdom's price
  is near mint, so only `nm_qty` counts as stock), and caches the result in `<data dir>/paper_prices/`;
  `GET /api/paper-prices` answers ready/loading/error and never blocks. The
  dialog loads both lists when it opens, for the store list. That list is the
  only store picker (no dropdown) and shows each store's total. A store shows only
  its own prices, never another store's as a stand-in: unlisted cards and a list
  that failed to load show a dash and stay out of totals. A store we can't price
  (`priceSource: null`, `comingSoon`) shows "Coming soon" and can't be chosen;
  a saved choice of one, or of a store no longer listed, falls back to TCGplayer.
  SCG's entry is commented out of `PAPER_VENDORS` (no prices, no affiliate answer).
  Every store row shows how old its prices are (`ui/src/priceDates.ts`: the list's
  `as_of`, TCGplayer's Scryfall check time; amber from two days); a stale list answers
  with `refreshing` while a newer one downloads and `fetchStorePrices` keeps polling. Stores are listed
  alphabetically; TCGplayer is the default.
  Tests (`tests/test_paper_prices.py`) never download.
  Settings → Buy on Paper (after In-game overlay; `settings.json`
  `buy_on_paper.enabled`, default on) is the off switch. Off hides every button
  (`BuyPaperButton` reads `ui/src/buyOnPaperSetting.ts`), cancels downloads
  through a generation counter, makes lookups answer 403, and deletes the price
  folder. The folder holds one index per store plus at most one capped download
  each; every refresh sweeps leftovers. Keep it bounded.
  Store links follow EDHREC/Cube Cobra formats; SCG keeps a dormant, commented-out
  copy-and-open handoff for when it can be priced. Empty `AFFILIATE` values mean plain links; one commission disclosure
  (`affiliateDisclosure()`) names every listed store whose code is set (all three today). Never track a paper collection.
  See `docs/BUY_ON_PAPER.md`.
- `src/mtga_tracker/collection_api.py` / `collection_export.py` / `inventory.py`: explicit
  collection-export jobs, macOS/Windows process-memory readers, and local card metadata.
  Arena's collection lists a card and its Alchemy `A-` version with the same count;
  `CardDatabase.rebalance_links_by_arena_id` pairs them (`RebalancedCardGrpId` while live,
  `DefunctRebalancedCardGrpId` after a revert) and `aggregate` counts each pair once, at
  the larger quantity. Never sum the two.
  Settings → Export collection starts the only dashboard collection job.
  Keep the five-minute raw cache in memory, scoped to the selected database.
  Write only the requested export. Only one job runs at a time. No fresh
  scan while in a game, restoring a backup or transferring decks.
  Tests use stubs or synthetic memory. The exporter uses `collection_blocks.py`
  for anchor searches and a sparse pass over possible id/count pairs. Preserve
  stride, offset and discovery order for score ties. Progress counts region
  bytes per pass. Report duration and count omitted ids against the aggregated
  entries' `arena_ids` (including folded ids) for the export warning.
  On macOS the scan runs elevated through osascript: source runs use
  `python -m mtga_tracker.collection_export`, frozen builds run the tracker executable
  with `--collection-scan` (`app.main` routes it before the single-instance guard),
  because the bundled binary has no `-m`.
  The scan locates the collection by anchor cards: every non-basic card (at most four
  copies) from the player's tracked decklists and Deck Manager's current revisions, 4-ofs
  first (`derive_anchors`; singleton Brawl decks must still yield anchors).
  `CollectionNotFound` carries what the scan saw, and the error message shows it.
  The scan needs known cards from recorded games: the Settings page disables the
  export while `_tracker_info` reports `games == 0` (null keeps it enabled), and
  `_run_export` refuses a fresh scan with `no_games` before any prompt.
  The Settings card picks the format with one radio group (Moxfield CSV, Archidekt,
  card list, JSON) and one Export collection button, disabled until a format is chosen.
- `src/mtga_tracker/updater.py` (the `UpdateManager` and `get_manager()`), with
  `updater_manifest.py` (PEP 440 compare, strict manifest parser, `UPDATE_PUBLIC_KEYS`,
  asset selection), `updater_download.py` / `updater_fetch.py` (manifest fetch, resumable
  download, the check and download steps),
  `updater_gate.py` (`busy_reasons`), `updater_handoff.py` (install sequence and
  next-launch reconciliation), `updater_support.py`, `update_install.py` (per-OS
  hand-off), `update_api.py` (HTTP glue) and `ed25519_verify.py` (verify-only RFC 8032):
  in-app updates. A singleton `UpdateManager` (daemon thread, started
  by `UnifiedLauncher.start_updater` from the menu app and `--no-gui`; never in Deck Finder
  mode or the dashboard-only entry point; `MTGA_TRACKER_DISABLE_UPDATES=1` disables it;
  `MTGA_TRACKER_UPDATE_MANIFEST_URL` points a test build at another signed manifest)
  fetches the signed `latest.json` from GitHub's `releases/latest/download/` URL (not the
  rate-limited API; drafts and prereleases are never served), verifies its Ed25519
  signature with the embedded `UPDATE_PUBLIC_KEYS` BEFORE parsing, compares PEP 440
  versions with `packaging`, downloads the platform asset to `<data dir>/updates/` with
  resume and streaming SHA-256, and exposes `GET /api/update` plus
  `POST /api/update/{check,download,install,skip,acknowledge}`. Source runs check too but only link out; only frozen builds install:
  portable Windows zips, moved installs and translocated or DMG-mounted macOS
  bundles link out. User preferences live in `settings.json` → `updates` (`check`,
  `auto_download`, `auto_install`, `skipped_version`; a local-only section that backups
  never carry); runtime state lives in `updates/state.json`. The install sequence
  (`_perform_install`) is fixed: re-verify the hash → `pending.json` → mandatory
  `pre-update` `.tappsbackup` (online backup API, keep 2) → stop tracker → release
  dashboard read handles and checkpoint the WAL → stop the overlay without touching
  `overlay.enabled` → `install_and_restart` (Windows: the downloaded Inno `setup.exe`
  run silently with `/WAITPID`/`/RELAUNCH`, started by a `cmd.exe` watcher
  (`windows_watch_command`, paths passed in environment variables) that relaunches the
  old exe with `--update-failed` when Setup exits non-zero: Setup relaunches only after
  it got as far as installing, and Smart App Control blocks the unsigned setup before
  that, which used to leave no tracker; macOS: `ditto`-extracted staged bundle swapped
  by a detached helper after the PID exits) → exit. `POST /api/update/install` answers
  202 before any of that starts. The relaunch passes `--after-update --updated-from X`;
  the new process retries both instance locks for up to 60 s, reconciles `pending.json`,
  shows "Updated to X" once, and writes `updates/healthy-<version>`. `--update-failed`
  records a failed hand-off and waits for the locks the same way (a second relaunch exits
  quietly). A journaled Windows install whose Setup log is missing or empty, on a PC with
  Smart App Control on (`update_install.smart_app_control_state`, read only to explain,
  never to refuse an install), reports `blocked-by-windows` instead of
  `install-not-applied`. The gate (`busy_reasons`): a game in progress or seen/ended
  within 120 s, a native deck transfer, a collection export, or a backup restore block
  every install; Arena running and an AI Coach request on its way
  (`second-opinion`) block auto-install only (a manual restart confirms first).
  See `docs/RELEASING.md` for the release side (`scripts/make_update_manifest.py`,
  the `manifest` CI job, the `UPDATE_SIGNING_KEY` secret).
- `src/mtga_tracker/overlay_state.py` / `overlay_launcher.py`: library-composition odds
  and the separate overlay process manager; enabled by default when the binary is available.
  The manager recognizes an already-running Tauri singleton by its exact executable path;
  a successful second-instance handoff must not be treated as the overlay quitting or change
  `overlay.enabled` to false. Exit code 23 is reserved for an explicit **Quit overlay** action.
  The tracker launches the overlay with `--parent-pid <its pid>` (and hands that pid to a reused
  overlay through a second launch); `overlay/src-tauri/src/parent.rs` quits the overlay once that
  process is gone, so a crashed, killed or uninstalled tracker never leaves it over Arena. The
  Windows uninstaller also stops both executables (`[UninstallRun]` taskkill) before removing files.
  `overlay/src-tauri/src/arena.rs` never spawns a process: macOS asks NSWorkspace for the
  front app and NSRunningApplication for Arena's pid (`lsappinfo front` answered `[ NULL ]`
  intermittently on macOS 27), Windows uses GetForegroundWindow and a Toolhelp walk; both
  remember Arena's pid and re-check it with one syscall, and the poll slows to 2 s while Arena
  is closed. The tracker side (`overlay_launcher.OverlayManager.running`) likewise trusts its
  last pgrep/tasklist scan for 30 s, so the tray's 3 s poll does not spawn a process each time.
- `src/mtga_tracker/deck_downloader_launcher.py`: launches the bundled Deck Finder in a sized
  terminal window via `POST /api/deck-downloader/launch`; frozen builds invoke the same
  tracker executable with `--deck-finder`. The menu item opens dashboard `#/deck-finder`.
- `src/mtga_deck_downloader/`: the bundled Deck Finder (vendored copy of MTGA-DeckDownloader).
  Treat it as a companion tool: keep its internals as-is except where integration requires.
  Its creator config is `deckfinder_config.json` at the repo top level; its tests live in
  `tests/deck_downloader/` and run as part of the normal pytest suite.
- `tests/test_tracker_combat_winner.py`: broad regression coverage for tracker behavior.

## Commands

### Coordinating local tests across sessions

- During development run the affected files or test cases first. Keep the required
  Python, dashboard and overlay coverage below. One session runs comprehensive
  checks on the integrated snapshot before handoff or release. Record the checkout,
  revision, local changes and result. Reuse results only for the same snapshot.
- On macOS, unfiltered pytest runs targeting the repo or `tests/` automatically
  take a per-user lock across worktrees and check localhost before running. Use
  the full command below directly. File selections, `-k`, `-m`, `--lf` and collection
  stay available for focused work. Do not use filters to bypass a busy slot.
- On this Mac run other heavy foreground commands through
  `python3 scripts/heavy.py -- COMMAND ...` from the repo root, including full
  frontend suites, builds, large migration/backup exercises and bulk captures.
  Use `--loopback` before `--` when a command needs a local server. Local Vitest
  defaults to two workers. The wrapper is for POSIX systems. Use native commands
  on Windows and leave CI commands unchanged.
- BUSY (75) or a failed localhost check (77) means the check did not run.
  Coordinate with the reported owner or resolve localhost access, then run the
  outstanding check. Avoid concurrent retries. The OS releases the lock on exit.
  Leave the lock file in place. The runner requests lower scheduling priority
  where permitted and does not impose a CPU limit.

### Setup and checks

Use the repo virtualenv unless there is a clear reason not to. In a sandbox without one,
create it first (`python3 -m venv venv && venv/bin/pip install -e '.[dev,gui]'`) or drop the
`venv/bin/` prefix and use the ambient interpreter.

```bash
# Setup
python3 -m venv venv && venv/bin/pip install -e '.[dev,gui]'   # add ,build for PyInstaller

# Focused example during editing
venv/bin/python -m pytest tests/test_tracker_combat_winner.py -q

# Full Python suite, with a profile of the slowest phases (menu app tested separately)
venv/bin/python -m pytest tests -q --durations=25 --ignore=tests/test_menu_app.py \
  --deselect "tests/test_log_parser.py::test_find_log_path_error_handling"
QT_QPA_PLATFORM=offscreen venv/bin/python -m pytest tests/test_menu_app.py -q

# Run
venv/bin/python -m mtga_tracker.app                 # tracker + dashboard + menu bar
venv/bin/python -m mtga_tracker.app --no-gui        # same, headless in one terminal
venv/bin/python -m mtga_tracker.main
venv/bin/python -m mtga_tracker.dashboard           # http://127.0.0.1:8765 (--port to change)
venv/bin/python -m mtga_deck_downloader

# Inspect / maintain
venv/bin/python -m mtga_tracker.db_audit
venv/bin/python -m mtga_tracker.db_audit --repair
venv/bin/python -m mtga_tracker.draw_quality --card "Llanowar Elves"
venv/bin/python -m mtga_tracker.payload_dump "<game_id>"
venv/bin/python scripts/check_gameplay_capture.py "<archived Player.log>"
# Development only. Keep the normal tracker running, use a separate database.
venv/bin/python scripts/parser_shadow.py --open
venv/bin/python -m pytest tests/test_parser_shadow.py -q

# Large-history checks (docs/PERFORMANCE.md); outputs hold real names, keep out of git
python3 scripts/heavy.py -- venv/bin/python scripts/build_scaled_db.py --factor 10 --out <copy.sqlite3>   # reads the source read-only
python3 scripts/heavy.py -- venv/bin/python scripts/dashboard_payloads.py dump --db <copy.sqlite3> --out <dir> [--src <other checkout>/src]
venv/bin/python scripts/dashboard_payloads.py diff <dir-before> <dir-after>    # must print "0 differ"
# (a dump's "last N days" count back from the newest game in the copy, so both sides agree whenever they run)

# Frontend
(cd ui && npm ci)
python3 scripts/heavy.py -- npm --prefix ui test
python3 scripts/heavy.py -- sh -c 'cd ui && npx tsc -b && npm run lint'
python3 scripts/heavy.py -- npm --prefix ui run build
(cd ui && npm run dev)      # Vite proxies /api to 127.0.0.1:8765 for hot-reload work

# Optional offline replay export check after build (Chrome and overlay Playwright).
# Use a replay_dump stream outside git. Omit --verify to measure speed, add --vp9 for VP9.
python3 scripts/heavy.py -- node scripts/benchmark_replay_export.mjs /path/to/stream.json --verify
```

Run the full suite once after integrating tracker changes. It includes `tests/deck_downloader/`.
UI changes require vitest, tsc, lint, and a fresh `npm run build` (the dashboard serves
`ui/dist`, which is gitignored — rebuild and redeploy `dist` alongside source changes).

## Packaging and Releases

- `scripts/build_macos_app.sh` → `dist/MTGA Tracker.app`; `scripts/build_macos_installer.sh`
  → DMG; `scripts/build_windows_app.ps1` → Windows zip AND `MTGA-Tracker-<ver>-setup.exe`
  (Inno Setup via `packaging/windows_installer.iss`; skipped with a warning when ISCC is
  not installed — CI runs `choco install innosetup`). All go through
  `packaging/mtga_tracker.spec` and `packaging/entrypoint.py`, and embed the
  tag-derived package version in the artifact name. Never change the installer's `AppId`
  GUID — it is what makes newer setups upgrade in place.
- The release workflow's `manifest` job (tags only, after both builds) writes `latest.json`,
  signs it with the `UPDATE_SIGNING_KEY` secret (Ed25519; the matching public key is
  embedded in `updater_manifest.py`, add a second key before rotating), writes `SHA256SUMS`, and
  attaches them to the same draft; the macOS leg also publishes `MTGA-Tracker-<ver>-macos.zip`
  made with `ditto` (plain `zip`/`zipfile` drop symlinks and break the signature). Tags
  containing `-` are prereleases and never become `releases/latest`. Publishing the draft
  is what makes the manifest live. `packaging/windows_installer.iss` honors `/WAITPID`,
  `/RELAUNCH=1`, `/UPDATEDFROM` and `/RELAUNCHEXE` for the in-app updater; the first
  updater-capable release must be installed by hand. Immutable releases are enabled on the
  repository: a published release is fixed by a new version, never by replacing an asset.
- The macOS bundle filename and executable remain `MTGA Tracker` for upgrade
  compatibility, while `CFBundleName`/`CFBundleDisplayName` are `Tapps Tracker`,
  the stable bundle identifier is `com.travispatton.mtgatracker`, and
  `LSUIElement=true` declares the app as a menu-bar utility. A terminal source
  run still belongs to the Python interpreter; use `build_macos_app.sh --fast`
  when testing current source with its native app identity. The fast build is
  for local iteration only and must not be used for a release.
- The macOS BUNDLE and Windows folder each ship one tracker executable; Deck Finder's
  terminal UI is its `--deck-finder` mode. After a build, verify the tracker executable,
  integrated Deck Finder provider list, and terminal mode. Do not expect or add a second
  `MTGA Deck Downloader` executable.
- The build scripts prefer the repo venv and fall back to `$PYTHON`; they build `ui/dist`
  as part of the bundle, so UI changes must be built before packaging.
- The in-game overlay is built by `scripts/build_overlay.sh` / `.ps1` (called from the app
  build scripts) into `overlay/build-out/` — a `Tapps Overlay.app` on macOS, a
  `tapps-overlay.exe` on Windows. The spec ships Windows overlay data under `overlay/`;
  `build_macos_app.sh` copies the macOS app into `Contents/Helpers/` after PyInstaller.
  Linux staging exists in the overlay script, but the spec does not yet bundle it.
  No Rust toolchain → the overlay is skipped with a warning and the Settings
  page reports "not in this build"; CI sets `OVERLAY_REQUIRED=1` so releases always carry
  it. `overlay_launcher.overlay_binary_candidates()` lists every location the tracker looks
  in (env `MTGA_TRACKER_OVERLAY_BIN` overrides). `scripts/build_overlay.sh --fast` (`-Fast`)
  uses the incremental `fast` cargo profile for iteration — seconds instead of a fat-LTO
  relink; never ship it. The macOS shell build scripts source `scripts/node_env.sh`, which
  loads the user's nvm default when Node is absent from a noninteractive shell's `PATH`.
  See Testing Expectations below for the overlay frontend and Rust test commands.
- `.github/workflows/release.yml` builds both OS artifacts and attaches them to a **draft**
  GitHub Release on a `v*` tag. Manual branch runs upload Actions artifacts; manual tag
  runs use the draft-release path. Publishing the draft is the human "go" button; ordinary
  pushes never run it. The reusable `python-tests.yml` workflow runs on pull
  requests, manually and before each release build. It never uses live AI keys.
  For manual checks, `venv/bin/python scripts/check_ai_coach.py --provider claude --kind all`
  estimates all four jobs on disposable test data. Only `--send` sends requests
  and can incur charges. See the hosted provider checks in `docs/AI_COACH.md`.
  See `docs/RELEASING.md`.

### Gameplay capture rules

Arena supplies the game state. Tapps records what the local player could
observe. Apply these rules to capture, storage and every reader.

1. Avoid card-specific behavior. Any unavoidable Arena logging defect
   requires documented evidence, a narrow exception and a regression test.
2. Prefer GRE actions, annotations, zones and object snapshots over rules
   text. Track current stats and counter changes independently.
3. Preserve observed facts when their cause or label is unknown. Keep the
   controller, owner, source and target distinct. Protect hidden information
   in both text and structured data at the time of the event.
4. Never invent an outcome. A request proves intent, a start proves only
   that resolution began, and a departure proves movement. Preserve unknown
   outcomes and open items when evidence ends.
5. Separate capture from presentation. Missing card metadata, translation,
   display filters and console wording must not decide which facts survive.
6. Support new mechanics through existing observations wherever possible.
   Add a handler only for new evidence that existing paths cannot represent.
7. Justify each inference with a real evidence gap, document its limits,
   identify estimates to readers and test both confirming and conflicting
   evidence. Keep estimates out of confirmed counts.

See docs/plans/PARSER_STABILIZATION.md for the audit and current exceptions.

### Parallel parser validation

For the 0.9 release run
`python3 scripts/heavy.py --loopback -- venv/bin/python -m scripts.simulate_gameplay .claude/log-watch/archive --min-games 101 --min-sideboards 8`
on macOS. See docs/PARSER_VALIDATION.md for Windows and coverage. The
simulator writes disposable copies, polls a read-only loopback dashboard
and runs the real tracker loop. Keep it separate from live trial counts.
The release workflow runs `python -m scripts.check_packaged_tracker dist --ci`
only on disposable GitHub-hosted machines. Never run installation or
packaged gameplay checks against a user's active app or database.
Wait for the simulated game's participant stats before checking the seven
opening cards. The win and frozen scoreboard can precede the details commit.

Drain a complete GRE envelope even if Unity appends unheaded diagnostic
lines before rotation. Keep partial JSON buffered. If rotation removed
the room before a pre-deal concession, accept a seat only for the exact
next game in that match when the full start message addresses the previous
seat alone and fresh room evidence is absent. Never guess from game order.

`scripts/parser_shadow.py` and `scripts/parser_validation/` are source-only.
See `docs/PARSER_VALIDATION.md`. Keep the primary SQLite handle read-only,
the candidate store and diagnostics isolated under `.parser-shadow/`, the
normal single-instance guard unchanged and the test listener loopback only.
Only test bookmarks may be written over HTTP. Disable AI, updates, native
jobs and desktop UI. The separate raw reader also powers the archive checker.
Use submitted Bo3 lists over offered lists. `replay_checks.py` compares
public identity changes, returns, controller changes by seat and targeted
trigger resolutions by turn. Check each attack against the last observed
controller. A game_end row must never resolve an open stack item. Wait for
submission before naming later targets. Record the public push immediately,
even without readable ability text. A stack_targets row updates object and
seat lists by stack ID. Keep UserActionTaken for activations.
Discard unconfirmed casts when Arena assigns the proposed stack ID to a
different origin, including in the independent evidence reader. Hold eligible
ZoneType_Pending triggers until a stack listing, stack object or resolution
confirms them. A pending deletion alone creates no play or stack outcome.
Exempt empty feeds and openers only for adjacent empty-hand start and
concession states with a single silent game_end saved. Keep deck checks.
Count uncertain exits separately from evidence of errors. Compare committed
casts by turn, acting seat, instance and public card when available. Group live
trial progress by source fingerprint. Keep exclusions, missing evidence and
shared discrepancies separate. Repeated offline runs never count.
The validation launcher calls `paths.raise_open_file_limit()` like the
desktop app. Test idle refreshes without relying on garbage collection
or a raised limit. Do not commit local reports, logs, settings or test game history.

## Local Paths

Do not hardcode user-specific absolute paths in code or docs intended for general output. The app displays redacted home paths as `~` on macOS/Linux and `%USERPROFILE%` on Windows (`rendering.display_path_without_username`).

Common runtime files:

- Arena log: `~/Library/Logs/Wizards Of The Coast/MTGA/Player.log` (macOS) or
  `%USERPROFILE%\AppData\LocalLow\Wizards Of The Coast\MTGA\Player.log` (Windows)
- Analytics DB: `data/mtga_tracker.sqlite3` from source; the installed app uses
  `~/Library/Application Support/MTGA Tracker` (macOS) or `%LOCALAPPDATA%\MTGA Tracker`
  (Windows)
- Desktop + Deck AI settings: `settings.json` at the repo top level from source, or the
  installed app data folder for frozen builds
- Deck Finder creators: `deckfinder_config.json` at the repo top level
- Unhandled annotation log: `data/mtga_tracker_unhandled_annotations.log`
- Local card DB source: MTGA `Raw_CardDatabase_*.mtga` under the MTGA install/download folders, or `MTGA_DATA_DIR`.
  On Windows this means every Steam library from `libraryfolders.vdf` plus Epic installs, not
  just the default Program Files path — resolve it through `paths.py`, never a hardcoded root.

Windows is a first-class target: use `pathlib`, quote paths for `cmd`, and prefer pasteable
`%USERPROFILE%`/`%LOCALAPPDATA%` forms over POSIX-only examples in user-facing output.
Read Windows tool output (tasklist) as bytes through `paths.windows_process_ids`, never
`text=True`: a localized message that fails to decode leaves `stdout` None on Windows
(the reader thread dies quietly), which crashed startup on German Windows.
Background Windows subprocesses launched by the frozen GUI must use
`CREATE_NO_WINDOW`; periodic console tools such as `tasklist` otherwise flash a window above
the user's applications on every poll.

The unified launcher must pass its selected `--db` path to both `CardTracker` and the dashboard.
Never allow those components to silently use separate default databases.

## Tracker Invariants

Preserve these behaviors unless the user explicitly changes requirements:

- Never stop or restart the active tracker or desktop app without explicit user approval. The
  user may be in a live game even when the latest persisted log line appears idle.
- Never auto-install an update while Arena is running or within two minutes of a game, and
  never restart the app for an update without either the user's click or their opted-in
  automatic install (Settings → Updates). Opting in is the approval. Nothing is installed
  until the download is complete and its size and SHA-256 match the signed manifest, and the
  pre-update backup has been written.
- The unified launcher is single-instance across source and installed launches for the same OS
  user. Acquire its OS-owned guard before starting the dashboard, tracker, or tray; keep the
  legacy Qt lock as a cross-version backstop, and never apply the guard to Deck Finder mode.
- On macOS, rely on the tray icon's registered native context menu; manually popping that same
  menu from the activation callback creates a duplicate overlapping menu.
- On Windows, delay only the single left-click menu by the system double-click interval.
  Double-click cancels that popup and opens Dashboard. Right-click opens the menu immediately.
- Perform database inspection read-only first. Use SQLite's online backup API before a live
  repair, and keep the tracker running unless the user explicitly authorizes downtime.
- Restore migrations temporarily enable SQLite WAL mode on the staged snapshot. Before replacing
  the live database, checkpoint the staged WAL and return it to `journal_mode=DELETE`; deleting
  sidecars while leaving a WAL-mode header makes the first read-only summary fail with zero games.
- Console output should be readable and consistent: no emoji/icons in turn log lines or summaries.
- Turn headers are the section boundary; individual log lines should use elapsed match time, not repeated turn labels.
- Stack output should distinguish spells/abilities put on the stack from `[resolved]`, `[countered]`, or inferred no-resolution states.
- Do not show normal single-item stack resolves if they add noise; show stack details when another item is added above an existing item or a spell/ability does not resolve normally.
- Opening hand should be captured whenever a full visible hand is available before gameplay begins, then persisted to `game_opening_hand_cards`.
  Game Detail's Opening Hand section draws the kept hand as card pictures, not a table
  (`components/OpeningHandCards.tsx`: a by-type count line from pure `ui/src/openingHand.ts`
  (lands first), then the cards in hand order in one row at Your Deck's card size
  (`--deck-card`, 176 px; both sections are `game-cards` containers of one width, so the
  narrow rules give both the same size): side by side when the row has the room, else
  each card's slot shrinks and it slides under the next like a held hand, the hovered or
  focused card in front; each an `ai/ReviewParts` `CardPicture` inside a `CardLink` to its
  card page with the site's hover preview; the mulligan history above it stays chips). The game payload's
  `opening_hand_images` (`dashboard._opening_hand_images`: display name → local
  cards.scryfall.io url from `card_art.card_images`, no request) holds only the cards the
  id cache knows and is left out when it knows none, so `opening_hand` rows are unchanged;
  a card without one is looked up by the page (`ai/cardImages`, batched) and is a
  name tile until found.
  Your Deck (`game-deck`, between Opening Hand and Drawn Cards) draws the game's deck as
  stacked cards (`components/GameDeckStacks.tsx`, pure rules in `ui/src/gameDeck.ts`):
  the by-type count line (commander in, sideboard out), then a stack per `TYPE_GROUPS`
  type (commander first, lands last), each by mana value (the page's mana map) then
  name, at most `MAX_STRIPS_PER_COLUMN` (14) cards a column, split evenly. The sideboard
  is not a stack: under a rule, rows of whole cards at three quarters of the deck's size
  with count and name under each (`sideboardRows`: one row up to 10 different cards,
  even rows past that; a row short of room overlaps its cards a little, and wraps under
  a 900 px container). In game 2 or 3 of a Bo3 the cards boarded in and out against the
  previous game (`gameSideboarding`) sit in a box of
  their own above the count line, the mulligan history's box and pills (`.mulligan-hand`,
  `.mulligan-card`): "Sideboard changes from game N", the deck's size and lands with what
  they were only if `deck_changes` compares with the previous game
  (`swapTotalsText`), then In and Out rows of
  green "+2 Name" / red "−2 Name" pills, each a hover preview; "No cards changed from
  game N." when none. Each card is its picture overlapped by the next so only its title bar
  shows (`--deck-strip`, a negative percent margin), the last whole; the count sits in a
  gutter left of the strip, against the card; a card with no picture yet is a name-and-cost strip of the
  same height (the column clips, so a covered picture never shows below strips). Each is
  a `CardLink` named "4 Shock, Instant". The payload's `deck_cards`
  (`dashboard._game_deck_cards`: the player's `game_deck_cards`, names through
  `_clean_card_name`, variants merged, plus the Brawl commanders as `deck_zone`
  `commander`) and `deck_card_images` (`_local_card_images`, as `opening_hand_images`)
  are left out when empty; the deck's names join `card_mana`. The tracker stores a
  type only for a card with one card type, so a multi-type card (artifact creature,
  enchantment creature, Kindred Artifact) is "Other" in `game_deck_cards`:
  `dashboard._place_other_types` gives those the heading Deck Manager's lists use
  (`deck_manager_api.list_types`, Arena's local card DB by Arena id then name; unknown
  cards and a machine without Arena's DB keep "Other"), here and in the deck report's
  `deck_list`. Stored values are never changed. No decklist: one sentence.
- SQLite analytics should support future dashboards. Prefer structured tables over stuffing summary text into one blob.
- Game Detail marks Flood from the land count only: more than 50% post-opening land draws
  (at least six draws), a land share clearly above the deck's expected rate (opening hand
  included), or a total land count with at most a 10% chance. A run of land draws (at least
  four in a row, or six lands in eight draws) is a separate **Land streak** finding, flagged
  only when a streak that long had at most a 10% chance over the game's draws at the deck's
  land rate (`land_run_probability`/`land_window_probability` in `draw_quality.py`; long
  games make runs likely). A land streak adds to Flood only when the game also saw more
  lands than expected; otherwise rows carry `is_land_streak` and show a dashed "Land streak"
  badge (status order: Flood, Mana Screw, Land streak, Normal; `ui/src/drawStatus.ts`).
  The deck page's Normal / Flood / Screw split counts land-streak games as Normal.
  Flood impact (whether the lands hurt) is a plan, not a feature: `docs/plans/FLOOD_IMPACT.md`.
- The homepage Recent Games table uses that same Flood calculation, shows total turns, and
  combines Lands Seen with a whole-number percentage rounded upward; it does not show
  player/opponent average-turn columns. Count the most recent games (up to 30) before
  quick filtering and grouping. Name the selection in the empty state and carry the
  format pill or refinement to All Games with the page filters. In the shared
  Recent Games, All Games and matchup tables, a Bo3 row takes Play/Draw only from
  Game 1 in view (blank if unknown). Add the score to the result badge only for a
  decisive two-win score consistent with the match result. Keep early endings in
  the flyout and replay links on individual games. Reserve the replay column and
  wrap nested times so expanding a match keeps the other columns in place.
  Its deck colors, and those in All Games and opponent
  history, come from that game's submitted `game_deck_cards` snapshot; deck-level pages use
  the newest registered list for the named deck.
- A deck's registered list is the main deck submitted for a game that is not a post-board
  game (`games.game_number` above 1: game 2 or 3 holds that match's sideboard swaps, which
  are not deck changes); game 1, a NULL number and Bo1 are registered
  (`dashboard._is_registered_list_game`, SQL `_REGISTERED_LIST_SQL`). Every reader that
  picks one list to stand for a deck takes the newest registered list, and the newest list
  of any game only when none is in its scope: `_deck_color_map`, `_deck_export_snapshot`
  (Copy Arena Deck), `_deck_land_profile`'s land ratio and `_deck_decklist_analysis`. In
  the deck page's Decklist Changes only registered lists make versions; a post-board game
  counts in the version of its match's game 1 (else the newest version so far, else none).
  Composition rows count every game a card was in the main deck, `copies` is the newest
  registered list's, and a card never in a registered list carries `post_board_only`
  (only when true), which keeps it out of Cut From Current List (`cutCardRows`). Readers
  of one game's own list (expected lands per game, `game_derived`, Game Detail, replay,
  `matchup_sideboard.py`) and the Sideboarding (Bo3) section are unchanged.
- "Last N days" (the Period filter, the trend's day ranges, `days=` on every endpoint)
  is whole calendar days in local time: today and the N - 1 days before it, from midnight
  (`dashboard._day_window_start`), the same games as a From date of that first day. A
  game leaves at midnight with the rest of its day, never N times 24 hours after it
  started, and one day is today. Never count a window back from the current time.
- Overview Win Rate Trend uses one compact selector for 1/7/30/60/90 days, all
  time, or the last 10/25/50/100 games (default: 30 days), independent of the
  overview Period and From/To filters. It uses a rolling window of 30 finished
  games. With `chart_context=1` on /api/snapshot, `_overview_trend` marks
  up to 59 earlier decided games as `before_range` for both day and game
  ranges. Deck and format filters apply to both. The dashed segment shows
  up to 30 earlier points, with 29 more games to fill the first window.
  All time includes the complete history and axis dates show years.
  Selected Range Win Rate counts only games in the chosen range.
  Low % / High % use complete 30-game windows ending in range, with only the
  low, high, latest, and hovered points marked to avoid clutter. The center
  axis label counts only the selected range's games, wins, and losses.
- Overview Formats uses the snapshot's Period, From, To, deck and format filters.
  Keep Games / Time played local to the distribution. Count every queue in
  `_grouped_format_rows` on Overview and Deck Detail so shares use the entire selection.
  Reuse `FormatsTable` with `deck-formats` on the deck page and pass its deck to game links.
  Sum recorded `duration_seconds` and divide by `timed_games` for averages.
  In `formatMix.ts` group Limited sets before picking the three most played
  queues plus Other queues. Keep the same order for both metrics. BO3 counts
  games. All Games links use `queue=` for the normalized label or Limited
  group in `rowsInView`, including Games Report. Keep set links exact.
  The Formats table defaults to case-insensitive Format A–Z order. Midweek Magic and Momir are
  excluded in both backend responses and the UI as a safeguard against stale dashboard processes,
  unless their games are saved (Saved game modes): the backend then marks the format row or
  filter option `saved_mode`, which `showInFormatAnalytics` lets through.
- Best Deck = most total wins among decks with a winning record (>=50% WR, min 8 decided
  games); win rate breaks ties. A small hot sample only surfaces when nothing has more wins.
  Rendered as a full-width bar below the overview metric cards, not a metric card.
- The Overview Decks table has no total deck cap: return every deck with recorded
  games matching the current filters, including decks later removed from Arena.
  Arena's active-deck slot limit never truncates tracker history. The UI pages
  ten rows at a time and searches/sorts the complete returned set.
  Overview Decks and All Decks share Min. games (All by default, 5+, 10+,
  20+, 50+). Filter on each row's Games count in view before sorting and
  paging. Keep the choice local to Overview and pass it to All Decks as
  `minGames` in the hash only. Clear filters resets it. Never save it as a preference.
  Both views use `DeckTable.tsx`. Show wins and losses with the win rate.
  Use Playstyle here and on the deck page for `aggression_profile`. Below
  1080 px of available table width, put Playstyle and combat columns in
  expandable rows. Below 540 px, put colors under the deck name. Keep
  the same sort rules for columns moved into details.
  A sort menu beside Search decks (Most played, Recently played, Name, Win rate;
  localStorage `tapps.overview.deckSort`) drives `SortableTable`'s controlled
  `sort`/`onSortChange`, shared with header clicks; Recently played sorts by each
  row's `last_played` (newest game within the filters), which has no column, and
  shows it under the deck name. The deck page's "Last played" under the color pips
  is the deck's newest game ignoring the page filters (`deck_detail` `last_played`).
  Decks, All Games and Days opt into `SortableTable`'s full pagination controls:
  numbered pages with ellipses, first/last navigation and a validated page jump.
  All Games retains 30 rows per page (a Bo3 match is one row, as on Recent Games);
  sorting and filter changes reset the page.
  Recent Games, All Games, the Overview's Decks table, All Decks, the deck page's card and
  recent game tables and the matchup page's latest games pass `SortableTable`'s
  `fit`: the table's container is a `table-fit` container, and while it is under 1420px
  (the widest of them needs about 1410px) headers wrap, numeric columns share available width,
  cells pad 6px (4px at 1000px and below), a Best-of-3 row's
  date may break after the day and a deck's name folds at 120px, so each fits a 1366px
  window with the sidebar open instead of scrolling sideways. With the room nothing
  changes. A header holding " / " ("Dmg Dealt / Game") breaks only before the slash
  (`headerText`). After adding a column to one of them, measure it at 1440 and 1366px.
  Days (`days_played` in the snapshot) returns every local calendar day with games
  matching the current filters, a game in the day it started, with no total row cap,
  newest first and 15 rows per page: games, record, Time Played (summed game lengths)
  with its `sittings` (a game starting `SITTING_GAP_MINUTES`, 60, or more after the
  previous one ended starts a new one; counted in SQL with `LAG`). Its Play / Draw column
  (teal/purple counts of `went_first`) sits before Win Rate and sorts by the draw share.
  Habits' "Games Into the Day" (`_fatigue_rows`) numbers each game within its day.
  `HabitsSection.tsx` defaults to Charts and remembers Charts or Tables in
  `tapps.overview.habitsView`. Use the snapshot for the three tables, the
  highlights, weekday bars and game-number curve. Use unrounded win rates
  over decided games for comparisons, with at least five decisions for
  Best day and Biggest dip. Most played counts all games.
  Keep the weekday bar and four Play Schedule slots on one shared row.
  Show records on hover and keyboard focus. Keep weekday totals visible
  while the schedule loads or if that read fails.
  `habits.py` serves cached GET `/api/habits` with the Overview filters on
  approach to Charts. Share weekday and time boundaries with the tables.
  Time Playing groups by earlier in-game minutes in the filtered sitting,
  in half hours through 120+, resetting at midnight or a 60-minute gap.
  Send both weekday (Sunday 0) and bucket (morning 0 to late night 3)
  to read only the games in a selected cell. Keep the read out of Tables.
- The Matchups section (Overview and deck page; the heading and nav label say Matchups,
  the ids stay `opponents` / `deck-opponents`). The rows: `dashboard._matchup_rows`, in
  the Overview snapshot and the deck payload as `matchups` (UI helpers `ui/src/matchups.ts`):
  one row per (own deck, shown opponent deck by `shown_name_sql`), `opponent_deck` null =
  "Not named" (last in Decks, opens UnnamedGames). Brawl and formats with no
  `deck_pool` are left out. The Bo3 split (`g1_*`, `later_*`) counts only best-of-three
  matches by the stored `games.game_number` (1 = game 1, above 1 = later), never by
  position in view. Win rates under `LOW_SAMPLE` (5) decided games are faint, in brackets.
  Both payloads also carry `matchup_decks` (`_matchup_deck_info`: `[{opponent_deck, colors,
  source}]` for each named deck of the same games, by name). `colors` is what the name's
  first word states (`colors.colors_in_name`: one to three colours as `color_combo_label`
  names them, `Mono-X` or `Mono X`, or `5c`; the four-colour words Dune/Glint/Ink/Witch/Yore
  start ordinary deck names and are never read as colours; `C` for a name that starts
  `Colorless` or `No-Color`), else `_colors_seen`: each
  colour seen in at least half of the name's games that showed any colour, else the single
  most seen (a tie to the first in WUBRG), `C` only when nothing but colourless cards was
  seen. `source` (`deck_names_games.shown_source_sql`:
  `user`/`renamed`/`list`/`rule`/`ai`/`role`/`makeup`) is the one most of the name's games
  gave, a tie to the stronger (`_MATCHUP_SOURCES`). `type` and `group` are
  `deck_names.split_name`'s type and `group_of` for that source; groups that differ only
  in case take the most-faced name's spelling. The
  snapshot also carries `opponent_color_decks` (`_color_deck_rows`: `[{color_label, colors,
  deck_name, games, wins, losses}]`, the `opponent_colors` counts split by the player's
  deck). `opponent_colors` and `matchups` are unchanged; both grids are built in the browser
  (`ui/src/opponentGrid.ts`). The Overview runs `_opponent_color_tallies` twice, both on the
  request's thread: once grouped by `_PLAYER_DECK_SQL` (feeding `opponent_colors` and
  `opponent_color_decks`) and once by shown name and source (`matchup_decks`); while
  `game_derived` rows are still being filled, the games without one are computed in both.
  Overview: one section `#opponents`, titled Matchups, directly after Decks with one nav
  entry (`nav.ts`; there is no `#matchups` id), `components/OpponentsSection.tsx`. The Decks tab shows the
  Most faced, Best matchup and Toughest matchup tiles (`matchupHighlights`, over rows that
  open; Best and Toughest need `HIGHLIGHT_MIN_GAMES` (8) decided games, `DECK_HIGHLIGHT_MIN_GAMES`
  (5) on a deck page, and Toughest is left
  out when its win rate equals Best's; a tile opens its deck).
  Keep secondary requests for Decks, Colors, People and Personal Meta behind
  `useMatchupLoader` in `useMatchupOverview.ts`. Only the active tab loads,
  with the page visible and Matchups within 300 px of the viewport. Recheck
  on refresh. Keep the snapshot available while waiting. Overview Decks,
  Colors and Personal Meta share compact highlights (90 px minimum, grow
  for wrapping). Keep the Colors filters beside the tabs when they fit.
  In Personal Meta always start the comparison switch and filters on a
  new line below the tabs and search in both views. About matchups
  and How to read this table disclose the longer explanations.
  Decks uses optional `GET /api/matchup/overview`. `matchup_overview.py` uses the page filters
  and grouping. Return the top played nonland name per row, up to five recent
  results (newest first, drawn newest right) and per-deck plan status only.
  Batch cards and list digests. Use the guide's newest registered list across
  all periods and `matchup_sideboard.list_digest`, with rename fallback by Arena id.
  Include the plan generation, count and latest update in this read's cache key.
  Only flag a missing plan for a Bo3 pairing. Never include notes or infer missing
  plans when the tables or endpoint are unavailable. Use batched art crops.
  `MatchupGridTools.tsx` keeps chosen columns (up to seven, most played by default),
  minimum games and Hide small samples (five decisions per row) in sessionStorage
  `tapps.overview.matchupGrid`. Keep highlights and field shares over all rows.
  The Decks / Colors /
  People / Personal Meta switch is kept in localStorage `tapps.overview.opponentsView` (default Decks). Decks
  and Colors are `components/OpponentGrid.tsx`: a row per opponent deck (colour pips, the
  name's source tag from `SOURCE_LABELS`: Meta list / Archetype / Deck type / Deck AI /
  Yours / Renamed) or
  per opponent colour combination (labels, totals and populated cells open All
  Games with observed colours, dates, format and applicable deck). A Faced bar scaled to the most-faced named row ("Not named" would
  flatten it) with the row's share of the games; "All your decks"; then the player's
  `MAX_DECK_COLUMNS` (7) most played decks. A cell is win rate over W–L on a red-to-green
  tint (`cellTint`, full strength at `GRID_FULL_TINT_GAMES`, 5 decided games); no games is
  a dot. Every column sorts (default most faced; a deck's column by games with that deck),
  the label column is sticky, 12 rows a page with full pagination, and under the table a
  count line (named rows · games; "Not named" adds games, not rows), a 0–100% legend and a
  note on the tint. Decks groups names by archetype (`groupOpponentNames`, one row per
  `group`: labelled by its name when it holds one, by the group otherwise; pips only for
  shared colours; a tag only when its names share a source) unless the "Group:
  Archetype | Exact name" switch beside the search box (`GroupingSwitch`, localStorage
  `tapps.overview.opponentsGrouping`, default Archetype, shared with the deck page) says
  Exact name; the switch is hidden and names stay exact when the payload has no `group`
  (`hasGroups`). Search (opponent deck name, or any name in a group) is on Decks and Personal Meta.
  Overview's `ColorMatchups` and `PeopleMatchups` load `/api/matchup/overview`
  with `view=colors` or `view=people` on demand (`matchup_tabs.py`). Colors
  keeps its compare and sample filters in `tapps.overview.colorGrid` and
  the count of colors filter under `.size`. Expand observed colors to see
  named constructed archetypes, six then Show all. Their matchup links
  cover that matchup across observed colors. Only People reads opponent
  display names. Search and Repeat opponents only cover everyone in the
  page filters, 15 a page. Count a Bo3 once, stored result first, latest
  five results newest on the right. Use the last named constructed deck.
  Keep the 50 most faced snapshot rows as fallback on an older server.
  An opponent deck (its label, a cell or a
  tile) is a real `<a href>` to its own page, `#/matchup/<name>` (`routes.matchupRouteHash` /
  `parseMatchupRoute`, built by `opponentGrid.gridRowHref` / `opponentDeckHref`): the exact
  name for a row of one name, the group's name with `group=1` for several, then the page's
  `deck`, `format`, `days`, `since` and `until`. On Overview a deck column's filled
  cell sets `deck` to its own deck. Its separate sideboard link adds `tab=sideboard`.
  `#/matchup/` with no name is the page's empty state, never the Overview. The page
  (`components/MatchupPage.tsx`, App's `matchupRoute`, keyed by the hash without its
  `tab`; tab title the name, heading "Matchup", sidebar `matchupNavItems`: the way back to `#opponents` and
  one entry) hosts `components/MatchupFocus.tsx`, which draws the header (back link to
  `#opponents`, eyebrow, name, pips, source tag, "With <your deck>", last faced, record) and
  the body, and shows a plain empty state on the endpoint's 404 or 400, asking once. Under
  the header a tab row (`MatchupTabs`): Overview and **Sideboard guide** (`tab=sideboard`
  in the address, `routes.matchupRouteHash`'s `tab` option; links that switch with
  `location.replace`, so Back still leaves the page). The guide
  (`components/SideboardGuide.tsx`, pure helpers in `ui/src/sideboardGuide.ts`, fetches
  in `ui/src/sideboardApi.ts`) reads `/api/matchup/sideboard` and `/api/sideboard-plans`;
  its deck picker writes `deck=`. With Settings → AI and Sideboard plan on it also offers
  the AI suggestion (see `ui/src/ai/` above). A picked deck with a plan but no games against it
  makes `/api/matchup` answer 404: the header then keeps empty figures ("No games",
  "No games with this deck") and the Overview tab says "No constructed games with
  <deck> against <name> in view." while the guide shows the plan. The
  Overview snapshot is not read there. The grid's state survives the trip:
  view and grouping in localStorage as before, the Decks search in sessionStorage
  `tapps.overview.opponentsSearch`, and each grid's sort and page in sessionStorage
  `tapps.opponentGrid:<memoryKey>` (`OpponentGrid` `memoryKey`: `overview.decks`,
  `overview.colors`; a stored page counts only under the same `paginationKey`). A plain
  left click on a link to another page (`#/...`: an opponent deck, a player, All Games;
  `returnSection.markReturnOnMatchupClick`) marks the current history entry's state with
  the section (`tappsReturnSection`) and how far its top sat above the window's top
  (`tappsReturnOffset`). App's section scroll effect, or the deck page once loaded, reads
  it once (`takeReturnPlace`) and puts `opponents` / `deck-opponents` back at that offset
  (`scrollToReturnPlace`: the scroll position as it was, measured from the section; an old
  mark, `deck-matchups` or `deck-opponent-colors`, lands on the section's top); a
  modifier-key click marks nothing. The page reads
  `GET /api/matchup?group=<group>` or `?opponent_deck=<name>` with those filters
  (`dashboard.matchup_detail`, through `cached_response`; read-only; 400 with neither,
  404 when no name has constructed games in view or the group has no name in view).
  `group` is resolved on the backend: `_matchup_deck_info` over the filtered games, the
  entries whose `group` equals it without regard to case (the names the grid row holds),
  asked for in that order. `opponent_deck` may still be repeated for a list of names.
  Names go to SQLite a slice at a time through `_in_chunks` (cards merged across slices by
  game rowid, recent games merged and cut to 8), never one statement per name list. It
  reads the same games as `_matchup_rows` and returns `opponent_deck` (the first name asked
  for, or the group as the data spells it), `group` (that spelling, null for names),
  `colors`/`source` (by `_matchup_deck_info`'s rule, of the name with the most games),
  `games`, `wins`, `losses`, `win_rate`, `last_faced`, `play`/`draw`
  (`participants.went_first`), `ranked`/`unranked` (`_is_constructed_ranked_format`),
  `bo1`/`bo3` (the match's normalized best-of) and `game1`/`game2`/`game3` (Bo3 games by
  `games.game_number`), each `{games, wins, losses}` from the totals statement, and
  `bo3_matches` (`_matchup_bo3_matches`: `{matches, wins, losses}`, a match once, its games
  added up by match id across name slices first, since without the deck-name columns a
  match can carry two names; a level match counts only in `matches`), `cards` (`_matchup_cards`: the
  `_MATCHUP_CARDS_MAX` (12) nonland cards that deck played in the most games, a card's
  "(Type)" names counted once a game, available from the first game),
  `insights` (average turns and games with a player mulligan, each with its own
  known-game denominator from the totals query), `plan_group` (the saved plan key),
  `art` (`_matchup_art`: `{card_name, image_url, image_fallback_url}` of the first of
  `cards`, which holds no lands, by Arena id through `_card_image_url` as Best Deck's art;
  null without cards), `recent` (`_matchup_recent`: the newest `_MATCHUP_RECENT_GAMES`, 30,
  Recent Games' count, picked first in a `newest` CTE limited to the constructed format
  names, then read as All Games rows: `_GAME_LIST_COLUMNS` and `_finish_game_list_rows`,
  shared with `all_games` (so with Challenges' list), plus `opponent_deck`, the shown name;
  `_finish_game_list_rows` adds `commanders` (the player's) and `opponent_commanders`, the
  card names as stored, only to a game where either seat has a `participant_commanders`
  row (either list may be empty), through `coach_report.commanders_by_game` (one statement
  a slice of ids), so a history without Brawl answers byte for byte as before; All Games
  draws them in a Brawl row's flyout with `components/CommanderLine.tsx`, the line Recent
  Games' flyout shows from the snapshot's own `player_commander` / `opponent_commander`
  (partners joined " & ", `commanderNames.commandersFromJoined`): yours vs theirs, each a
  `CardLink` with the hover preview; the opponent page's `games` have a builder of their
  own and do not carry them), `names` (`[{name, games, colors,
  source, type}]`, most games first, plus wins and losses per variant for multiple names) and `decks` (`[{deck_name, games, wins, losses,
  win_rate}]`, your decks against it by `_matchup_rows`' own-deck name, most games first).
  The matchup banner uses the opponent’s most played nonland card (`art`) for the
  same blurred backdrop and focusable `ArtLayer` preview as Deck Detail and Game Detail.
  The record shows On the play / On the draw (`HeaderStat`, teal `--on-play` and purple
  `--on-draw`, "No games" when empty) and the overall win rate. These move under the
  name at 940 px. Beside the tabs `RecentResults` uses the latest five games in view,
  newest on the right. `RecordStrip` groups queue records with `MatchupInsights`
  (average turns, mulligans and the two featured cards with their game counts).
  The record cards share one layout
  (`CardSummary`: label, rate, "W–L in N games", the `win-rate-track` bar; a bracketed
  rate at the normal colour, smaller; `games` 0 shows a dash over "No games" and no bar):
  Ranked | Casual (`CASUAL_LABEL`, the word Deck Manager's record table and the Stream
  Kit deck stats use; tooltip "Casual (unranked queues and events)"; the key stays
  `unranked`) when both have games, otherwise the single queue appears in the header.
  Only with Bo3 games, show Best-of-1 | Best-of-3 (`Bo3Card`, alone and
  full width without Bo1 games). Best-of-3 adds "W–L in matches" and, on its right behind a
  thin rule, Game 1 / 2 / 3 cells (`GameCell`: record, rate under it, tinted with
  `opponentGrid.cellTint` through the grid's `tint-*` CSS plus a top edge in the tone; an
  empty game is a dim dash, "No games" only as its title and hidden text). The two formats stack
  at 840 px. The game strip drops under
  the summary in a card up to 480 px, and stacks itself up to 260 px.
  `BoardingSplit` compares Game 1 with Games 2 and 3 together when both have games.
  "Names in this group" follows the stats when `names` holds more than one.
  Each variant links to its exact name with the current filters and shows its
  colours, games, record and rate. Use the shared collapsible `Section` for
  these names, your decks, their cards and the latest games.
  With a deck and plan group, `PlanPreview` reads the saved plan separately from
  AI and links to the guide. Show up to four swaps per side.
  Above 900 px show "Your decks against it" (sortable, from
  `decks`) beside "What they played against you" (batched art crops, "N of M games"
  and frequency bars). Stack them at smaller widths. When the filters name your deck the cards take that row alone. When
  the filters name your deck, the losses review against this opponent deck follows (see
  `ui/src/ai/` above; absent while Losses review is off or under 3 losses). Then
  "Latest games" on a full-width row: a `SortableTable` of `recent` with the Overview's
  Recent Games columns from `ui/src/recentGameColumns.tsx` (`makeRecentGameColumns`, which
  the Overview uses too), `groupRecentGames` for expandable Bo3 matches with individual
  outcome links and `MatchRecordDetail`, game and
  replay links returning to this page, an "Opp Deck" column on a group's page only,
  headers that wrap and narrower cell padding so the table fits, and "Latest 30 of N
  games" when more are in view. Game Detail's Opponent Deck name links to
  `#/matchup/<name>` when the game payload's `opponent.matchup_name` is set: the shown
  name of a constructed game (`deck_pool` not None or Brawl), the rule `matchup_detail`
  picks its games by; null for Brawl, limited and a colour label.
  Its Rename button (`DeckRenameDialog.tsx` `RenameDeckButton`, from each `names` entry's
  colours and type; none for source `user` or an older tracker's names without `type`)
  sits beside the heading for one name and beside each entry of "Names in this group"
  otherwise. After a rename an exact name's page replaces its address with the new name
  (`location.replace`: no extra history entry); a group's page reads its names again and
  follows the renamed name only if the group then answers 404. Game Detail's Opponent Deck
  card has a Change button when `deck_name_editable`. Both open
  `components/DeckNameEditor.tsx` (pure helpers in `ui/src/deckNames.ts`, which mirror
  `deck_names.colour_word`, `compose_name` and `deck_name_edits.clean_type`): five
  colour toggles, a Type box (30 characters) with suggestions from `/api/deck-types`
  then `used_types` from `GET /api/deck-renames`, and "Will read: <name>". Rename's
  suggestions use the page's Format filter, else Standard. Settings → Deck naming lists
  the rules (`DeckRenameRules.tsx`, nothing with none). Deck page: one Matchups section
  `deck-opponents` after Turn Timing (one `deckNavItems` entry; the old ids `deck-matchups`
  and `deck-opponent-colors` are empty anchors inside it; the losses review,
  `deck-losses-review`, follows it with no nav entry), the same `OpponentsSection` in
  its single-deck mode (`deck` prop): the same tiles, view switch, search, grouping switch,
  notes and grid, over this deck's `matchups` / `matchup_decks` / `opponent_colors`.
  Views: Decks, Colors, Personal Meta with constructed games, and Commanders only when `faced_commanders` has rows (the table
  that sat under Vs Opponent Colors); no People. Decks is `buildSingleDeckGrid`: a Record
  column (the deck's total) and, when the rows hold Bo3 games, Bo3 game 1 / Bo3 games 2–3
  columns (`BO3_GAME_1`, `BO3_LATER_GAMES`, sorted by win rate: `rateColumns`).
  Pass the deck to the optional overview request for art and recent results. Put each
  plan link once on Record. Keep the BO3 cells for game results. Both tabs use the
  same field shares and sample filters as Overview with separate session keys
  `tapps.deck.matchupGrid:<deck>`, `tapps.deck.colorGrid:<deck>` and
  `tapps.deck.colorGrid.size:<deck>`. Leave Compare decks on Overview. Colors uses
  `ColorMatchups` with no deck columns, a Record column, color count filters,
  expandable archetypes and links to All Games with this deck and the
  colours. `OpponentGrid`'s `single` leaves the label column unpinned on the section's own
  background, `totalHeader` names the total column and `cellPhrase` words the cell
  titles ("Lifegain vs Boros Mouse", "Lifegain, Bo3 game 1"). Every link carries the deck.
  The view is remembered in localStorage `tapps.deck.opponentsView` (one choice for every
  deck, apart from the Overview's); a view with no rows (a Brawl deck has no constructed
  matchups) opens the first view that has some, without storing it. Search is sessionStorage
  `tapps.deck.opponentsSearch:<deck>`, sort and page `memoryKey` `deck:<deck>.decks` /
  `.colors`; a plain click marks `deck-opponents` for Back.
- Records count calendar days, never the tracker session: the Live Scoreboard, the
  overlay footer, the Stream Kit and the Overview's Days all mean every game that
  started since local midnight (`live_api._day_bounds` / `DAY_WHERE`, a range on
  `games.started_at` so the index serves it), like "Last N days". Tracker sessions stay
  internal (game ids, the frozen last game and the live feed are scoped to one, the
  console's end-of-run summary); nothing the user sees is a session, and there is no
  session setting.
- Games where the tracker attached mid-game (turn > 1 at first sight) are shown live but never
  persisted (`mid_game_attach` gates `_is_untracked_match`), whatever is ticked. The optional
  modes are Settings → Saved game modes (`settings.TRACKED_MODE_DEFAULTS`, `settings.json`
  `tracking.<key>`, `GET`/`POST /api/settings/tracking` with any subset of the keys): Direct
  Challenge (`direct_challenge`, default on), Jump In (`jump_in`), Midweek Magic
  (`midweek_magic`), Momir (`momir`), Welcome Deck Duels (`welcome_deck`) and practice vs
  Sparky (`practice`), all default off, which is how they were before the setting.
  `_untracked_mode_reason` lists the modes a match belongs to (`_game_modes`) and saves it only
  when every one is on (Momir in Midweek Magic needs both). The switches are read once per game
  (`GameState.saved_game_modes`) so a mid-game flip never saves half a game. The dashboard hides
  Jump In and Midweek Magic games only while they are off; the hidden set is part of
  `_analytics_fingerprint`, and a save calls `dashboard.note_tracking_changed`. Tests get an
  empty settings file (`tests/conftest.py`). The Challenges page (`#/challenges`, nav entry
  between Formats and Days, always shown, with a "go challenge your friends" empty state) reads
  `/api/challenges` (`dashboard.challenges`: `all_games(challenges=True)`, matched in SQL by
  `_DIRECT_CHALLENGE_MATCH_SQL`, plus a per-friend record counting a Bo3 once). The page's
  breakdown (record strip, Bragging rights cards, the friends' colours and streaks, Your decks) is
  worked out in the browser from those games by `ui/src/challengeStats.ts`. Saved
  challenge games still count everywhere else.
- A played card belongs to the seat that OWNS it (`ownerSeatId`), not the one that cast it.
  `tracker_stack._file_played_card` is the one place a cast or land play is filed (both the
  cast handler in `tracker_zone_transfers.py` and the deferred-cast flush go through it): a
  card a seat played that the other seat owns (cast from the other's exiled library, a
  stolen spell) goes to `GameState.borrowed_card_events`, never to `player_cards` /
  `opponent_cards`, so it stays out of `game_card_summary`, colours, deck names, Deck AI and
  the live opponent lists. An unknown owner files it under the caster, as before. The console
  line still prints for the caster, and every console summary, `cards_played`, the session
  play counters and the scoreboard's land count use `_cards_played(player=...)` (own plus
  borrowed), so console output is unchanged. A public battlefield
  `AnnotationType_ControllerChanged` prints a control change and preserves the
  owner. A new controller on the same public, face-up battlefield instance
  with unchanged owner and card ID also counts, once before the next attack.
  Only casts and land plays reach the lists. Games
  stored before this rule keep a stolen card under the caster (about 1 game in 130).
- Opponent colors use `colors.deck_color_evidence` over `cards.color_identity` and
  `mana_cost` (backfilled from Arena's local card DB at startup and game end).
  Omit colors supported only by hybrid or twobrid alternatives. Keep required
  pips and independent evidence such as lands. A pure hybrid by itself is
  inconclusive. Keep full printed identities on cards and commanders. The
  tracker, deck matcher, dashboard, Deck AI and replay seats share this rule.
  `game_derived.RULES_VERSION` 3 refreshes stored colors. A history guess with
  a recognized color combination must match the live WUBRG colors when known.
  In Brawl, use the recorded opponent commander identity
  from `participant_commanders` when known, including partner commanders; otherwise use
  revealed cards from `game_card_summary`. Other formats use revealed cards. Combo names
  come from `colors.py`; color summaries omit games with neither source available.
- Arena "Imported Deck" placeholder names are canonicalized at startup to the real deck name
  when another game shares the exact maindeck (`canonicalize_imported_deck_names`).
- The player's games of one Arena deck id carry its newest name (`own_deck_names.py`, see
  MTGA Log Gotchas on renamed decks), unless the id was reused for a different list.
- Card Drill-Down persistently uses the same Scryfall full-card image loader as card hover
  previews; deck thumbnails continue using cropped artwork.
  Keep DeckVisual images lazy. Run the six-second timeout only in a visible
  tab within 300 px of the viewport. After exhausting the supplied URLs,
  retry once after a minute under the same conditions. Keep loaded images
  mounted when scrolling and reset attempts when the URLs change.
  Deck art drawn as a CSS background (the deck page's backdrop, the Best Deck bar, the
  matchup header) goes through `components/ArtLayer.tsx`: `image_url`, then
  `image_fallback_url` (by name) once an `Image` test of the first fails or does not answer
  in `ART_LOAD_TIMEOUT_MS`, as `DeckVisual`'s `<img>` does. A background cannot fall back
  on its own, and a new set's Arena ids answer 404 at Scryfall for weeks.
- Mana costs: Arena's log never states them, so the PRIMARY source is Arena's local card DB —
  `CardDatabase.mana_cost_index_by_name()` probes the Cards table for a cost column (schema
  varies; `parse_arena_mana_cost` handles GRE pip text `o2oBoB`, old-school `2BB`, and braced
  forms, refusing rather than guessing) and `AnalyticsStore.backfill_card_mana` fills
  `cards.mana_cost`/`mana_value` at startup and game end, exactly like color identities.
  Payloads ship a `card_mana` name→cost map (deck + game); the UI seeds its cache from it and
  only falls back to Scryfall's batched `/cards/collection` for gaps (`ui/src/manaCosts.ts`,
  localStorage-cached, dash when unresolvable). A generic number or X is drawn on the
  symbol's grey disc in the dashboard's own typeface (`ManaCost`'s `.mana-num`), not the icon
  font's numeral. Symbols render OFFLINE from the bundled
  mana-font package (class = braces/slashes stripped, lowercased: `{G/W}` → `ms-gw`) — never
  hotlink symbol images. The deck page's Mana column, type-count boxes, and both pages'
  "Mana value / card played" + "Mana spent / turn" rows (Combat & Resources → Cards;
  printed costs, lands excluded, X = 0) build on this; the deck payload also ships raw
  per-seat inputs via `played_mana` (play totals + turns from `games.player_turns`/
  `opponent_turns`). `scripts/probe_mtga_card_db.py` verifies the cost column/format against
  a real Arena install. Printed power/toughness follow the same pattern
  (`CardDatabase.stats_index_by_name` → `AnalyticsStore.backfill_card_stats`, both call
  sites): the console-label parser never sees a 0-power creature (Arena encodes a zero stat
  as `{}`; `_extract_stat_value`/`stat_value` read that as 0), so never rely on display
  names for stats, and replay rows for creatures carry `power`/`toughness`.
- The mana curve has one rule, `ui/src/manaCurve.ts` (`manaCurve(cards, manaOf)`: nonland copies by
  mana value 0 to 6 and 7+, split into creatures and other spells with their card lines, the
  average, lands of all cards, copies with no known cost counted apart, and the colored symbols
  the costs ask for with shares adding to 100; commander in, sideboard out, a two-faced card by
  its front face). Its readers: the deck page's Mana Curve section (`components/ManaCurveSection.tsx`,
  `deck-mana-curve`, between Decklist Changes and Land Statistics, its own nav entry, styles in
  `manaCurve.css`; the newest registered list from `deck_export` with the commander added back
  and the page's mana map; each column a button whose hover or focus lists its cards, each with its printed cost (`CurveCardLine.cost`, the front face's), its count on top of its bar, over a count axis with grid lines from `curveAxis(max)`: whole-number ticks, at most five steps), the Deck
  Report's deck list page (`deckPages.deckListModel`: the curve, "Average cost", "Colors your
  spells ask for") and the game report's page-1 "Curve:" line under your deck's name
  (`share/pdf/model.ts` `myCurve`, only with `deck_cards` and costs). The AI Coach's line is the
  Python twin, `ai_prompts.mana_curve_line`: change the bucket rule in both.
- Keep `DeckDetailPage` and the flat `deckNavItems` list in the same order. Deck Overview
  (`deck-combat`), Win Rate Trend, Mana Curve and Combat & Resources come first.
  Follow with Mulligans, Draw Quality and Turn Timing in a shared row where space allows.
  Then Matchups with the optional losses review, Deck List & Card Performance,
  Decklist Changes, Land Statistics, Formats and Recent Games.
  DeckInsights uses the game comparison styles with per-game deck averages and
  `interactionText` for damage coverage, draw visibility and scry shares.
- The product's display name is **Tapps Tracker** (`ui/src/branding.ts`, `PRODUCT_NAME`);
  the sidebar brand uses the dashboard heading typography, links to the very top of Overview,
  and displays local vector W/U/B/R/G mana symbols rather than upscaled raster icons. Browser
  tab titles use `Tapps Tracker – <page>`. App bundle names, commands, and data folders still
  say `MTGA Tracker` on purpose (renaming them moves users' data).
- The dashboard's palette is a browser choice like the theme (`theme.ts`, localStorage
  `mtga-dashboard-theme`): `ui/src/palette.ts` (`readPalette` / `applyPalette` /
  `persistPalette`, localStorage `tapps.palette`, `standard` or `colorblind`, anything else
  read as standard; never in `settings.json`, no API) sets `<html data-palette="colorblind">`
  or removes it, and `index.html`'s pre-paint script sets it too. `styles.css` overrides only
  `--success` and `--success-rgb` (its "r g b" triplet for tints with their own alpha) under
  `:root[data-palette='colorblind']` and the light theme's `[data-palette]` rule: wins blue,
  losses stay red. Settings → Appearance shows the theme's `--win-standard`,
  `--win-colorblind` and `--danger` swatches inline with the color names in
  the Colors group's description at the bottom of the Appearance card.
  Keep both switches aligned at the top and stack them
  under their labels on narrow cards. Stream Kit keeps its dark `PaletteBubble`.
  Leave `--draw` unchanged (so the AI Coach's "unlucky" tone, which is the draw
  blue, reads `--muted` under the palette). A green that means "win" must read those variables,
  never a literal (a land chip, Deck Manager's Load Arena button and status pills keep their
  own literals). The PDFs have a Colors choice of their own that starts from it
  (`share/pdf/theme.ts` `reportTheme(name, palette)`: standard is `THEMES[name]` itself,
  colorblind swaps `success` / `successBg` / `successBorder` to the theme's win blue, turns the
  AI "unlucky" tag grey and draws the life chart's You line in the `you` blue; every report
  dialog has Colors, Standard | Colorblind, beside Light | Dark, read from `readPalette()` each
  time it opens, never remembered and never written back, and under it
  `share/ReportPaletteBubble.tsx`, the "What Colorblind changes" bubble in the PDF's own
  colors for the look chosen (in the game report's PDF tab it shares Download's line); each options type takes `palette`,
  left out = standard, and each document draws with `reportTheme(model.theme, model.palette)`).
  The replay canvas and the deck picture (`deckShare/pictureComposer.ts`) keep their own palettes
  and do not follow it yet (the Stream Kit has its own `palette` link option, which starts from this choice). The overlay has its own Colorblind setting.
- Scry stats persist for both seats (`scries`, `scry_cards`, `scry_top`, `scry_bottom`)
  and `game_library_events`; `affectedIds` contains card instance IDs, so resolve the
  scrying seat from the ability controller or observed card owners. Opponent card names
  stay hidden. Migration 29 backfills historical event counts only. Surveil columns remain
  NULL until a handler exists. The overlay does not condition odds on scry top/bottom order.
- Key overlay deck, sideboard and land-count caches by the complete submitted
  ID sequence. Sideboarding can change only the middle cards. A London mulligan
  bottom can arrive with turn 1 upkeep. Skip the player's own hand-to-library
  Put in that case because the kept hand already excludes it.
- The overlay's copies left are the decklist minus the kept hand minus the moves the
  tracker saw leave the library (`_observe_library_zone_transfer`). A move Arena only
  summarized is never seen, so two things keep the counts honest. A message showing the
  player the whole library (`_observe_library_reveal`, run after the message's own
  moves) becomes `GameState.library_snapshot` and the moves count from it; a partial
  look (scry, top N) is ignored. And when Arena's library size is smaller than the cards
  still placed in it, `build_overlay_state` reports the difference as `unseen`: each
  `left` is then a ceiling (the panel prints "≤4" under a note) and the odds are taken
  over `draw_pool`, every card not seen to leave, of which the library is a random part.
  `log_gap` covers the time between a summarized message and Arena's next listing of
  the library (the size is stale until then). Never count `unseen` before the hand is
  kept, and keep "N of M left" lines off any count that is a ceiling
  (`_live_draw_quality` drops `lands_left`). The Stream Kit `overlay` and `deck` widgets
  mirror the note and the "≤".
- Replay: readers of printed history (`game_detail` timeline, `live_api` events, backfills,
  audit) filter `game_events.visible = 1`. Keep silent rows out of the console and
  printed history. Only `gameplay_feed.public_details` projects selected public
  facts to Game Detail's optional `timeline_details` and `/api/live?details=1`.
  Use original row IDs, only previously public faces and no raw payloads.
  The detail cursor can advance over silent rows. Every game with events gets a replay (recorded or reconstructed); mid-game
  attaches and untracked modes get none. The capture hook adds no parsing pass and no
  per-row commit, and must never block live tracking.
- Unhandled annotations go to the text diagnostics log, not SQLite.
- Review reasons: a loss takes loss reasons and a win win reasons, a draw none. The
  two lists are independent. Use the same name once per list and scope every
  edit, including a built-in edit and its Undo, to that list. The
  tracker suggests a reason on a loss (Flood, Mana screw from the Draw Status) and never
  picks one; it suggests nothing on a win (it cannot see the opponent's draws); picking a
  reason clears the nothing-to-learn flag. The old free-text tags became reasons once
  (`review_tags.py`): the stored `tags` text is never changed or deleted, a converted row
  is marked `tags_moved_at`, and no page reads its tags again. Every reason can be
  renamed, hidden per side, deleted or added in Settings; a hidden reason stays on its
  games and is counted, a deleted one comes off its games, and a backup merge brings back
  neither an old name nor a deleted reason. A loss or a win is reviewed when it has a reason, the flag, a
  note (or a tag not converted yet), or a nonpending bookmark (state `note`).
  A live bookmark alone leaves the game unreviewed. A pending mark on
  an otherwise unreviewed game puts even a quick loss in To review or a
  quick win in Worth a look. Reviewed this week uses the time the player
  marked a live bookmark reviewed. Wins are never owed: the Wins side counts nothing as left to review and
  only hands over the wins worth a look. `/api/review` omits player identity fields. Editable notes can contain typed names.
- AI calls happen only while Settings → AI is on, and are of two kinds; nothing else calls an
  AI provider.
  **Automatic (Deck AI):** at most ONE identification job per game, only after the game
  completes, only for tracked matches, only while Deck AI is on, always on a background
  thread. Normally one request, with two exceptions: the token-starvation retry
  (OpenAI-style providers and Gemini: an empty reply cut at the token cap, asked once more
  with a larger one) and one more try two seconds after an HTTP 503 (the provider was
  overloaded and billed nothing).
  Keep it cheap. The result lands in
  `participants.deck_archetype`; Game Detail shows it as the Opponent Deck after a
  name the player set and a `list`/`rule` deck name and before a `role`/`makeup` one
  (`shown_name`; a rename rule on it shows the rule's name), with the plain
  color label as fallback. Its usage is logged (`ai_usage`) after the name, on its thread;
  a failed log write never costs the name.
  **User-started (the AI Coach: the game review, the match review, the sideboard plan and the losses
  review, `ai_review_api.py`):** only from a click while that feature's switch is on.
  One hosted generation per click. Only a rejected low-effort parameter (HTTP 400
  from OpenAI, Grok or Gemini) permits a resend without that parameter. Only a local
  review can retry after an empty length-limited answer. A 503 ends any review.
  One job at a time on a background job thread, never on the tracker thread or the dashboard
  handler. No player names in what is sent (`name_scrub`, failing closed). The provider,
  size and estimated cost are shown before the click, and the reported usage is logged after.
  A suggested sideboard plan never becomes the player's plan on its own:
  only their click saves it, through `POST /api/sideboard-plans`.
- The optional monthly limit uses `ai_usage.spending_pause` and the same local calendar
  month as Settings. Without a limit, skip the check. With one, at or above the limit
  or without a readable usage log, pause hosted
  Coach and automatic Deck AI. Local models and saved answers stay available.
  Estimates carry `spending_pause`, start checks again, and both workers check
  under `deck_llm.request_slot` through the usage write. Only workers take the lock.
  A final request can exceed the limit. Unpriced requests have no recorded cost.
- The AI Coach's answers and usage: a reply is checked before it is saved (turns, cards,
  the decklist, the losses' letters; `ai_replies.py`) and what the check drops is listed
  with it; a page never shows a fact the model wrote where the database has it (a moment's
  log lines, a plan's confidence, a loss's figures come from the games). A failed,
  cancelled or empty reply saves no answer (a request that went out is still logged; a
  cancelled one only when the provider had counted it). Turning a feature off hides its answers and never
  deletes them; deleting answers (Settings, `POST /api/ai-review/remove`) and a reset never
  delete `ai_usage` rows, and a backup merge never adds usage rows. The deck report needs no
  AI and works with every switch off; only its saved answers follow the switches. The
  game report (Share → PDF) is the same: its saved AI Coach answer is one local read,
  printed only while Game review is on and the switch is ticked. The
  reference is `docs/AI_COACH.md`; keep it current with these modules.
- Settings → AI decides what each page shows and what each route answers (keep the pages,
  the routes and the guide's table in step):

  | | Game Detail / Sideboard guide / deck and matchup pages | Deck Report dialog | Share → PDF | Deck AI | Routes |
  | --- | --- | --- | --- | --- | --- |
  | Master off | no AI section or button; Settings' cards greyed and `inert` | no Saved AI Coach answers | no AI Coach switch | no request | every `/api/ai-review*` route but status 403; `deck-ai/models` 400; no price lookup |
  | Master on, feature off | that feature's section or button gone | no option for that kind | no switch (Game review off) | its own switch | that kind's routes 403 (remove by id or all, and cancel, still answer) |
  | Feature on, no provider | the section explains the feature and links to Settings → AI (the plan's button is that link) | offered when saved answers exist | offered when the game has one | "No API key" tag when on | lists and estimate 200 (`provider_ready: false`); start 409 `no_provider` |
  | Feature on, provider ready | the cost line and the button | offered when saved answers exist | offered when the game has one | its own switch | start 202, or 409 `busy` / 422 refusals |
  | Hosted spending paused | disabled buttons and Settings link | saved answers available | saved answers available | no request | estimate 200, start 409 `spending_paused` |

  The Sideboard guide shows the AI parts only when the deck's newest list has a sideboard,
  and the losses section only with 3 or more losses in scope.
- The AI price lookup (`ai_prices.py`) fetches only `MODELS_DEV_URL` and, when that fails
  or lacks a model, `LITELLM_URL`: public price lists, read on a daemon thread when a model
  is picked or saved, when Settings' AI section opens, or at most daily. It runs only while
  Settings → AI is on, a cloud provider is chosen, and `MTGA_TRACKER_DISABLE_UPDATES` is
  not set. Without that provider's key nothing is fetched except on the player's own pick
  in the Settings form: an install that never set AI up downloads no price list. It
  sends nothing but the request and keeps only the prices of the models in
  use. It is a separate, optional fetch of public price data: the deck-names rule below
  ("The tracker fetches exactly one URL") is about the deck-names file and is unchanged.
- Opponent deck names (`deck_names*.py`): under three nonland cards seen, no name (the colour
  label stays). A name is stored per match (written to every opponent row of it, never
  recomputed on read) and never weakened (`list` > `rule` > `role` > `makeup` > `none`).
  Besides a later game of the same match, only the re-match on a newer file (a download,
  or a newer bundled copy at launch) revisits a name, and only the open period's non-list
  ones. A match stays NULL (untried) while the file has no data for its pool, so the
  history pass names it at the first launch after a file with that pool arrives. A match
  whose naming raises is marked `none` and passed over. Nothing here may block tracking, game end or
  launch: game end wraps the write ("deck name" error, never costs the game), the history
  pass and re-match run on daemon threads in batches of 50 under `game_derived.WRITE_LOCK`,
  and a missing, old or malformed file means no name, never an error. The tracker fetches
  exactly one URL (`DECK_NAMES_URL`, the file on GitHub's raw host, at most daily, sending
  nothing but the request); it never contacts a deck site. The builder is never run by the
  app, a tracker or CI. Live naming and stored naming share `deck_names_games`' evidence
  rules; change them in one place. A name the player set (`user`) survives the game-end
  write, the history pass, the re-match, the colour-word pass and every rename rule.
  Rename rules change what is shown, never what is stored, and with no rules every query
  and payload is what it was before them.
- Brawl: commanders for both seats persist to `participant_commanders`; starting life is 25.
  Queue labels: Play_Brawl_Historic → "Brawl" (Arena's name since late 2026; the family id
  stays `historic_brawl`), Brawl_Ladder → "Brawl (Ranked)" (Arena's "Competitive Brawl"; the
  "(Ranked)" suffix drives ranked splits), Play_Brawl → "Standard Brawl"; MWM_Brawl resolves to Midweek Magic FIRST (untracked unless Midweek Magic is on). A
  queue identifier always outranks deck metadata: a deck's Format ATTRIBUTE
  ("HistoricBrawl"/"HistoricBrawlRanked") describes the deck, not the queue, and must never
  relabel a match whose format already normalizes to a Brawl queue.
- Cube event IDs such as `CubeDraft_Powered_20260908` are authoritative queue metadata,
  normalize to **Powered Cube**, and count as explicit non-Brawl formats even when Arena exposes
  a populated command zone. They outrank the deck's generic `Draft` format attribute.
- The Overview's Brawl section (the summary row, Your/Faced Commanders tables paged at 8)
  is always rendered with an empty state and has its own nav entry. The summary row is
  `components/BrawlSummary.tsx` over pure `ui/src/brawlSummary.ts`, not the Overview's
  generic tiles (a commander's name in the tile's number font made every tile three lines
  tall): a **Brawl record** card (rate, "21–17 in 38 games", a bar), a **By queue** card
  (a row a Brawl queue: name, bar, record, rate; only when more than one queue was played,
  `queuesToShow`), then **Best commander** and **Worst opponent commander** with the
  commander's art fading in from the right. Every card is 128 px tall and a name takes at
  most two lines. Best is the highest win rate and worst the lowest among commanders with
  `COMMANDER_MIN_GAMES` (5) decided games (so 1–0 never outranks 6–2); with none, the best
  of all and the opponent commander that beat you most. Four cards in one row down to a
  1300 px window, then two rows of two. Commander names here and in both tables are
  `CardLink`s (the card page, with the hover preview). Brawl is recognized from the match format, never from deck size.
  The commander is absent from Arena's submitted maindeck, so deck pages and exports add it
  back (`Commander` export section; Games Seen 100%). The Formats table groups per-set
  limited entries ("Premier Draft - MSH") under an expandable base row.
- Expected Lands uses the decklist submitted for that game; a game without one borrows the
  same deck's nearest submitted list (`land_rate_source: deck_history`); only a deck with no
  list anywhere falls back to the size heuristic (`estimate`, labelled "est." in the UI).
  The deck page's ratio is the newest registered decklist's lands / size.
- Opponent mulligans come from Arena's `players[].mulliganCount`, which is reported for both
  seats (`_observe_player_mulligans`, `GameState.mulligan_count_by_seat`); the opponent's
  count persists to `participants.mulligans` and the game page shows "Mulligans (You / Opp)".
  The player's own count still comes from the mulligan-prompt tracking.
- Opponents: `top_opponents` (the Overview Matchups section's People view), `opponents_list`,
  and the opponent page count a Bo3 match once (grouped by `match_id`, `SUM(mw > ml)`); the UI
  rolls Bo3 games into one expandable row.
- Constructed Ranked lifetime and season match stats include `Brawl_Ladder` (Competitive
  Brawl), because its rank changes are constructed rank snapshots. Unranked Brawl queues
  remain excluded; a Bo3 match still counts once.
- Format quick filters are two-tier (`ui/src/quickFilters.ts`: `FORMAT_FAMILIES` with
  refinements; legacy ids normalized by `normalizeQuickFilterId`). Recent Games and All Games
  share `FormatQuickFilters`; All Games has no format dropdown or deck search box.

## MTGA Log Gotchas

Arena logs are not a simple chronological event stream. Be careful with inferred ordering and ownership.

- Local player seat can be stale or unknown early in a match. A complete visible hand identifies the local player; opponent hand is hidden.
- Seat IDs can change between games. Never assume the local player is seat 1.
- Re-resolve the format for every game from the latest active match-room metadata. Never carry
  a scene/event hint across games or map missing format metadata to a guessed queue.
- Unknown event identifiers from match-room `eventId`, EventLanding context, or the outgoing
  `EventSetDeckV3` request are authoritative: preserve the raw id, derive a readable fallback label,
  and never let deck attributes, `DeckUpsert`, or command-zone inference replace it. Persist
  `matches.queue`/`event_name` only from that authoritative event signal.
- Winner detection must validate against the local player seat. Concession/disconnect messages are especially easy to invert.
- A game object's `ownerSeatId` stays its owner's for the whole game; `controllerSeatId`
  follows whoever cast it or took it. A card cast from the other seat's exile keeps its
  owner's `ownerSeatId` beside the caster's `controllerSeatId` (seen in recorded games as it
  resolves; the tracker reads the cast message's object the same way); a control change sends
  `AnnotationType_ControllerChanged` (affector: the effect, affected: the permanent) with the
  same instance id and a new `controllerSeatId`. Replay `move`
  rows keep both (`seat_id` = owner on silent rows, `controller_seat`).
- Partial `PlayerStatus_InGame` diffs never identify a winner. Read every GRE
  message in a batch; explicit terminal game results outrank LossOfGame
  annotations, which outrank terminal PendingLoss status hints. A valid
  LossOfGame annotation identifies the losing seat and can close a game without
  the usual final result. Life totals must not reverse an identified winner;
  unresolved positive-life endings stay Unknown. Apply broad defeat/forfeit
  text heuristics only to non-JSON entries so card names cannot end a game.
- A pending stack item can already be resolving. In tracker_stack._accepts_stack_cost,
  require the paying seat and an unstarted spell or activated ability. Never call a
  move caused by that item a casting cost after ResolutionStart, including across a
  choice. Use this gate for self-returns too. Preserve separate removal and bounce counts.
- tracker_startup.startup_position checks at most the last 2 MiB through the reader's
  pinned launch offset. Recover a recent active opening only from its full first
  state and matching connection deck or submitted Bo3 list through turn one.
  A pending fresh submission can precede that state. The raw validation reader
  starts at the same byte. If the opening is unavailable, wait for a new
  GameStage_Start. Neither a turn-one diff nor a timeout proves a fresh game.
- MTGA uses last-in-first-out stack resolution. A card can be cast/activated, then another spell/ability can be added above it and resolve first.
- State-based actions may appear as zone transfers with categories like zero toughness or zero loyalty. These should be user-visible when they explain a death/removal.
- Some effects are only visible through zone movement and object snapshots, not through clear English annotations.
- Copy/transform state may require tracking object state changes, not only card names. Example: `Likeness Looter` can become a copy of a graveyard creature.
- Brawl queues are indistinguishable in match-room metadata: Arena stamps every
  Historic-pool Brawl match's room with eventId `Play_Brawl_Historic` regardless of the
  queue that created it. The authoritative queue signal is the `EventSetDeckV3` join
  (`EventName: Brawl_Ladder` for cBrawl), and Arena's deck attributes use "HistoricBrawl*"
  naming everywhere — never infer the queue from them (substring 'historicbrawl' inside
  'HistoricBrawlRanked' has mislabeled real cBrawl matches twice).
- Log timestamps are locale-formatted: day-first locales write `dd/mm/yyyy`, and Arena's
  order need not match Windows' short-date setting (a US system with a custom day-first
  format still logs `11/4/2026`). The parser (`log_timestamp.py`) decides an ambiguous date
  from, in order: the entry's own epoch-ms JSON `"timestamp"` (every GRE message has one),
  the order learned from earlier entries, the reading within the last two weeks of the system
  clock, then the system locale; storage is always ISO. Never parse a log date with a fixed
  `%m/%d` order. `date_repair.py` fixes stored month/day-swapped rows, anchored on the
  session id's system-clock time (migrations 21 and 37, backup merges, `db_audit --repair`).
  Tests pin the parser's clock in `tests/conftest.py`.
- The deck a game is attributed to comes from course-candidate scoring, and the decklist
  actually submitted to the game is the trump card: a candidate that contradicts the
  submitted 60 must never win (a tracker launched mid-queue after a deck switch once
  stamped games with the previous deck's name). Leaving the deck unresolved beats
  guessing wrong.
- A renamed deck keeps its Arena id, so one candidate sees both names (the save that
  created it, then the rename). The name from the summary with the newest `LastUpdated`
  wins (`_takes_deck_name`, dates read by `deck_manager.arena_time`: Arena writes them as
  UTC `...Z` or JSON-quoted local time, with any fraction length). Never keep the first
  name seen, and never take a name from a summary that is not newer: an event's course
  shows the deck as it was last submitted there. `tests/test_deck_rename.py`.
  The games before the rename keep the old name in the database, so
  `own_deck_names.py` gives them the newest one (Arena's name is the only source;
  there is no rename in the tracker): at game save (`follow_at_save`, after the deck
  names, under the game's `WRITE_LOCK` with `BEGIN IMMEDIATE`; a failure prints one
  "could not save deck renames" line and never costs the game) and once over the
  history at launch (`follow_history` on its own daemon thread from
  `_start_deck_name_work`, stopped with the tracker; batches of 50 deck ids under
  `WRITE_LOCK`; `maintenance_state` `own_deck_names`, the highest player
  `participants.rowid` covered, `STATE_VERSION`). A deck id's names all become the name
  of its newest game (`COALESCE(started_at, ended_at)`), except when the slot was reused
  for a different deck: each name's newest registered main deck for that id
  (`REGISTERED_LIST_SQL`, equal to `dashboard._REGISTERED_LIST_SQL`; a post-board list
  only when the name has no other) must share `MIN_SHARED` (80%) of the larger list's
  copies (card names without a " (Type)" suffix, case aside). A name with no decklist
  (games from before lists were kept) merges. Sideboard plans (`own_deck`; on a key
  clash the later `updated_at` wins and the other plan goes with its lines) and
  `ai_reviews.own_deck` move with the name only once no player row carries the old name,
  and never a row whose `own_deck_id` is another deck's. Each rename bumps
  `maintenance_state` `own_deck_names_renamed` (read by `_analytics_fingerprint` once
  the table exists) and `own_deck_names.generation()` (the overlay memo key).
  `participants(deck_id)` is indexed in the schema baseline for it.
  `tests/test_own_deck_names.py`.
- A land that chooses a basic land type as it enters (Multiversal Passage) logs
  `AnnotationType_ChoiceResult` from the land (`Choice_Domain` 9, `Choice_Value` an
  Arena SubType enum) one message before its PlayLand; the land object then carries
  the choice in `subtypes` (`SubType_Mountain`) and has no `color`. The tracker
  remembers the chooser (`GameState.land_type_choosers`) and reads the type from
  `subtypes`, so printed land types (Sacred Foundry) are never shown as a choice.
- Opening-hand battlefield cards (Leyline Axe): Arena moves the first in a message whose
  `turnInfo` has no `turnNumber` (`GameState.awaiting_first_turn`) and a second in the
  message that starts turn 1, both before any turn header. They print as Put lines, never
  invent a "Turn 1" header for their seat (`_ensure_turn_header_for_event` flushes the
  pending one), and count in the kept hand (`pregame_hand_departures`), not as mulligans.
- Arena reuses instance ids it never deleted (an ability whose activation was
  undone): an `ObjectIdChanged` to such an id must not inherit the old object's
  snapshot (`_record_object_id_change` replaces or drops it), or an opponent's
  hidden draw reads as yours. A message with more than 50 objects or annotations
  is logged only as "Message summarized because ...", with no details at all.
  Half a library milled at once is one (26 moves, 52 annotations), and so is a search of
  a library over 50 cards. A search of a smaller library is logged in full: every card
  comes to its owner as a `Visibility_Private` object in the library zone, in a diff with
  no `zones` (the tracker keeps the zone's ids from the last listing to recognize it).
  Cracking your own fetch land is such a search: its whole activation (ability, tap,
  life paid, sacrifice) is summarized; an opponent's logs in full. The client's own
  `PerformActionResp` (`ActionType_Activate`: card and ability) is logged before it, so
  `tracker_event_hidden_activations.py` keeps it, and the next game-state messages (up to
  `HIDDEN_ACTIVATION_MESSAGES`, before their life totals) must corroborate it
  by ability identity or a unique search transfer with the source retired to
  limbo. A retired instance alone cannot establish sacrifice or destination.
  Keep payments unknown without evidence. Never subtract a printed cost.
- An activated ability whose cost is chosen after activation (Station's creature to
  tap, a sacrifice choice) arrives as `AbilityInstanceCreated` in a
  `QueuedGameStateMessage` with no `UserActionTaken`; that annotation comes one
  message later. `CardDatabase.is_activated_ability` (Arena's `Abilities.Category`
  1; 2 is triggered) lets the creation handler wait for it instead of printing a
  trigger. `DamageDealt` carries `type` 1 for combat damage, 2 otherwise; attackers
  and attacked planeswalkers are rarely in the damage/attack message, so name them
  through `_lookup_object` snapshots. ResolutionStart records only a start.
  A matching completion or Resolve confirms success. A nil departure leaves
  the reason unknown. Keep older attack, draw, echoed activation and exile
  host repairs in the pre-v4 builder path.
- Within one message, only an activation's `AbilityInstanceCreated` is processed
  ahead of other annotations (its costs follow it); a trigger keeps Arena's order,
  after the move that caused it (`_is_activation_annotation`). An ability can be
  missing from its source card's `AbilityIds` (planeswalker tokens, delayed
  triggers): `_ability_text_for` falls back to Arena's ability table for a named
  source. Rarer zone-transfer categories (Surveil, Warp, ManifestLike, Copy, and
  Put from library to graveyard) print through `tracker_zone_transfer_extras.py`;
  `SBA_Deathtouch`/`SBA_LegendRule` are state-based deaths. Reveals arrive as
  `RevealedCardCreated` proxies (`GameObjectType_RevealedCard`, in the revealed
  card's zone); `tracker_event_reveals.py` prints one line per message and seat.
  Your own hand revealed to the opponent comes without names. Still unhandled,
  logged to diagnostics: Alchemy's Conjure/Seek (Alchemy is retired) and Foretell. To audit the log,
  replay Arena's `Player.log`/`Player-prev.log` through a `CardTracker` with a
  scratch DB and `_diagnostic_text_path`, and compare its lines with the raw
  annotations; `raw_game_payloads` holds no GRE game messages.
- Damage counts only `DamageDealt` annotations (`tracker_combat._record_damage_dealt`):
  to the opposing player is damage dealt (and that player's `damage_taken`), to the
  source's own player is self damage, to a permanent is `damage_to_permanents` (counted
  whether or not the permanent is in the message). Life totals move only life lost and
  gained: a combat hit's new life total arrives in the same message as its
  `DamageDealt`, and before migration 42 the tracker credited the life change by
  guessing a source and then counted the annotation too (and the leftover hid the next
  loss). Arena sends a `ModifiedLife` with every life change; `_count_life_paid` (after
  the message's annotations, so a just-deleted ability's card is known through
  `deleted_ability_sources`) matches each loss to damage from the same affector, then to
  the seat's other damage, and a loss left over from the seat's own source is
  `life_paid`; one from the other seat (a drain) is not counted again. A cost paid while
  acting (a shock land) comes with a made-up affector (9002, 9003...) that names no
  object, beside a `SyntheticEvent` and the paying seat's `UserActionTaken`
  (actionType 3 for a land): an unresolved loss in a message where the losing seat
  acted is that seat's life paid. A loss whose source stays unknown sets
  `life_paid_unknown`, and the seat's `life_paid` is saved as NULL, never 0. Never add
  damage from a life change.
- Link combat damage and SBA deaths through canonical instance IDs in the
  same combat. Require combat damage and a matching lethal or deathtouch
  death. A cast, participation or burn alone cannot establish a combat death.
  Count a blocker once per combat, including an extra combat on the same turn.
- The binary reader holds incomplete bytes and dated headers across idle
  polls. Keep reverse metadata lookups bounded by `parser.entry_end`. Next
  queue joins must never update a game pending its deferred save. Consume a
  submitted list once. A Bo3 intermission can supply the next list.
- A scry may outlive its ability in the same diff. Retain the controller.
  Unknown destination counts leave the seat's top and bottom stats NULL.
  Only local scry cards carry replay identities.

## Analytics DB

Keep schema changes backward-compatible. Use nullable columns and migration helpers when possible.

Migration 56 checks for missing independent review lists or match archetypes
when a development build used migration 54 or 55 for capture. Both repairs
run inside the capture transaction. It adds nullable `games.capture_json`, `live_status.capture_json`
and `game_participant_stats.combat_evidence`. Quality flags and counts contain
no log text. `combat_history.recover` restores recorded v1–3 combat evidence
and controller attribution in place. Use `combat_history.observed` when
reading the three defense and combat loss columns. Keep unknown zeros out
of averages and preserve positive observations. See `docs/MTGA_LOG_FORMAT.md`.

Important tables:

- `tracker_sessions`: one tracker runtime session, from launch to quit; a new match
  starting `tracker_lifecycle.SESSION_BREAK_HOURS` (4, measured in log time) after the
  last game, or after launch when nothing has been played, starts a new one
  (`_start_new_session_after_break`). Game 2+ of a Bo3 never starts one. Internal only:
  what the dashboard shows counts calendar days. An old `settings.json`
  `sessions.break_hours` is left in place and read by nothing.
- `matches`: match grouping within a session.
- `games`: one game result, duration, total turns, player/opponent turn counts, winner/outcome.
- `participants`: player/opponent seat, deck metadata, life, opening hand size, mulligans.
  `deck_archetype` is the effective opt-in AI name. Migration 55 adds nullable
  `deck_ai_original` for an opponent whose guess differed (empty string when
  there was no guess, NULL uses `deck_archetype`). `match_archetype.reconcile`
  shares the earliest available guess by game number across a constructed Bo3.
  Run it in the same transaction during migration, on later games, on AI replies
  and for affected matches after merging participants. Keep manual and list/rule
  priority in `shown_name`. Migration 40 (also in the baseline) adds the
  matched opponent deck name: `deck_match`, `deck_match_source` (`list` / `rule` / `role`
  / `makeup`; `user` = the player's Change, never overwritten; `none` = tried, nothing
  found; NULL = never tried) and `deck_match_period`
  (the ladder period id). One name per match, on every opponent row of it. Readers use
  them only when they exist (`deck_names_games.columns_ready`); the dashboard fingerprint
  counts them.
- `deck_name_renames`: the player's opponent deck rename rules (migration 41, also in the
  baseline): `from_name` (unique, `COLLATE NOCASE`), `to_name`, `created_at`. Applied when a
  name is shown, never written into `participants`; no chains. In `RESET_TABLES` and
  `MERGE_SKIP_TABLES` (a merge adds the backup's rules through
  `deck_name_edits.merge_rules`, the local rule winning); a backup carries it. The
  dashboard fingerprint folds the rules in only when there are any. See
  `deck_name_edits.py` above.
- `sideboard_plans` / `sideboard_plan_cards`: the player's sideboard plans (migration 43,
  also in the baseline; see `sideboard_plans.py` above). `UNIQUE (own_deck, opponent,
  opponent_kind, side)` with `opponent` `COLLATE NOCASE`; lines keyed by
  `(plan_id, direction, display_name)`. No cascade: a delete removes the lines in the same
  transaction. In `RESET_KEPT_TABLES` (the player's writing; the Reset page's kept list
  says so) and `MERGE_SKIP_TABLES` (merged by key through `merge_plans`). Readers check
  the tables exist; the dashboard never creates them.
- `ai_usage` / `ai_reviews`: the AI tables (migration 45, also in the baseline; see
  `ai_store.py` / `ai_usage.py` above). `ai_usage` is one row per AI request with the
  provider's counts, the prices used and `cost_usd`; it is in `RESET_KEPT_TABLES` (money
  already spent, which a reset must not hide; the Reset page's kept list says so).
  `ai_reviews` holds saved AI Coach answers (`ai_reviews.py`); it is in
  `RESET_TABLES` (the answers describe games a reset deletes). Both are in
  `MERGE_SKIP_TABLES`: usage is never merged, and a backup's answers are added by
  `ai_reviews.merge_reviews`. Readers check the tables exist; the dashboard never creates
  them.
- `game_reasons` / `game_review_state` / `review_reasons`: the Review page (migration 46,
  also in the baseline; see `review.py` / `review_store.py` above). `game_reasons`
  `(game_id, reason COLLATE NOCASE)` primary key, indexed by reason; `game_review_state`
  one row per game while its nothing-to-learn flag is on; `review_reasons` the player's
  own reasons. Migration 47 added side, 51 added per-side switches, origin,
  built-in edits, rename rules and `game_annotations.tags_moved_at`.
  Migration 54 (`review_sides.migrate`) rebuilds only the three catalog tables.
  `review_reasons` is unique on (side, label COLLATE NOCASE),
  `review_builtin_reasons` keyed by (side, builtin), `review_reason_renames`
  by (side, from_key). Side is loss or win, each has its own hidden flag.
  Split legacy custom reasons by visibility and game usage, keeping ambiguous
  hidden unused entries hidden on both lists. Keep picks unchanged. Use the
  same interpretation in older backup imports. The first two are in
  `RESET_TABLES`; `review_reasons`, `review_builtin_reasons` and `review_reason_renames`
  in `RESET_KEPT_TABLES` (the Reset page's lists must say so); all five in
  `MERGE_SKIP_TABLES`, merged by `review_edits.merge_review` (see above; then reasons and
  flags of games this database holds). A game
  delete (`game_delete.py`) removes a game's rows; any an older build left are never
  counted: readers join through `games`. The dashboard never creates them.
- `replay_bookmarks`: the player's replay bookmarks (migration 48, also in the baseline;
  see `replay_bookmarks.py` above): `id`, `game_id` (indexed), `event_id` + `step` (the
  anchor), `turn`, `elapsed_seconds`, `note` (NULL for none), `created_at`.
  Migration 53 adds `pending` (default 0) and nullable `reviewed_at`. In
  `RESET_TABLES` (they mark moments of games a reset deletes; the Reset page's deleted
  list says so) and `MERGE_SKIP_TABLES` (merged by `merge_bookmarks`). A game delete
  removes them. Only the current eligible game can be requested before
  a game row exists. Ghost cleanup drops its bookmarks with its events.
  The dashboard never creates it.
- `deleted_games`: tombstones of games the player deleted (migration 49, also in the
  baseline; see `game_delete.py` above): `game_id` primary key, `match_id`, `session_id`,
  `outcome`, `deleted_at`, indexed by session. In `RESET_TABLES` (the Reset page's
  deleted list says so) and `MERGE_SKIP_TABLES` (a merge adds the backup's tombstones
  for games this database lacks and never adds a tombstoned game or its emptied match).
  `db_audit` never rebuilds a tombstoned game, and the tracker's `_upsert_session_row`
  subtracts its session's tombstones from its in-memory totals.
- `game_opening_hand_cards`: one row per card in the player's opening hand.
- `game_drawn_cards`: one row per visible player/opponent drawn card identity when Arena exposes it.
- `game_deck_cards`: authoritative per-game submitted main-deck and sideboard quantities from Arena.
- `game_card_summary`: cards played by each participant.
- `game_library_events`: per-seat scry choices, destination counts, source card, and
  visible player card-name lists; see `docs/MTGA_LOG_FORMAT.md`.
- `game_participant_stats`: combat, damage/life, cards drawn/discarded/milled/exiled, stack
  stats, plus nullable interaction columns added over time — removal/wipes/bounce/counters
  played+drawn, creatures/non-creatures removed and bounced, spells_countered, lands
  lost/replaced, tokens created/destroyed/sacrificed/exiled, poison_added. Convention:
  NULL means "not tracked when this game was recorded" and renders as a dash — a backfill
  or the live tracker writes real zeros. Opponent `*_drawn` columns stay NULL forever
  (hidden information). `library_remaining` (migration 39) is each seat's library size
  when the game ended, Arena's last `ZoneType_Library` listing
  (`GameState.library_size_by_seat`, both seats); NULL when never listed or when a
  summarized message came after the last listing (`library_stale_seats`), since
  the count may then be wrong. Game Detail shows it under Cards beside `participants.deck_size`
  (the opponent's is `observed`: opening hand + library + command zone); the deck page
  averages it. Readers select it only when the column exists (`_table_columns`): the
  dashboard never migrates, so a database the tracker has not opened yet shows a dash.
  `damage_to_permanents` and `life_paid` (migration 42) are NULL on a game counted the
  old way (damage dealt then included damage to permanents and could count a combat hit
  twice, life paid counted as self damage): **`damage_to_permanents IS NOT NULL` is how
  every reader tells a new-style game from an old one**, so the tracker always writes
  both, zeros included. Migration 42 (`damage_recount.py`) recounted every game with
  replay rows from its silent face-damage rows and permanent-damage rows, both seats;
  per second (the rows keep no message boundary) a life row naming its source takes
  that source's damage first, and an unnamed payment row followed at once by the same
  seat's land play is a shock land's life paid; `life_paid` stays NULL on a recounted
  seat with any other loss without damage whose source is not named (the damage
  figures are still exact). Its write goes by `(game_id, participant_id)` so the unique
  index serves it. The original totals of games without a recount remain stored.
  Dashboard reads exclude them. Game Detail returns null for unreliable damage on
  both seats. Deck and outcome averages and aggression profiles use only games
  with the marker, including the turn and attack averages used to classify a deck
  (`_damage_averages_sql`, `_set_aggression_profile`, `_interaction_deck_profile`).
  Every aggregate carries `damage_basis: "new"` and `damage_games` (0 if unavailable).
  Unknown damage and profiles show a dash. A smaller, positive sample reads
  "Damage figures from N of M games" in tooltips and the Deck Report. Keep all
  games for independent stats such as life lost, life gained and attack steps.
  An older server may send legacy totals, which the UI suppresses (`damageCount.ts`).
  The share PDF and post text read life lost and are unaffected.
- `game_turns`: observed turn start/end timestamps and duration by active seat; `timing_source`
  distinguishes exact `live` rows, exact `recovered_previous_turn_logs` rows restored from
  durable console headers, and `estimated_header_events` historical backfills.
- `game_events`: the per-game event log. Printed rows (`visible = 1`) are the console
  lines; recorded games (`games.replay_version >= 1`) also carry structured replay fields
  (`event_subtype` kind, `object_id`/`target_object_id` root instance ids, `arena_id`,
  `controller_seat`, zones, `amount`, `payload_json`) and silent replay-only rows
  (`visible = 0`, `game_id` only). Migration 32 makes the session index partial over
  printed rows. See `docs/REPLAY_FORMAT.md`.
- `console_logs`: every rendered console line, kept for `CONSOLE_LOG_RETENTION_DAYS` (30)
  and pruned at each store connect (`prune_console_logs`; migration 38 made the first cut and
  compacted the file). The timeline, replays and the Live Scoreboard feed read `game_events`
  (`/api/live`'s `since` is a `game_events.id`); turn timings are in `game_turns`. What only
  console_logs holds (banners, life lines, "Previous Turn" headers) is read by the startup
  turn-time recovery and the audit's missing-game reconstruction, both within the window.
  Unbounded it was 38% of a 1,256-game database, twice the text of `game_events`.
- `live_status`: single-row (id=1) "what is happening right now" snapshot the tracker upserts
  with every console line plus a ~5s idle heartbeat; drives the Live Scoreboard. Stopping the
  tracker calls `mark_live_status_stopped` (rewinds `updated_at`, `in_game=0`) so the
  dashboard flips to off at once; `last_game_json` freezes the final in-game snapshot so the
  previous game's scoreboard survives reloads until the next game starts.
  `bookmarkable` (migration 53) is set only during a tracked game with a game id.
  `overlay_json`
  persists the library state served by `/api/overlay`; it stays current in untracked modes too.
  The old Qt log
  window is a buried debug fallback (`MTGA_TRACKER_QT_LOG=1`).
- `participant_commanders`: Brawl commander(s) per participant (both seats).
- Indexes: besides the `(game_id, participant_id)` pairs, the per-card tables carry
  `participant_id`-only indexes, `game_deck_cards(participant_id, deck_zone)`,
  `game_card_summary(participant_id)`, `participants(role, deck_name)`, `participants(deck_id)`
  and `games(match_id)`.
  They live in the schema baseline (`CREATE INDEX IF NOT EXISTS`), so existing databases
  pick them up at the next launch. A dashboard query that filters by `participant_id` or
  `match_id` alone must use them — that was the difference between 800 ms and 200 ms on the
  overview at ~1000 games. The four `display_name COLLATE NOCASE` indexes
  (`idx_card_summary_name_nocase`, `idx_opening_hand_name_nocase`,
  `idx_drawn_cards_name_nocase`, `idx_game_deck_cards_name_nocase`) are the exception:
  the background pass in `game_derived.py` builds them after launch.
- `raw_game_payloads`: sanitized raw payload archive. `payload_json` is stored
  **zlib-compressed** (migration v11 converted legacy rows) — always read it through
  `payload_codec.decode_payload`, or use `python -m mtga_tracker.payload_dump <game_id>`;
  raw SQL shows blobs. Payloads are lossless while retained, but startup maintenance
  prunes this diagnostic archive after 30 days; never assume arbitrary old raw games exist.
- `rank_snapshots`: constructed and limited rank changes by season, with optional ranked match/game linkage.
- `game_annotations`: user notes per game (and `tags`, the comma-joined tags an older
  build stored, read only until `tags_moved_at` is set: see `review_tags.py`), written by
  `POST /api/game/annotation`. Analytics query endpoints remain read-only GETs.
  `POST /api/db/reset` is destructive, requires `{"confirm": "RESET"}`, backs up first,
  and answers 409 while MTG Arena is open (`paths.arena_process_running`; unknown
  counts as open on macOS/Windows, Linux has no probe) or a running tracker reports a
  game in progress. It empties `dashboard.RESET_TABLES`, clears `live_status`'s frozen
  `last_game_json`, and keeps `RESET_KEPT_TABLES` (Deck Manager library, cards,
  inventory); every schema table must be in exactly one of the two (a test checks).
  Keep the Reset page's deleted/kept lists in step when they change. A running tracker
  needs no restart: once its committed session row is gone, `_upsert_session_row`
  starts a new session (zeroed totals, no frozen game) instead of writing the old
  in-memory totals back.
  Other existing POSTs are `/api/settings/*` (settings, overlay actions, `deck-names` and
  Restore defaults), `/api/game/deck-name`, `/api/deck-renames` and
  `/api/deck-renames/remove` (opponent deck names the player sets; local origin and JSON
  only, 409 on a database without the deck-name columns or table),
  `/api/sideboard-plans` and `/api/sideboard-plans/remove` (the player's sideboard plans;
  the same guard, 409 without the tables),
  `/api/game/reasons` and `/api/review/reasons` (the Review page's reasons and flags and
  the edits to the reason list; the same guard, 409 without the tables or, for an edit,
  before migration 54),
  `/api/replay-bookmarks` and its `/live`, `/review`, `/note` and `/remove` routes
  (replay bookmarks; the same guard, 409 without the table),
  `/api/games/delete`, `/api/decks/delete` and their `/preview` routes (deleting games
  and decks, `game_delete.py`; local-origin JSON of at most 1 MB, 409 without the
  tombstone table or while a game or match is being played, 503 when busy; a delete
  takes a `pre-delete` backup first and clears the response cache, a preview reads only),
  `/api/deckfinder/*` (fetch/variants/hydrate/surprise and job cancellation),
  `/api/deck-downloader/launch` (terminal launcher), `/api/collection/export`
  (local-origin JSON, explicit collection export), and `/api/update/*` (update check, download, install,
  skip, acknowledge; `install` restarts the app and carries the Deck Manager-style Origin
  and Content-Type guard). Do not describe the entire dashboard as read-only.
- `game_derived`: one row per finished game, keyed by the player's `participant_id`:
  `draw_quality_json` (NULL when the land rate is borrowed or estimated), `deck_colors`
  (NULL when no decklist was submitted), `opp_revealed` / `opp_commander` colour letters,
  `rules_version`, and the summary columns (`opening_cards`, `opening_lands`,
  `land_draw_turns` as "2,3,7" with "?" for an unknown turn; `cards_seen`, `lands_seen`,
  `land_seen_pct`, `total_draws`, `land_draws`, `land_flags` copied from the dict, NULL
  when it is). The schema baseline adds them to a table that lacks them. Derived data
  only: safe to empty, never read without the live-compute fallback. See `game_derived.py` above.
- `maintenance_state`: watermarks for startup repair passes that would otherwise re-check all
  history at every launch (`turn_time_recovery` by `games.rowid`, `event_reassignment` by
  `game_events.id`, `interrupted_<table>` by the id of each stream in
  `interrupted_games.STREAMS`, excluding bookmarks whose ids can be reused).
  `deck_names_rematch` holds the `built` date of the deck-names file the
  last completed re-match used; `deck_names_colour_words` and `deck_names_type_aliases`
  the highest opponent `participants.rowid` the colour-word and type-alias passes covered;
  `own_deck_names` the highest player `participants.rowid` whose deck id followed its
  newest name, and `own_deck_names_renamed` a counter of those renames.
  Store each watermark as `"<pass version>:<watermark>"`.
  A pass resumes from its watermark while its version constant is unchanged (the
  `*_PASS_VERSION` constants in `tracker_analytics.py`; `REMATCH_STATE_VERSION` in
  `deck_names_games.py`; `STATE_VERSION` in `deck_names_colour_words.py` and
  `own_deck_names.py`; the type-alias
  pass's version is a checksum of `deck_names.TYPE_ALIASES`); bump that constant
  when a fix must look at every row once more (a numbered migration also works). Backup merges
  clear the table (`merge_snapshot_into`), a reset empties it (`RESET_TABLES`), restore carries it
  with the data, and `db_audit --repair` ignores it. New whole-history startup passes should use
  `maintenance_watermark`/`set_maintenance_watermark` from the start.
- `schema_migrations`: numbered one-time migrations applied by `AnalyticsStore.apply_pending_migrations`
  (baseline is version 1; add new migrations there rather than ad-hoc ALTERs when possible).
  Each pending migration runs in its own transaction together with its
  `schema_migrations` row, so a failure rolls back exactly that migration and the next
  launch retries it; never use `executescript` inside a migration (it commits first). A
  database whose highest applied version exceeds what the build knows is opened anyway
  (migrations are additive) and reported as `db_newer_than_app` by `/api/update`.
  There is no downgrade path; the `pre-update` backup is the recovery path.

When adding stats, persist both player and opponent perspectives when the log can support it.

Shared draw-quality math (hypergeometrics, land runs, per-game metrics) lives in `draw_quality.py`
and is decklist-aware; the dashboard and CLI must both use it rather than reimplementing rates.

Use `format_normalizer.py` for queue labels and best-of inference. Do not duplicate string-matching format logic in tracker mixins or reports.

Run `mtga_tracker.db_audit` after suspected tracker inconsistencies. Safe repairs currently include format/queue mismatches, turn-count aggregate mismatches, reconstruction of completed games missing their core row, timestamp-based game-event reassignment, month/day-swapped log dates, interrupted-game cleanup and deletion of empty unknown-result game artifacts. Unresolved deck names and `Card #...` labels are reported for manual follow-up.

The analytics writer uses WAL mode, a busy timeout, and bounded retries so dashboard reads or
development-time reloads do not drop end-game writes. Missing exact turn timings are recovered
from persisted `Previous Turn` console headers at startup and by `db_audit --repair`.

## Testing Expectations

Add or update regression tests for every parser/state-machine bug. Prefer focused tests that build minimal game-state payloads rather than replaying huge logs.

For dashboard UI changes, run both the Python tests and the frontend test/build commands. Keep the frontend app isolated under `ui/`; do not move tracker runtime behavior into the frontend.

Render changed controls in a browser at desktop and narrow widths in both themes.
Open the affected editors and dialogs, including states reached only after a click.
Check adjacent control heights, text and arrow insets, hover and keyboard focus,
wrapping and clipping with realistic labels before calling the UI complete.

For overlay changes, run `python3 scripts/heavy.py -- sh -c 'cd overlay && npm test && npm run build'`
and `python3 scripts/heavy.py -- cargo test -j 2 --manifest-path overlay/src-tauri/Cargo.toml -- --test-threads=2`
on macOS (use the underlying commands on Windows). From the overlay directory,
`python3 ../scripts/heavy.py -- node scripts/screenshots.mjs` renders the rail/panel/flyout states
against fixture payloads for a visual check (`overlay/shots/`, gitignored). The macOS and
Windows-specific Rust (`arena.rs`, the `cfg(target_os)` blocks) only compiles on those
platforms — CI builds both.

High-risk areas needing tests:

- Winner/loss/concession detection.
- Opening hand and mulligan capture, especially stale seat correction.
- Draw/discard/mill/exile/life/damage stats for both sides.
- Stack ordering, countered/fizzled spells, and ability costs.
- Per-turn timing and final player/opponent time totals.
- State-based actions and zone transfers.
- Copy-state/transform handling.
- SQLite persistence for new summary fields.

## Coding Guidance

- Keep changes localized; `tracker.py` should remain a thin composition class. Put behavior in the focused `tracker_*` mixin that owns that responsibility.
- Avoid recreating a new monolith. If a tracker module grows well past ~800 lines, split it by responsibility before adding more behavior.
- Prefer robust inference from MTGA data over string matching console output.
- Preserve existing user-facing formatting unless the user requested a change.
- When adding a new event type, update summary stats and DB persistence if it affects analytics.
- If a log annotation is unknown, write a diagnostic to `data/mtga_tracker_unhandled_annotations.log` and avoid noisy UI output.
- Do not introduce network dependencies for normal card resolution when the local MTGA card DB can provide the data.
- Python is formatted with black at line length 100 (`[tool.black]` in `pyproject.toml`) and
  targets Python 3.9+; avoid syntax newer than that. TypeScript must pass `tsc -b` and eslint.
- Record user-visible changes in `CHANGELOG.md` under the release being prepared — the
  changelog is part of the release, not an afterthought. Never bump a version in code: the
  `v*` tag is the version, and only the user cuts one.
- Never commit generated or local-only files: `ui/dist/`, `data/*.sqlite3*`, `config.py`,
  `settings.json`, and `.claude/` are all gitignored on purpose.
