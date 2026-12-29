"""Short-lived, on-demand deck reads. No site dependencies on the picker path."""

from __future__ import annotations

import threading
import time
from concurrent.futures import CancelledError, ThreadPoolExecutor
from contextvars import ContextVar, copy_context


cancel_event: ContextVar[threading.Event | None] = ContextVar("deck_cancel", default=None)


def check_cancelled() -> None:
    event = cancel_event.get()
    if event is not None and event.is_set():
        raise CancelledError()


class FetchCache:
    """Bound successful reads by age and count. No timer or persistent storage."""

    def __init__(self, capacity=128, ttl=600.0):
        self.capacity = capacity
        self.ttl = ttl
        self._entries = {}
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            entry = self._entries.get(key)
            if entry and entry[0] > time.monotonic():
                return entry[1]
            self._entries.pop(key, None)
            return None

    def __setitem__(self, key, value):
        check_cancelled()
        with self._lock:
            self._entries.pop(key, None)
            if value is None:
                return
            if len(self._entries) >= self.capacity:
                del self._entries[next(iter(self._entries))]
            self._entries[key] = (time.monotonic() + self.ttl, value)

    def items(self):
        with self._lock:
            now = time.monotonic()
            return [(k, value) for k, (until, value) in self._entries.items() if until > now]

    def clear(self):
        with self._lock:
            self._entries.clear()

    def __bool__(self):
        return bool(self.items())


def parallel_reads(read, items, workers=3):
    """Read independent pages in bounded batches, returning them in source order."""
    check_cancelled()
    if len(items) < 2:
        return [read(item) for item in items]
    results = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for i in range(0, len(items), workers):
            check_cancelled()
            batch = [pool.submit(copy_context().run, read, item) for item in items[i : i + workers]]
            results.extend(future.result() for future in batch)
    return results
