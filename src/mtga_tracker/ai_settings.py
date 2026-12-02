"""Settings → AI: the master switch, the review features' switches and the
local-model limits (settings.json section "ai").

The provider, its key and model, and Deck AI's own switch stay in the
"deck_ai" section, as before: nothing migrates. A missing section or key
reads as its default, so AI is on for every install until the player turns
it off; a provider still has to be set up before anything is sent.

- Deck AI's effective state is ``ai.enabled`` and ``DECK_LLM_ENABLED``
  (``deck_llm.is_deck_llm_enabled``).
- A review feature's effective state is ``ai.enabled`` and its own key
  (``feature_enabled``).

The master switch is a consent choice, like the key: Restore defaults leaves
it as it is (``restore_defaults``).
"""

from pathlib import Path
from typing import Any, Dict, Optional

SECTION = "ai"
DEFAULTS: Dict[str, Any] = {
    "enabled": True,
    "game_review": True,
    "sideboard_plan": True,
    "losses_review": True,
    "local_context_tokens": 4096,
    "local_timeout_seconds": 600,
}
# No price switch: the master switch stops the price lookup (ai_prices).
FEATURE_KEYS = {"game": "game_review", "sideboard": "sideboard_plan", "losses": "losses_review"}
CONTEXT_CHOICES = (4096, 8192, 16384, 32768)
TIMEOUT_CHOICES = (120, 300, 600, 1200)

_BOOLEAN_KEYS = ("enabled", "game_review", "sideboard_plan", "losses_review")
_CHOICES = {"local_context_tokens": CONTEXT_CHOICES, "local_timeout_seconds": TIMEOUT_CHOICES}


def _valid(key: str, value: Any) -> bool:
    if key in _BOOLEAN_KEYS:
        return isinstance(value, bool)
    if key in _CHOICES:
        return not isinstance(value, bool) and isinstance(value, int) and value in _CHOICES[key]
    return False


def load(path: Optional[Path] = None) -> Dict[str, Any]:
    """The section with every key: a missing or invalid value reads as its default."""
    from .settings import read_settings_section

    section = read_settings_section(SECTION, path)
    return {
        key: section[key] if key in section and _valid(key, section[key]) else default
        for key, default in DEFAULTS.items()
    }


def save(changes: Dict[str, Any], path: Optional[Path] = None) -> Dict[str, Any]:
    """Save some of the keys; ValueError for an unknown key, a bad value or no change.
    Every other section of settings.json ("deck_ai" included) is left alone."""
    from .settings import merge_settings_section

    if not isinstance(changes, dict) or not changes:
        raise ValueError("Send at least one AI setting to change")
    for key, value in changes.items():
        if key not in DEFAULTS:
            raise ValueError(f"Unknown AI setting {key!r}")
        if not _valid(key, value):
            if key in _CHOICES:
                choices = ", ".join(str(choice) for choice in _CHOICES[key])
                raise ValueError(f"{key!r} must be one of {choices}")
            raise ValueError(f"{key!r} must be a boolean")
    merge_settings_section(SECTION, dict(changes), path)
    return load(path)


def master_enabled(path: Optional[Path] = None) -> bool:
    """Settings → AI's switch: off means nothing is sent to any AI provider."""
    return bool(load(path)["enabled"])


def feature_enabled(kind: str, path: Optional[Path] = None) -> bool:
    """A review feature ("game", "sideboard", "losses"): the master switch and its own."""
    key = FEATURE_KEYS.get(kind)
    if key is None:
        return False
    values = load(path)
    return bool(values["enabled"] and values[key])


def restore_defaults(path: Optional[Path] = None) -> None:
    """Restore defaults' "AI" step: the review switches back on and the local
    limits back to 4,096 tokens and 600 s. The master switch is a consent
    choice and is not changed; nor are the key, provider or models."""
    from .settings import merge_settings_section

    merge_settings_section(
        SECTION, {key: value for key, value in DEFAULTS.items() if key != "enabled"}, path
    )
