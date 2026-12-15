"""Scheduled backups for the unified app. No timer in a dashboard-only process."""

from __future__ import annotations

import hashlib
import sys
import threading
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, Optional

from . import backup, settings

INTERVALS = {"daily": 1, "weekly": 7}
RETENTION = (7, 14, 30)
# Restore/merge take this same lock while replacing or combining histories.
OPERATION = threading.Lock()


def _identity(db: Path, section: Dict[str, Any]) -> str:
    key = f"{section.get('install_id')}|{db.resolve()}"
    return hashlib.sha256(key.encode()).hexdigest()[:16]


def _state_path(db: Path) -> Path:
    return db.with_name(db.name + ".automatic.json")


def status(db: Path, section: Dict[str, Any]) -> Dict[str, Any]:
    schedule = section.get("schedule")
    default = {"frequency": "off", "keep": 7}
    if not isinstance(schedule, dict) or not section.get("folder"):
        return default
    if schedule.get("id") != _identity(db, section) or schedule.get("folder") != section["folder"]:
        return default
    freq, keep = schedule.get("frequency"), schedule.get("keep")
    if freq not in ("daily", "weekly") or type(keep) is not int or keep not in RETENTION:
        return default
    state = settings.read_settings_section("automatic", _state_path(db))
    if state.get("folder") != section["folder"] or state.get("id") != schedule["id"]:
        state = {}
    return {
        "frequency": freq,
        "keep": keep,
        "last": state.get("last"),
        "error": state.get("error"),
    }


def configure(db: Path, payload: Dict[str, Any]) -> Dict[str, Any]:
    frequency, keep = payload.get("frequency"), payload.get("keep")
    if frequency not in ("off", "daily", "weekly") or type(keep) is not int or keep not in RETENTION:
        raise backup.BackupError("Choose a schedule and how many backups to keep.")
    path = backup._settings_path()
    section = backup.backup_settings(path)
    folder = section.get("folder")
    schedule = None
    if frequency != "off":
        if not folder or not Path(folder).is_absolute():
            raise backup.BackupError("Set an absolute backup folder first.")
        section["install_id"] = backup.install_id(path)
        schedule = {
            "frequency": frequency,
            "keep": keep,
            "id": _identity(db, section),
            "folder": folder,
        }
    settings.merge_settings_section("backup", {"schedule": schedule}, path)
    return status(db, backup.backup_settings(path))


def _prune(folder: Path, tag: str, current: Path, keep: int, owner: str) -> None:
    # Only our own exact file names and manifests. Never trust a path from a manifest.
    older = []
    for candidate in folder.glob(f"TappsTracker-*-{tag}{backup.BACKUP_SUFFIX}"):
        if candidate == current or candidate.is_symlink() or not candidate.is_file():
            continue
        try:
            info = backup.read_manifest(candidate)
            if info.get("install_id") != owner or info.get("tag") != tag:
                continue
            when = datetime.fromisoformat(info["exported_at"])
            if candidate.name == backup.backup_file_name(info["machine"], when, tag):
                older.append((info["exported_at"], candidate))
        except (backup.BackupError, KeyError, TypeError, ValueError, OSError):
            continue
    for _, candidate in sorted(older, reverse=True)[keep - 1 :]:
        candidate.unlink()


def run_due(db: Path, today: Optional[date] = None) -> None:
    from . import live_api

    section = backup.backup_settings()
    config = status(db, section)
    if config["frequency"] == "off":
        return
    day = today or date.today()
    last = config.get("last")
    if last and day < date.fromisoformat(last) + timedelta(days=INTERVALS[config["frequency"]]):
        return
    if not OPERATION.acquire(blocking=False):
        return
    try:
        if live_api.game_activity(db).get("tracker") == "live":
            return
        owner = section["install_id"]
        identity = _identity(db, section)
        folder = Path(section["folder"])
        tag = f"auto-{identity}"
        state = {"id": identity, "folder": str(folder), "last": last, "error": None}
        try:
            if not folder.parent.is_dir():
                raise backup.BackupError("The backup destination is unavailable.")
            result = backup.export_backup(
                db, folder, include_keys=False, record=False, tag=tag, verify=True
            )
            state["last"] = day.isoformat()
            # A new choice during compression must never trigger the old retention policy.
            if section.get("schedule") == backup.backup_settings().get("schedule"):
                _prune(folder, tag, Path(result["path"]), config["keep"], owner)
        except Exception as exc:
            state["error"] = str(exc) or type(exc).__name__
        settings.merge_settings_section("automatic", state, _state_path(db))
    finally:
        OPERATION.release()


def start(db: Path) -> threading.Event:
    stop = threading.Event()

    def watch() -> None:
        delay = 30
        while not stop.wait(delay):
            try:
                run_due(db)
            except Exception as exc:
                print(f"Automatic backup check failed: {exc}", file=sys.stderr)
            delay = 300

    threading.Thread(target=watch, name="scheduled-backup", daemon=True).start()
    return stop
