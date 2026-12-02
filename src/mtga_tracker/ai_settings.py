"""Settings → AI: the master switch and the review features' switches.

settings.json section "ai". A missing section or key reads as on.
"""

from pathlib import Path
from typing import Optional

SECTION = "ai"
FEATURE_KEYS = {"game": "game_review", "sideboard": "sideboard_plan", "losses": "losses_review"}


def _section(path: Optional[Path]) -> dict:
    from .settings import read_settings_section

    return read_settings_section(SECTION, path)


def master_enabled(path: Optional[Path] = None) -> bool:
    value = _section(path).get("enabled")
    return value if isinstance(value, bool) else True


def feature_enabled(kind: str, path: Optional[Path] = None) -> bool:
    section = _section(path)
    master = section.get("enabled")
    if master is False:
        return False
    value = section.get(FEATURE_KEYS.get(kind, ""))
    return value if isinstance(value, bool) else kind in FEATURE_KEYS
