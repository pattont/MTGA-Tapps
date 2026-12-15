"""One replaceable local Arena collection per tracker database, outside backups."""

from __future__ import annotations

import json
import os
import tempfile
import unicodedata
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, Optional, TYPE_CHECKING

if TYPE_CHECKING:
    from .collection_export import CollectionEntry


def card_key(name: str) -> str:
    face = name.split(" // ", 1)[0].strip()
    return unicodedata.normalize("NFC", face).casefold().removeprefix("a-").replace("’", "'")


def _path(db: Path) -> Path:
    path = db.expanduser().resolve()
    return path.with_name(path.name + ".collection.json")


def save(db: Path, entries: Iterable[CollectionEntry], scanned_at: str, unmapped: int) -> None:
    """Use the exporter's de-duplicated printings, then combine sets by card."""
    counts: Counter[str] = Counter()
    for entry in entries:
        if entry.count > 0 and entry.name.strip():
            counts[card_key(entry.name)] += entry.count
    if not counts:
        raise ValueError("No owned cards could be identified.")
    path = _path(db)
    data = {"scanned_at": scanned_at, "unmapped": unmapped, "owned": counts}
    temp = tempfile.NamedTemporaryFile(mode="w", dir=path.parent, encoding="utf-8", delete=False)
    try:
        with temp:
            json.dump(data, temp, ensure_ascii=False, separators=(",", ":"))
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def for_deck(db: Path, names: Iterable[str]) -> Optional[Dict[str, Any]]:
    """No scan (or an unreadable one) and a scan with no matches are different."""
    try:
        data = json.loads(_path(db).read_text(encoding="utf-8"))
        datetime.fromisoformat(data["scanned_at"])
        owned = data["owned"]
        unmapped = data["unmapped"]
        if (
            type(unmapped) is not int
            or unmapped < 0
            or not isinstance(owned, dict)
            or not owned
            or any(type(qty) is not int or qty <= 0 for qty in owned.values())
        ):
            return None
        return {
            "scanned_at": data["scanned_at"],
            "unmapped": unmapped,
            "owned": {name: owned.get(card_key(name), 0) for name in names},
        }
    except (OSError, ValueError, TypeError, KeyError):
        return None
