"""Dashboard endpoints for the MTGA collection exporter.

A background job scans MTGA's memory (via ``collection_export``), the raw
``{arena_id: quantity}`` result is cached briefly, and each format is written
from that cache — so a second export within the cache window skips the scan
(and, on macOS, the admin prompt). The dashboard only serves localhost, so
the produced files are written under DATA_DIR/exports and served back by name.

Endpoints:
- POST /api/collection/scan    {confirm: true}    -> {job} (snapshot only)
- POST /api/collection/export  {format, refresh?} -> {job}
- GET  /api/collection/export?job=<id>            -> job status
- GET  /api/collection/download?file=<name>       -> the exported file
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .paths import DATA_DIR

_JOBS: Dict[str, Dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()

#: The last raw scan result, reused across formats and the ~5-minute window.
_SCAN_CACHE: Dict[str, Any] = {"collection": None, "at": 0.0}
_SCAN_CACHE_LOCK = threading.Lock()
_SCAN_CACHE_TTL = 300.0  # seconds

_VALID_FORMATS = ("json", "csv", "txt", "archidekt")
_JOB_TTL = 900.0


def _exports_dir() -> Path:
    out = DATA_DIR / "exports"
    out.mkdir(parents=True, exist_ok=True)
    return out


def _prune_jobs(now: float) -> None:
    for job_id in [jid for jid, job in _JOBS.items() if job["created"] < now - _JOB_TTL]:
        _JOBS.pop(job_id, None)


def _set(job_id: str, **fields: Any) -> None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is not None:
            job.update(fields)


def _cached_collection(db_path: Path) -> Optional[Dict[int, int]]:
    with _SCAN_CACHE_LOCK:
        collection = _SCAN_CACHE["collection"]
        if (
            collection is not None
            and _SCAN_CACHE.get("db") == db_path
            and (time.monotonic() - _SCAN_CACHE["at"]) < _SCAN_CACHE_TTL
        ):
            return dict(collection)
    return None


def _store_collection(db_path: Path, collection: Dict[int, int]) -> None:
    with _SCAN_CACHE_LOCK:
        _SCAN_CACHE["db"] = db_path
        _SCAN_CACHE["collection"] = dict(collection)
        _SCAN_CACHE["at"] = time.monotonic()


def job_running() -> bool:
    """True while an export job is scanning or writing (the updater waits)."""
    with _JOBS_LOCK:
        return any(job.get("state") == "running" for job in _JOBS.values())


def start_export(db_path: Optional[Path], fmt: str, *, refresh: bool) -> str:
    """Kick off an export job; returns its id."""
    now = time.time()
    job_id = uuid.uuid4().hex
    with _JOBS_LOCK:
        _prune_jobs(now)
        if any(job["state"] == "running" for job in _JOBS.values()):
            raise _ExportError("busy", "A collection scan or export is already running.")
        _JOBS[job_id] = {
            "created": now,
            "started_at": time.monotonic(),
            "duration_seconds": None,
            "warning": None,
            "state": "running",
            "detail": "Starting…",
            "format": fmt,
            "file": None,
            "unique": None,
            "total": None,
            "error_code": None,
        }

    def progress(message: str) -> None:
        _set(job_id, detail=message)

    def run() -> None:
        try:
            _run_export(job_id, db_path, fmt, refresh=refresh, progress=progress)
        except _ExportError as exc:
            _set(job_id, state="error", detail=exc.message, error_code=exc.code)
        except Exception as exc:  # noqa: BLE001 - surface, never crash the server
            _set(job_id, state="error", detail=str(exc), error_code="scan_failed")

    threading.Thread(target=run, name=f"collection-{job_id[:8]}", daemon=True).start()
    return job_id


class _ExportError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _run_export(
    job_id: str,
    db_path: Optional[Path],
    fmt: str,
    *,
    refresh: bool,
    progress,
) -> None:
    from . import collection_export as ce

    from . import backup_api, collection_snapshot, deck_native_api

    db = _resolve_db_path(db_path).expanduser().resolve()
    collection = None if refresh else _cached_collection(db)
    fresh = collection is None
    if collection is None:
        if not recorded_game_count(db_path):
            # The scan finds the collection by matching cards the tracker has
            # already seen; with no games it has nothing to match against.
            raise _ExportError("no_games", _ERROR_TEXT["no_games"])
        if deck_native_api.game_in_progress(db):
            raise _ExportError("in_game", "Finish your game before scanning your collection.")
        if backup_api.restore_in_progress() or deck_native_api.job_active():
            raise _ExportError("busy", "Wait for the current restore or deck transfer to finish.")
        collection = _scan(db_path, progress)
        scanned_at = datetime.now().isoformat()
    else:
        progress("Using the last scan…")

    # A token is never part of the collection; one that slipped through as a
    # stray id would be an odd row in the file.
    tokens = ce.token_arena_ids(_arena_card_db_path())
    if tokens:
        collection = {k: v for k, v in collection.items() if k not in tokens}
    progress(f"Mapping {len(collection)} cards…")
    metadata, rebalanced, arena_db_found = _load_metadata(db_path)
    entries = ce.aggregate(collection, metadata, rebalanced=rebalanced)
    if not entries:
        raise _ExportError(
            "no_collection",
            "The scan returned no cards this tool could name — try again with "
            "Arena's Decks tab open.",
        )

    # A linked Alchemy id may lack its own metadata but still be included
    # under the original printing. Count only ids absent from the output.
    unmapped = len(collection.keys() - {aid for entry in entries for aid in entry.arena_ids})
    snapshot_warning = None
    if fresh:
        if not arena_db_found:
            snapshot_warning = "Arena’s card database is unavailable. Collection not updated."
        else:
            try:
                collection_snapshot.save(db, entries, scanned_at, unmapped)
            except (OSError, ValueError) as error:
                snapshot_warning = f"Couldn’t save the collection for Deck Finder. {error}"
            else:
                _store_collection(db, collection)

    if fmt == "scan":
        if snapshot_warning:
            raise _ExportError("snapshot_failed", snapshot_warning)
        _set(
            job_id,
            state="done",
            detail="Collection updated.",
            duration_seconds=_duration(job_id),
            unique=len(entries),
            total=sum(e.count for e in entries),
        )
        return

    writer, ext = ce.WRITERS[fmt]
    out_dir = _exports_dir()
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    suffix = "_archidekt" if fmt == "archidekt" else ""
    out_path = out_dir / f"mtga_collection_{stamp}{suffix}.{ext}"
    unresolved_ids = 0
    if fmt == "json":
        writer(entries, out_path, database_size=len(metadata), now=datetime.now().isoformat())
    elif fmt == "archidekt":
        # Resolve Scryfall IDs through the batch endpoint (75 cards/request,
        # ~10 requests/sec) with a local cache, so a full collection is a few
        # seconds of lookups once and offline afterwards.
        scryfall_ids = ce.resolve_scryfall_ids(
            entries,
            cache_path=DATA_DIR / "scryfall_id_cache.json",
            progress=progress,
        )
        unresolved_ids = sum(1 for e in entries if not scryfall_ids.get(ce._entry_cache_key(e)))
        writer(entries, out_path, scryfall_ids=scryfall_ids)
    else:
        writer(entries, out_path)

    total = sum(e.count for e in entries)
    warnings = [snapshot_warning] if snapshot_warning else []
    if unmapped:
        noun = "entry" if unmapped == 1 else "entries"
        warnings.append(
            f"Incomplete export. The tracker skipped {unmapped:,} collection "
            f"{noun} it couldn’t identify."
        )
    if unresolved_ids:
        warnings.append(
            f"{unresolved_ids:,} of {len(entries):,} cards have no Scryfall ID "
            "(new cards, or Scryfall was unreachable) — those rows still "
            "import by name and set."
        )
    if not arena_db_found:
        # Without Arena's card DB the export is silently degraded: no set
        # codes, and cards the tracker has never seen are dropped for want of
        # a name. Say so instead of presenting a fraction as the whole.
        warnings.append(
            "Arena's card database wasn't found, so set codes are missing "
            "and only cards this tracker has seen could be named — the scan "
            f"itself found {len(collection):,} cards."
        )
    warning = " ".join(warnings) or None
    _set(
        job_id,
        state="done",
        detail=f"Exported {len(entries):,} unique cards ({total:,} total).",
        file=out_path.name,
        unique=len(entries),
        total=total,
        duration_seconds=_duration(job_id),
        warning=warning,
    )


def _duration(job_id: str) -> Optional[float]:
    with _JOBS_LOCK:
        started = _JOBS.get(job_id, {}).get("started_at")
    return round(time.monotonic() - started, 1) if started is not None else None


def _scan(db_path: Optional[Path], progress) -> Dict[int, int]:
    """Run the scan — directly on Windows, via an elevated helper on macOS."""
    from . import collection_export as ce

    if sys.platform == "darwin":
        return _scan_macos_elevated(db_path, progress)

    import sqlite3

    progress("Attaching to MTG Arena…")
    token_ids = ce.token_arena_ids(_arena_card_db_path())
    conn = _readonly_conn(db_path)
    try:
        return ce.scan_collection(conn, progress=progress, token_ids=token_ids)
    except ce.ProcessNotFound:
        raise _ExportError("arena_not_running", _ERROR_TEXT["arena_not_running"])
    except PermissionError:
        raise _ExportError("permission_denied", _ERROR_TEXT["permission_denied"])
    except ce.CollectionNotFound as exc:
        raise _ExportError("no_collection", _no_collection_text(exc))
    except sqlite3.Error as exc:
        raise _ExportError("scan_failed", f"Database error: {exc}")
    finally:
        conn.close()


def _scan_macos_elevated(db_path: Optional[Path], progress) -> Dict[int, int]:
    """Run the scanner as an admin helper via osascript, read its JSON output.

    macOS blocks reading another process's memory without elevation, so the
    scan can't run inside the (unprivileged) dashboard. osascript shows the
    native password dialog and runs only the scanner elevated; the raw result
    lands in a temp file the dashboard then owns.
    """
    resolved_db = str(_resolve_db_path(db_path))
    out_fd, out_name = tempfile.mkstemp(prefix="mtga-collection-", suffix=".json")
    os.close(out_fd)
    card_db = _arena_card_db_path()
    command = _scan_helper_command(resolved_db, out_name, card_db=str(card_db) if card_db else None)
    inner = " ".join(_sh_quote(part) for part in command)
    env_prefix = ""
    src_root = _module_src_root()
    if src_root:
        env_prefix = f"PYTHONPATH={_sh_quote(src_root)} "
    script = (
        'do shell script "'
        + (env_prefix + inner).replace("\\", "\\\\").replace('"', '\\"')
        + '" with administrator privileges'
    )
    progress_name = out_name + ".progress"
    try:
        open(progress_name, "w").close()
    except OSError:
        pass

    progress("Waiting for the macOS administrator prompt…")
    try:
        proc = subprocess.Popen(
            ["osascript", "-e", script],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except OSError:
        _cleanup(out_name)
        _cleanup(progress_name)
        raise _ExportError("scan_failed", "Couldn't launch the elevated scan.")

    # Poll the sidecar the helper writes so the UI shows real progress while
    # the (blocking) elevated command runs. A full deep scan of a large
    # collection can genuinely take several minutes.
    deadline = time.monotonic() + 900.0
    last = None
    while proc.poll() is None:
        line = _read_text(progress_name)
        if line and line != last:
            last = line
            progress(line)
        if time.monotonic() > deadline:
            proc.kill()
            _cleanup(out_name)
            _cleanup(progress_name)
            raise _ExportError("scan_failed", "The scan timed out.")
        time.sleep(0.3)
    stdout, stderr = proc.communicate()

    if proc.returncode != 0:
        _cleanup(out_name)
        _cleanup(progress_name)
        combined = f"{stdout}\n{stderr}".lower()
        if "-128" in combined or "user canceled" in combined or "cancelled" in combined:
            raise _ExportError("permission_denied", _ERROR_TEXT["permission_denied"])
        code = _parse_helper_error(stderr)
        if code == "no_collection":
            from . import collection_export as ce

            details = ce.CollectionNotFound.from_details(_helper_error_details(stderr))
            raise _ExportError(code, _no_collection_text(details))
        raise _ExportError(code, _ERROR_TEXT.get(code, "The scan failed."))

    progress("Reading the scan result…")
    try:
        with open(out_name, "r", encoding="utf-8") as handle:
            raw = json.load(handle)
    except (OSError, ValueError):
        _cleanup(out_name)
        _cleanup(progress_name)
        raise _ExportError("scan_failed", "The scan produced no readable output.")
    _cleanup(out_name)
    _cleanup(progress_name)
    return {int(k): int(v) for k, v in raw.items()}


def _read_text(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return handle.read().strip()
    except OSError:
        return ""


def _parse_helper_error(stderr: str) -> str:
    for line in (stderr or "").splitlines():
        if line.startswith("ERROR "):
            token = line.split()[1] if len(line.split()) > 1 else "scan_failed"
            return token
    return "scan_failed"


def _helper_error_details(stderr: str) -> str:
    """The text after `ERROR <code>` on the helper's error line."""
    for line in (stderr or "").splitlines():
        if line.startswith("ERROR "):
            return " ".join(line.split()[2:])
    return ""


def _no_collection_text(exc) -> str:
    """The not-found message plus what the scan saw, for bug reports."""
    try:
        summary = exc.summary()
    except Exception:  # noqa: BLE001 - details are a bonus, never a crash
        summary = ""
    return f"{_ERROR_TEXT['no_collection']} {summary}".strip()


_ERROR_TEXT = {
    "no_games": "Play a game with the tracker running first — the export finds your collection by the cards it has seen you play.",
    "arena_not_running": "MTG Arena isn't running — launch it and open the Decks tab, then try again.",
    "permission_denied": "The administrator prompt was cancelled — the scan can't run without it.",
    "no_collection": "Couldn't find your collection in Arena's memory — open the Decks tab in Arena so it loads, then try again.",
    "db_unreadable": "Couldn't read the tracker database for the scan.",
    "scan_failed": "The scan failed. Make sure Arena is running with the Decks tab open, then try again.",
}


def _load_metadata(
    db_path: Optional[Path],
) -> Tuple[Dict[int, Tuple[str, str, str]], Dict[int, int], bool]:
    """arena_id -> (name, set, collector) from Arena's card DB, plus a
    display-name fallback from the tracker's own recorded cards.

    Returns (metadata, rebalanced, arena_db_found), where rebalanced maps each
    Alchemy A- id to its original card's id. Passing the Player.log path matters:
    Arena announces its own install directory in the log head, which is the
    only discovery signal that works for every install location (custom
    drives, standalone installs) — without it, a non-default Windows install
    silently exports with no set codes and only tracker-seen names.
    """
    from .card_database import CardDatabase

    log_path = None
    try:
        from .log_parser import MTGALogParser

        log_path = MTGALogParser._find_log_path()
    except Exception:
        log_path = None

    metadata: Dict[int, Tuple[str, str, str]] = {}
    rebalanced: Dict[int, int] = {}
    arena_db_found = False
    try:
        card_db = CardDatabase(log_path=log_path)
        arena_index = card_db.export_index_by_arena_id()
        arena_db_found = bool(arena_index)
        metadata.update(arena_index)
        rebalanced = card_db.rebalance_links_by_arena_id()
    except Exception:
        pass

    # Backfill names for ids the Arena DB missed but the tracker has seen.
    import sqlite3

    try:
        conn = _readonly_conn(db_path)
    except sqlite3.Error:
        return metadata, rebalanced, arena_db_found
    try:
        for arena_id, name in conn.execute(
            "SELECT DISTINCT arena_id, display_name FROM game_deck_cards WHERE arena_id IS NOT NULL"
        ):
            try:
                aid = int(arena_id)
            except (TypeError, ValueError):
                continue
            if aid not in metadata and name:
                metadata[aid] = (str(name), "", "")
    except sqlite3.Error:
        pass
    finally:
        conn.close()
    return metadata, rebalanced, arena_db_found


def _arena_card_db_path() -> Optional[Path]:
    """Arena's Raw_CardDatabase, found as ``_load_metadata`` finds it; None
    when it can't be found (the scan then runs without its token check)."""
    try:
        from .card_database import CardDatabase

        log_path = None
        try:
            from .log_parser import MTGALogParser

            log_path = MTGALogParser._find_log_path()
        except Exception:
            log_path = None
        return CardDatabase(log_path=log_path)._resolve_mtga_db_path()
    except Exception:
        return None


def _resolve_db_path(db_path: Optional[Path]) -> Path:
    if db_path is not None:
        return Path(db_path)
    return DATA_DIR / "mtga_tracker.sqlite3"


def recorded_game_count(db_path: Optional[Path]) -> Optional[int]:
    """How many games the tracker database holds; None when it can't be read."""
    import sqlite3

    try:
        conn = _readonly_conn(db_path)
    except sqlite3.Error:
        return None
    try:
        return int(conn.execute("SELECT COUNT(*) FROM games").fetchone()[0])
    except sqlite3.Error:
        return None
    finally:
        conn.close()


def _readonly_conn(db_path: Optional[Path]):
    import sqlite3

    resolved = _resolve_db_path(db_path)
    return sqlite3.connect(f"file:{Path(resolved).as_posix()}?mode=ro", uri=True)


def _scan_helper_command(
    db_path: str, out_path: str, *, card_db: Optional[str] = None
) -> List[str]:
    """argv for the elevated scan helper. A frozen build's sys.executable is
    the tracker binary itself, which has no ``-m``; it takes the scan flag.
    ``card_db`` is Arena's card DB, found here (the helper runs as root, whose
    home is not the player's), from which the helper reads the token ids."""
    from .collection_export import COLLECTION_SCAN_FLAG

    scan_args = ["--scan-json", db_path, out_path]
    if card_db:
        scan_args += ["--card-db", card_db]
    if getattr(sys, "frozen", False):
        return [sys.executable, COLLECTION_SCAN_FLAG, *scan_args]
    return [sys.executable or "python3", "-m", "mtga_tracker.collection_export", *scan_args]


def _module_src_root() -> Optional[str]:
    """The directory that must be on PYTHONPATH for the helper to import the
    package when running from source (a no-op inside a frozen build)."""
    if getattr(sys, "frozen", False):
        return None
    here = Path(__file__).resolve().parent.parent
    return str(here)


def _sh_quote(value: str) -> str:
    return "'" + value.replace("'", "'\\''") + "'"


def _cleanup(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


# --- HTTP surface -----------------------------------------------------------


def handle_post(
    path: str, payload: Dict[str, Any], db_path: Optional[Path]
) -> Optional[Tuple[int, Dict[str, Any]]]:
    if path == "/api/collection/scan":
        from .settings_api import _platform_info

        if payload.get("confirm") is not True:
            return 400, {"error": "Confirm the collection scan."}
        if not _platform_info()["collection_export"]:
            return 409, {"error": "Collection scans require macOS or Windows."}
        fmt = "scan"
    elif path == "/api/collection/export":
        fmt = str(payload.get("format") or "").strip().lower()
        if fmt not in _VALID_FORMATS:
            return 400, {"error": f"Unknown format: {fmt!r}"}
    else:
        return None
    try:
        job_id = start_export(db_path, fmt, refresh=fmt == "scan" or bool(payload.get("refresh")))
    except _ExportError as exc:
        return 409, {"error": exc.message}
    return 202, {"job": job_id, **_job_payload(job_id)}


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Optional[Path]
) -> Optional[Tuple[int, Dict[str, Any]]]:
    if path == "/api/collection/export":
        job_id = (query.get("job") or [""])[0]
        payload = _job_payload(job_id)
        if payload is None:
            return 404, {"error": "unknown job"}
        return 200, payload
    if path == "/api/collection/download":
        return _download(query)
    return None


def _job_payload(job_id: str) -> Optional[Dict[str, Any]]:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is None:
            return None
        return {
            "state": job["state"],
            "detail": job["detail"],
            "format": job["format"],
            "file": job["file"],
            "unique": job["unique"],
            "total": job["total"],
            "duration_seconds": job.get("duration_seconds"),
            "warning": job.get("warning"),
            "error_code": job["error_code"],
        }


def _download(query: Dict[str, List[str]]) -> Tuple[int, Dict[str, Any]]:
    """Validate a filename against the exports dir (no traversal) and return
    its bytes via a sentinel the dashboard turns into a file response."""
    name = (query.get("file") or [""])[0]
    out_dir = _exports_dir()
    target = (out_dir / name).resolve()
    if target.parent != out_dir.resolve() or not target.is_file():
        return 404, {"error": "file not found"}
    return 200, {"_file": str(target)}
