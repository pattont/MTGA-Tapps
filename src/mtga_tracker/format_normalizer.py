"""Canonical queue and format normalization for constructed MTGA matches."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from functools import lru_cache
from typing import Optional

# Arena still uses Explorer in queue and deck identifiers. Keep the internal
# family and deck-names file key stable for both generations of identifiers.
PIONEER_LABEL = "Pioneer"

#: Families whose Bo1/Bo3 split comes from the queue name alone — and can
#: therefore be upgraded when the caller has authoritative knowledge (Arena's
#: matchWinCondition) that the match is actually best-of-three.
_BEST_OF_UPGRADABLE_FAMILIES = frozenset(
    {"standard", "historic", "explorer", "timeless", "alchemy", "direct_challenge", "unknown", "event"}
)


@dataclass(frozen=True)
class NormalizedFormat:
    """Normalized constructed queue/format metadata."""

    raw: str
    label: str
    family: str
    best_of: int
    is_brawl: bool = False
    is_midweek: bool = False


def normalize_match_text(value: Optional[str]) -> str:
    """Normalize strings for loose event/format matching."""
    if not isinstance(value, str):
        return ""
    return "".join(ch for ch in value.lower() if ch.isalnum())


def is_pioneer_queue(value: Optional[str]) -> bool:
    """Only queue identifiers, excluding deck-only attributes and event names."""
    return bool(
        re.fullmatch(
            r"(?:traditional)?(?:pioneer|explorer)(?:play|ranked|ladder)?",
            normalize_match_text(value),
        )
    )


def is_momir_format(value: Optional[str]) -> bool:
    """Return True when Arena metadata identifies a Momir event or format."""
    return "momir" in normalize_match_text(value)


def is_midweek_format(value: Optional[str]) -> bool:
    """Return True when Arena metadata identifies a Midweek Magic event."""
    normalized = normalize_match_text(value)
    return normalized.startswith("mwm") or "midweekmagic" in normalized


def is_welcome_deck_format(value: Optional[str]) -> bool:
    """Return True when Arena metadata identifies a Welcome Deck event.

    Welcome Deck Duels (e.g. "Welcome Deck Duels HOB" / Welcome_Deck_...)
    pit one pre-made deck against another — no deck building, no ladder
    relevance — so they stay out of saved analytics. Matching the
    "welcomedeck" stem keeps ordinary event names containing "welcome"
    alone from being swept up.
    """
    return "welcomedeck" in normalize_match_text(value)


def is_direct_challenge_format(value: Optional[str]) -> bool:
    """Return True when Arena metadata identifies a Direct Challenge (a friend match).

    Matches any Direct Challenge variant (Bo1, Traditional, Brawl), which
    ``normalize_match_format`` may label by its deck format instead.
    """
    normalized = normalize_match_text(value)
    return "directgame" in normalized or "directchallenge" in normalized


def is_jump_in_format(value: Optional[str]) -> bool:
    """Return True when Arena metadata identifies a Jump In! event.

    Covers queue/event identifiers like Jump_In_MSH and Jumpstart variants.
    """
    normalized = normalize_match_text(value)
    return normalized.startswith(("jumpin", "jumpstart"))


def friendly_midweek_label(raw_format: str) -> str:
    """Convert MWM event identifiers into readable Midweek Magic labels."""
    text = re.sub(r"^MWM[_-]?", "", raw_format.strip(), flags=re.IGNORECASE)
    text = re.sub(r"[_-]?\d{8}$", "", text)
    text = re.sub(r"[_-]+", " ", text).strip()
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return f"Midweek Magic - {text}" if text else "Midweek Magic"


def friendly_limited_label(raw_format: str) -> str:
    """Convert limited event identifiers into readable labels."""
    raw = raw_format.strip()
    patterns = (
        (r"^PremierDraft[_-]?", "Premier Draft"),
        (r"^QuickDraft[_-]?", "Quick Draft"),
        (r"^TradDraft[_-]?", "Traditional Draft"),
        (r"^TraditionalDraft[_-]?", "Traditional Draft"),
        (r"^Sealed[_-]?", "Sealed"),
        (r"^Trad[_-]?Sealed[_-]?", "Traditional Sealed"),
        (r"^TraditionalSealed[_-]?", "Traditional Sealed"),
    )
    for pattern, prefix in patterns:
        text = re.sub(pattern, "", raw, flags=re.IGNORECASE)
        if text != raw:
            text = re.sub(r"[_-]?\d{8}$", "", text)
            text = re.sub(r"[_-]+", " ", text).strip()
            text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text)
            text = re.sub(r"\s+", " ", text).strip()
            return f"{prefix} - {text}" if text else prefix
    return raw


def friendly_cube_label(raw_format: str) -> str:
    """Convert CubeDraft event identifiers into familiar Cube names."""
    raw = raw_format.strip()
    traditional = bool(re.match(r"^(?:Trad|Traditional)CubeDraft", raw, re.IGNORECASE))
    text = re.sub(r"^(?:Trad|Traditional)?CubeDraft[_-]?", "", raw, flags=re.IGNORECASE)
    text = re.sub(r"[_-]?\d{8}$", "", text)
    text = re.sub(r"[_-]+", " ", text).strip()
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        label = "Cube Draft"
    elif text.lower().endswith("cube"):
        label = text
    else:
        label = f"{text} Cube"
    return f"Traditional {label}" if traditional else label


def _standard_label(best_of: int, *, ranked: bool) -> str:
    tier = "Ranked" if ranked else "Unranked"
    return f"Standard Best-of-{best_of} ({tier})"


def _prettify_event(raw: str) -> str:
    """Humanize an event identifier: strip date suffixes, split words."""
    text = re.sub(r"[_-]?(?:\d{8}|\d{4})$", "", raw.strip())
    text = re.sub(r"[_-]+", " ", text)
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text)
    return re.sub(r"\s+", " ", text).strip() or raw


def _looks_like_event_identifier(raw: str) -> bool:
    """Recognize future Arena event ids without maintaining a name list.

    Arena's rotating events either include an explicit ``Event`` token or a
    terminal YYYYMMDD date. Stable queues such as Ladder and Play do neither.
    Known modes are normalized before this fallback, so dated draft, Cube,
    Midweek Magic, and similar identifiers retain their specific families.
    """
    words = re.findall(r"[a-z]+|\d+", _prettify_event(raw).casefold())
    return "event" in words or bool(re.search(r"(?:^|[_-])\d{8}$", raw.strip()))


def normalize_match_format(
    raw_format: Optional[str], *, default_best_of: int = 1
) -> NormalizedFormat:
    """Return canonical display metadata for a raw Arena queue/format identifier.

    default_best_of expresses the caller's own knowledge of the match length
    (Arena's matchWinCondition via the tracker's match_type, or the stored
    matches.best_of). When it says 3 but the queue string alone reads as Bo1
    — e.g. a Bo3 match whose format resolved to plain "Historic_Play" — the
    caller's knowledge wins and the result is upgraded to Best-of-3.

    Answers are remembered: the dashboard asks once per game row, and a whole
    history holds only a few dozen distinct identifiers. The result is frozen,
    so sharing one object between callers is safe.
    """
    if (raw_format is None or type(raw_format) is str) and type(default_best_of) is int:
        return _normalize_match_format_cached(raw_format, default_best_of)
    return _normalize_match_format_uncached(raw_format, default_best_of)


@lru_cache(maxsize=4096)
def _normalize_match_format_cached(
    raw_format: Optional[str], default_best_of: int
) -> NormalizedFormat:
    return _normalize_match_format_uncached(raw_format, default_best_of)


def _normalize_match_format_uncached(raw_format, default_best_of) -> NormalizedFormat:
    result = _normalize_match_format_inner(raw_format, default_best_of=default_best_of)
    if (
        default_best_of == 3
        and result.best_of == 1
        and result.family in _BEST_OF_UPGRADABLE_FAMILIES
    ):
        result = replace(
            result, best_of=3, label=result.label.replace("Best-of-1", "Best-of-3")
        )
    return result


def _normalize_match_format_inner(
    raw_format: Optional[str], *, default_best_of: int = 1
) -> NormalizedFormat:
    """normalize_match_format without the caller-knowledge best-of upgrade."""
    raw = raw_format if isinstance(raw_format, str) and raw_format.strip() else "Unknown"
    normalized = normalize_match_text(raw)
    if not normalized or normalized == "unknown":
        best_of = 3 if default_best_of == 3 else 1
        return NormalizedFormat(
            raw="Unknown",
            label="Unknown",
            family="unknown",
            best_of=best_of,
        )
    if normalized.startswith("mwm") or normalized.startswith("midweekmagic"):
        return NormalizedFormat(
            raw=raw,
            label=friendly_midweek_label(raw),
            family="midweek_magic",
            best_of=1,
            is_midweek=True,
        )
    # Arena's Traditional limited queues (TradDraft_*, Trad_Sealed_*) are
    # best-of-three, like Traditional cube drafts below.
    if normalized.startswith(("premierdraft", "quickdraft", "traddraft", "traditionaldraft")):
        traditional = normalized.startswith(("traddraft", "traditionaldraft"))
        return NormalizedFormat(
            raw=raw,
            label=friendly_limited_label(raw),
            family="draft",
            best_of=3 if traditional else 1,
        )
    if normalized.startswith(("sealed", "tradsealed", "traditionalsealed")):
        traditional = normalized.startswith(("tradsealed", "traditionalsealed"))
        return NormalizedFormat(
            raw=raw,
            label=friendly_limited_label(raw),
            family="sealed",
            best_of=3 if traditional else 1,
        )
    if normalized.startswith(("cubedraft", "tradcubedraft", "traditionalcubedraft")):
        traditional = normalized.startswith(("tradcubedraft", "traditionalcubedraft"))
        return NormalizedFormat(
            raw=raw,
            label=friendly_cube_label(raw),
            family="cube",
            best_of=3 if traditional else 1,
        )
    # Arena's Brawl queues (verified against a real log):
    #   Play_Brawl_Historic → the unranked 100-card play queue → "Brawl"
    #   Brawl_Ladder        → the ranked Brawl queue          → "Brawl (Ranked)"
    #   Play_Brawl          → the unranked Standard Brawl queue → "Standard Brawl"
    # Arena's queue picker names the first one just "Brawl" (it was "Historic
    # Brawl" until late 2026), so the label follows; the family keeps its id.
    if "historicbrawl" in normalized or "brawlhistoric" in normalized:
        return NormalizedFormat(
            raw=raw, label="Brawl", family="historic_brawl", best_of=1, is_brawl=True
        )
    if "brawlladder" in normalized or ("brawl" in normalized and "ranked" in normalized):
        return NormalizedFormat(
            raw=raw, label="Brawl (Ranked)", family="brawl", best_of=1, is_brawl=True
        )
    if "standardbrawl" in normalized or "playbrawl" in normalized:
        return NormalizedFormat(
            raw=raw, label="Standard Brawl", family="standard_brawl", best_of=1, is_brawl=True
        )
    if "brawl" in normalized:
        return NormalizedFormat(raw=raw, label="Brawl", family="brawl", best_of=1, is_brawl=True)
    if "directgame" in normalized or "directchallenge" in normalized:
        best_of = 3 if "traditional" in normalized or "bestof3" in normalized else 1
        return NormalizedFormat(
            raw=raw, label="Direct Challenge", family="direct_challenge", best_of=best_of
        )
    if "jumpin" in normalized or "jumpstart" in normalized:
        return NormalizedFormat(raw=raw, label="Jump In!", family="jump_in", best_of=1)
    if "colorchallenge" in normalized or normalized.startswith("npe"):
        return NormalizedFormat(
            raw=raw, label="Color Challenge", family="color_challenge", best_of=1
        )
    # Scheduled and future events keep their own humanized name. The structural
    # fallback handles new rotating event ids without requiring a release for
    # every Arena calendar change.
    if _looks_like_event_identifier(raw) or any(
        token in normalized
        for token in ("arenaopen", "qualifier", "metagamechallenge", "festival", "arenachampionship")
    ):
        best_of = 3 if any(
            token in normalized for token in ("traditional", "bestof3", "bo3", "weekend", "day2")
        ) else 1
        return NormalizedFormat(raw=raw, label=_prettify_event(raw), family="event", best_of=best_of)
    if normalized in {"traditionalstandard", "constructedbestof3", "bestof3", "traditionalladder"}:
        # "Ladder" queues are ranked; Constructed_BestOf3/Play are unranked.
        ranked = "ladder" in normalized
        return NormalizedFormat(
            raw=raw, label=_standard_label(3, ranked=ranked), family="standard", best_of=3
        )
    if normalized in {"standard", "ladder", "play", "constructedbestof1", "bestof1"}:
        ranked = normalized == "ladder"
        best_of = 3 if normalized == "ladder" and default_best_of == 3 else 1
        return NormalizedFormat(
            raw=raw, label=_standard_label(best_of, ranked=ranked), family="standard", best_of=best_of
        )
    if "traditionalstandard" in normalized:
        ranked = "ladder" in normalized
        return NormalizedFormat(
            raw=raw, label=_standard_label(3, ranked=ranked), family="standard", best_of=3
        )
    # Non-Standard constructed families. "Traditional" queues are Best-of-3
    # (e.g. Traditional_Historic_Play) and Ranked/Ladder queues are ranked —
    # mirror the Standard labels so Bo1/Bo3 records don't get lumped together.
    for token, name, family in (
        ("historic", "Historic", "historic"),
        ("explorer", PIONEER_LABEL, "explorer"),
        ("pioneer", PIONEER_LABEL, "explorer"),
        ("timeless", "Timeless", "timeless"),
        ("alchemy", "Alchemy", "alchemy"),
    ):
        if token in normalized and not (token == "historic" and "brawl" in normalized):
            best_of = 3 if "traditional" in normalized or "bestof3" in normalized else 1
            ranked = "ranked" in normalized or "ladder" in normalized
            return NormalizedFormat(
                raw=raw,
                label=f"{name} Best-of-{best_of} ({'Ranked' if ranked else 'Unranked'})",
                family=family,
                best_of=best_of,
            )
    if "standard" in normalized:
        best_of = 3 if "traditional" in normalized or "bestof3" in normalized else 1
        ranked = "ladder" in normalized or "ranked" in normalized
        return NormalizedFormat(
            raw=raw, label=_standard_label(best_of, ranked=ranked), family="standard", best_of=best_of
        )
    # Unknown queue: prettify rather than leaking the raw identifier, and
    # still honor Bo3 markers so future modes get sane match grouping.
    best_of = 3 if "traditional" in normalized or "bestof3" in normalized else 1
    return NormalizedFormat(raw=raw, label=_prettify_event(raw), family="unknown", best_of=best_of)


def format_label(raw_format: Optional[str], *, default_best_of: int = 1) -> str:
    """Return the user-facing label for a raw Arena queue/format identifier."""
    return normalize_match_format(raw_format, default_best_of=default_best_of).label


def trusted_queue_raw(
    format_value: Optional[str], queue: Optional[str], event_name: Optional[str]
) -> Optional[str]:
    """Return the queue/event raw value that should own match format when it is unambiguous."""
    values = [
        value.strip() for value in (event_name, queue) if isinstance(value, str) and value.strip()
    ]
    if values and len(set(values)) == 1:
        raw = values[0]
        normalized = normalize_match_format(raw)
        if normalized.family != "unknown":
            return raw
    if isinstance(format_value, str) and format_value.strip():
        return format_value.strip()
    return None


_BRAWL_POOL_FAMILIES = frozenset({"brawl", "standard_brawl", "historic_brawl"})
_NO_POOL_FAMILIES = frozenset(
    {"draft", "sealed", "cube", "midweek_magic", "jump_in", "color_challenge"}
)


def deck_pool(raw_format: Optional[str]) -> Optional[str]:
    """The deck-names format whose lists and rules name a game's decks, or None.

    Every Brawl queue is ``brawl`` and the Standard queues ``standard``; other
    constructed queues are found by name, Pioneer (formerly Explorer) first. Limited,
    Midweek Magic, Jump In! and Color Challenge have no pool.
    """
    family = normalize_match_format(raw_format).family
    if family in _BRAWL_POOL_FAMILIES:
        return "brawl"
    if family == "standard":
        return "standard"
    if family in _NO_POOL_FAMILIES or not isinstance(raw_format, str):
        return None
    text = raw_format.casefold()
    if "explorer" in text or "pioneer" in text:
        return "explorer"
    for pool in ("historic", "timeless", "alchemy"):
        if pool in text:
            return pool
    return None
