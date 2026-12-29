"""Opponent deck names: the published file of deck names, read strictly.

The file (schema 1) holds, per format, naming rules, role card lists, the
makeup cut-offs for Aggro / Midrange / Control, and the ladder decks of recent
periods with each card's share. ``parse_file`` turns the decoded JSON into
read-only types and refuses anything outside the format's limits with a
``DeckFileError``; unknown keys and formats are ignored. ``match`` names an
opponent's deck from the nonland cards seen: the ladder lists of the game's
period first, then the naming rules, the role card lists and the makeup of the
cards (Brawl uses only the last two). ``split_name``, ``group_of``,
``compose_name`` and ``deck_types`` read and make two-part names (a colour word,
then a type); ``canonical_name`` writes a type under its one name
(``TYPE_ALIASES``), and ``parse_file`` reads every list and rule name through
it. Pure: no I/O here.
"""

import json
import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from itertools import combinations
from types import MappingProxyType
from typing import (
    Any,
    Collection,
    Dict,
    FrozenSet,
    Iterable,
    List,
    Mapping,
    NamedTuple,
    Optional,
    Tuple,
)

from .colors import (
    COLOR_NAMES,
    color_combo_label,
    colors_from_label,
    colors_in_name,
    normalize_colors,
)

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

MIN_CARDS = 3
LIST_FLOOR = 0.5
LIST_MIN_HITS = 3
LIST_MARGIN = 0.08
LIST_CARD_SHARE = 0.05
ROLE_SHARE = 0.3
ROLE_MIN_HITS = 2
MAKEUP_MIN_CARDS = 5

_TYPE_SUFFIX_RE = re.compile(r"\s*\([^()]*\)\s*$")
_BUILT_RE = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)


class DeckFileError(ValueError):
    """The deck-names file is damaged or outside the format's limits."""


@dataclass(frozen=True)
class Rule:
    name: str
    #: Whether earlier matchers put the colours in front of this rule's name.
    #: ``match`` no longer reads it (every name now gets a colour word); the
    #: one-time colour-word pass does, to tell a name an earlier matcher
    #: coloured from one that starts with a colour word of its own.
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


LADDER_RANKS = ("Bronze", "Silver", "Gold", "Platinum")


@dataclass(frozen=True)
class LadderSample:
    best_of: int
    start: str
    through: str
    counts: Mapping[str, Tuple[int, ...]]  # LADDER_RANKS order, "" for unclassified


@dataclass(frozen=True)
class FormatData:
    rules: Tuple[Rule, ...]
    roles: Mapping[str, FrozenSet[str]]
    makeup: Optional[Makeup]
    periods: Tuple[Period, ...]
    ladder: Tuple[LadderSample, ...] = ()


@dataclass(frozen=True)
class DeckFile:
    schema: int
    built: str
    sources: Tuple[str, ...]
    formats: Mapping[str, FormatData]


class Match(NamedTuple):
    """A deck name and the step that gave it: ``list``, ``rule``, ``role`` or ``makeup``.
    ``period`` is the id of the ladder period whose list matched, else None."""

    name: str
    source: str
    period: Optional[int]


class CardInfo(NamedTuple):
    """What the makeup step knows of a seen card."""

    primary_type: str
    mana_value: Optional[float]


def match(
    deck_file: DeckFile,
    pool: str,
    seen: Collection[str],
    colours: str,
    started_at: Optional[str],
    card_info: Optional[Mapping[str, CardInfo]] = None,
) -> Optional[Match]:
    """Name the opponent's deck, or None.

    ``seen`` holds the normalized nonland card names seen, ``colours`` their colour
    letters (in Brawl, the commander's), ``started_at`` the game's start and
    ``card_info`` each seen card's type and mana value. Under ``MIN_CARDS`` cards,
    nothing. Then the ladder lists of the period holding the game; a list whose
    name is only colours ("Mardu") is not a name, but lends its colours and period
    to a later step's name. Then the format's rules, then its role card lists, then
    the makeup of the seen cards. Brawl uses only the role and makeup steps.

    A name is a colour word and a type: one that does not start with a colour
    word (``split_name``) gets the colour word of the match's colours in front
    (a list's own colours for a list name), "4c" for four; with no colour known
    it stays as it is.
    """
    fmt = deck_file.formats.get(pool)
    cards = frozenset(card for card in seen if card)
    if fmt is None or len(cards) < MIN_CARDS:
        return None
    letters = normalize_colors(colours)
    period_id: Optional[int] = None
    if pool != "brawl":
        colours_seen = frozenset(
            letter for letter in (colours or "").upper() if letter in COLOUR_ORDER
        )
        period = period_for(fmt, started_at)
        if period is not None:
            deck = _best_list(period, cards, colours_seen)
            if deck is not None and not deck.plain:
                list_letters = _in_order(deck.colours) if deck.colours else letters
                return Match(_with_colour_word(deck.name, list_letters, "list"), "list", period.id)
            if deck is not None:
                period_id = period.id
                if deck.colours is not None:
                    letters = _in_order(deck.colours)
        rule = _best_rule(fmt.rules, cards)
        if rule is not None:
            return Match(_with_colour_word(rule.name, letters, "rule"), "rule", period_id)
    role = _best_role(fmt.roles, cards)
    if role is not None:
        return Match(_with_colour_word(role, letters, "role"), "role", period_id)
    role = _makeup_role(fmt.makeup, cards, card_info or {})
    if role is not None:
        return Match(_with_colour_word(role, letters, "makeup"), "makeup", period_id)
    return None


def period_for(fmt: FormatData, started_at: Optional[str]) -> Optional[Period]:
    """The period holding ``started_at`` (start inclusive, end exclusive), or None.
    A time without a time zone is UTC."""
    moment = _game_time(started_at)
    if moment is None:
        return None
    for period in fmt.periods:
        if _when(period.start) <= moment and (period.end is None or moment < _when(period.end)):
            return period
    return None


def _game_time(started_at: Optional[str]) -> Optional[datetime]:
    if not isinstance(started_at, str) or not started_at.strip():
        return None
    text = started_at.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment


def _best_list(
    period: Period, seen: FrozenSet[str], colours_seen: FrozenSet[str]
) -> Optional[LadderDeck]:
    """Step 2: the ladder deck explaining the most of the seen cards.

    Each card is weighted by how few decks hold it; dividing by every seen card's
    weight makes a card no deck holds count against all of them. A deck must hold
    every colour seen, ``LIST_MIN_HITS`` of the cards, and the best score must reach
    ``LIST_FLOOR``. Within ``LIST_MARGIN`` of the best, the deck with fewer colours
    not yet seen wins, then the more played one.
    """
    decks = period.decks
    idf = {
        card: math.log((len(decks) + 1) / (period.holders.get(card, 0) + 1)) + 0.1 for card in seen
    }
    total = sum(idf.values())
    ranked = []
    for deck in decks:
        if colours_seen and deck.colours is not None and not colours_seen <= deck.colours:
            continue
        hit = [card for card in seen if deck.cards.get(card, 0) >= LIST_CARD_SHARE]
        if len(hit) < LIST_MIN_HITS:
            continue
        score = sum(idf[card] * min(1.0, deck.cards[card] * 1.5) for card in hit) / total
        unseen = len(deck.colours - colours_seen) if deck.colours and colours_seen else 0
        ranked.append((score, -unseen, deck.played, deck))
    if not ranked:
        return None
    best = max(entry[0] for entry in ranked)
    if best < LIST_FLOOR:
        return None
    close = [entry for entry in ranked if best - entry[0] <= LIST_MARGIN]
    return max(close, key=lambda entry: (entry[1], entry[2]))[3]


def _best_rule(rules: Tuple[Rule, ...], seen: FrozenSet[str]) -> Optional[Rule]:
    """Step 3: of the rules the seen cards meet, the one with the most conditions;
    the format's own rules beat borrowed ones on a tie, then file order."""
    best: Optional[Rule] = None
    for rule in rules:
        if not _rule_holds(rule, seen):
            continue
        if best is None or (rule.weight, rule.own) > (best.weight, best.own):
            best = rule
    return best


def _rule_holds(rule: Rule, seen: FrozenSet[str]) -> bool:
    return (
        rule.all <= seen
        and all(group & seen for group in rule.any)
        and all(len(group & seen) >= 2 for group in rule.two)
        and not rule.none & seen
    )


def _best_role(roles: Mapping[str, FrozenSet[str]], seen: FrozenSet[str]) -> Optional[str]:
    """Step 4: the role whose card list holds the largest share of the seen cards,
    with at least ``ROLE_MIN_HITS`` of them and ``ROLE_SHARE`` of all; on a tie the
    name that sorts first."""
    best: Optional[Tuple[int, str]] = None
    for name, role_cards in roles.items():
        hits = len(seen & role_cards)
        if hits < ROLE_MIN_HITS or hits / len(seen) < ROLE_SHARE:
            continue
        if best is None or hits > best[0] or (hits == best[0] and name < best[1]):
            best = (hits, name)
    return best[1] if best else None


def _makeup_role(
    makeup: Optional[Makeup], seen: FrozenSet[str], card_info: Mapping[str, CardInfo]
) -> Optional[str]:
    """Step 5: Aggro, Control or Midrange from the seen cards' types and mana values.

    The creature and instant-or-sorcery shares are over the seen cards with a known
    type, at least ``MAKEUP_MIN_CARDS`` of them; the mean mana value is over the seen
    cards that have one. With no mana value known a deck cannot be Aggro.
    """
    if makeup is None:
        return None
    infos = [card_info[card] for card in seen if card in card_info]
    kinds = ((info.primary_type or "").strip().lower() for info in infos)
    types = [kind for kind in kinds if kind]
    if len(types) < MAKEUP_MIN_CARDS:
        return None
    creatures = sum(kind == "creature" for kind in types) / len(types)
    spells = sum(kind in ("instant", "sorcery") for kind in types) / len(types)
    values = [info.mana_value for info in infos if info.mana_value is not None]
    mana = sum(values) / len(values) if values else None
    if creatures >= makeup.aggro_creatures and mana is not None and mana <= makeup.aggro_mana:
        return "Aggro"
    if creatures <= makeup.control_creatures or (
        creatures <= makeup.control_creatures_with_spells and spells >= makeup.control_spells
    ):
        return "Control"
    return "Midrange"


def _in_order(colours: Iterable[str]) -> str:
    return "".join(letter for letter in COLOUR_ORDER if letter in set(colours))


def _with_colour_word(name: str, letters: str, source: str) -> str:
    """``name`` with the colour word of ``letters`` in front, unless it already
    starts with one (``split_name``). With no colour known it stays as it is."""
    if not letters or split_name(name, source)[0] is not None:
        return name
    return f"{colour_word(letters)} {name}"


# --- two-part names: a colour word, then a type ------------------------------

#: The six roles: the types every format has, and the only ones that keep
#: their colours when names are grouped ("Azorius Control" is not "Dimir Control").
ROLE_TYPES: Tuple[str, ...] = ("Aggro", "Midrange", "Control", "Ramp", "Combo", "Tempo")
_ROLE_KEYS = frozenset(role.casefold() for role in ROLE_TYPES)


def _colour_words() -> Dict[str, str]:
    """A name's leading word, case folded, -> the colour word it is written as
    canonically: every label ``color_combo_label`` gives one to three colours,
    and the four-colour, five-colour and colourless words."""
    words: Dict[str, str] = {}
    for size in (1, 2, 3):
        for letters in combinations(COLOUR_ORDER, size):
            label = color_combo_label("".join(letters))
            if label:
                words[label.casefold()] = label
    for word in ("4c", "4-color", "four-color"):
        words[word] = "4c"
    for word in ("5c", "5-color", "five-color"):
        words[word] = "5c"
    for word in ("colorless", "no-color"):
        words[word] = "Colorless"
    return words


_COLOUR_WORDS = _colour_words()
#: The named four-colour words. They start ordinary deck names ("Dune Chanter
#: Ramp"), so they are colour words only in a ladder list's name.
LIST_ONLY_COLOUR_WORDS = frozenset(
    ("dune", "glint", "glint-eye", "ink", "ink-treader", "witch", "yore")
)
_MONO_COLOURS = {name.casefold(): name for name in COLOR_NAMES.values()}


def split_name(name: Optional[str], source: Optional[str] = None) -> Tuple[Optional[str], str]:
    """A deck name as (colour word, type): "Mono-Red Aggro" -> ("Mono-Red",
    "Aggro"), "Naya World War Hulk" -> ("Naya", "World War Hulk"), "Lifegain"
    -> (None, "Lifegain"). The colour word is kept as written ("Mono Red" with
    a space counts); spaces are trimmed and runs of them read as one. The
    named four-colour words (Dune, Glint, Ink, Witch, Yore and the long forms)
    count only when ``source`` is ``list``. None or "" gives (None, "")."""
    words = str(name or "").split()
    if not words:
        return None, ""
    head = words[0].casefold()
    if head == "mono" and len(words) > 1 and words[1].casefold() in _MONO_COLOURS:
        return f"{words[0]} {words[1]}", " ".join(words[2:])
    if head in _COLOUR_WORDS or (source == "list" and head in LIST_ONLY_COLOUR_WORDS):
        return words[0], " ".join(words[1:])
    return None, " ".join(words)


#: Types that are another type under another name: a type (folded) -> the type
#: it is read and written as, wherever a name comes from (the file's lists and
#: rules, Deck AI's replies, names stored before the alias). One line an alias.
#: Adding one runs ``deck_names_aliases.apply_type_aliases`` over every stored
#: name once more (its watermark's version is worked out from this table).
TYPE_ALIASES: Mapping[str, str] = MappingProxyType(
    {
        "lifedrain": "Lifegain",
    }
)


def canonical_name(name: str, source: Optional[str] = None) -> str:
    """``name`` with its type written as ``TYPE_ALIASES`` says: "Orzhov
    Lifedrain" -> "Orzhov Lifegain", "Lifedrain" -> "Lifegain". Only a whole
    type is aliased ("Lifedrain Bats" stays); the colour word is kept as
    written (``split_name``, ``source`` as there). A name whose type has no
    alias comes back unchanged, spaces and all."""
    colour, kind = split_name(name, source)
    target = TYPE_ALIASES.get(kind.casefold()) if kind else None
    if target is None:
        return name
    return f"{colour} {target}" if colour else target


def group_of(name: Optional[str], source: Optional[str] = None) -> str:
    """The archetype a name is grouped under: its type ("Orzhov Lifegain" ->
    "Lifegain"), except for the six ``ROLE_TYPES``, which keep their colours,
    the colour word written canonically ("Mono Red Aggro" -> "Mono-Red Aggro",
    "4-Color Control" -> "4c Control"). Compare groups without regard to case.
    A name with no type part ("Mardu") is its own group."""
    colour, kind = split_name(name, source)
    if not kind:
        return " ".join(str(name or "").split())
    if colour is not None and kind.casefold() in _ROLE_KEYS:
        canonical = _COLOUR_WORDS.get(colour.casefold())
        if canonical is None and colour.casefold().startswith("mono "):
            canonical = f"Mono-{_MONO_COLOURS[colour.split()[1].casefold()]}"
        return f"{canonical or colour} {kind}"
    return kind


def colour_word(colours: Optional[str]) -> str:
    """The colour word for WUBRG letters: ``color_combo_label`` for one to three
    colours, "4c", "5c", and "Colorless" for none."""
    letters = "".join(letter for letter in normalize_colors(colours) if letter in COLOUR_ORDER)
    if not letters:
        return "Colorless"
    if len(letters) == 4:
        return "4c"
    if len(letters) == 5:
        return "5c"
    return color_combo_label(letters) or "Colorless"


def compose_name(colors: Optional[str], type_text: Optional[str]) -> str:
    """A name from WUBRG letters and a type: ``colour_word``, one space, the
    type trimmed. ``compose_name("WU", " Flash ")`` is "Azorius Flash"."""
    return f"{colour_word(colors)} {str(type_text or '').strip()}".strip()


def _newest_decks(fmt: FormatData) -> Iterable[LadderDeck]:
    if fmt.periods:
        newest = max(fmt.periods, key=lambda period: _when(period.start))
        for deck in sorted(newest.decks, key=lambda deck: -deck.played):
            if not deck.plain:
                yield deck


def deck_types_by_color(deck_file: Optional[DeckFile], pool: Optional[str]) -> Dict[str, List[str]]:
    """Rank types within each colour combination for manual naming only."""
    fmt = deck_file.formats.get(pool) if deck_file is not None and pool else None
    if fmt is None:
        return {}
    groups: Dict[str, Dict[str, str]] = {}
    for deck in _newest_decks(fmt):
        word, kind = split_name(deck.name, "list")
        # Trust the archetype name over incidental splash colours in the list.
        # Mono-White Auras, for instance, can have WU in its card data.
        label = _COLOUR_WORDS.get((word or "").casefold(), word or "")
        colors = colors_in_name(label) or colors_from_label(label.split("-")[0])
        colors = colors or normalize_colors(deck.colours)
        if colors and kind:
            groups.setdefault(colors, {}).setdefault(kind.casefold(), kind)
    return {colors: list(types.values()) for colors, types in groups.items()}


def deck_types(deck_file: Optional[DeckFile], pool: Optional[str]) -> List[str]:
    """The types a deck of ``pool`` can be named with, each once (without regard
    to case): the type parts of its newest period's ladder list names, most
    played first, then of its rule names in file order, then the six roles."""
    found: Dict[str, str] = {}

    def add(kind: str) -> None:
        if kind and kind.casefold() not in found:
            found[kind.casefold()] = kind

    fmt = deck_file.formats.get(pool) if deck_file is not None and pool else None
    if fmt is not None:
        for deck in _newest_decks(fmt):
            add(split_name(deck.name, "list")[1])
        for rule in fmt.rules:
            add(split_name(rule.name, "rule")[1])
    for role in ROLE_TYPES:
        add(role)
    return list(found.values())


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
    built = _built(top.get("built"))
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


def _built(value: Any) -> str:
    """The file's ``built`` date, YYYY-MM-DD: copies are compared by it as text."""
    built = _text(value, "built", MAX_NAME)
    try:
        valid = bool(_BUILT_RE.fullmatch(built)) and bool(datetime.strptime(built, "%Y-%m-%d"))
    except ValueError:
        valid = False
    if not valid:
        raise DeckFileError(f"built: expected a YYYY-MM-DD date, got {built!r}")
    return built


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
    samples = _list(fmt.get("ladder", []), f"{where}.ladder", 2)
    ladder = tuple(_sample(item, f"{where}.ladder[{i}]") for i, item in enumerate(samples))
    if len({item.best_of for item in ladder}) != len(ladder):
        raise DeckFileError(f"{where}.ladder: duplicate match type")
    return FormatData(rules, MappingProxyType(roles), makeup, periods, ladder)


def _sample(value: Any, where: str) -> LadderSample:
    raw = _dict(value, where)
    size = raw.get("best_of")
    if not _is_int(size) or size not in (1, 3):
        raise DeckFileError(f"{where}: invalid match type")
    start = _moment(raw.get("start"), where)
    through = _moment(raw.get("through"), where)
    if _when(start) >= _when(through):
        raise DeckFileError(f"{where}: invalid sample dates")
    counts = {}
    for name, values in _dict(raw.get("counts"), where, MAX_DECKS).items():
        if name != "":
            _text(name, where, MAX_NAME)
        ranks = _list(values, where, len(LADDER_RANKS))
        if len(ranks) != len(LADDER_RANKS) or any(
            not _is_int(n) or not 0 <= n <= 1_000_000_000 for n in ranks
        ):
            raise DeckFileError(f"{where}: invalid rank counts")
        counts[name] = tuple(ranks)
    return LadderSample(size, start, through, MappingProxyType(counts))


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
        name=canonical_name(_text(raw.get("name"), f"{where}.name", MAX_NAME), "rule"),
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
        name=canonical_name(_text(raw.get("name"), f"{where}.name", MAX_NAME), "list"),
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
