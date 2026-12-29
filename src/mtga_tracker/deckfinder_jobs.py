"""Deck Finder job lifetime, cooperative cancellation and bounded completion waits."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from concurrent.futures import CancelledError

from mtga_deck_downloader.fetching import cancel_event, check_cancelled

_LOG = logging.getLogger(__name__)
_JOBS = {}
_LOCK = threading.Lock()
_WAITERS = threading.BoundedSemaphore(4)
_WAIT_SECONDS = 1.5


def start_job(runner, note: str, operation: str) -> str:
    job_id = uuid.uuid4().hex
    started = time.monotonic()
    cancel = threading.Event()
    ready = threading.Event()
    job = dict(status="running", note=note, created=started, cancel=cancel, ready=ready)
    with _LOCK:
        for key, old in list(_JOBS.items()):
            if old["created"] < started - 3600:
                old["cancel"].set()
                del _JOBS[key]
        _JOBS[job_id] = job

    def run():
        token = cancel_event.set(cancel)
        try:
            check_cancelled()
            result = runner()
            status = "done"
        except CancelledError:
            status, result = "cancelled", {}
        except Exception as exc:
            status, result = "error", {"error": f"{type(exc).__name__}: {exc}"}
        finally:
            cancel_event.reset(token)
        with _LOCK:
            if cancel.is_set():
                status, result = "cancelled", {}
            job.update(status=status, result=result)
            ready.set()
        _LOG.debug("%s %s in %.0f ms", operation, status, (time.monotonic() - started) * 1000)

    threading.Thread(target=run, name=f"deckfinder-{job_id[:8]}", daemon=True).start()
    return job_id


def cancel_job(job_id: str) -> dict:
    with _LOCK:
        job = _JOBS.get(job_id)
        if job and job["status"] == "running":
            job["cancel"].set()
            job["status"] = "cancelled"
            job["ready"].set()
        return {"status": job["status"] if job else "unknown"}


def job_payload(job_id: str, wait: bool = False) -> dict:
    with _LOCK:
        job = _JOBS.get(job_id)
        if job is None:
            return {"status": "unknown"}
    waited = wait and not job["ready"].is_set() and _WAITERS.acquire(blocking=False)
    if waited:
        try:
            job["ready"].wait(_WAIT_SECONDS)
        finally:
            _WAITERS.release()
    with _LOCK:
        payload = {"status": job["status"], "note": job["note"], **job.get("result", {})}
        if waited:
            payload["waited"] = True
        return payload
