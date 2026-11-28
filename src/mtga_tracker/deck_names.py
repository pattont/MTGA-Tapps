"""Opponent deck names: the published file of deck names, read strictly.

The file (schema 1) holds, per format, naming rules, role card lists, the
makeup cut-offs for Aggro / Midrange / Control, and the ladder decks of recent
periods with each card's share. ``parse_file`` turns the decoded JSON into
read-only types and refuses anything outside the format's limits with a
``DeckFileError``; unknown keys and formats are ignored. Pure: no I/O here.
"""

import json
import math
import re
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import Any, Dict, FrozenSet, List, Mapping, Optional, Tuple

SCHEMA = 1
MAX_FILE_BYTES = 8 * 1024 * 1024
FORMAT_KEYS: Tuple[str, ...] = ("standard", "alchemy", "explorer", "historic", "timeless", "brawl")

MAX_PERIODS = 6
MAX_DECKS = 1000
MAX_DECK_CARDS = 400
MAX_RULES = 2000
MAX_ROLES = 50
MAX_NAME = 80
MAX_CARD_NAME = 150
HOLDER_SHARE = 0.10
COLOUR_ORDER = "WUBRG"

_TYPE_SUFFIX_RE = re.compile(r"\s*\([^()]*\)\s*$")


class DeckFileError(ValueError):
    """The deck-names file is damaged or outside the format's limits."""


@dataclass(frozen=True)
class Rule:
    name: str
    color: bool
    own: bool
    all: FrozenSet[str]
    any: Tuple[FrozenSet[str], ...]
    two: Tuple[FrozenSet[str], ...]
    none: FrozenSet[str]

    @property
    def weight(self) -> int:
        return len(self.all) + len(self.any) + len(self.two)


@dataclass(frozen=True)
class LadderDeck:
    name: str
    played: int
    colours: Optional[FrozenSet[str]]
    plain: bool
    cards: Mapping[str, float]


@dataclass(frozen=True)
class Period:
    id: int
    start: str
    end: Optional[str]
    decks: Tuple[LadderDeck, ...]
    holders: Mapping[str, int]


@dataclass(frozen=True)
class Makeup:
    aggro_creatures: float
    aggro_mana: float
    control_creatures: float
    control_creatures_with_spells: float
    control_spells: float
    provisional: bool


@dataclass(frozen=True)
class FormatData:
    rules: Tuple[Rule, ...]
    roles: Mapping[str, FrozenSet[str]]
    makeup: Optional[Makeup]
    periods: Tuple[Period, ...]


@dataclass(frozen=True)
class DeckFile:
    schema: int
    built: str
    sources: Tuple[str, ...]
    formats: Mapping[str, FormatData]


def normalize_card(name: Optional[str]) -> str:
    """A card name as the file spells it: no " (Type)" suffix, front face only,
    trimmed and lower case. ``None`` gives ""."""
    if not name:
        return ""
    text = _TYPE_SUFFIX_RE.sub("", name.strip())
    return text.split(" // ", 1)[0].strip().lower()


def parse_bytes(raw: bytes) -> DeckFile:
    """Read a downloaded file: at most ``MAX_FILE_BYTES``, UTF-8 JSON."""
    if len(raw) > MAX_FILE_BYTES:
        raise DeckFileError(f"file is {len(raw)} bytes, over {MAX_FILE_BYTES}")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        raise DeckFileError(f"not a JSON file: {exc}") from None
    return parse_file(data)


def parse_file(data: Any) -> DeckFile:
    """Turn the decoded JSON into a ``DeckFile`` or raise ``DeckFileError``."""
    top = _dict(data, "file")
    schema = top.get("schema")
    if not _is_int(schema) or schema < 1:
        raise DeckFileError(f"schema: expected a whole number, got {schema!r}")
    if schema > SCHEMA:
        raise DeckFileError(f"schema {schema} is newer than this reader ({SCHEMA})")
    built = _text(top.get("built"), "built", MAX_NAME)
    sources = tuple(
        _text(item, f"sources[{i}]", MAX_NAME)
        for i, item in enumerate(_list(top.get("sources", []), "sources"))
    )
    formats_raw = _dict(top.get("formats", {}), "formats")
    formats = {
        key: _format(formats_raw[key], f"formats.{key}")
        for key in FORMAT_KEYS
        if key in formats_raw
    }
    return DeckFile(schema=schema, built=built, sources=sources, formats=MappingProxyType(formats))


def _format(value: Any, where: str) -> FormatData:
    fmt = _dict(value, where)
    rules_raw = _list(fmt.get("rules", []), f"{where}.rules", MAX_RULES)
    rules = tuple(_rule(item, f"{where}.rules[{i}]") for i, item in enumerate(rules_raw))
    roles_raw = _dict(fmt.get("roles", {}), f"{where}.roles", MAX_ROLES)
    roles = {
        _text(name, f"{where}.roles key", MAX_NAME): _card_set(cards, f"{where}.roles.{name}")
        for name, cards in roles_raw.items()
    }
    makeup = None
    if fmt.get("makeup") is not None:
        makeup = _makeup(fmt["makeup"], f"{where}.makeup")
    periods_raw = _list(fmt.get("periods", []), f"{where}.periods", MAX_PERIODS)
    periods = tuple(_period(item, f"{where}.periods[{i}]") for i, item in enumerate(periods_raw))
    ids = [period.id for period in periods]
    if len(set(ids)) != len(ids):
        raise DeckFileError(f"{where}.periods: period ids repeat: {ids}")
    return FormatData(rules=rules, roles=MappingProxyType(roles), makeup=makeup, periods=periods)


def _rule(value: Any, where: str) -> Rule:
    raw = _dict(value, where)
    any_groups = tuple(
        _card_set(group, f"{where}.any[{i}]", minimum=1)
        for i, group in enumerate(_list(raw.get("any", []), f"{where}.any"))
    )
    two_groups = tuple(
        _card_set(group, f"{where}.two[{i}]", minimum=2)
        for i, group in enumerate(_list(raw.get("two", []), f"{where}.two"))
    )
    rule = Rule(
        name=_text(raw.get("name"), f"{where}.name", MAX_NAME),
        color=_flag(raw.get("color", False), f"{where}.color"),
        own=_flag(raw.get("own", False), f"{where}.own"),
        all=_card_set(raw.get("all", []), f"{where}.all"),
        any=any_groups,
        two=two_groups,
        none=_card_set(raw.get("none", []), f"{where}.none"),
    )
    if rule.weight <= 0:
        raise DeckFileError(f"{where}: a rule needs at least one all, any or two condition")
    return rule


def _makeup(value: Any, where: str) -> Makeup:
    raw = _dict(value, where)

    def share(key: str) -> float:
        number = _number(raw.get(key), f"{where}.{key}")
        if not 0 <= number <= 1:
            raise DeckFileError(f"{where}.{key}: expected a share from 0 to 1, got {number!r}")
        return number

    mana = _number(raw.get("aggro_mana"), f"{where}.aggro_mana")
    if mana < 0:
        raise DeckFileError(f"{where}.aggro_mana: expected 0 or more, got {mana!r}")
    return Makeup(
        aggro_creatures=share("aggro_creatures"),
        aggro_mana=mana,
        control_creatures=share("control_creatures"),
        control_creatures_with_spells=share("control_creatures_with_spells"),
        control_spells=share("control_spells"),
        provisional=_flag(raw.get("provisional", False), f"{where}.provisional"),
    )


def _period(value: Any, where: str) -> Period:
    raw = _dict(value, where)
    period_id = raw.get("id")
    if not _is_int(period_id):
        raise DeckFileError(f"{where}.id: expected a whole number, got {period_id!r}")
    start = _moment(raw.get("start"), f"{where}.start")
    end = None
    if raw.get("end") is not None:
        end = _moment(raw["end"], f"{where}.end")
        if _when(end) <= _when(start):
            raise DeckFileError(f"{where}: end {end} is not after start {start}")
    decks_raw = _list(raw.get("decks", []), f"{where}.decks", MAX_DECKS)
    decks = tuple(_deck(item, f"{where}.decks[{i}]") for i, item in enumerate(decks_raw))
    holders: Dict[str, int] = {}
    for deck in decks:
        for card, card_share in deck.cards.items():
            if card_share >= HOLDER_SHARE:
                holders[card] = holders.get(card, 0) + 1
    return Period(
        id=period_id, start=start, end=end, decks=decks, holders=MappingProxyType(holders)
    )


def _deck(value: Any, where: str) -> LadderDeck:
    raw = _dict(value, where)
    played = raw.get("played")
    if not _is_int(played) or played < 0:
        raise DeckFileError(f"{where}.played: expected a whole number of 0 or more, got {played!r}")
    cards_raw = _dict(raw.get("cards", {}), f"{where}.cards", MAX_DECK_CARDS)
    cards = {}
    for card, card_share in cards_raw.items():
        name = _card(card, f"{where}.cards key")
        number = _number(card_share, f"{where}.cards[{card!r}]")
        if not 0 < number <= 1:
            raise DeckFileError(
                f"{where}.cards[{card!r}]: expected a share above 0 and at most 1, got {number!r}"
            )
        cards[name] = number
    return LadderDeck(
        name=_text(raw.get("name"), f"{where}.name", MAX_NAME),
        played=played,
        colours=_colours(raw.get("colors"), f"{where}.colors"),
        plain=_flag(raw.get("plain", False), f"{where}.plain"),
        cards=MappingProxyType(cards),
    )


def _colours(value: Any, where: str) -> Optional[FrozenSet[str]]:
    if value is None:
        return None
    if not isinstance(value, str):
        raise DeckFileError(f"{where}: expected colour letters or null, got {value!r}")
    in_order = "".join(letter for letter in COLOUR_ORDER if letter in value)
    if value != in_order:
        raise DeckFileError(f"{where}: expected letters of {COLOUR_ORDER} in order, got {value!r}")
    return frozenset(value)


def _card_set(value: Any, where: str, minimum: int = 0) -> FrozenSet[str]:
    cards = _list(value, where)
    names = frozenset(_card(card, f"{where}[{i}]") for i, card in enumerate(cards))
    if len(names) < minimum:
        raise DeckFileError(f"{where}: expected at least {minimum} different cards")
    return names


def _card(value: Any, where: str) -> str:
    return _text(value, where, MAX_CARD_NAME)


def _text(value: Any, where: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise DeckFileError(f"{where}: expected text, got {value!r}")
    if len(value) > limit:
        raise DeckFileError(f"{where}: {len(value)} characters, over {limit}")
    return value


def _moment(value: Any, where: str) -> str:
    text = _text(value, where, MAX_NAME)
    _when(text, where)
    return text


def _when(text: str, where: str = "time") -> datetime:
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        raise DeckFileError(f"{where}: not an ISO time: {text!r}") from None
    if moment.tzinfo is None:
        raise DeckFileError(f"{where}: {text!r} has no time zone")
    return moment


def _number(value: Any, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise DeckFileError(f"{where}: expected a number, got {_show(value)}")
    try:
        number = float(value)
    except OverflowError:
        raise DeckFileError(f"{where}: number too large, got {_show(value)}") from None
    if not math.isfinite(number):
        raise DeckFileError(f"{where}: expected a finite number, got {_show(value)}")
    return number


def _show(value: Any) -> str:
    """A short repr for an error message; a huge int's repr can itself fail."""
    try:
        text = repr(value)
    except ValueError:
        return f"<{type(value).__name__}>"
    return text if len(text) <= 60 else text[:57] + "..."


def _flag(value: Any, where: str) -> bool:
    if not isinstance(value, bool):
        raise DeckFileError(f"{where}: expected true or false, got {value!r}")
    return value


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _dict(value: Any, where: str, limit: Optional[int] = None) -> Dict[str, Any]:
    if not isinstance(value, dict):
        raise DeckFileError(f"{where}: expected an object, got {type(value).__name__}")
    if limit is not None and len(value) > limit:
        raise DeckFileError(f"{where}: {len(value)} entries, over {limit}")
    return value


def _list(value: Any, where: str, limit: Optional[int] = None) -> List[Any]:
    if not isinstance(value, list):
        raise DeckFileError(f"{where}: expected a list, got {type(value).__name__}")
    if limit is not None and len(value) > limit:
        raise DeckFileError(f"{where}: {len(value)} entries, over {limit}")
    return value
