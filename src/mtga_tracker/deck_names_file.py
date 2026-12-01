"""Opponent deck names: which file is in use, its daily download and the switch.

Two copies of the deck-names file can exist: the one bundled in the app
(``assets/deck_names.json``) and one downloaded into the data folder
(``deck_names/deck_names.json``). ``current()`` uses the valid one with the
newer ``built`` date, so an app update with a newer bundled file wins over an
old download, and a damaged download falls back to the bundled copy.

``start_updates`` runs one daemon thread that checks for a new file at most
once a day (``If-None-Match`` with the stored ETag). A new file is parsed
before it replaces the old one, so a bad download never costs the last good
file. A failed check is recorded too and retried the next day.

Settings has a switch (settings.json "deck_names.update", on by default). Off
stops the downloads only: naming goes on with the file already in use.
"""

import json
import os
import sys
import tempfile
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, NamedTuple, Optional, Tuple

from . import deck_names
from .deck_names import DeckFile
from .paths import DATA_DIR

# Published by the maintainer's weekly build (scripts/build_deck_names.py --publish).
DECK_NAMES_URL = (
    "https://raw.githubusercontent.com/pattont/MTGA-Tapps-DeckNames/main/deck_names.json"
)
URL_ENV = "MTGA_TRACKER_DECK_NAMES_URL"
DISABLE_ENV = "MTGA_TRACKER_DISABLE_UPDATES"

#: settings.json section holding the download switch (key ``update``).
SETTINGS_SECTION = "deck_names"
ENABLED_DEFAULT = True

CHECK_EVERY = timedelta(hours=24)
WAKE_SECONDS = 60 * 60
FETCH_TIMEOUT = (10, 60)
USER_AGENT = "TappsTracker (deck names)"

_FILE_NAME = "deck_names.json"
_STATE_NAME = "state.json"


class FetchResult(NamedTuple):
    status: int
    body: bytes
    etag: Optional[str]


# --------------------------------------------------------------------------
# Where things live


def _cache_dir() -> Path:
    return DATA_DIR / "deck_names"


def _bundled_path() -> Path:
    return Path(__file__).resolve().parent / "assets" / _FILE_NAME


def _downloaded_path() -> Path:
    return _cache_dir() / _FILE_NAME


def url() -> str:
    return os.environ.get(URL_ENV) or DECK_NAMES_URL


# --------------------------------------------------------------------------
# The file in use

_LOCK = threading.Lock()
#: (downloaded file's stat key, parsed download) and the parsed bundled copy.
_DOWNLOADED: Optional[Tuple[Any, Optional[DeckFile]]] = None
_BUNDLED: Optional[Tuple[Optional[DeckFile]]] = None


def _read(path: Path) -> Optional[DeckFile]:
    """The parsed copy at ``path``, or None when it is missing or cannot be read
    for any reason (the caller caches the None, so a broken copy is read once)."""
    try:
        return deck_names.parse_bytes(path.read_bytes())
    except Exception as exc:  # noqa: BLE001 - a broken copy is no copy
        if not isinstance(exc, (OSError, deck_names.DeckFileError)):
            print(f"Deck names: could not read {path.name} ({exc})", file=sys.stderr)
        return None


def _stat_key(path: Path) -> Any:
    try:
        stat = path.stat()
    except OSError:
        return None
    return (stat.st_mtime_ns, stat.st_size, stat.st_ino)


def _in_use() -> Tuple[Optional[DeckFile], Optional[str]]:
    """The file in use and where it came from ("downloaded" / "bundled")."""
    global _DOWNLOADED, _BUNDLED
    try:
        with _LOCK:
            if _BUNDLED is None:
                _BUNDLED = (_read(_bundled_path()),)
            bundled = _BUNDLED[0]
            path = _downloaded_path()
            key = _stat_key(path)
            if _DOWNLOADED is None or _DOWNLOADED[0] != key:
                _DOWNLOADED = (key, _read(path) if key is not None else None)
            downloaded = _DOWNLOADED[1]
    except Exception as exc:  # noqa: BLE001 - naming must never break a page or a game
        print(f"Deck names: could not read the file ({exc})", file=sys.stderr)
        return None, None
    if downloaded is not None and (bundled is None or downloaded.built >= bundled.built):
        return downloaded, "downloaded"
    if bundled is not None:
        return bundled, "bundled"
    return None, None


def _downloaded() -> Optional[DeckFile]:
    """The downloaded copy when it parses, else None (cached like ``current``)."""
    global _DOWNLOADED
    try:
        with _LOCK:
            path = _downloaded_path()
            key = _stat_key(path)
            if _DOWNLOADED is None or _DOWNLOADED[0] != key:
                _DOWNLOADED = (key, _read(path) if key is not None else None)
            return _DOWNLOADED[1]
    except Exception:  # noqa: BLE001 - treated as no download
        return None


def _keep_downloaded(deck_file: DeckFile) -> None:
    """Cache the file a check just wrote, so ``current()`` does not read it
    again (possibly at game end, under the write lock)."""
    global _DOWNLOADED
    with _LOCK:
        key = _stat_key(_downloaded_path())
        _DOWNLOADED = (key, deck_file) if key is not None else None


def current() -> Optional[DeckFile]:
    """The deck-names file in use, or None when neither copy is readable."""
    return _in_use()[0]


def version() -> str:
    """The file in use's ``built`` date, or "" (memo keys use it)."""
    deck_file = current()
    return deck_file.built if deck_file is not None else ""


# --------------------------------------------------------------------------
# The Settings switch


def _settings_path() -> Path:
    from .settings import SETTINGS_PATH

    return SETTINGS_PATH


def load_enabled(path: Optional[Path] = None) -> bool:
    """On unless the user turned the deck-names download off in Settings."""
    from .settings import read_settings_section

    value = read_settings_section(SETTINGS_SECTION, path or _settings_path()).get("update")
    return value if isinstance(value, bool) else ENABLED_DEFAULT


def set_enabled(enabled: bool, path: Optional[Path] = None) -> Dict[str, Any]:
    """Turn the daily download on or off; the file in use stays either way."""
    from .settings import merge_settings_section

    merge_settings_section(SETTINGS_SECTION, {"update": bool(enabled)}, path or _settings_path())
    return status(path)


def status(path: Optional[Path] = None) -> Dict[str, Any]:
    deck_file, source = _in_use()
    checked_at = _read_state().get("checked_at")
    return {
        "enabled": load_enabled(path),
        "built": deck_file.built if deck_file is not None else None,
        "source": source,
        "checked_at": checked_at if isinstance(checked_at, str) else None,
    }


# --------------------------------------------------------------------------
# The daily download


def _read_state() -> Dict[str, Any]:
    try:
        data = json.loads((_cache_dir() / _STATE_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _replace(target: Path, raw: bytes) -> None:
    """Write ``raw`` to ``target`` through a temp file in the same folder."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f"{target.stem}-", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw)
        os.replace(temp_name, target)
    finally:
        Path(temp_name).unlink(missing_ok=True)


def _write_state(state: Dict[str, Any]) -> None:
    _replace(_cache_dir() / _STATE_NAME, json.dumps(state).encode("utf-8"))


def _record_check(etag: Optional[str]) -> None:
    state = {"checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    if etag:
        state["etag"] = etag
    try:
        _write_state(state)
    except OSError as exc:
        print(f"Deck names: could not save the check ({exc})", file=sys.stderr)


def _default_fetch(address: str, etag: Optional[str]) -> FetchResult:
    import requests

    headers = {"User-Agent": USER_AGENT}
    if etag:
        headers["If-None-Match"] = etag
    # A redirect is not followed: its 3xx status makes the check "failed".
    with requests.get(
        address, stream=True, timeout=FETCH_TIMEOUT, headers=headers, allow_redirects=False
    ) as response:
        if response.status_code != 200:
            return FetchResult(response.status_code, b"", response.headers.get("ETag"))
        body = bytearray()
        for chunk in response.iter_content(chunk_size=1 << 16):
            body.extend(chunk)
            if len(body) > deck_names.MAX_FILE_BYTES:
                raise deck_names.DeckFileError("file is larger than the reader accepts")
        return FetchResult(200, bytes(body), response.headers.get("ETag"))


_CHECK_LOCK = threading.Lock()


def check_now(fetch: Optional[Callable[[str, Optional[str]], FetchResult]] = None) -> str:
    """Ask for a new file once: "updated", "unchanged", "failed" or "off". Never raises."""
    if not load_enabled():
        return "off"
    with _CHECK_LOCK:
        state = _read_state()
        stored = state.get("etag") if isinstance(state.get("etag"), str) else None
        # Without a downloaded copy that parses a 304 would leave nothing to keep.
        etag = stored if _downloaded() is not None else None
        try:
            result = (fetch or _default_fetch)(url(), etag)
            if result.status == 304:
                _record_check(stored)
                return "unchanged"
            if result.status != 200:
                raise ValueError(f"HTTP {result.status}")
            parsed = deck_names.parse_bytes(result.body)
            _replace(_downloaded_path(), result.body)
            _keep_downloaded(parsed)
        except Exception as exc:  # noqa: BLE001 - keep the last good file, retry tomorrow
            print(f"Deck names: download failed ({type(exc).__name__}: {exc})", file=sys.stderr)
            _record_check(stored)
            return "failed"
        _record_check(result.etag)
        return "updated"


def _due(state: Dict[str, Any], now: datetime) -> bool:
    """A day since the last check, or no readable check time (or one in the future)."""
    try:
        checked = datetime.fromisoformat(str(state["checked_at"]))
    except (KeyError, ValueError):
        return True
    if checked.tzinfo is None:
        checked = checked.replace(tzinfo=timezone.utc)
    return not (now - CHECK_EVERY < checked <= now)


_THREAD: Optional[threading.Thread] = None
_STOP: Optional[threading.Event] = None


def _run(stop: threading.Event, on_new_file: Optional[Callable[[], None]]) -> None:
    while not stop.is_set():
        try:
            if _due(_read_state(), datetime.now(timezone.utc)) and check_now() == "updated":
                if on_new_file is not None:
                    on_new_file()
        except Exception as exc:  # noqa: BLE001 - the thread must outlive one bad check
            print(f"Deck names: update check failed ({exc})", file=sys.stderr)
        stop.wait(WAKE_SECONDS)


def start_updates(on_new_file: Optional[Callable[[], None]] = None) -> bool:
    """Start the daily check on a daemon thread; False when it is already running
    or ``MTGA_TRACKER_DISABLE_UPDATES=1``. The Settings switch is not read here:
    the thread runs either way and each check returns "off" while it is off."""
    global _THREAD, _STOP
    if os.environ.get(DISABLE_ENV) == "1":
        return False
    with _LOCK:
        if _THREAD is not None and _THREAD.is_alive():
            return False
        _STOP = threading.Event()
        _THREAD = threading.Thread(
            target=_run, args=(_STOP, on_new_file), name="deck-names-updates", daemon=True
        )
        _THREAD.start()
    return True


def _reset_for_tests() -> None:
    global _DOWNLOADED, _BUNDLED, _THREAD, _STOP
    with _LOCK:
        thread, stop = _THREAD, _STOP
        _THREAD = _STOP = None
        _DOWNLOADED = _BUNDLED = None
    if stop is not None:
        stop.set()
    if thread is not None:
        thread.join(5)
