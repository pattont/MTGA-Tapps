#!/usr/bin/env python3
"""Build the deck-names file the tracker downloads, check it, and optionally upload it.

Run by the maintainer (daily, through scripts/deck_names_job.py from launchd: see
``scripts/com.tappstracker.decknames.plist.example``), never by CI or a tracker.

    venv/bin/python scripts/build_deck_names.py                     # ./deck_names.json
    venv/bin/python scripts/build_deck_names.py --previous none     # start fresh
    venv/bin/python scripts/build_deck_names.py --bundle            # also the app's copy
    venv/bin/python scripts/build_deck_names.py --publish           # and push it

The build starts from the previous file (by default the published one: with
``--publish`` the clone's own copy after a pull, otherwise a download; a failure stops
the build, and the first run names ``--previous``), reads the
ladder lists and MTGOFormatData, and checks the result before writing anything. A
refused build prints why, changes nothing and exits 1. A format whose new lists fail
the known-answer check is held back (it keeps the previous file's lists): the build
prints one line for it and goes on. ``--publish`` commits ``deck_names.json`` and a
``SOURCES.txt`` note to a clone of the MTGA-Tapps-DeckNames repository (``--repo``,
default ``~/.config/tapps-tracker/MTGA-Tapps-DeckNames``) and pushes it; GitHub then
serves the file. Without a usable clone, or a clone that holds no file yet and no
``--previous``, it stops before doing anything else and exits 2.

``scripts/deck_names_job.py`` is what launchd runs: this with ``--publish``, retried,
with Pushover alerts.
"""

import argparse
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from typing import Any, List, Optional, Tuple

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(SCRIPTS))

import deck_names_builder as builder  # noqa: E402
import requests  # noqa: E402
from mtga_deck_downloader.scrapers.common import ScrapeError  # noqa: E402
from mtga_tracker import deck_names  # noqa: E402
from mtga_tracker.deck_names_file import DECK_NAMES_URL  # noqa: E402

BUNDLE_PATH = ROOT / "src" / "mtga_tracker" / "assets" / "deck_names.json"
RULES_DIR = ROOT / "deck_rules"


class PreviousError(Exception):
    """The previous file could not be read."""


def default_repo() -> Path:
    return Path.home() / ".config" / "tapps-tracker" / builder.PUBLISH_REPO_NAME


def read_previous(source: str) -> Optional[dict]:
    """The previous file from a path or URL; None for ``none`` only. Any failure,
    a 404 included, is a ``PreviousError``: the very first run says ``none``."""
    if source.strip().lower() == "none":
        return None
    if source.startswith(("https://", "http://")):
        request = urllib.request.Request(source, headers={"User-Agent": builder.USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                raw = response.read()
        except (OSError, urllib.error.URLError) as exc:
            raise PreviousError(
                f"could not download {source}: {exc} (the first run uses --previous none)"
            ) from None
    else:
        try:
            raw = Path(source).read_bytes()
        except OSError as exc:
            raise PreviousError(f"could not read {source}: {exc}") from None
    try:
        deck_names.parse_bytes(raw)
    except deck_names.DeckFileError as exc:
        raise PreviousError(f"{source} is not a valid deck-names file: {exc}") from None
    return json.loads(raw.decode("utf-8"))


def make_scraper() -> Any:
    from mtga_deck_downloader.scrapers.untapped import UntappedScraper

    return UntappedScraper()


def sources_note(today: str, formats_dir: Path) -> str:
    lines = [
        f"deck_names.json, built {today} by scripts/build_deck_names.py in the Tapps Tracker",
        "repository, from:",
        "",
        "- Ladder deck lists and archetype names: untapped.gg ladder data (each format's",
        "  open meta period, Bronze to Platinum).",
        "- Naming rules and role card lists: MTGOFormatData",
        "  (https://github.com/Badaro/MTGOFormatData), under the MIT licence below.",
    ]
    licence = Path(formats_dir).parent / "LICENSE"
    if licence.is_file():
        lines += ["", "MTGOFormatData licence:", "", licence.read_text(encoding="utf-8").strip()]
    return "\n".join(lines) + "\n"


def _write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.replace(temp, path)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Build the deck-names file.")
    parser.add_argument("--out", type=Path, default=Path("deck_names.json"))
    parser.add_argument(
        "--previous",
        default=None,
        help="path or URL of the last file (default: the published one, from the clone "
        "with --publish); none starts fresh",
    )
    parser.add_argument("--bundle", action="store_true", help="also write the app's bundled copy")
    parser.add_argument(
        "--publish", action="store_true", help="commit and push the file to the publish clone"
    )
    parser.add_argument(
        "--repo",
        type=Path,
        default=None,
        help=f"the {builder.PUBLISH_REPO_NAME} clone --publish uses "
        "(default ~/.config/tapps-tracker/MTGA-Tapps-DeckNames)",
    )
    args = parser.parse_args(argv)

    repo = None
    if args.publish:
        repo = args.repo or default_repo()
        problem = builder.publish_repo_problem(repo)
        if problem:
            print(f"--publish: {problem}; nothing was built.", file=sys.stderr)
            return 2

    source = args.previous
    if source is None and repo is not None:
        # The clone holds the published file: no download, and it works while the
        # repository is private.
        try:
            builder.update_clone(repo)
        except RuntimeError as exc:
            print(f"Build stopped: {exc}", file=sys.stderr)
            return 1
        published = repo / "deck_names.json"
        if not published.is_file():
            print(
                f"--publish: {repo} holds no deck_names.json yet; the first publish names "
                "--previous (the bundled copy: --previous "
                "src/mtga_tracker/assets/deck_names.json); nothing was built.",
                file=sys.stderr,
            )
            return 2
        source = str(published)
    elif source is None:
        source = DECK_NAMES_URL

    try:
        previous = read_previous(source)
    except PreviousError as exc:
        print(f"Build stopped: {exc}", file=sys.stderr)
        return 1

    today = date.today().isoformat()
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        formats_dir = builder.download_formatdata(work / "formatdata")
        not_ready: List[Tuple[str, str]] = []
        try:
            ladder = builder.fetch_ladder(
                make_scraper(),
                not_ready=not_ready,
                have_periods=builder.period_ids(previous),
            )
        except (ScrapeError, ValueError, requests.RequestException) as exc:
            print(f"Build refused: reading the ladder failed: {exc}", file=sys.stderr)
            return 1
        for pool, event in not_ready:
            print(f"Not ready this run: {event} ({pool}); the source has not computed it.")
        names = builder.ladder_card_names(ladder)
        card_db = builder.open_card_database()
        facts = builder.card_facts(names, formats_dir, card_db)
        card_info = builder.card_info_for(names, card_db)
        held_back: List[Tuple[str, str]] = []
        left_out: List[Tuple[str, str]] = []
        try:
            data = builder.build(
                ladder,
                formats_dir,
                RULES_DIR,
                previous,
                today,
                facts,
                card_info,
                log=print,
                held_back=held_back,
                left_out=left_out,
            )
        except builder.BuildRefused as exc:
            print(f"Build refused: {exc}", file=sys.stderr)
            return 1
        for pool, reason in held_back:
            kept = ((previous or {}).get("formats") or {}).get(pool, {}).get("periods")
            note = "its previous periods are kept" if kept else "no previous periods"
            print(f"Held back {pool}: {reason}; {note}.")
        for pool, reason in left_out:
            print(f"Left out for {pool}: {reason}.")

        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        try:
            # The tracker's own reader, size cap included: build() checks the data only.
            deck_names.parse_bytes(text.encode("utf-8"))
        except deck_names.DeckFileError as exc:
            print(f"Build refused: the reader refuses the new file: {exc}", file=sys.stderr)
            return 1
        _write_atomic(args.out, text)
        print(f"Wrote {args.out} ({len(text.encode('utf-8')):,} bytes).")
        if args.bundle:
            _write_atomic(BUNDLE_PATH, text)
            print(f"Wrote {BUNDLE_PATH}.")
        if repo is not None:
            note = work / "SOURCES.txt"
            note.write_text(sources_note(today, formats_dir), encoding="utf-8")
            files = {"deck_names.json": args.out, "SOURCES.txt": note}
            try:
                changed = builder.publish_git(files, repo, f"deck_names.json built {today}")
            except Exception as exc:
                print(f"Publish failed: {exc}", file=sys.stderr)
                return 1
            if changed:
                print(f"Pushed deck_names.json and SOURCES.txt from {repo}.")
            else:
                print("The published file is already this one; nothing new to push.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
