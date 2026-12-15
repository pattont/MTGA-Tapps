"""Read-only inputs for the Deck Finder estimate. No collection scan or export."""

import re
import sqlite3
import unicodedata
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

from .card_database import CardDatabase

_TIERS = {2: "common", 3: "uncommon", 4: "rare", 5: "mythic"}


def _key(name: str) -> str:
    face = name.split(" // ", 1)[0].strip()
    return unicodedata.normalize("NFC", face).casefold().removeprefix("a-").replace("’", "'")


@lru_cache(maxsize=1)
def _rarities(path: Path, modified: int) -> Dict[str, str]:
    """Lowest printed Arena rarity per English front face, refreshed on DB changes."""
    with closing(CardDatabase._connect_mtga_db(path)) as conn:
        rows = conn.execute(
            """
            SELECT l.Loc, MIN(c.Rarity)
            FROM Cards c JOIN Localizations_enUS l ON c.TitleId = l.LocId
            WHERE c.IsPrimaryCard = 1 AND c.IsToken = 0 AND c.Rarity BETWEEN 2 AND 5
            GROUP BY l.Loc
            """
        )
        tiers: Dict[str, int] = {}
        for title, rarity in rows:
            if title and rarity in _TIERS:
                name = _key(re.sub(r"<[^>]*>", "", title))
                tiers[name] = min(tiers.get(name, rarity), rarity)
        return {name: _TIERS[tier] for name, tier in tiers.items()}


def inputs(db_path: Optional[Path], names: Iterable[str]) -> Dict[str, Any]:
    from .collection_api import _arena_card_db_path, _readonly_conn
    from .dashboard import _latest_inventory

    path = _arena_card_db_path()
    try:
        rarities = _rarities(path, path.stat().st_mtime_ns) if path else {}
    except (OSError, sqlite3.Error):
        rarities = {}
    try:
        with closing(_readonly_conn(db_path)) as conn:
            inventory = _latest_inventory(conn)
    except sqlite3.Error:
        inventory = None
    # Send just the opened list, keeping the spelling its rows use.
    return {
        "rarities": {name: rarities[key] for name in names if (key := _key(name)) in rarities},
        "inventory": inventory,
    }
