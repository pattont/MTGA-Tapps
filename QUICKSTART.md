# Quick Start Guide

Start Tapps Tracker **before you queue**. Your games stay on this computer.
You can track, review and replay games without an account or an AI key.

[Install](#option-1--install-the-app-recommended) · [First game](#what-to-expect) · [Upgrade](#upgrading-from-080) · [Troubleshooting](#troubleshooting) · [Run from source](#option-2--run-from-source-development)

## Prerequisites

1. Run Magic: The Gathering Arena at least once on macOS or Windows.
2. In Arena, open the gear menu → **Adjust Options → Account**. Turn on **Detailed Logs (Plugin Support)**.
3. Restart Arena so it starts writing the events Tapps reads from `Player.log`.

<details>
<summary>Where to find Detailed Logs in Arena</summary>

<img src="docs/images/detailed-logs-setting.png" alt="Account options in Arena with Detailed Logs (Plugin Support) checked" width="600">

</details>

## Option 1 — Install the app (recommended)

[Download the latest release](https://github.com/pattont/MTGA-Tapps/releases/latest).
The app displays **Tapps Tracker**. Its files keep the **MTGA Tracker** name for upgrades.

| Platform | Download | Install |
| --- | --- | --- |
| macOS | `MTGA-Tracker-<version>.dmg` | Open the disk image, drag **MTGA Tracker** to Applications and launch it there. |
| Windows | `MTGA-Tracker-<version>-setup.exe` | Run setup and open **MTGA Tracker** from Start. The default installs for your user. |
| Windows portable | `MTGA-Tracker-<version>-windows-portable.zip` | Extract the entire ZIP and run `MTGA Tracker.exe` from the extracted folder. Update this copy manually. |

The tracker starts in the Mac menu bar or Windows system tray and opens the
dashboard in your browser. The overlay and Deck Finder come with the app.
If you see a launch warning, [check the signing information](#installation-warnings).

## What to expect

1. **Check tracking.** Open the menu bar or tray icon. A green dot means tracking is running.
   If the indicator is red, choose **Start Tracking**. Open **Live Scoreboard**.
2. **Play a game.** Queue for a regular game after tracking starts. Watch the life totals
   and the live feed. A game already in progress when tracking starts can appear live
   without being saved. Check **Settings → Saved game modes** for optional queues.
3. **Mark a play.** Choose **Bookmark now** on the scoreboard. With the overlay visible,
   you can also press **Option+Shift+B** on Mac or **Alt+Shift+B** on Windows.
   Choose **Undo** within two seconds if you marked the wrong play.
4. **Review the result.** After a win or loss, pick a reason, add a note and choose
   **Save**, or choose **Skip**. Drag the header to move the review or click
   **−** to minimize it. In Best-of-3, you can keep typing through sideboarding
   and the next game. Click **Resume review** to pick up your draft, switch
   between game tabs and choose **Save all**. To disable the window, open
   **Settings → Features → Post-game review**.
5. **Find the play again.** Open **Review → Game details** and choose **Open in replay**
   beside the bookmark. To save the turn as an MP4, choose **Clip → Clip this turn**,
   check **Preview**, then choose **Export clip** in a supported desktop browser.

<details>
<summary>See the post-game window and a turn selected in Replay</summary>

<img src="docs/images/post-game-review.png" alt="Review window with two game tabs, a selected reason and Save all" width="500">

![Turn seven selected for a clip with the Actions log beside the board](docs/images/replay-player.png)

</details>

Use **Dashboard** in the menu to reopen a closed tab. On Windows, double-click
the tray icon to open Dashboard or right-click it for the menu. If a later
match replaces your draft, close its review and choose **Games → Resume Game Review**.

Under **Tracker Settings → Startup**, choose whether to start Tapps with
your computer and whether to open the dashboard at launch. Try **Preview overlay** in
**Settings → In-game overlay** to adjust the layout before a game.

## Upgrading from 0.8.0

To keep your own copy before upgrading, open **Settings → Backup & restore**
and choose **Back up now**. [See how to restore or merge a backup](#back-up-or-move-your-history).

The installed app checks for releases automatically. When the verified update is
ready, choose **Restart to update** from the dashboard or tray menu. The updater
waits for your current game to end and backs up your history before installation.
Check **Settings → Updates** for automatic download and installation options.
Portable Windows and source installations show a download link.

After upgrading, look in **Settings → Review reasons → From your tags** for your old
game tags. Infrequent reasons can start hidden and still count toward your results.
[See how tag conversion works](docs/REVIEW.md#tags-became-reasons).

## Back up or move your history

Open **Settings → Backup & restore**, choose a folder and click **Back up now**.
Copy the resulting `.tappsbackup` file to the other computer or use a synced folder.
On the destination, preview **Restore** to replace the local history or use **Merge**
to combine two histories. Keep your original archive until you check the result.

Automatic backups start off. Choose a daily or weekly schedule and keep 7, 14 or 30
archives. See [Backup & restore](README.md#backup--restore) for what each copy includes.

## Troubleshooting

- **No game appeared.** Check Detailed Logs, restart Arena, then start tracking before
  your next game. Check the queue in **Saved game modes**. Direct Challenge starts on.
  Practice, Jump In, Midweek Magic, Momir and Welcome Deck Duels start off.
- **Log file not found.** Run Arena once and check the monitored path in **Tracker Settings**.
  From source you can specify it with `mtga-tracker --log-path /path/to/Player.log`.
  For missing card names, see [card database discovery](docs/MTGA_INSTALL_DISCOVERY.md).
- **Port 8765 in use.** Open **Dashboard** from the running tracker. For a separate
  dashboard, use `--port 8766`. Quit an old tracker from its menu between games.
- **Tracker error.** Choose **Help → View Tracker Log** for details. After fixing
  the problem, choose **Start Tracking** to retry.
- **Find your files.** Choose **Help → Open Data Folder**. Installed builds use
  `~/Library/Application Support/MTGA Tracker` on Mac or `%LOCALAPPDATA%\MTGA Tracker` on Windows.

Use **Feedback** beside Stream Kit to [report a bug](https://github.com/pattont/MTGA-Tapps/issues/new)
or [email a question](mailto:admin@tappsai.dev?subject=%5BTapps%20Tracker%5D%20Feedback).
See the [feature guide](README.md), [Arena log reference](docs/MTGA_LOG_FORMAT.md)
or [Discord](https://discord.gg/ExfW3HaZgb) for more help.

### Installation warnings

The macOS build carries the project's own self-signed signature and is not
notarized by Apple. If Gatekeeper blocks a downloaded release you trust,
dismiss the dialog, open **System Settings → Privacy & Security**, and use
**Open Anyway** for that app.
See [Apple's instructions](https://support.apple.com/en-ie/102445).

Windows builds are unsigned. For a trusted release, SmartScreen's **More
info → Run anyway** may be available. An antivirus quarantine is a separate
issue: record the version, download source and exact detection from Windows
Security's **Protection history** and report it to the maintainer. A label
such as `Trojan:Win32/Wacatac` alone does not establish that the file is a
false positive, and there is no guaranteed clearance time. See
[Microsoft's Protection History guidance](https://support.microsoft.com/en-us/windows/security/windows-security/protection-history-in-the-windows-security-app).

## Option 2 — Run from source (development)

Install Python 3.9 or newer and Node.js with npm. The dashboard build requires
Node 20.19 or newer on the 20.x line, or Node 22.12 or newer.
Run these commands from the repository root on macOS.

```bash
python3 -m venv venv
source venv/bin/activate
pip install -e '.[dev,gui]'
(cd ui && npm ci && npm run build)
mtga-tracker-app
```

On Windows, run the following in PowerShell.

```powershell
py -m venv venv
venv\Scripts\python -m pip install -e '.[dev,gui]'
Push-Location ui
npm ci
npm run build
Pop-Location
venv\Scripts\python -m mtga_tracker.app
```

The source dashboard requires that frontend build for both the unified app
and dashboard-only mode. For the native overlay, also install Rust and run
`scripts/build_overlay.sh` (macOS) or `scripts\build_overlay.ps1` (Windows).
Without its binary, the source tracker runs with the overlay unavailable.
On macOS, a terminal launch is owned by the Python interpreter, so menu-bar
managers may label its icon **Python**. Use `scripts/build_macos_app.sh --fast`
and open `dist/MTGA Tracker.app` when testing the native **Tapps Tracker** app
identity.

For other launch modes, use one of the commands below. On Windows, substitute `venv\Scripts\python`.

```bash
venv/bin/python -m mtga_tracker.app --no-gui  # tracker + dashboard, no menu bar or automatic overlay launch
venv/bin/python -m mtga_tracker.app --no-browser  # one launch without opening a browser tab
venv/bin/python -m mtga_tracker.main          # console tracker only
venv/bin/python -m mtga_tracker.dashboard     # dashboard only, port 8765
```

Run only one tracker against a database.

### Build the macOS app

```bash
scripts/build_macos_app.sh          # builds dist/MTGA Tracker.app
open "dist/MTGA Tracker.app"
# faster iteration after dependencies are installed (not for releases):
scripts/build_macos_app.sh --fast
# or a drag-to-Applications DMG:
scripts/build_macos_installer.sh
```
