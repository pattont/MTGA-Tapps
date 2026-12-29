"""Launch the development-only parser comparison without starting the desktop app."""

from __future__ import annotations

import argparse
import json
import os
import queue
import signal
import sqlite3
import sys
import threading
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT))

from scripts.parser_validation.compare import heartbeat, latest, read_db
from scripts.parser_validation.evidence import RawTail
from scripts.parser_validation.monitor import Monitor, capture_build, is_online


def choose_primary(explicit, candidates):
    if explicit:
        return explicit.expanduser().resolve(strict=True)
    online = []
    for path in {p.resolve() for p in candidates if p.is_file()}:
        try:
            with read_db(path) as db:
                if is_online(heartbeat(db)):
                    online.append(path)
        except sqlite3.Error:
            continue
    if len(online) != 1:
        raise ValueError("Start the normal tracker first or specify its database with --primary.")
    return online[0]


def prepare(folder, primary):
    """Never adopt a populated data directory or follow a linked writable file."""
    if folder.is_symlink() or folder.resolve() in primary.resolve().parents:
        raise ValueError("Test data must be separate from the current database.")
    marker = folder / "shadow-owner.json"
    owner = {"tool": "Tapps parser validation", "primary": str(primary.resolve())}
    folder.mkdir(mode=0o700, exist_ok=True)
    if not any(folder.iterdir()):
        with marker.open("x", encoding="utf-8") as out:
            json.dump(owner, out)
    for child in folder.iterdir():
        if child.is_symlink() or (child.is_file() and child.stat().st_nlink > 1):
            raise ValueError("Linked files are not allowed inside the validation directory.")
    if not marker.is_file() or json.loads(marker.read_text(encoding="utf-8")) != owner:
        raise ValueError("Use a new --output directory for this tracker database.")
    if (folder / "settings.json").exists():
        raise ValueError("Unexpected settings.json inside validation data.")
    return folder / "mtga_tracker.sqlite3"


def run(args):
    # Path constants and stores are bound on import. Only ever initialize
    # them inside this dedicated directory, even for a source checkout.
    folder = args.output.expanduser().absolute()
    if folder.is_symlink():
        raise ValueError("Choose a separate validation folder.")
    os.environ["MTGA_TRACKER_DISABLE_UPDATES"] = "1"
    os.environ["MTGA_TRACKER_DATA_DIR"] = str(folder)
    from mtga_tracker import paths
    from mtga_tracker.single_instance import SingleInstanceGuard

    # Match the desktop launcher's headroom for concurrent browser requests.
    paths.raise_open_file_limit()
    name = "mtga_tracker.sqlite3"
    candidates = [
        ROOT / "data" / name,
        ROOT.parent / "MTGA-Tapps" / "data" / name,
        paths._installed_app_data_dir() / name,
    ]
    if folder.resolve() in {p.parent.resolve() for p in candidates}:
        raise ValueError("Never use a normal data directory for parser validation.")
    primary = choose_primary(args.primary, candidates)
    prepare(folder, primary)
    guard = SingleInstanceGuard(
        lock_path=folder / "parser.lock", mutex_name=r"Local\TappsTracker.ParserValidation"
    )
    if not guard.acquire():
        raise ValueError("Parser validation is already running. Open its existing dashboard.")
    try:
        return launch(args, primary, folder)
    finally:
        guard.release()


def launch(args, primary, folder):
    from mtga_tracker import __version__, settings
    from mtga_tracker.log_parser import MTGALogParser
    from mtga_tracker.tracker import CardTracker
    from scripts.parser_validation.server import serve

    settings.SETTINGS_PATH = folder / "preferences.json"
    normal_settings = args.settings or (
        primary.parent.parent / "settings.json"
        if primary.parent.name == "data"
        else primary.parent / "settings.json"
    )
    settings.SETTINGS_PATH.write_text(
        json.dumps(
            {
                "tracking": settings.tracked_modes(normal_settings),
                "ai": {"enabled": False},
                "deck_ai": {"enabled": False},
                "deck_names": {"update": False},
                "review": {"post_game": False},
            }
        ),
        encoding="utf-8",
    )
    ready = threading.Event()
    exclusions = queue.SimpleQueue()

    class Reader(MTGALogParser):
        def reset_position(self):
            super().reset_position()
            if self._identity is None:
                raise ValueError("Cannot read Player.log.")

    class Candidate(CardTracker):
        def _start_opponent_archetype_lookup(self, *args, **kwargs):
            pass

        def _start_deck_name_work(self):
            pass

        def _check_if_mid_game(self):
            skipped = super()._check_if_mid_game()
            if skipped:
                exclusions.put((skipped, "Joined mid-game"))
            # Pin the same opening before the tracker thread starts consuming it.
            reader.starting_point = reader._identity, reader.last_position
            ready.set()

        def _print_game_summary(self):
            state = self.game_state
            reason = "Joined mid-game" if state.mid_game_attach else self._untracked_mode_reason()
            if reason and state.arena_match_id:
                exclusions.put(((state.arena_match_id, state.game_number or 1), reason))
            return super()._print_game_summary()

    # A custom --log-path used by the normal launcher must carry across.
    # Explicit rehearsal paths always win. Never follow a non-regular file.
    source = args.log_path
    if source is None:
        with read_db(primary) as db:
            row = db.execute("SELECT * FROM live_status WHERE id=1").fetchone()
            if row and "log_path" in row.keys() and row["log_path"] and is_online(row):
                reported = Path(row["log_path"]).expanduser()
                if reported.is_absolute():
                    source = reported
    reader = Reader(str(source) if source else None)
    log = Path(reader.log_path)
    if not log.is_file():
        raise ValueError("Start Arena once so Player.log exists.")
    shadow = folder / "mtga_tracker.sqlite3"
    if shadow.resolve() == primary.resolve() or log.resolve() in (
        primary.resolve(),
        shadow.resolve(),
    ):
        raise ValueError("Player.log and both databases must be separate.")
    state = {"report": dict(starting=True, games=[]), "primary_port": args.primary_port}
    server = serve(args.port, shadow, ROOT / "ui" / "dist", state)
    try:
        with open(os.devnull, "w") as quiet:
            tracker = Candidate(log_parser=reader, output_stream=quiet)
            if (
                tracker.analytics.path.resolve() != shadow.resolve()
                or tracker._diagnostic_text_path.parent != folder
            ):
                raise ValueError("Refusing to start with a shared store or diagnostics path.")
            # Pin the current writer's watermark before capture starts.

            with read_db(primary) as db:
                start = latest(db)
            if shadow.exists():
                with read_db(shadow) as db:
                    prior = latest(db)
            else:
                prior = 0
            monitor = None
            excluded = {}
            thread = threading.Thread(target=tracker.start, name="Candidate parser", daemon=True)
            thread.start()
            try:
                while not ready.wait(0.2):
                    if not thread.is_alive():
                        raise RuntimeError("Candidate failed to start.")
                tail = RawTail(log, *reader.starting_point)
                monitor = Monitor(
                    primary, shadow, folder / "games.json", tail, capture_build(ROOT, __version__)
                )
                monitor.cursors.update(old=start, new=prior)
                url = f"http://127.0.0.1:{server.server_port}/validation"
                web = threading.Thread(target=server.serve_forever, daemon=True)
                web.start()
                try:
                    print(f"Parser validation is running. Open {url}", flush=True)
                    print("Play in Arena as usual. Ctrl+C here stops only this test.", flush=True)
                    if args.open:
                        webbrowser.open(url)
                    while thread.is_alive():
                        while not exclusions.empty():
                            key, reason = exclusions.get()
                            excluded[key] = reason
                        try:
                            report = monitor.poll(excluded)
                            state["report"] = dict(
                                report,
                                detailed=tracker._detailed_logs_last_state,
                                waiting=tracker.waiting_for_next_game,
                                primary_port=args.primary_port,
                            )
                        except (sqlite3.Error, OSError, ValueError) as exc:
                            state["report"] = dict(
                                state["report"],
                                warning=f"Comparison paused ({type(exc).__name__}). Checking again shortly.",
                            )
                        time.sleep(1)
                    raise RuntimeError("Candidate parser stopped unexpectedly.")
                finally:
                    server.shutdown()
            finally:
                tracker._stop_requested_early = True
                tracker.running = False
                thread.join(timeout=15)
                if monitor is not None and not thread.is_alive():
                    try:
                        monitor.poll(excluded)
                    except (sqlite3.Error, OSError, ValueError):
                        print("The last comparison could not finish.", file=sys.stderr)
    finally:
        server.server_close()


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--primary",
        type=Path,
        help="Normal tracker SQLite database (read-only). Defaults to the active tracker.",
    )
    p.add_argument("--settings", type=Path, help="Only the saved game mode switches are read.")
    p.add_argument(
        "--output",
        type=Path,
        default=ROOT / ".parser-shadow",
        help="New private directory for this comparison.",
    )
    p.add_argument("--log-path", type=Path, help="Defaults to Arena's Player.log.")
    p.add_argument("--primary-port", type=int, default=8765)
    p.add_argument("--port", type=int, default=8766)
    p.add_argument("--open", action="store_true", help="Open the validation page when ready.")
    return p.parse_args()


if __name__ == "__main__":
    try:
        # A shell starting a test in the background may have ignored SIGINT.
        signal.signal(signal.SIGINT, signal.default_int_handler)
        signal.signal(signal.SIGTERM, signal.default_int_handler)
        run(arguments())
    except KeyboardInterrupt:
        print("Parser validation stopped.")
    except (OSError, sqlite3.Error, ValueError, RuntimeError) as exc:
        sys.exit(f"Parser validation could not run. {exc}")
