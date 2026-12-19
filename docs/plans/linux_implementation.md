# Linux implementation and build plan

**Reviewed 2026-12-19 against the working tree. Linux support has not shipped.**
No Linux package, Proton gameplay session or desktop combination has been
validated here. Checkboxes below mean evidence is still needed. Existing commands
are separated from proposed interfaces. This plan does not change the release workflow.

**First deliverable** — a native x86-64 glibc Linux tracker and PyQt6 controller,
with the existing browser dashboard, distributed as a portable tarball. Arena
continues to run through Steam/Proton or Wine. Ship that build to testers as soon
as it passes the L4 tracking and desktop checks. **Keep Tauri and prototype the
overlay alongside discovery and log work.** Package it once its own input and
focus tests pass. The tracker-only build stays independent of Rust and WebKitGTK.

- [Scope and test machines](#scope-and-test-machines)
- [What exists today](#what-exists-today)
- [Implementation order](#implementation-order)
- [Build from a clean checkout](#build-from-a-clean-checkout)
- [Discovery and log integrity](#discovery-and-log-integrity)
- [Desktop and settings](#desktop-and-settings)
- [Package the tracker](#package-the-tracker)
- [Optional overlay](#optional-overlay)
  - [X11, XWayland and native Wayland](#x11-xwayland-and-native-wayland)
  - [Early overlay prototype](#early-overlay-prototype)
  - [Native Wayland experiments](#native-wayland-experiments)
- [Installer and AppImage](#installer-and-appimage)
- [Validation and release](#validation-and-release)

## Scope and test machines

These are targets. Each support claim needs a passing result for the actual
artifact. Keep gameplay capture log-only. No Arena modifications, attaching to
process memory, credentials, Wine installation or prefix creation.

| Capability | First target | What qualifies |
| --- | --- | --- |
| Tracking, analytics, dashboard, Live Scoreboard, Stream Kit | Alpha | Complete games from the selected log, correct cards, one SQLite database, loopback only |
| Replay, bookmarks, Review and desktop post-game prompt | Alpha | Recorded and reconstructed games, notes, draft recovery, correct monitor fallback. Test WebGL and video export separately by browser and codec |
| Deck Finder, Deck Manager | Alpha | Browse, clipboard, text import, local library, log capture and backup. No live roster, favorite edits, direct add, remove or restore to Arena |
| AI Coach and Deck AI | Alpha | Existing switches, pricing, spend guard and privacy rules. Offline provider fixtures only in CI |
| Collection and crafting | Deferred for fresh scans | Keep inventory from logs. No memory scans, exports or assumed ownership. An existing valid snapshot may be shown with its date |
| Updates | Manual | Check for releases and link out when enabled. No Linux background download, installer handoff or self-update |
| XDG login startup | Beta | Opt in after a stable installed launcher exists |
| In-game overlay | Early prototype, optional beta | Composited X11 first. Qualify XWayland per compositor. Native Wayland is a separate experiment |
| AppImage | Stable candidate | Same tested tracker tree as the tarball, with any host requirements stated |

Outside the initial release are ARM and musl binaries, a Flatpak **tracker**,
Steam Deck Gaming Mode, native Wayland shortcuts and a native Arena deck bridge.
A host tracker reading a Flatpak game's files is a separate discovery case.

| Environment | Required evidence |
| --- | --- |
| Ubuntu 22.04 x86-64 | Candidate build floor. Clean runtime smoke before claiming compatibility |
| Ubuntu 24.04 LTS | Primary Steam/Proton play test, GNOME without tray extension, and an actual composited X11 session for the overlay |
| Ubuntu 26.04 LTS | Primary GNOME Wayland play test, including a controller with no usable X display. Separately test Arena through XWayland |
| KDE Plasma | Tray, controller, scaling and shortcuts on a recorded distro/session. Include a Lutris/Wine game on at least one primary desktop |
| Debian 12 and 13 | Secondary clean-package checks. Keep untested versions unlisted in user docs |
| Fedora KDE, Steam Deck Desktop Mode, other launchers | Additional tester targets. Record separately before claiming support |
| Headless | Unified launcher with `--no-gui --no-browser`, explicit inputs, no Qt window or overlay |

Ubuntu 22.04 has standard maintenance through May 2027. Revisit that floor
before release. Ubuntu 26.04's GNOME desktop uses Wayland with XWayland for
X clients, so use another session for the native X11 test.
[Ubuntu lifecycle](https://ubuntu.com/about/release-cycle) ·
[26.04 desktop changes](https://documentation.ubuntu.com/release-notes/26.04/summary-for-lts-users/)

## What exists today

| Area | Verified behavior and consequence |
| --- | --- |
| Discovery | [log_parser.py](../../src/mtga_tracker/log_parser.py) rejects automatic discovery outside Windows/macOS. `--log-path` and `MTGA_DATA_DIR` bypass it for experiments. `MTGA_LOG_PATH` and `MTGA_WINE_PREFIX` are proposed |
| Card data | [paths.py](../../src/mtga_tracker/paths.py) reads up to 65,536 characters from the current log and tries `Player-prev.log`. It recognizes subsystem, localization and Mono paths. Steam/OS guesses have no Linux branch. [card_database.py](../../src/mtga_tracker/card_database.py) sorts files across all folders by mtime |
| Polling | `reset_position()` seeks to EOF. `_read_new_entries()` skips equal sizes before open, resets on shrink and flushes the line buffer at each EOF. Equal/larger rewrites can lose events |
| Desktop | [menu_app.py](../../src/mtga_tracker/menu_app.py) assumes a tray, uses a monochrome Linux icon and hides the Qt debug log. The dashboard starts before the tracker worker. A failed worker can leave old path information in `live_status` |
| Capabilities | [settings_api.py](../../src/mtga_tracker/settings_api.py) reports `other`. Settings hides export. [collection_api.py](../../src/mtga_tracker/collection_api.py) rejects unsupported scans but can enqueue exports. [native_deck_bridge.py](../../src/mtga_tracker/native_deck_bridge.py) rejects Linux. Frida is platform-gated in [pyproject.toml](../../pyproject.toml) and the spec |
| Desktop helpers | [startup.py](../../src/mtga_tracker/startup.py) registers only Windows/macOS. [deck_downloader_launcher.py](../../src/mtga_tracker/deck_downloader_launcher.py) uses one `-e` command string for several Linux terminal emulators |
| Overlay | [build_overlay.sh](../../scripts/build_overlay.sh) stages `overlay/build-out/tapps-overlay`. [overlay_launcher.py](../../src/mtga_tracker/overlay_launcher.py) knows the name. [arena.rs](../../overlay/src-tauri/src/arena.rs) returns a default status on Linux, so normal gameplay windows stay hidden. [The spec](../../packaging/mtga_tracker.spec) includes only the Windows overlay. macOS copies its helper separately |
| Automation | [python-tests.yml](../../.github/workflows/python-tests.yml) already runs on Ubuntu for PRs, manual runs and [release.yml](../../.github/workflows/release.yml). It installs `.[dev]`, excludes the Qt suite and deselects one discovery test. Release builds are macOS and Windows only |
| Updates | [update_install.py](../../src/mtga_tracker/update_install.py) recognizes frozen Linux with installation disabled. [updater_manifest.py](../../src/mtga_tracker/updater_manifest.py) accepts `linux`, `x64` and `appimage`, has no tarball kind and rejects unknown kinds. [The generator](../../scripts/make_update_manifest.py) recognizes only four current asset patterns and computes checksums from those entries |

No analytics migration is planned. Keep the existing application identifiers,
single-instance guard, tag-derived version and one selected `--db`. Preserve
hidden-information rules, game exclusions and existing Windows/macOS behavior.

## Implementation order

Each row is a proposed reviewable change. Complete the exit check before taking
the dependent step. The numbers are identifiers, not estimates.

| Done | Step | Depends on | Deliverable and exit check |
| --- | --- | --- | --- |
| [ ] | L0 · Baseline | — | Capture the [toolchain](#build-from-a-clean-checkout), build the current onedir and run offline diagnostics in an isolated Linux job |
| [ ] | L0a · [Overlay prototype](#early-overlay-prototype) | L0 toolchain | Run alongside L1 and L2. Build Tauri, preview without Arena, measure input on X11 and record which XWayland and native Wayland paths merit further work |
| [ ] | L1 · Discovery | L0 | One installation resolver plus cross-platform fixtures. Two conflicting prefixes select the expected log and card DB in every reader |
| [ ] | L2 · Log integrity | L0 | Replace, truncate, rewrite and partial-write tests. Replay a complete synthetic match exactly once with L1 |
| [ ] | L3 · Setup and controls | L1 | Settings, diagnostics, capability guards and tray-free controller. Recover from no log without restarting the app |
| [ ] | L4 · Alpha tarball | L1–L3 | Package without Rust or WebKitGTK. Pass frozen smoke and primary desktop tracking tests. Distribute a test artifact |
| [ ] | L5 · Overlay integration | L0a, L3 | Integrate proven backends and capability reporting. Pass the native fixture and real Arena tests for each advertised desktop. Can proceed alongside L4 |
| [ ] | L6 · Installed beta | L4 | User installer, rollback and XDG autostart. Include L5 only after its own checks pass |
| [ ] | L7 · AppImage | L6 | AppDir from the verified tree. Compare mounted and extracted runs on clean hosts |
| [ ] | L8 · Release | L4 plus each advertised feature | Rehearse on a branch, verify checksums and updater compatibility, document evidence and hand the draft to the maintainer |

## Build from a clean checkout

### Toolchain and system packages

Use a disposable x86-64 Linux VM or hosted runner with a fresh user and full
git history. Never run the unified smoke test beside a developer's tracker.
Use `ubuntu-22.04` for the first binary build and test those **same bytes** on
24.04 and 26.04. If that runner disappears, use a pinned 22.04 build image
on a supported host or explicitly raise the floor after retesting.
[GitHub runner labels](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

- Start with CPython 3.12 via `actions/setup-python` or a managed local interpreter
  with venv support. Do not assume the distribution's default Python is 3.12.
- Use Node 24 LTS and its npm for both lockfiles. The existing release job selects
  Node 20, now EOL. The Node 18 check in `scripts/node_env.sh` is too low for
  the locked Vite, ESLint and jsdom. Verify both projects before changing any
  shared CI default. [Node release status](https://nodejs.org/en/about/previous-releases)
- Use the repo's PyQt6 and PyInstaller extras. Start the overlay with stable
  Rust and the committed Cargo lock. After the first green run, record and pin
  the working Python packages including PyQt6-Qt6, build backend, PyInstaller and
  hooks in a proposed `packaging/linux/constraints.txt`. Record exact interpreter,
  Node/npm, Rust/Cargo, image, apt packages, commits and input hashes with each
  artifact. Retest dependency upgrades. Never claim a floor from wheel tags alone.
- Ubuntu 22.04 and Debian 12 are candidate bases for Tauri v2. Enable Ubuntu's
  Universe and updates repositories on the builder if needed for
  [WebKitGTK 4.1](https://packages.ubuntu.com/jammy-updates/libwebkit2gtk-4.1-dev).
  [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) ·
  [Build baseline](https://v2.tauri.app/distribute/appimage/) ·
  [Qt XCB dependencies](https://doc.qt.io/qt-6/linux-requirements.html)

**Builder setup, proposed for Ubuntu 22.04.** These are starting packages
to validate on the builder. End users should never need the compiler toolchain.
Run apt as the builder administrator. Keep the tracker itself unprivileged.

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  ca-certificates git curl file binutils build-essential pkg-config patchelf \
  tar gzip desktop-file-utils xdg-utils fonts-dejavu-core dbus-x11 xvfb xauth \
  libgl1 libegl1 libxkbcommon-x11-0 libxcb-cursor0 libxcb-icccm4 \
  libxcb-image0 libxcb-keysyms1 libxcb-render-util0 libxcb-xinerama0 \
  libwayland-client0 libwayland-cursor0 libwayland-egl1
```

**Overlay builder only.** Also provision Rust through the CI toolchain action
or rustup. Verify that the locked Tauri CLI is installed by npm in `overlay/`.

```bash
sudo apt-get install -y --no-install-recommends \
  libwebkit2gtk-4.1-dev libgtk-3-dev libssl-dev libxdo-dev \
  libayatana-appindicator3-dev librsvg2-dev openbox picom x11-utils xdotool
pkg-config --modversion webkit2gtk-4.1 gtk+-3.0
rustc -Vv
cargo --version
```

### Existing commands for the first build experiment

Run from the repository root in **Bash** in that clean checkout. Install the
managed tools above first. In CI set `PYTHON=python` after setup-python.
Use an empty output tree. The spec reads `Path.cwd()` and requires `ui/dist`.
These commands exercise the current sources. They do not yet produce a
supported Linux distribution.

```bash
set -euo pipefail
test "$(uname -s)" = Linux
test "$(uname -m)" = x86_64
git describe --tags --always --dirty
getconf GNU_LIBC_VERSION
"${PYTHON:-python3.12}" -m venv venv
export PATH="$PWD/venv/bin:$PATH"
python --version
node --version
npm --version
python -m pip install -e '.[dev,gui,build]'
python -m pip check
python -m pytest tests -q --ignore=tests/test_menu_app.py \
  --deselect tests/test_log_parser.py::test_find_log_path_error_handling
QT_QPA_PLATFORM=offscreen python -m pytest tests/test_menu_app.py -q
(cd ui && npm ci && npx vitest run && npx tsc -b && npm run lint && npm run build)
test -s ui/dist/index.html
test -s ui/dist/stream.html
python -m PyInstaller --clean --noconfirm \
  --workpath build/linux/work --distpath build/linux/onedir packaging/mtga_tracker.spec
app="$PWD/build/linux/onedir/MTGA Tracker/MTGA Tracker"
test -x "$app"
"$app" --help
"$app" --deck-finder --diagnose
```

Record failures at the step where they occur. Keep Linux GUI fixes separate
from changes to shared tests. After L1 replace the host-dependent discovery
test with deterministic fixtures and remove its deselection in CI and docs.
Keep the separate Qt run. On release builds use a fresh venv with only
`.[gui,build]` and the tested constraints to avoid bundling development packages.
Use the same locked inputs in the test venv. Before installation on tag runs,
apply the version step in [release integration](#release-integration).

### Try the archive before writing the build script

Continue in the same Bash session on Linux. This local experiment checks
whether the current PyInstaller folder survives renaming, archiving and
extraction. It lacks the launcher, notices and validation required for L4.
Use an executable filesystem that supports symbolic links for the scratch area.

```bash
stage="$(mktemp -d)"
version="$(python -c 'from importlib.metadata import version; print(version("mtga-tracker"))')"
epoch="$(git log -1 --format=%ct)"
stem="MTGA-Tracker-${version}-linux-x86_64-experiment"
cp -a "${app%/*}" "$stage/$stem"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$epoch" \
  -C "$stage" -cf - "$stem" | gzip -n > "$stage/$stem.tar.gz"
mkdir "$stage/unpacked"
tar -xzf "$stage/$stem.tar.gz" -C "$stage/unpacked"
app="$stage/unpacked/$stem/MTGA Tracker"
test -x "$app"
(cd "$stage/unpacked" && "$app" --deck-finder --diagnose)
```

### First isolated smoke test

The following uses the existing CLI. Continue in the same shell on the
disposable machine. An empty log proves startup only. `--port 0` selects a free
port. From a second shell use the **printed** URL. Check `/api/version`,
`/api/live`, `/`, a referenced hashed asset and `/stream.html`. Stop only this
test process with Ctrl+C. Expect no automatic browser or overlay.

```bash
sandbox="$(mktemp -d)"
mkdir -p "$sandbox/home" "$sandbox/config" "$sandbox/data" "$sandbox/cache"
touch "$sandbox/Player.log"
(
  export HOME="$sandbox/home" XDG_CONFIG_HOME="$sandbox/config"
  export XDG_DATA_HOME="$sandbox/data" XDG_CACHE_HOME="$sandbox/cache"
  export MTGA_TRACKER_DISABLE_UPDATES=1
  unset MTGA_TRACKER_UI_DIR
  unset MTGA_TRACKER_DATA_DIR MTGA_DECK_DOWNLOADER_CONFIG MTGA_DATA_DIR
  unset MTGA_TRACKER_OVERLAY_BIN MTGA_LOG_PATH MTGA_WINE_PREFIX WINEPREFIX
  cd "$sandbox"
  "$app" --no-gui --no-browser --port 0 --db "$sandbox/history.sqlite3" \
    --log-path "$sandbox/Player.log"
)
```

For source runs use `venv/bin/python -m mtga_tracker.app` from the clean
checkout. A temporary `--db` alone cannot isolate settings. Source settings
live in the checkout and [dashboard.py](../../src/mtga_tracker/dashboard.py)
defaults to `DATA_DIR.parent/ui/dist` for source assets. If redirecting the
source data directory, set `export MTGA_TRACKER_UI_DIR="$PWD/ui/dist"` at the
repo root before changing directories. Unset it for frozen tests so they
exercise `_MEIPASS/ui/dist`. A separate user also isolates the per-user instance
lock and desktop session. Never bypass the guard to run a second tracker.

## Discovery and log integrity

### L1 · One Arena installation per tracking run

Coordinate with the [shared override plan](MTGA_INSTALL_DISCOVERY.md) and
[current discovery guide](../MTGA_INSTALL_DISCOVERY.md). Keep OS path logic
in [paths.py](../../src/mtga_tracker/paths.py). Proposed `ArenaInstallation`
is an immutable result with log, prefix if known, install roots, eligible raw
folders, current DB file if available, provenance for each choice, warnings
and a stable identity. Separate choosing an installation from refreshing its
downloaded DB. Keep `MTGALogParser._find_log_path()` as a compatibility wrapper.

1. Choose log by `--log-path`, proposed `MTGA_LOG_PATH`, saved log, then
   automatic discovery. Require a readable regular file. A missing explicit
   selection produces an actionable error, never a switch to another install.
2. For Linux discovery constrain prefixes by proposed `MTGA_WINE_PREFIX`,
   then `WINEPREFIX`, then a saved prefix, else enumerate. An explicit log
   still wins. If a prefix contradicts it, show the conflict and withhold
   inferred card data until resolved. Allow an external log plus an explicit
   card folder without a known prefix.
3. Use `MTGA_DATA_DIR` from the environment, then the existing `config.py`
   value when present, then a saved override, then inferred locations. Preserve
   the exclusive override behavior, including invalid-input diagnostics.
   Settings accepts a raw folder, raw DB file, installation root or macOS app
   and normalizes to the validated raw folder. Existing direct raw-folder
   callers keep their priority. Keep the analytics `--db` separate.
4. Auto-select the newest readable `Player.log` by mtime, with a stable
   tie-break by launcher priority and canonical path. Show alternatives.
   Pin the selection until tracking stops. Never chase mtimes across prefixes.
   An empty new log can be watched. `Player-prev.log` is header evidence only.
5. Prefer a validated current Unity header, then a consistent previous header,
   then the selected install's manifest and verified layout. Resolve alternate
   raw DBs **within that installation**. Sort matching files by newest mtime
   with a deterministic path tie-break. If still ambiguous, allow tracking
   with unresolved cards and explain how to choose. Preserve
   `CardDatabase.allow_db_recheck()` for first downloads and set changes.
6. Pass a shared selection to the unified launcher, console and dashboard
   readers. Keep SQLite connections local to their threads. Audit every
   `CardDatabase()` call, including [Deck Manager](../../src/mtga_tracker/deck_manager_api.py),
   [colors](../../src/mtga_tracker/deck_colors.py), [art](../../src/mtga_tracker/card_art.py),
   [replay](../../src/mtga_tracker/replay_builder.py), [AI prompts](../../src/mtga_tracker/ai_prompts.py),
   crafting, log capture, analytics and audit. In dashboard-only mode use the
   selected DB's last validated location when consistent with overrides, or
   resolve once without a tracker. No live process required.
7. Key cached metadata by selection and file generation. Invalidate dependent
   indexes, cached misses and `tracker_analytics._live_card_db_path_cache` on
   change. Refresh Settings without querying Wine or scanning the disk on every
   request. A delayed DB must become visible without changing the chosen log.

#### Candidate roots

Use a bounded list, no recursive home or mounted-drive search. Deduplicate
resolved aliases and inode identities, ignore broken automatic candidates and
record permission failures. Cap shortcut enumeration and metadata file reads,
report truncation, and allow a manual override beyond the cap.

| Source | Candidates to validate |
| --- | --- |
| Steam | `~/.steam/steam`, `~/.steam/root`, `~/.local/share/Steam`, Flatpak `~/.var/app/com.valvesoftware.Steam/{data,.local/share}/Steam`. Parse both `steamapps/libraryfolders.vdf` and `config/libraryfolders.vdf` with the existing VDF helper |
| Proton | Each library's `steamapps/compatdata/2141910/pfx` first. Pair `steamapps/appmanifest_2141910.acf`'s validated relative `installdir` with that library's `steamapps/common`. Consider bounded `compatdata/*/pfx` for non-Steam shortcuts. Require evidence before pairing across libraries |
| Wine and Lutris | Explicit prefix, `~/.wine`, immediate children of `~/Games` and verified configured roots. Check standalone installs under Program Files and Program Files (x86). Do not guess from a Lutris application-data directory |
| Bottles | `~/.local/share/bottles/bottles/*` and `~/.var/app/com.usebottles.bottles/data/bottles/bottles/*` |
| Heroic | Treat `~/Games/Heroic/Prefixes/*` and `Prefixes/default/*` as hints. Check the candidate and its `pfx` child, then explicit configured pairs |

Arena's [Steam ID](https://store.steampowered.com/app/2141910/Magic_The_Gathering_Arena/)
and [Valve's per-game prefix layout](https://github.com/ValveSoftware/Proton/wiki/Proton-FAQ)
are documented. [Wine mappings](https://manpages.debian.org/bookworm/wine/wine.1.en.html),
[Bottles locations](https://docs.usebottles.com/flatpak/migrate-bottles-to-flatpak)
and [Flatpak isolation](https://docs.flatpak.org/en/latest/sandbox-permissions.html)
inform the search. Launcher defaults are hints until confirmed on a host.

- Require `drive_c`. Try every actual username under
  `drive_c/users/*/AppData/LocalLow/Wizards Of The Coast/MTGA/Player.log`.
  Never assume `steamuser`. Check casing at each component, exact first,
  otherwise a unique case-insensitive match. Preserve Unicode and spaces.
- Translate all three header patterns before native path traversal. Normalize
  mixed separators while preserving Windows path semantics. Map absolute drive
  paths through `<prefix>/dosdevices/<letter>:`. Fall back to `drive_c` for
  an absent C mapping only. Never assume Z maps to `/`. Reject broken mappings,
  symlink cycles, drive-relative paths, unresolved UNC/device paths and
  ambiguous components. Ignore unsafe manifest traversal outside the library.
- Accept only verified host paths for sandboxed launchers. No `winepath` calls
  or prefix initialization. Confirm `MTGA_Data/Downloads/Raw` and readable
  `Raw_CardDatabase_*.mtga` files. Use escaped SQLite file URIs and `mode=ro`.
  Test paths with `#`, `%` and spaces. Never create files in Arena directories.

**Exit tests** — extend `tests/test_paths.py` and `tests/test_card_database.py`
with temporary prefixes, secondary libraries, duplicate aliases, bad VDF,
custom usernames, unregistered libraries, partial installs and all overrides.
Give two synthetic DBs different names for the same ID and the unrelated DB
a newer timestamp. Check tracker, deck, replay and AI metadata with no network.
Repeat with a late DB, a newer set and a stopped tracker switching prefixes.
Keep macOS and Windows fixtures passing.

### L2 · Log rotation and partial writes

A temporary test with two valid `Matchmaking:` lines reproduced both same-size
and larger replacements skipping the first new entry. The same failure occurs
when a writer truncates and regrows the file in place between polls.

| Change | Required behavior |
| --- | --- |
| Startup | In `reset_position()` capture the byte offset, file identity and continuity sample from the same handle at EOF. Never import old completed games on launch |
| Idle or append | Compare the complete stat signature including device, inode, size and high-resolution change times before the idle return. Recheck with `fstat` on the opened file. Read only new bytes on a normal append |
| New identity or shrink | Discard pending bytes and the buffered entry. Read the new generation from zero even when size is equal or larger. Tolerate a temporary missing path and rate-limit messages |
| Same identity, equal or greater size, changed metadata | Compare a bounded sample ending at the prior offset, e.g. 256 bytes, with the prior sample before continuing. On mismatch treat it as a rewrite. A timestamp change alone never resets the reader |
| Partial data | Retain incomplete UTF-8, CRLF and recognized multiline JSON across polls. Deliver complete terminal entries without waiting for another header. Bound malformed input and discard unfinished fragments on replacement |
| Retry or exact copy | Preserve the cursor on a discovery retry. Test a replacement containing a previously completed game. Guard duplicate persistence by stable Arena match identity and game number wherever known, including Bo3 |

Use actual byte offsets if comparing samples, since a text stream's `tell()`
can be a decoder cookie. Coordinate [log_entry.py](../../src/mtga_tracker/log_entry.py),
[log_parser.py](../../src/mtga_tracker/log_parser.py) and
[tracker_runtime.py](../../src/mtga_tracker/tracker_runtime.py). Preserve
the cheap idle check and current active/idle cadence. A bounded sample cannot
detect every rewrite with an identical sampled region. Document that limit
and avoid guessing a match identity. Do not concatenate fragments across files.

**Exit tests** — cover the table, missing-file recovery, metadata-only touches,
rotation before the first poll, split messages within one generation and a
rename during a read. Verify exactly one persisted result per known game,
correct seats and no fabricated events. Run parser and tracker regressions
on all supported systems. Use the [end-to-end fixture](#end-to-end-fixture).

## Desktop and settings

### L3 · Recoverable setup

- Add a proposed `arena` section for deliberate overrides only. Define
  `POST /api/settings/arena` with optional `log_path`, `wine_prefix` and
  `card_folder`. Omitted keys stay unchanged, null clears one. Use the existing
  local-origin JSON guard, bounded validation and an atomic settings merge.
  Bad input returns 400 with a field-specific remedy and leaves settings intact.
  Reject special files and directory traversal in launcher metadata. A native
  picker and the text form use one validator. No arbitrary file contents in responses.
- Extend `GET /api/settings` with redacted effective paths, source, alternatives,
  validation state and pending changes. Keep live and saved choices distinct.
  Say “Applies next time tracking starts.” Save never restarts a tracker.
  A failed start must override stale `live_status` facts. With no log, keep
  Settings and the controller available with Retry. Headless failure returns
  a nonzero status with an actionable message.
- Reuse `_detailed_logs_enabled()` and the actual ENABLED/DISABLED markers.
  Distinguish unknown, missing, unreadable, idle, disabled and waiting for
  card downloads. In Settings explain how to turn on Detailed Logs in Arena.
- Report `linux` in `_platform_info()`. Update both `PlatformSettings.system`
  and `scan_platform` in [api.ts](../../ui/src/api.ts). Keep capabilities
  independent of platform labels. Reject unsupported collection scan **and**
  export with 409 before starting any job. Keep native deck actions unavailable
  in the UI and API. Verify manual import and local deck history still work.
- [paths.arena_process_running](../../src/mtga_tracker/paths.py) currently
  returns unknown on Linux. The dashboard's reset guard currently relies on
  live gameplay there. Before enabling reset in a supported build, add a
  bounded same-user process check independent of X11, block on running or
  uncertain status and retain the live-game guard. If that cannot be verified,
  disable reset with a reason. Never infer safety from an unavailable overlay.
- Add proposed tracker `--diagnose` and `--diagnose --json` before starting
  services. Report version, architecture, session, selected paths and reasons,
  DB readability, controller and overlay capabilities. Redact home paths,
  omit names, raw logs, keys and environment dumps. No tracker, migrations,
  network, attachment or writes to Arena. Distinguish tracking blockers from
  optional warnings in the exit code. Keep `--deck-finder --diagnose` separate.

### Controller and children

Use [PyQt6 tray availability](https://doc.qt.io/qt-6/qsystemtrayicon.html)
and a colored icon. With no usable tray show a persistent window built from
the same QActions. Include status and errors, Live Scoreboard, Resume game
review, Replays, Watch last replay, Dashboard, Deck Finder, Deck Manager,
Open Data Folder, overlay controls, Start/Stop Tracking, Settings and Quit.
Never rely entirely on tray messages. If the tray vanishes, restore access.
If it appears, avoid duplicate controllers. Closing the sole controller
must offer an orderly quit. Update both duplicate-instance messages to
describe Linux. Test `--login-start` and the legacy Qt lock.

Keep the [post-game dialog](../../src/mtga_tracker/post_game_dialog.py)
reachable on X11 and Wayland. [arena_window.py](../../src/mtga_tracker/arena_window.py)
falls back to the pointer's display. Test compositor placement, focus,
unfinished drafts, resume, Save/Skip, Bo3 and a new game arriving. Never
interrupt play to test this. No prompt in headless mode.

Audit child processes in the frozen app. Restore `LD_LIBRARY_PATH_ORIG`
or unset `LD_LIBRARY_PATH` for host tools, filter bundle-only Qt/plugin paths
and retain the user's session, display, D-Bus and desktop portal environment.
Pass a per-child environment without changing it globally on worker threads.
Verify browser/folder launch failures including false returns. Offer a
copyable URL. Use per-terminal argument vectors with space and punctuation
tests for GNOME Terminal, Konsole, xterm and x-terminal-emulator. Keep
dashboard Deck Finder usable without any terminal. For independent frozen
relaunches test `PYINSTALLER_RESET_ENVIRONMENT=1`.
[PyInstaller subprocess guidance](https://pyinstaller.org/en/stable/common-issues-and-pitfalls.html)

**Exit tests** — offscreen Qt action and form tests, real GNOME without an
extension and KDE with a tray, missing log → save override → Retry, invalid
settings, disabled collection requests, menu reachability and orderly quit.
Run the full Python and UI checks after shared edits. Add the new behavior
to AGENTS.md and user-visible changes to CHANGELOG.md when implemented.

## Package the tracker

### L4 · Tarball build contract

**To implement.** Add `scripts/build_linux_app.sh` and
`scripts/smoke_linux.py`. They do not exist today. Mirror the repo venv,
`PYTHON` override and root-directory handling in
[build_macos_app.sh](../../scripts/build_macos_app.sh). Use these commands
from the root once each profile is implemented.

```bash
# L4, no overlay dependencies
bash scripts/build_linux_app.sh --tracker-only
venv/bin/python scripts/smoke_linux.py --archive dist/linux/tracker-only/*.tar.gz

# L5, after the X11 integration passes
OVERLAY_REQUIRED=1 bash scripts/build_linux_app.sh --with-overlay
venv/bin/python scripts/smoke_linux.py --archive dist/linux/with-overlay/*.tar.gz --expect-overlay
```

1. Require exactly one profile and Linux x86-64. Reject `--tracker-only` with
   `OVERLAY_REQUIRED=1`. Use fresh profile-specific work, staging and output
   directories. Reject ambiguous smoke inputs. Never package developer data
   or pick up a stale helper left by a different build.
2. Install the constrained build environment with version resolution already
   set. Read version from `importlib.metadata.version("mtga-tracker")`.
   Reject an unknown version. Run `npm ci` and `npm run build` in `ui/`.
   Confirm both HTML entries, hashed JS, CSS, icons and lazy replay/report assets.
3. For the full profile only, run the [overlay build](#overlay-build).
   Freeze the tracker once using the L0 spec command with profile-specific
   paths. Stage the Linux helper **after** COLLECT with `install -Dm755`
   at `MTGA Tracker/overlay/tapps-overlay`. The existing executable-parent
   lookup supports this layout. Keep the helper on the host GTK library path
   and out of PyInstaller's Qt dependency collection. No Windows/macOS spec
   changes are required for this approach.
4. Add a small `tapps-tracker` launcher resolving its own directory and
   forwarding arguments unchanged to `MTGA Tracker`. Preserve the internal
   executable name. Place the launcher beside the executable. Include license
   and third-party notices, an install/readme file, profile and build metadata.
   Rename the **outer folder only** to match the archive stem.
5. Verify executability, relative symlinks, no missing targets, no build-host
   paths and no unexpected writable content. Inspect every ELF including Qt
   plugins with `file`, `readelf -d` and `readelf --version-info`. Record the
   required GLIBC and GLIBCXX versions, interpreter, runpaths and unresolved
   libraries. Check dynamic loading on clean hosts using `QT_DEBUG_PLUGINS=1`
   when needed. Do not ship host graphics drivers or glibc. Document required
   runtime libraries separately from builder packages.
6. Produce exactly one top-level directory per gzip tar archive using GNU tar,
   preserving modes and symlinks. Normalize order, ownership and timestamps
   using the commit time, and use `gzip -n`. Check extracted links remain
   inside the tree. Test after extraction outside the checkout, with a
   read-only app tree, spaces in paths, an unrelated working directory and
   no Python, Node, Rust, Vite or build tree on the runtime path.
7. Test the actual archive on the primary systems. If dependencies raise the
   effective minimum, constrain and rebuild or publish the higher floor. Keep
   the previous verified artifact until its replacement passes.

Proposed names use the same version and prefix as the other builds. Publish
only the profiles tested for the release.

```text
MTGA-Tracker-<version>-linux-x86_64-tracker-only.tar.gz
MTGA-Tracker-<version>-linux-x86_64.tar.gz
MTGA-Tracker-<version>-linux-x86_64.AppImage
SHA256SUMS-linux
```

The existing manifest generator ignores these suffixes. See
[release integration](#release-integration) for separate checksums.
[PyInstaller Linux compatibility](https://pyinstaller.org/en/stable/usage.html) ·
[Symlink preservation](https://pyinstaller.org/en/stable/common-issues-and-pitfalls.html)

## Optional overlay

### X11, XWayland and native Wayland

**Keep the existing Tauri v2 shell.** Reuse the Preact interface, CSS, deck
odds, opponent history, card previews, sideboard plans, bookmark API, settings
and Python data pipeline. Isolate Linux work in window detection, placement,
input, shortcuts and launcher capability checks. A different toolkit would
still be subject to the desktop's policies.

- **X11** lets applications on a shared X server inspect windows and the
  pointer. On a composited desktop, test transparent windows and the window
  manager's support for [EWMH](https://specifications.freedesktop.org/wm/latest-single/).
  Its recommended stacking order places a focused fullscreen window above
  ordinary “above” windows. Test windowed, borderless and fullscreen separately.
- **Wayland** gives the compositor control of desktop placement, stacking and
  input delivery. Ordinary desktop windows have no portable way to inspect
  Arena's focus and absolute bounds or place themselves at arbitrary desktop
  coordinates. [Wayland protocol](https://wayland.freedesktop.org/docs/book/Protocol.html) ·
  [GTK position limits](https://docs.gtk.org/gtk3/method.Window.get_position.html) ·
  [GTK move requests](https://docs.gtk.org/gtk3/method.Window.move.html)
- **XWayland** runs an X server inside a Wayland session. Try the Tauri
  helper and Proton/Wine Arena on the **same X server**, leaving Qt and the
  browser on their normal backends. A shared server permits X11 inspection
  between those clients. The Wayland compositor still controls final stacking
  and input. A native Wayland Arena window or an isolated X server defeats
  this route. Verify the actual window in each run. Neither Steam/Proton nor
  the presence of `DISPLAY` establishes that it is visible to the helper.
  [XWayland architecture and isolation](https://wayland.freedesktop.org/docs/book/Xwayland.html)

Expected capabilities below are research findings. Every combination still
needs a test on the packaged binary.

| Tapps behavior | Composited X11 | Shared XWayland | Native Wayland |
| --- | --- | --- | --- |
| Preact, multiple frameless transparent windows and loopback API | Test GTK and WebKit rendering | Same, check scaling | Same, check graphics backend |
| Detect Arena, follow its monitor and hide on Alt+Tab | Active window, class and geometry | Verify visibility and focus changes to native apps | No general foreign-window focus and geometry API in the base protocol |
| Dock rails, snap bar and restore floating positions | Request placement, measure result | Verify root coordinates and monitor transforms | Ordinary windows lack absolute placement. Test edge anchoring separately |
| Stay above the game without stealing focus | Window manager policy | Compositor policy | Requires desktop support for an overlay layer or a user rule |
| Hover, fold and pass board clicks through | Global pointer and shaped input | Test pointer reads when focus leaves XWayland | Use local events and surface input regions |
| Toggle panels and bookmark with Arena focused | Current X11 shortcut backend | Check grabs and conflicts per compositor | Test the desktop shortcut portal |

### What the locked code actually does

Reviewed against [Cargo.lock](../../overlay/src-tauri/Cargo.lock) with Tauri
2.11.5, Tao 0.35.3, GTK 0.18.2 and tauri-plugin-global-shortcut 2.3.2.
Recheck these paths when updating dependencies.

1. [arena.rs](../../overlay/src-tauri/src/arena.rs) uses native APIs on
   macOS and Windows. The Linux fallback returns `ArenaStatus::default()`.
   Despite its comment, `running` is false and the
   [visibility loop](../../overlay/src-tauri/src/lib.rs#L1324) hides gameplay
   windows even with automatic hiding on focus loss disabled. Preview and
   the forced settings window are exceptions. A successful build alone
   therefore cannot demonstrate detection.
2. [cursor_in_window](../../overlay/src-tauri/src/lib.rs#L1610) translates
   global pointer and window coordinates into CSS pixels. Every 100 ms,
   [watch_pane](../../overlay/src-tauri/src/lib.rs#L1719) uses that result for
   hover, folding and click-through. On native Wayland the locked
   [Tao cursor implementation](https://github.com/tauri-apps/tao/blob/tao-v0.35.3/src/platform_impl/linux/util.rs#L18-L38)
   returns a successful `(0, 0)` regardless of actual pointer position.
   Detect the backend explicitly. The real pointer can also be at the origin.
3. The panel's window extends over the board for card previews and the
   sideboard. A short opponent list also has empty space below it.
   Transparent pixels can still take clicks. The current
   [Tao Linux event loop](https://github.com/tauri-apps/tao/blob/tao-v0.35.3/src/platform_impl/linux/event_loop.rs#L452-L462)
   uses a **1×1 rectangle at the origin** when ignoring input and resets
   the shape when re-enabling it. Include the top-left pixel, fast pointer
   crossings and clicks between polling ticks in tests. Verify delivery
   in the underlying application even if the Tauri call reports success.
4. The plugin uses [global-hotkey 0.8.0](https://docs.rs/global-hotkey/0.8.0/global_hotkey/),
   which lists X11 only on Linux. Test initialization on a session without
   X as well as registration. Keep shortcuts optional so an unavailable
   backend cannot prevent startup or strand the controls.

### Overlay build

The following commands exist today for a Linux build experiment on the
provisioned overlay builder. Run in a dedicated checkout. The staging script
replaces `overlay/build-out`. It invokes Tauri with `--no-bundle` on Linux.
The output is a helper binary, not a tracker AppImage.

```bash
set -euo pipefail
(cd overlay && npm ci && npm test && npm run build)
(cd overlay/src-tauri && cargo test --locked)
OVERLAY_REQUIRED=1 bash scripts/build_overlay.sh
test -x overlay/build-out/tapps-overlay
git diff --exit-code -- overlay/src-tauri/Cargo.lock overlay/package-lock.json
```

For L5 enforce Cargo's `--locked` in the actual Tauri build as well, using
the CLI's forwarded Cargo arguments. Never ship `--fast`. The screenshot
script imports Playwright but the overlay lockfile currently lacks it. Add
Playwright as a pinned dev dependency and commit the lockfile. **After that
change**, run these on a separate visual-test runner with its own display,
port 5199 free and network access for browser installation.

```bash
(cd overlay && npm ci && npm run build && \
  npx playwright install --with-deps chromium && node scripts/screenshots.mjs)
```

[Playwright CI setup](https://playwright.dev/docs/ci). Chromium fixtures check
page rendering. Use the actual staged Tauri/WebKitGTK binary for native tests.

### Early overlay prototype

**L0a starts alongside L1 and L2.** Use the [overlay build](#overlay-build)
above. No discovery code, tracker package, game account or live database is
needed for the first three checks. Save one [evidence record](#evidence-record)
per run. Record failed or unavailable features individually.

1. **Build and start.** On a disposable Linux desktop user with a composited
   X11 session, working session bus and no running tracker or overlay, start
   the staged binary. Use a test-only loopback port (8765 below, verified
   unused) and block outbound network for the offline test. A failed poll
   is expected with no server. Wait for `setup complete` and the webview's
   `shell ready` in the log. Keep this terminal open.

   ```bash
   scratch="$(mktemp -d)"
   GDK_BACKEND=x11 overlay/build-out/tapps-overlay \
     --api http://127.0.0.1:8765 --panels both --minimized rail \
     --log "$scratch/overlay.log"
   ```

2. **Render the local sample.** In a second terminal from the same checkout
   and desktop session, issue these commands one at a time. Inspect the
   panels after each change. [Startup](../../overlay/src-tauri/src/lib.rs#L1852)
   handles API, panels and minimized style, while
   [handle_request](../../overlay/src-tauri/src/lib.rs#L1237) handles preview
   through a second launch. Passing `--preview` only at cold start misses it.
   Verify one long-lived process, a logged handoff and the
   [local sample](../../overlay/src/preview.ts) in each enabled window.

   ```bash
   GDK_BACKEND=x11 overlay/build-out/tapps-overlay --preview
   GDK_BACKEND=x11 overlay/build-out/tapps-overlay --open-settings
   GDK_BACKEND=x11 overlay/build-out/tapps-overlay --minimized bar
   GDK_BACKEND=x11 overlay/build-out/tapps-overlay --minimized minimal
   GDK_BACKEND=x11 overlay/build-out/tapps-overlay --minimized rail
   ```

3. **Prove input delivery before playing.** Place a test window that counts
   mouse presses and focus changes under the preview. Click visible controls,
   the transparent gutter, below a short opponent list and through a pinned
   panel. Check the underlying counts, focus and hover state. Require one
   recipient per click. Repeat after resize and partial collapse. Send
   `GDK_BACKEND=x11 overlay/build-out/tapps-overlay --end-preview` and verify
   visibility returns to its prior state. Stop only this test helper with
   Ctrl+C in the first terminal. End-preview alone leaves the process alive.
4. **Prototype the X11 probe.** Use the L5 window properties below against
   a fake Arena window and a decoy with the same title. Exercise monitor
   changes, focus and minimize/restore. Prove the overlay disappears over
   unrelated apps and returns on the correct monitor. Automate this fixture.
5. **Try a real Proton session.** On GNOME and KDE Wayland, run only the
   helper through XWayland. Use `xprop WM_CLASS _NET_WM_PID _NET_WM_STATE`
   to select the game and helper in turn and `xprop -root _NET_ACTIVE_WINDOW`
   to check focus from that display. Confirm the selected windows by
   geometry and observed behavior. Missing PID alone is inconclusive.
   Repeat with a native Wayland app in front. Record what X can actually see.
6. **Test the negative cases.** With X unavailable or Arena invisible to X,
   the tracker and controller must stay usable. A stale panel, lost click or
   stolen focus rules out enabling that configuration. If only fullscreen
   fails, record the working window modes and how to select them.
7. **Compare the native path** using the experiments below. Record which
   backend to take to L5 for each desktop, the fallback and remaining gaps.
   Keep unverified configurations opt-in for testing. L4 can proceed even
   if none qualify.

### Native Wayland experiments

Treat these as independent prototypes. A successful edge panel proves
placement only. Recheck Arena detection, pointer delivery, stacking and
shortcuts separately. Keep the existing X11 path available for comparison.

**Input regions.** On the GTK main thread, investigate Tauri's
[`WebviewWindow::gtk_window()`](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindow.html#method.gtk_window)
and [GTK input shapes](https://docs.gtk.org/gtk3/method.Widget.input_shape_combine_region.html).
Send measured interactive rectangles from the page on layout changes.
Include the visible panel or rail, open settings, sideboard, bar, Customize
and Undo only where interactive. Leave the preview image, empty space and
fully click-through panes outside the region. Recompute on scale changes.
Use one owner for input shape updates so the current whole-window toggle
cannot overwrite the region. [Wayland surface input regions](https://wayland.freedesktop.org/docs/html/apa.html#protocol-spec-wl_surface-req-set_input_region)
let events outside the region fall through. Test pointer enter/leave over
the interactive rail for folding. An input-excluded area cannot also supply
normal hover events. Preserve a reachable way to unpin. Measure whether
this can replace the cursor poll without losing behavior.

**Placement.** Try [GTK Layer Shell](https://github.com/wmww/gtk-layer-shell)
on KDE Plasma and Sway, and test [Hyprland](https://wiki.hypr.land/configuring/core/rules/layer-rules/)
separately. GNOME Wayland lacks this protocol. Check actual support at
runtime. First prove that a Tauri-created GTK window can be initialized
before it is realized and shown, including reused opponent and bar windows.
Test the [layer shell protocol](https://wayland.app/protocols/wlr-layer-shell-unstable-v1)
with a chosen output, edge anchors, margins, overlay layer, no reserved
desktop space and no keyboard focus during play. Test keyboard access
while editing settings. Offer manual monitor selection in the experiment.
Edge anchors alone cannot locate Arena, track its focus or reproduce every
floating position. On GNOME, evaluate shared XWayland first. Document any
desktop-specific extension separately before considering it a dependency.

**Shortcuts.** Test the [GlobalShortcuts portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html)
on each desktop. Check portal availability, session creation, user approval,
assigned bindings, activation, revocation and recovery after restart.
Register through one backend at a time. One keypress must trigger one action,
including for bookmarks with multiple panels. If declined or unavailable,
leave controller actions and visible buttons usable.

### L5 · Capabilities and lifecycle

- In the launcher distinguish missing binary, missing libraries, unavailable
  X display, unavailable session bus and unsupported Arena window. Verify an
  actual X connection, with a timeout. Check that the session bus is usable
  for the locked single-instance plugin. Test missing bus and failed handoff
  explicitly. Never spawn a duplicate on a failed request. Avoid retry loops.
  Keep a temporary failure separate from the saved enabled choice.
- For the X11 path only, give the helper a clean host environment plus `GDK_BACKEND=x11`.
  Apply it in start, handoff and `send()`. Keep Qt free to run on Wayland.
  When X is absent or Arena has only a native Wayland window, omit the game
  overlay and explain the limitation. A usable XWayland display alone does
  not prove Arena is visible to it. Preserve lobby settings and preview where
  a usable X display exists. No automatic overlay in headless mode.
- In [arena.rs](../../overlay/src-tauri/src/arena.rs) add a Linux-only
  `x11rb` backend. Use the [EWMH properties](https://specifications.freedesktop.org/wm/latest-single/)
  for client list, active window, hidden state and PID if available, plus
  `WM_CLASS`, mapping state, title and root-translated geometry. Corroborate
  candidates with observed Arena class/process evidence. Never match a browser
  tab by title alone. Handle nested windows, missing properties, X disconnects,
  vanished windows and sandbox PID namespaces.
- Bound any same-user `/proc` lookup, cache and revalidate PIDs and tolerate
  missing permissions. No per-poll subprocess. A process can establish presence
  only. Keep unknown focus/geometry explicit, recognize the overlay's own
  flyout and hide on unavailable evidence. Preserve one-second active and
  two-second idle polling. Game state comes solely from `/api/overlay`.
- Convert root coordinates once for the monitor-selection code. Verify negative
  origins, work areas, fractional/mixed DPI, screen removal, monitor changes,
  rail growth and bar edge attachment. Test actual pointer locations. Treat
  failed click-through as a blocker for showing the affected window. Hide
  safely if invisible gutters or folded windows intercept clicks.
- Add serde-defaulted `hotkeys_linux` plus `hotkeysLinux` to the Preact types,
  defaults, flyout and mocks. Linux currently falls through to Windows choices.
  Preserve existing files, report shortcut conflicts and keep the controller
  reachable with every shortcut disabled. Test XWayland grabs with native
  apps focused. Keep the [portal experiment](#native-wayland-experiments)
  independent of X11 qualification.
- Preserve `--api`, `--parent-pid`, `--panels`, `--minimized` and `--log`
  on launch and ownership handoff, queued startup requests, explicit quit code
  23 and parent watchdog. Verify the same process handles preview, end-preview,
  show, hide and open-settings. A zero-exit control child must leave the
  original running and enabled. Check reuse across versions and AppImage mounts.
- Keep the existing loopback GET, ETag and 304 handling. Restrict live bookmark
  writes to the two current Rust POST paths with no redirects or proxies.
  Preview samples stay in the page. No bookmark creation in preview. Never
  disable WebKit sandboxing. Investigate blank rendering with driver versions
  and logs first. Limit any acceleration workaround to an opt-in helper setting.

**Native gate** — run a fake Arena client under a private D-Bus session and
Xvfb with Openbox and picom. Wait for WM and compositor readiness. Start the
staged helper against a temporary dashboard URL with `--log`. Assert expected
fixture values, window bounds, focus, visible pixels and actual clicks received
by the underlying client in transparent areas. Exercise a conflicting hotkey,
minimize/restore, focus changes, close, reconnect and parent exit. A page-load
marker or screenshot alone does not pass. Include the following real desktop
tests before enabling the overlay by default.

- [ ] Deck only, opponent only and both. Rail, Bar and Minimal. Hover previews,
  short lists, empty space, pinned click-through, drag, settings and Customize.
- [ ] Game start, mid-game attach, final, Bo3 sideboard and opponent history.
  Preview ends on genuine play, including a 304. Verify no sample reaches SQLite.
- [ ] Bookmark and Undo via click and shortcut, hidden icon, no lost Arena focus,
  correct game and custom port. Verify controller recovery after shortcut failure.
- [ ] Arena restart, Alt+Tab, windowed, borderless and fullscreen. Record
  compositor-specific limits. Check two monitors with different scaling.
- [ ] Extended real Steam/Proton session. Record idle, hidden and playing CPU,
  memory over time, missed input, disconnects and stale state. Close all
  spawned helper processes. Report the tested duration and hardware.

## Installer and AppImage

### L6 · Per-user installation and startup

Proposed `scripts/install_linux.sh` stages a verified release to a new version
directory and atomically switches a `current` symlink on the same filesystem.
Provide an uninstall mode. Keep portable extraction usable without installation.
Use absolute XDG variables only, defaulting per the
[XDG base directory specification](https://specifications.freedesktop.org/basedir/latest/).
Fix and test relative-XDG handling where the current helpers accept any nonempty value.

| Purpose | Default path, substituting the appropriate XDG root |
| --- | --- |
| Installed files | `~/.local/share/tapps-tracker/versions/<version>-<profile>/` |
| Stable launcher | `~/.local/bin/tapps-tracker`, resolving the installed `current` target |
| Desktop shortcut and icon | `~/.local/share/applications/tapps-tracker.desktop` and the matching hicolor apps icon |
| Frozen data and settings | `~/.local/share/mtga-tracker/`, honoring `MTGA_TRACKER_DATA_DIR` and explicit `--db` |
| Deck Finder creators | `~/.config/mtga-deck-downloader/deckfinder_config.json`, honoring `MTGA_DECK_DOWNLOADER_CONFIG` |
| Overlay preferences | Tauri app config directory for `com.tappstracker.overlay`, separate from tracker settings |
| Opt-in login entry | `~/.config/autostart/tapps-tracker.desktop` |

- Validate destination ownership and refuse app/data overlap, including symlink
  aliases. Stop if the installation is active. Never kill the tracker or Arena.
  Use an installer-owned file list, preserve unrelated files, data, settings,
  backups, exports and custom paths. Test interrupted staging and rollback
  before first launch. Keep a verified pre-upgrade backup before opening a
  real DB with a new build. Switching binaries alone cannot undo a migration.
- Generate a desktop entry with an absolute, correctly escaped launcher in
  `Exec`, a matching icon and `Terminal=false`. No shell expansion or mount
  paths. Run `desktop-file-validate`. In `startup.py` add explicit Linux read,
  register and unregister branches. Use the stable launcher with `--login-start`,
  respect `Hidden=true`, preserve browser preferences and clean up owned
  autostart entries on disable/uninstall. Disable registration when no
  durable target exists. Check login and Restore defaults on GNOME and KDE.
  [Exec quoting](https://specifications.freedesktop.org/desktop-entry/latest/exec-variables.html) ·
  [Desktop autostart](https://specifications.freedesktop.org/autostart/latest/)
- On a failed launch, make a redacted diagnostic available from the launcher
  even if Qt fails to load. Test custom XDG locations, missing runtime libraries,
  no terminal emulator, paths with spaces and two installed versions sharing
  the per-user instance guard.

### L7 · AppImage build contract

Add proposed `scripts/build_linux_appimage.sh` only after L6. Reuse the
verified full onedir tree. Do not run PyInstaller a second time or package
the overlay as the main app. Place the tree under `AppDir/usr/lib/tapps-tracker/`.
At the AppDir root provide executable `AppRun`, one `tapps-tracker.desktop`,
a matching icon and `.DirIcon`. Add a launcher in `usr/bin`. Resolve paths
relative to the mount, preserve arguments and working-directory independence,
and keep persistent shortcuts pointed at the actual installed file.

Initially keep GTK, WebKitGTK 4.1, GStreamer, D-Bus, display services and
graphics drivers on the host for the independent overlay. Bundle the tracker
and its tested Qt plugins. Derive the exact host-library list with ELF and
clean-machine checks. A missing optional helper dependency must leave the
tracker usable. If bundling WebKit later, account for its subprocesses, schemas,
plugins, license notices and updates. State the remaining requirements.

Pin and verify the x86-64 packaging tool **and Type 2 runtime** by digest.
The tool can download a runtime by default. Pass the verified file explicitly.
The following is the proposed packaging step from a prepared staging directory,
with absolute tool, runtime and output paths set by the build script.

```bash
desktop-file-validate AppDir/tapps-tracker.desktop
ARCH=x86_64 "$APPIMAGETOOL" --runtime-file "$APPIMAGE_RUNTIME" AppDir "$OUTPUT"
chmod +x "$OUTPUT"
```

Test FUSE mounting, `--appimage-extract` in a fresh directory and
`squashfs-root/AppRun`. Exercise Deck Finder and helper lifetime when the
parent exits. Test read-only mounts and document `chmod +x` for downloads.
If a clean host cannot launch, keep its tarball path available and withhold
the AppImage claim. [AppDir](https://docs.appimage.org/reference/appdir.html) ·
[appimagetool](https://github.com/AppImage/appimagetool) ·
[FUSE and extraction](https://docs.appimage.org/user-guide/troubleshooting/fuse.html)

## Validation and release

### End-to-end fixture

Build the L4 smoke driver around a temporary user environment, clean settings,
no provider keys, disabled updates, no network outside loopback and disposable
data. Use the exact same driver for source, extracted tarball and AppImage.
Separate external browsing checks from offline automation. Never upload a
Player.log, user DB, full Settings payload, environment or unsanitized screenshots.

1. Create a synthetic Wine tree with two installs and a read-only miniature
   Arena SQLite DB. Include a Unity header with mixed separators and a
   Detailed Logs marker. Snapshot the prefix contents and permissions.
   [constructed_parser_smoke.txt](../../tests/fixtures/constructed_parser_smoke.txt)
   tests routing. Add a separate sanitized **complete** match with expected
   seats, deck, card names, outcome, turn count and match identity.
2. Start on loopback with `--port 0`, a unique `--db` and browser disabled.
   Capture the bound URL. Wait for actual tail initialization after
   `reset_position()` before appending. The current “Now ready” banner
   precedes that call. Add a deterministic readiness signal or verify a
   consumed harmless sentinel. Use bounded waits and fail on early exit.
3. Append the fixture in chunks, including split lines. Verify the expected
   game, participants, cards, event order, replay and match totals via
   read-only DB queries and the dashboard. Repeat after rotation, a missing
   log interval and a restart. Confirm no duplicated history, no writes
   into Arena, and no gameplay in the default database. Include a Bo3,
   a mid-game attachment and an excluded mode. Confirm hidden cards stay hidden.
4. Check version equality against the built metadata, dashboard and Stream Kit
   entry points, real hashed assets, lazy routes and the bundled Deck Finder
   provider list against the source registry. Open its terminal UI separately.
   Repeat with a deliberately occupied preferred port. Verify that the overlay
   uses the fallback port. Verify tracker-only mode never launches a helper.
5. Ask the test process to quit cleanly, wait for exit and check helpers,
   locks, WAL readability and SQLite integrity. Reopen the same history with
   the next build. Test backup and restore on disposable copies. Capture
   sanitized failures and elapsed times. Clean up only the test's own files.

### CI changes

| Job | Trigger and dependencies | Evidence |
| --- | --- | --- |
| Existing Python tests | Keep the reusable workflow on PR, manual and release | Headless regressions, deterministic discovery tests after L1 |
| Proposed `linux-validation.yml` | PR and manual with read-only repository access. Reuse existing test results where possible | Qt offscreen, UI tests/typecheck/lint/build, prefix replay and frozen tracker-only tarball |
| Overlay validation | Separate Linux job from L0a with Rust, GTK, Chromium and a WM-backed display | Build, Rust and Preact tests, preview handoff and click counts first. Add page screenshots, native fixture and packaged tests as implemented |
| Runtime matrix | Download the exact produced archives on distinct clean runtime images | Install prerequisites only from the documented runtime list. Test without development packages. Report missing libraries and selected plugins |
| Manual desktop checks | Same artifact hashes as CI, before any advertised support | Actual Arena games, tray, compositor, GPU, input, login and installer evidence |
| Release rehearsal | Manual branch dispatch, no publishing or signing secrets for PRs | Versions, filenames, checksums, clean tracked files, Windows/macOS regressions, manifest self-test |

Use an archive for artifact transfer so executable modes and symlinks survive.
Cache npm by both lockfiles and Rust by toolchain, target and Cargo.lock.
Separate profiles and clean staging on every run. Keep test settings and logs
out of caches. Keep native deck tests offline, including
`node --test tests/native_decks.test.cjs` when changing shared deck paths.
Recheck the existing GitHub Actions configuration and runner availability
at implementation time.

### Release integration

1. Keep alpha artifacts in manual workflow runs first. After the applicable
   checks, add a Linux job in [release.yml](../../.github/workflows/release.yml)
   depending on the reusable Python tests. Reuse full checkout history, the
   existing pre-install `SETUPTOOLS_SCM_PRETEND_VERSION` normalization on
   tag runs, and the deck-names bundle refresh with committed fallback.
   No hand-edited version. Compare the normalized tag, metadata, filenames
   and frozen `/api/version` including a prerelease rehearsal.
2. Require the helper only for the full profile. Keep `OVERLAY_REQUIRED=1`
   unchanged for Windows and macOS. A missing required helper or failed
   Linux check blocks that release. Do not silently substitute a different
   profile. Keep Linux workflow artifacts outside the manifest job's
   `*-build` download pattern, e.g. `linux-distribution`.
3. Generate `SHA256SUMS-linux` over an explicit, validated list of exactly
   the selected Linux filenames. Compute it from the final files, then
   verify again after artifact download in a clean directory. This example
   assumes a full release with both formats and a validated `version`.

```bash
stem="MTGA-Tracker-${version}-linux-x86_64"
sha256sum "$stem.tar.gz" "$stem.AppImage" > SHA256SUMS-linux
sha256sum --check SHA256SUMS-linux
```

4. Leave existing `SHA256SUMS`, `latest.json` and its signature unchanged
   for Windows and macOS. A separate checksum file checks file integrity and
   is not an updater signature. Do not add an unknown tarball kind to the
   shared manifest. Run `venv/bin/python scripts/make_update_manifest.py --self-test`
   and a regression with Linux files present. A future Linux self-updater
   requires a separate compatibility, verification, rollback and handoff plan.
5. Branch builds upload workflow artifacts only. On a maintainer-created
   `v*` tag, attach tested files and Linux checksums to the **draft**.
   Preserve prerelease handling. Verify all downloads against their checksums.
   The maintainer publishes. Follow [RELEASING.md](../RELEASING.md) for the
   other platforms and immutable-release rules.

### Evidence record

Copy one entry per environment and artifact. Mark skipped cases explicitly.
All Linux desktop results are pending at this review.

```text
Date / commit / version / profile / artifact / SHA-256
Distro / architecture / glibc / desktop / session / compositor / XWayland
GPU / driver / displays and scaling / browser / Qt / WebKitGTK
Arena build / launcher and version / Wine or Proton version / display backend
Overlay backend / shared X server confirmed / probe evidence / fallback
Game window mode / monitor / stacking / Alt+Tab / mixed-DPI placement
Expected and received clicks per target / focus changes / hover and fold
Shortcut backend / bindings and conflicts / portal decision / recovery
Discovery source / overrides / Detailed Logs / late card DB / rotation
Bo1 and Bo3 / live feed / replay and export / bookmarks / local decks / backup
Tray or controller / prompt and resume / startup / second launch / clean quit
Overlay modes / click-through / focus / shortcuts / preview / fullscreen
Duration / resource observations / failures and workarounds
Install / upgrade / preserved data / uninstall / result / issue or evidence link
```

**Exit decision** — publish instructions only for combinations with evidence.
Document setup, Detailed Logs, override precedence, diagnostics, manual updates,
supported features, known limits and uninstall in [README](../../README.md),
[Quick Start](../../QUICKSTART.md), [release guide](../RELEASING.md) and
[overlay guide](../../overlay/README.md) as applicable. Keep unfinished
work in [the plan index](INDEX.md).

Before retiring this plan, move the verified desktop matrix, dependency
versions, upstream research links, backend decisions and rejected approaches
into the [overlay guide](../../overlay/README.md) or a linked Linux reference.
Keep the reproducible preview and input checks with the build instructions.
Preserve links to sanitized evidence for each supported combination and the
reasons for any desktop-specific fallback. Recheck those decisions after
Tauri, Tao, compositor or Proton upgrades.
