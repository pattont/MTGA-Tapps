#!/usr/bin/env python3
"""Build the deck-names file the tracker downloads, check it, and optionally upload it.

Run by the maintainer (weekly, from launchd: see
``scripts/com.tappstracker.decknames.plist.example``), never by CI or a tracker.

    venv/bin/python scripts/build_deck_names.py                     # ./deck_names.json
    venv/bin/python scripts/build_deck_names.py --previous none     # start fresh
    venv/bin/python scripts/build_deck_names.py --bundle            # also the app's copy
    venv/bin/python scripts/build_deck_names.py --publish           # and upload it

The build starts from the previous file (by default the published one; a failed
download stops the build, and the first run says ``--previous none``), reads the
ladder lists and MTGOFormatData, and checks the result before writing anything. A
refused build prints why, changes nothing and exits 1. A format whose new lists fail
the known-answer check is held back (it keeps the previous file's lists): the build
prints one line for it and goes on. ``--publish`` reads the
bucket's token from ``~/.config/tapps-tracker/deck-names-r2.env`` and uploads
``deck_names.json`` and a ``SOURCES.txt`` note; without that file it stops before
doing anything else and exits 2. Uploading needs boto3 (``pip install -e .[deckdata]``).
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
from typing import Any, Dict, List, Optional, Tuple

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
ENV_KEYS = ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET")


class PreviousError(Exception):
    """The previous file could not be read."""


def env_path() -> Path:
    return Path.home() / ".config" / "tapps-tracker" / "deck-names-r2.env"


def read_env(path: Path) -> Optional[Dict[str, str]]:
    """The bucket settings (``KEY=value`` lines), or None when the file or a key is
    missing."""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    env: Dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip("'\"")
    if any(not env.get(key) for key in ENV_KEYS):
        return None
    return env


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
        default=DECK_NAMES_URL,
        help="path or URL of the last file (default: the published one); none starts fresh",
    )
    parser.add_argument("--bundle", action="store_true", help="also write the app's bundled copy")
    parser.add_argument("--publish", action="store_true", help="upload the file to the bucket")
    args = parser.parse_args(argv)

    env = None
    if args.publish:
        env = read_env(env_path())
        if env is None:
            print(
                f"--publish needs {env_path()} with {', '.join(ENV_KEYS)}; nothing was built.",
                file=sys.stderr,
            )
            return 2

    try:
        previous = read_previous(args.previous)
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
        if env is not None:
            note = work / "SOURCES.txt"
            note.write_text(sources_note(today, formats_dir), encoding="utf-8")
            try:
                builder.upload_r2({"SOURCES.txt": note, "deck_names.json": args.out}, env)
            except Exception as exc:
                print(f"Upload failed: {exc}", file=sys.stderr)
                return 1
            print(f"Uploaded deck_names.json and SOURCES.txt to {env['R2_BUCKET']}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
