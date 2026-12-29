"""Run archived Player.log sessions through a disposable tracker and loopback dashboard.

Run from the project root with python -m scripts.simulate_gameplay ARCHIVE_FOLDER.
Supply complete logs for saved modes. Only aggregate counts are printed.
"""

import argparse
from collections import Counter
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory


def evaluate(total, min_games, min_sideboards, rotate):
    errors = {key: n for key, n in total.items() if key.startswith("error_") and n}
    for key, minimum in (
        ("games", min_games),
        ("checked_sideboards", min_sideboards),
        ("rotations", int(rotate)),
        ("delayed_writes", 1),
        ("in_game_reads", 1),
    ):
        if total[key] < minimum:
            errors["missing_" + key] = minimum - total[key]
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="one archived log or directory of *.log files")
    parser.add_argument("--min-games", type=int, default=1)
    parser.add_argument("--min-sideboards", type=int, default=0)
    parser.add_argument(
        "--normal-poll", action="store_true", help="use normal tracker poll intervals"
    )
    parser.add_argument(
        "--no-rotation", action="store_true", help="compare without file replacement"
    )
    args = parser.parse_args()
    if args.min_games < 1 or args.min_sideboards < 0:
        parser.error("Require at least one game and a nonnegative sideboard count.")
    logs = sorted(args.archive.glob("*.log")) if args.archive.is_dir() else [args.archive]
    if not logs or not all(log.is_file() for log in logs):
        parser.error("Supply one archived log or a folder containing .log files.")
    total = Counter()
    seen_games = set()
    with TemporaryDirectory() as folder:
        os.environ["MTGA_TRACKER_DATA_DIR"] = folder
        os.environ["MTGA_TRACKER_DISABLE_UPDATES"] = "1"
        from scripts.parser_validation.simulation import simulate

        for index, log in enumerate(logs, 1):
            with TemporaryDirectory(dir=folder) as root:
                before = log.stat()
                result = simulate(
                    log,
                    Path(root),
                    normal_poll=args.normal_poll,
                    rotate=not args.no_rotation,
                    seen_games=seen_games,
                )
                after = log.stat()
                if (before.st_size, before.st_mtime_ns, before.st_ino) != (
                    after.st_size,
                    after.st_mtime_ns,
                    after.st_ino,
                ):
                    result["error_archive_changed"] += 1
            total.update(result)
            print(
                f"Archive {index}/{len(logs)}  {result['games']} games  {result['rotations']} rotations  "
                f"{sum(v for k,v in result.items() if k.startswith('error_'))} errors",
                flush=True,
            )
    errors = evaluate(total, args.min_games, args.min_sideboards, not args.no_rotation)
    print(json.dumps({"counts": +total, "failures": errors}, sort_keys=True))
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
