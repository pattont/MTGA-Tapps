"""Check the packaged tracker and overlay. Installation tests run only on disposable CI runners."""

from __future__ import annotations

import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import zipfile

from scripts.parser_validation.fixture import game

# A win and the frozen scoreboard can both be visible before the second
# transaction commits. Participant stats share that commit with the hand,
# so we can check the exact card count independently once details are ready.
SAVED_GAME_SQL = (
    "SELECT 1 FROM games g WHERE g.outcome='win' AND g.replay_version>=1 "
    "AND EXISTS (SELECT 1 FROM game_participant_stats s WHERE s.game_id=g.id)"
)


def require(ok, description):
    if not ok:
        raise RuntimeError(description)


def run(*args, **kwargs):
    return subprocess.run(args, check=True, timeout=180, **kwargs)


def capture(exe, env, root):
    """Play a synthetic game in a clean CI profile with the normal instance guard."""
    log = root / "Player.log"
    db = root / "simulation.sqlite3"
    log.touch()
    child = subprocess.Popen(
        [exe, "--no-browser", "--no-gui", "--log-path", log, "--db", db, "--port", "0"],
        env=env,
        cwd=root,
    )

    def wait_for(sql, params=()):
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            require(child.poll() is None, "Packaged tracker exited during capture")
            try:
                with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
                    row = conn.execute(sql, params).fetchone()
                    if row:
                        return row
            except sqlite3.OperationalError:
                pass
            time.sleep(0.1)
        raise TimeoutError(sql)

    try:
        # Wait for an idle heartbeat after the startup banner and initial seek.
        stamp = wait_for(
            "SELECT updated_at FROM live_status WHERE id=1 AND EXISTS "
            "(SELECT 1 FROM console_logs WHERE text LIKE '%Now ready to track games%')"
        )
        wait_for("SELECT 1 FROM live_status WHERE id=1 AND updated_at<>?", stamp)
        opening, draw, result = game()
        with log.open("ab") as f:
            f.write(opening)
        wait_for("SELECT 1 FROM live_status WHERE in_game=1")
        with log.open("ab") as f:
            f.write(draw[:-15])
        time.sleep(0.75)  # leave the JSON incomplete for several tracker polls
        with log.open("ab") as f:
            f.write(draw[-15:] + b"Unity diagnostic\n  at frame()\n\n")
        wait_for("SELECT 1 FROM game_events WHERE event_type='draw' AND visible=1")
        replacement = root / "next.log"
        replacement.write_bytes(result)
        replacement.replace(log)
        wait_for(SAVED_GAME_SQL)
        wait_for("SELECT 1 FROM live_status WHERE in_game=0 AND last_game_json IS NOT NULL")
        with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
            for table, n in (
                ("games", 1),
                ("participants", 2),
                ("game_participant_stats", 2),
                ("game_opening_hand_cards", 7),
            ):
                actual = conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                require(actual == n, f"{table}: expected {n} rows, found {actual}")
            require(conn.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Database check")
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=30)


def smoke(bundle, root, ci):
    if sys.platform == "darwin":
        run("codesign", "--verify", "--deep", "--strict", bundle)
        exe = bundle / "Contents/MacOS/MTGA Tracker"
        resources = bundle / "Contents/Resources"
        overlay = bundle / "Contents/Helpers/Tapps Overlay.app/Contents/MacOS/tapps-overlay"
    else:
        exe = bundle / "MTGA Tracker.exe"
        resources = bundle / "_internal"
        overlay = resources / "overlay/tapps-overlay.exe"
    for path in (exe, overlay, resources / "ui/dist/index.html", resources / "ui/dist/stream.html"):
        require(path.is_file() and path.stat().st_size, f"Missing package content: {path.name}")
    require(not list(exe.parent.glob("MTGA Deck Downloader*")), "Separate Deck Finder executable")
    profile = root / "profile"
    profile.mkdir()
    env = dict(os.environ, MTGA_TRACKER_DISABLE_UPDATES="1", MTGA_TRACKER_DATA_DIR=str(profile))
    for args in (["--help"], ["--deck-finder", "--help"], ["--deck-finder", "--diagnose"]):
        output = run(exe, *args, env=env, cwd=root, stdout=subprocess.PIPE).stdout
        # PyInstaller's Windows GUI executable has no stdout.
        if sys.platform == "darwin" and "--diagnose" in args:
            require(b"Providers (7)" in output, "Bundled provider list")
    if ci:
        capture(exe, env, root)


def mac(bundle, root, ci):
    if bundle.suffix == ".dmg":
        mount = root / "mount"
        run("hdiutil", "verify", bundle)
        run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, bundle)
        try:
            run("ditto", mount / "MTGA Tracker.app", root / "MTGA Tracker.app")
        finally:
            run("hdiutil", "detach", mount)
    else:
        run("ditto", "-x", "-k", bundle, root)
    smoke(root / "MTGA Tracker.app", root, ci)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument(
        "--ci",
        action="store_true",
        help="Run simulated games and Windows installs in GitHub Actions",
    )
    args = parser.parse_args()
    if args.ci:
        require(
            os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("TAPPS_RUNNER") == "github-hosted",
            "Requires a disposable GitHub-hosted runner",
        )
    patterns = ("*.dmg", "*-macos.zip")
    if sys.platform != "darwin":
        require(sys.platform == "win32" and args.ci, "Windows installation checks require --ci")
        patterns = ("*-windows-portable.zip", "*-setup.exe")
    for pattern in patterns:
        (artifact,) = args.dist.resolve().glob("MTGA-Tracker-" + pattern)
        with TemporaryDirectory() as temp:
            root = Path(temp)
            if sys.platform == "darwin":
                mac(artifact, root, args.ci)
            elif artifact.suffix == ".zip":
                with zipfile.ZipFile(artifact) as z:
                    z.extractall(root)
                smoke(root / "MTGA Tracker", root, True)
            else:
                target = root / "installed"
                # Repeat setup in place to exercise the installer upgrade path.
                for _ in range(2):
                    run(
                        artifact,
                        "/VERYSILENT",
                        "/SUPPRESSMSGBOXES",
                        "/NORESTART",
                        "/NOICONS",
                        f"/DIR={target}",
                    )
                smoke(target, root, True)
            print("Passed", artifact.name)


if __name__ == "__main__":
    main()
