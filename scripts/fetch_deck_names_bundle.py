#!/usr/bin/env python3
"""Put the published deck-names file into the app before a release build.

The release workflow runs this on each build machine, before packaging:

    python3 scripts/fetch_deck_names_bundle.py

It downloads the file trackers download (``DECK_NAMES_URL``, built daily on the
Mac Studio), checks it with the tracker's own reader, and writes it over
``src/mtga_tracker/assets/deck_names.json`` when its ``built`` date is not older than
the copy there. Anything else (no answer, a file the reader refuses, an older file)
leaves the committed copy in place and says why: the release goes on with it, since
every tracker downloads the current file at its first launch anyway. ``--strict``
makes those cases fail instead.
"""

import argparse
import os
import sys
import tempfile
import urllib.request
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from mtga_tracker import deck_names  # noqa: E402
from mtga_tracker.deck_names_file import DECK_NAMES_URL, USER_AGENT  # noqa: E402

BUNDLE_PATH = ROOT / "src" / "mtga_tracker" / "assets" / "deck_names.json"
TIMEOUT = 60

Fetcher = Callable[[str], bytes]


def _fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        body = response.read(deck_names.MAX_FILE_BYTES + 1)
    if len(body) > deck_names.MAX_FILE_BYTES:
        raise deck_names.DeckFileError("file is larger than the reader accepts")
    return body


def _bundled_built(path: Path) -> Optional[str]:
    try:
        return deck_names.parse_bytes(path.read_bytes()).built
    except (OSError, deck_names.DeckFileError):
        return None


def _warn(message: str) -> None:
    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") == "true" else "Warning: "
    print(prefix + message)


def refresh(url: str = DECK_NAMES_URL, path: Path = BUNDLE_PATH, fetch: Fetcher = _fetch) -> str:
    """Refresh the bundled copy: "updated", "kept" (the published file is older) or
    "failed" (with a warning printed). Raises only when the new copy cannot be written."""
    current = _bundled_built(path)
    try:
        body = fetch(url)
        published = deck_names.parse_bytes(body).built
    except Exception as exc:  # noqa: BLE001 - any failure keeps the committed copy
        _warn(
            f"deck names: could not use {url} ({type(exc).__name__}: {exc}); "
            f"the app ships the committed copy (built {current})."
        )
        return "failed"
    if current is not None and published < current:
        _warn(
            f"deck names: the published file (built {published}) is older than the "
            f"committed copy (built {current}); the app ships the committed copy."
        )
        return "kept"
    fd, temp = tempfile.mkstemp(dir=str(path.parent), prefix=".deck_names.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(body)
        os.replace(temp, path)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise
    print(
        f"deck names: bundled the published file, built {published} "
        f"({len(body):,} bytes; the committed copy was built {current})."
    )
    return "updated"


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(description="Bundle the published deck-names file.")
    parser.add_argument("--strict", action="store_true", help="fail unless the file is bundled")
    args = parser.parse_args(argv)
    result = refresh()
    return 1 if args.strict and result != "updated" else 0


if __name__ == "__main__":
    sys.exit(main())
