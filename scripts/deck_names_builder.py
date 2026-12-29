"""Build the published deck-names file (``deck_names.json``, schema 1).

Maintainer-side only: run daily by ``scripts/build_deck_names.py`` on the
maintainer's machine, never shipped in the app and never run by it.

The file is built from the open ladder period of every Arena format (deck lists and
archetype names, read through the Deck Finder's ladder scraper), MTGOFormatData's
naming rules and role card lists (MIT), and the repository's own rules and aliases
in ``deck_rules/``. Before anything is written the builder checks its work: the
names it would give, dealt five cards at a time from the ladder lists, must be right
often enough, and no format may lose half its names against the last file.

Only three functions use the network: ``fetch_ladder``, ``download_formatdata`` and
``publish_git``. Everything else takes plain data and is pure, so it can be tested
with made-up lists.
"""

import io
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import (
    Any,
    Callable,
    Collection,
    Dict,
    FrozenSet,
    Iterable,
    List,
    Mapping,
    Optional,
    Set,
    Tuple,
)

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from mtga_deck_downloader.scrapers.common import ScrapeError  # noqa: E402
from mtga_tracker import deck_names  # noqa: E402
from mtga_tracker.colors import COLOR_NAMES, COMBO_NAMES, WUBRG_ORDER  # noqa: E402
from mtga_tracker.deck_names import CardInfo, normalize_card  # noqa: E402

#: A ladder period as fetched, one per event: ``{"id", "start", "end", "event",
#: "archetypes": {group id: name}, "decks": [{"archetype", "matches", "main": {card:
#: copies}}], "counts": {...}}`` with card names as the source spells them. ``id``,
#: ``start`` and ``end`` are the pool's period (its first event's); ``end`` is null for
#: the open period and set for the one that just ended. ``counts`` (optional) holds
#: the deck rows read (``rows``), those that failed to decode (``undecoded``), and the
#: card entries whose name was found (``cards``) or not (``unresolved``). An event the
#: source had not computed has ``"ready": false`` and no decks (``ready`` defaults to
#: true); ``source_id`` (optional) is the event's own period id.
RawPeriod = Dict[str, Any]

EVENTS = {
    "standard": ("Ladder", "Traditional_Ladder"),
    "alchemy": ("Alchemy_Ladder", "Traditional_Alchemy_Ladder"),
    "explorer": ("Explorer_Ladder", "Traditional_Explorer_Ladder"),
    "historic": ("Historic_Ladder", "Traditional_Historic_Ladder"),
    "timeless": ("Timeless_Ladder", "Traditional_Timeless_Ladder"),
    "brawl": ("Brawl_Ladder",),
}
OWN_RULES = {"standard": "Standard", "explorer": "Pioneer"}
RULE_FORMATS = ("Standard", "Pioneer", "Modern", "Legacy", "Vintage", "Pauper")

SOURCES = ["untapped.gg ladder data", "MTGOFormatData (MIT)"]
FORMATDATA_ZIP = "https://github.com/Badaro/MTGOFormatData/archive/refs/heads/main.zip"
RANK_FILTER = "RankingClassScopeFilter=BRONZE_TO_PLATINUM"
USER_AGENT = "deck-names-builder"

KEEP_PERIODS = 4
#: An event the source has not computed yet (HTTP 202 with an empty body) is asked
#: again this many times, this many seconds apart, then skipped for the run.
NOT_READY_RETRIES = 2
NOT_READY_WAIT = 5.0
#: Brawl's provisional makeup cut-offs when no pool has a block of its own: the values
#: measured on Standard games.
STARTING_MAKEUP = {
    "aggro_creatures": 0.5,
    "aggro_mana": 2.3,
    "control_creatures": 0.2,
    "control_creatures_with_spells": 0.25,
    "control_spells": 0.4,
}
#: Where Brawl borrows a makeup block from, in order, before any other pool's.
BRAWL_MAKEUP_FROM = ("historic", "standard")
CARD_SHARE_FLOOR = 0.05
COLOUR_SHARE = 0.25
VET_CORE_SHARE = 0.5
VET_NAMES = 3
VET_NAME_SHARE = 0.7
VET_COLOUR_SHARE = 0.8
KNOWN_ANSWER_BAR = 0.85
#: A pool's ladder data is refused when more than this share of its deck rows fail to
#: decode, or of its card entries have no name.
MAX_UNDECODED_SHARE = 0.05
MAX_UNRESOLVED_SHARE = 0.05
#: Without a previous file, a pool is refused when more than this share of its play
#: belongs to lists whose archetype has no name (the source's "Archetype <id>").
MAX_UNNAMED_SHARE = 0.5
COUNT_KEYS = ("rows", "undecoded", "cards", "unresolved")
ROLE_BAR = 0.80
MAKEUP_BAR = 0.75
ROLE_WORDS = ("Aggro", "Midrange", "Control")

#: Cut-offs tried by ``tune_makeup``, the design's value first on every axis so a tie
#: keeps it: 3 x 3 x 3 x 2 x 3 = 162 blocks.
MAKEUP_GRID = {
    "aggro_creatures": (0.5, 0.45, 0.55),
    "aggro_mana": (2.3, 2.1, 2.5),
    "control_creatures": (0.2, 0.15, 0.25),
    "control_creatures_with_spells": (0.25, 0.3),
    "control_spells": (0.4, 0.35, 0.45),
}

BASIC_LANDS = frozenset(("plains", "island", "swamp", "mountain", "forest"))
ROLE_FOLDS = {
    "genericcontrol": "Control",
    "genericmidrange": "Midrange",
    "rdw": "Aggro",
    "other aggro": "Aggro",
    "bigmana": "Ramp",
}

_COLOUR_WORDS: Dict[str, str] = {
    **{word.lower(): letter for letter, word in COLOR_NAMES.items()},
    **{word.lower(): letters for letters, word in COMBO_NAMES.items()},
    "5c": WUBRG_ORDER,
    "5": WUBRG_ORDER,
    "five": WUBRG_ORDER,
}
_NEUTRAL_WORDS = frozenset(
    ("mono", "4c", "4", "four", "color", "colour", "colors", "colours", "colorless")
)
_WORD_SPLIT = re.compile(r"[\s\-]+")
_TRAILING_COMMA = re.compile(r",(\s*[}\]])")
#: The ladder scraper's name for an archetype whose tags it could not resolve.
_UNNAMED_ARCHETYPE = re.compile(r"^Archetype \d+$")


class BuildRefused(Exception):
    """The new file failed a check; the published file stays as it was."""


# --------------------------------------------------------------------------
# The network: the ladder, MTGOFormatData, the bucket


def fetch_ladder(
    scraper: Any,
    pause: float = 1.0,
    sleep: Callable[[float], None] = time.sleep,
    not_ready: Optional[List[Tuple[str, str]]] = None,
    have_periods: Optional[Mapping[str, Collection[int]]] = None,
) -> Dict[str, List[RawPeriod]]:
    """The open period of each ladder event, per pool, through the Deck Finder's
    ladder scraper, one pause between requests. A pool with no open period for any of
    its events is left out. A payload that is not a list raises ``ValueError``, as
    the scraper itself does.

    With ``have_periods`` (pool -> period ids the starting file already holds), each
    pool but Brawl also gets the period that ended most recently (each event's latest
    ``end_ts``) unless the file has it. Every RawPeriod carries the pool's period id,
    start and end, taken from its first event in ``EVENTS`` that has such a period.

    An event whose archetype or deck query the source has not computed yet (the
    scraper's "Unsupported JSON payload" for an empty body) is asked again
    ``NOT_READY_RETRIES`` times, ``NOT_READY_WAIT`` seconds apart. Then it is a
    RawPeriod with ``"ready": false`` and no decks, and is appended to ``not_ready``
    as ``(pool, event)`` (``"<event> (ended period)"`` for the ended one). The period
    and tag lists failing in any way stay fatal.
    """
    api = scraper.API_BASE
    asked = [False]

    def get(url: str) -> Any:
        if asked[0] and pause > 0:
            sleep(pause)
        asked[0] = True
        return scraper._get_json(url)

    def get_event(url: str) -> Any:
        for attempt in range(NOT_READY_RETRIES + 1):
            if attempt:
                sleep(NOT_READY_WAIT)
            try:
                return get(url)
            except ScrapeError as exc:
                if not _not_computed(exc):
                    raise
        return _NOT_READY

    periods = get(f"{api}/meta-periods/active")
    if not isinstance(periods, list):
        raise ValueError("unexpected meta period payload")
    tags = get(f"{api}/tags")
    if not isinstance(tags, list):
        raise ValueError("unexpected tags payload")
    tags_by_id = scraper._build_tag_lookup(tags)
    decoder = scraper._deckstring_decoder
    if pause > 0:
        sleep(pause)
    decoder._ensure_lookups()
    title_names = decoder._title_to_name or {}

    ladder: Dict[str, List[RawPeriod]] = {}
    for pool, events in EVENTS.items():
        found = {event: _event_periods(periods, event) for event in events}
        kinds = [0]
        if have_periods is not None and pool != "brawl":
            kinds.append(1)
        for kind in kinds:
            identity = next(
                (found[event][kind] for event in events if found[event][kind] is not None),
                None,
            )
            if identity is None:
                continue
            if kind == 1 and identity["id"] in (have_periods or {}).get(pool, ()):
                continue
            for event in events:
                period = found[event][kind]
                if period is None:
                    continue
                raw: RawPeriod = {
                    "id": identity["id"],
                    "start": _utc_text(identity.get("start_ts")),
                    "end": _utc_text(identity.get("end_ts")),
                    "event": event,
                    "source_id": period["id"],
                }
                query = f"?MetaPeriodId={period['id']}&{RANK_FILTER}"
                archetypes = get_event(
                    f"{api}/analytics/query/archetypes_by_event_scope_and_rank_v2/free{query}"
                )
                rows = _NOT_READY
                if archetypes is not _NOT_READY:
                    rows = get_event(
                        f"{api}/analytics/query/decks_by_event_scope_and_rank_v2/free{query}"
                    )
                if rows is _NOT_READY:
                    if not_ready is not None:
                        not_ready.append((pool, event if kind == 0 else f"{event} (ended period)"))
                    raw.update(
                        ready=False,
                        archetypes={},
                        decks=[],
                        counts=dict.fromkeys(COUNT_KEYS, 0),
                    )
                    ladder.setdefault(pool, []).append(raw)
                    continue
                if not isinstance(archetypes, list):
                    raise ValueError(f"unexpected archetype payload for {event}")
                if not isinstance(rows, list):
                    raise ValueError(f"unexpected deck payload for {event}")
                decks, counts = _raw_decks(scraper, decoder, title_names, rows)
                raw.update(
                    ready=True,
                    archetypes=scraper._build_archetype_names(archetypes, tags_by_id),
                    decks=decks,
                    counts=counts,
                )
                if (
                    kind == 0
                    and pool != "brawl"
                    and any(isinstance(row, dict) and row.get("stats") for row in archetypes)
                ):
                    raw.update(
                        sample_start=_utc_text(period.get("start_ts")),
                        sample_through=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                        sample_rows=archetypes,
                    )
                ladder.setdefault(pool, []).append(raw)
    return ladder


def _event_periods(periods: List[Any], event: str) -> Tuple[Optional[dict], Optional[dict]]:
    """An event's open period (the newest start with no end) and the one that ended
    most recently (the latest end), each or both None."""
    mine = [
        period
        for period in periods
        if isinstance(period, dict)
        and period.get("event_name") == event
        and isinstance(period.get("id"), int)
    ]
    open_ = [period for period in mine if period.get("end_ts") is None]
    ended = [period for period in mine if period.get("end_ts") is not None]
    return (
        max(open_, key=lambda item: str(item.get("start_ts") or "")) if open_ else None,
        max(ended, key=lambda item: str(item.get("end_ts"))) if ended else None,
    )


def period_ids(previous: Optional[Mapping[str, Any]]) -> Dict[str, Set[int]]:
    """Pool -> the period ids a deck-names file holds (empty for None)."""
    formats = (previous or {}).get("formats") or {}
    return {
        pool: {period["id"] for period in (entry or {}).get("periods") or []}
        for pool, entry in formats.items()
    }


_NOT_READY = object()


def _not_computed(exc: ScrapeError) -> bool:
    """The scraper's error for a body that is neither a list nor an object: what the
    source answers (HTTP 202, an empty string) for a query it has not computed yet."""
    return "unsupported json payload" in str(exc).lower()


def _raw_decks(
    scraper: Any, decoder: Any, title_names: Mapping[int, str], rows: List[Any]
) -> Tuple[list, Dict[str, int]]:
    """The decoded lists of a deck payload, and how many rows failed to decode and
    card entries had no name."""
    decks = []
    counts = dict.fromkeys(COUNT_KEYS, 0)
    for row in rows:
        if not isinstance(row, dict):
            continue
        deckstring = str(row.get("ds") or "").strip()
        group = row.get("ptg")
        if not deckstring or not isinstance(group, int):
            continue
        counts["rows"] += 1
        try:
            decoded = decoder._decode_deckstring(deckstring)
        except Exception:
            counts["undecoded"] += 1
            continue
        main: Dict[str, int] = {}
        for title_id in decoded.main_deck_title_ids:
            name = title_names.get(title_id)
            if name:
                main[name] = main.get(name, 0) + 1
                counts["cards"] += 1
            else:
                counts["unresolved"] += 1
        if not main:
            continue
        matches, _wins = scraper._aggregate_ranked_stats(row.get("rs") or {})
        decks.append({"archetype": group, "matches": matches, "main": main})
    return decks, counts


def download_formatdata(dest: Path) -> Path:
    """Download MTGOFormatData's main branch into ``dest``; the path of its
    ``Formats`` folder."""
    request = urllib.request.Request(FORMATDATA_ZIP, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=120) as response:
        payload = response.read()
    dest = Path(dest).resolve()
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        for member in archive.namelist():
            target = (dest / member).resolve()
            if dest not in target.parents and target != dest:
                raise ValueError(f"unsafe path in the MTGOFormatData archive: {member}")
        archive.extractall(dest)
    found = sorted(dest.glob("*/Formats"))
    if not found:
        raise ValueError("the MTGOFormatData archive has no Formats folder")
    return found[0]


PUBLISH_REPO_NAME = "MTGA-Tapps-DeckNames"
GIT_TIMEOUT = 120


def _git(repo: Path, *args: str) -> str:
    """Run git in ``repo`` and return its output; any failure raises RuntimeError with
    git's own message. No prompt can wait for an answer: the job runs unattended."""
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    try:
        done = subprocess.run(
            ["git", "-C", str(repo), *args],
            capture_output=True,
            text=True,
            timeout=GIT_TIMEOUT,
            env=env,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"git {args[0]}: {exc}") from None
    if done.returncode != 0:
        message = (done.stderr or done.stdout).strip() or f"exit {done.returncode}"
        raise RuntimeError(f"git {args[0]}: {message}")
    return done.stdout


def publish_repo_problem(repo: Path) -> Optional[str]:
    """Why the clone at ``repo`` cannot take a publish, or None when it can: it must be
    a clone of MTGA-Tapps-DeckNames with a commit name and email set and nothing
    uncommitted. Reads only; never touches the network."""
    if not (Path(repo) / ".git").exists():
        return f"{repo} is not a clone of {PUBLISH_REPO_NAME}"
    try:
        origin = _git(repo, "remote", "get-url", "origin").strip()
    except RuntimeError:
        return f"{repo} has no origin remote"
    if not origin.rstrip("/").removesuffix(".git").endswith("/" + PUBLISH_REPO_NAME):
        return f"{repo}'s origin is {origin}, not {PUBLISH_REPO_NAME}"
    for key in ("user.name", "user.email"):
        try:
            _git(repo, "config", key)
        except RuntimeError:
            return f"{repo} has no git {key} set"
    try:
        if _git(repo, "status", "--porcelain").strip():
            return f"{repo} has uncommitted changes"
    except RuntimeError as exc:
        return str(exc)
    return None


def update_clone(repo: Path) -> None:
    """Bring the publish clone up to date (fast-forward only); RuntimeError on failure."""
    _git(Path(repo), "pull", "--ff-only", "--quiet")


def publish_git(files: Mapping[str, Path], repo: Path, message: str) -> bool:
    """Put each file under its name at the top of the clone, commit and push. Brings
    the clone up to date first (fast-forward only). Returns False when the files were
    already the published ones; a failure raises RuntimeError. A commit whose push
    failed stays in the clone and goes up with the next run's push."""
    repo = Path(repo)
    update_clone(repo)
    for name, path in files.items():
        shutil.copyfile(path, repo / name)
    _git(repo, "add", "--", *files)
    changed = bool(_git(repo, "status", "--porcelain").strip())
    if changed:
        _git(repo, "commit", "--quiet", "-m", message)
    _git(repo, "push", "--quiet", "origin", "HEAD")
    return changed


# --------------------------------------------------------------------------
# Card facts from Arena's card database and MTGOFormatData


def open_card_database() -> Any:
    """Arena's local card database, or None when it cannot be opened."""
    try:
        from mtga_tracker.card_database import CardDatabase

        return CardDatabase()
    except Exception:
        return None


def card_facts(
    names: Iterable[str], formats_dir: Optional[Path] = None, card_db: Any = None
) -> Dict[str, Tuple[str, bool]]:
    """``normalized name -> (colour letters, is land)`` for the cards known to Arena's
    card database (``card_db``, may be None) or MTGOFormatData's ``card_colors.json``
    (in ``formats_dir``), Arena first. The five basic lands are always lands. A card
    unknown to both is left out: it adds no colour and counts as a nonland."""
    arena_colours: Dict[str, str] = {}
    arena_types: Dict[str, str] = {}
    if card_db is not None:
        arena_colours = _by_normalized(_safe(card_db.color_identity_index_by_name, {}))
        arena_types = _by_normalized(_safe(card_db.list_type_indexes, ({}, {}))[1])
    format_colours, format_lands = _formatdata_colours(formats_dir)
    facts: Dict[str, Tuple[str, bool]] = {}
    for name in {normalize_card(name) for name in names} - {""}:
        if name in BASIC_LANDS:
            facts[name] = ("", True)
            continue
        letters = arena_colours.get(name)
        if letters is None:
            letters = format_colours.get(name)
        kind = arena_types.get(name)
        if kind is None and letters is None:
            continue
        is_land = kind == "Land" if kind is not None else name in format_lands
        facts[name] = (_letters(letters or ""), is_land)
    return facts


def card_info_for(names: Iterable[str], card_db: Any = None) -> Dict[str, CardInfo]:
    """``normalized name -> CardInfo`` (type and mana value) from Arena's card
    database, for the makeup check. Empty without the database."""
    if card_db is None:
        return {}
    types = _by_normalized(_safe(card_db.list_type_indexes, ({}, {}))[1])
    mana = _by_normalized(_safe(card_db.mana_cost_index_by_name, {}))
    info: Dict[str, CardInfo] = {}
    for name in {normalize_card(name) for name in names} - {""}:
        kind = types.get(name)
        if kind is None:
            continue
        cost = mana.get(name)
        info[name] = CardInfo(kind, float(cost[1]) if cost else None)
    return info


def ladder_card_names(ladder: Mapping[str, List[RawPeriod]]) -> Set[str]:
    """Every main-deck card name in the fetched ladder, as the source spells it."""
    return {
        card
        for raws in ladder.values()
        for raw in raws
        for deck in raw.get("decks") or []
        for card in (deck.get("main") or {})
    }


def _safe(lookup: Callable[[], Any], fallback: Any) -> Any:
    try:
        return lookup() or fallback
    except Exception:
        return fallback


def _by_normalized(index: Mapping[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for name, value in index.items():
        key = normalize_card(str(name))
        if key:
            out.setdefault(key, value)
    return out


def _formatdata_colours(formats_dir: Optional[Path]) -> Tuple[Dict[str, str], Set[str]]:
    colours: Dict[str, str] = {}
    lands: Set[str] = set()
    if formats_dir is None:
        return colours, lands
    try:
        data = _load_json(Path(formats_dir) / "card_colors.json")
    except (OSError, ValueError):
        return colours, lands
    for section, is_land in (("Lands", True), ("NonLands", False)):
        for row in (data.get(section) or []) if isinstance(data, dict) else []:
            if not isinstance(row, dict) or not isinstance(row.get("Name"), str):
                continue
            name = normalize_card(row["Name"])
            if not name:
                continue
            colours.setdefault(name, _letters(str(row.get("Color") or "")))
            if is_land:
                lands.add(name)
    return colours, lands


def _letters(value: str) -> str:
    upper = value.upper()
    return "".join(letter for letter in WUBRG_ORDER if letter in upper)


# --------------------------------------------------------------------------
# Ladder decks


def merge_events(raws: List[RawPeriod]) -> RawPeriod:
    """One period from the events of a pool (Bo1 and Bo3); its id, start and end are
    the first event's."""
    first = raws[0]
    archetypes: Dict[str, str] = {}
    decks: List[dict] = []
    counts = dict.fromkeys(COUNT_KEYS, 0)
    for index, raw in enumerate(raws):
        for key in COUNT_KEYS:
            counts[key] += int((raw.get("counts") or {}).get(key, 0))
        for group, name in (raw.get("archetypes") or {}).items():
            archetypes[f"{index}:{group}"] = name
        for deck in raw.get("decks") or []:
            decks.append(dict(deck, archetype=f"{index}:{deck.get('archetype')}"))
    return {
        "id": first["id"],
        "start": first["start"],
        "end": first.get("end"),
        "event": "+".join(str(raw.get("event")) for raw in raws),
        "archetypes": archetypes,
        "decks": decks,
        "counts": counts,
    }


def ladder_decks(
    raw: RawPeriod,
    aliases: Optional[Mapping[str, str]] = None,
    facts: Optional[Mapping[str, Tuple[str, bool]]] = None,
    unnamed: Optional[Dict[str, int]] = None,
) -> dict:
    """The period in the file's shape: one deck entry per name after ``aliases``
    and the tracker's type aliases (``deck_names.canonical_name``: "Orzhov
    Lifedrain" lists go in with "Orzhov Lifegain").

    Lists whose archetype the source could not name ("Archetype 4521") are left out;
    when ``unnamed`` is given it receives their count (``lists``), their weight
    (``played``) and the weight of every list read (``total``).

    A card's share is the part of that name's lists holding it in the main deck, each
    list weighted by ``max(1, matches)``; shares under 0.05 are left out and the rest
    rounded to 2 places, and lands (``facts``) are left out. ``played`` is the
    weighted count of lists. ``colors`` is the colour identity of the nonland cards
    at a share of 0.25 or more, else the colours the name states, else null.
    """
    aliases = aliases or {}
    facts = facts or {}
    names = {str(group): name for group, name in (raw.get("archetypes") or {}).items()}
    lists: Dict[str, List[Tuple[int, Set[str]]]] = defaultdict(list)
    dropped = {"lists": 0, "played": 0, "total": 0}
    for deck in raw.get("decks") or []:
        name = names.get(str(deck.get("archetype")))
        if not isinstance(name, str) or not name.strip():
            continue
        matches = deck.get("matches")
        weight = max(1, int(matches)) if isinstance(matches, (int, float)) else 1
        dropped["total"] += weight
        if _UNNAMED_ARCHETYPE.match(name.strip()):
            dropped["lists"] += 1
            dropped["played"] += weight
            continue
        name = deck_names.canonical_name(aliases.get(name.strip(), name.strip()).strip(), "list")
        if not name or len(name) > deck_names.MAX_NAME:
            continue
        held = set()
        for card, copies in (deck.get("main") or {}).items():
            key = normalize_card(card)
            if not key or len(key) > deck_names.MAX_CARD_NAME or _is_land(key, facts):
                continue
            if isinstance(copies, (int, float)) and copies > 0:
                held.add(key)
        if not held:
            continue
        lists[name].append((weight, held))
    if unnamed is not None:
        unnamed.update(dropped)

    entries = []
    for name, name_lists in lists.items():
        total = sum(weight for weight, _ in name_lists)
        counts: Counter = Counter()
        for weight, held in name_lists:
            for card in held:
                counts[card] += weight
        shares = {card: count / total for card, count in counts.items()}
        kept = sorted(
            ((card, share) for card, share in shares.items() if share >= CARD_SHARE_FLOOR),
            key=lambda item: (-item[1], item[0]),
        )[: deck_names.MAX_DECK_CARDS]
        entries.append(
            {
                "name": name,
                "played": total,
                "colors": _deck_colours(shares, facts, name),
                "plain": is_plain(name),
                "cards": {card: round(share, 2) for card, share in kept},
            }
        )
    entries.sort(key=lambda entry: (-entry["played"], entry["name"]))
    return {
        "id": raw["id"],
        "start": _utc_text(raw["start"]),
        "end": _utc_text(raw.get("end")),
        "decks": entries[: deck_names.MAX_DECKS],
    }


def _is_land(card: str, facts: Mapping[str, Tuple[str, bool]]) -> bool:
    return card in BASIC_LANDS or bool(facts.get(card, ("", False))[1])


def _deck_colours(
    shares: Mapping[str, float], facts: Mapping[str, Tuple[str, bool]], name: str
) -> Optional[str]:
    letters = set()
    for card, share in shares.items():
        if share >= COLOUR_SHARE and card in facts:
            letters.update(facts[card][0])
    ordered = _letters("".join(letters))
    return ordered or name_colours(name)


def _words(name: str) -> List[str]:
    return [word for word in _WORD_SPLIT.split(name.lower()) if word]


def name_colours(name: str) -> Optional[str]:
    """The colours a name states ("Mono-Red Aggro" -> "R", "Mardu" -> "WBR"), or None."""
    letters = "".join(_COLOUR_WORDS.get(word, "") for word in _words(name))
    return _letters(letters) or None


def ladder_sample(pool: str, raw: RawPeriod, aliases: Dict[str, str]) -> Optional[dict]:
    """Use reported archetype totals, before deck list cutoffs or Bo1/Bo3 pooling."""
    if not raw.get("sample_rows") or not raw.get("sample_start"):
        return None
    counts: Dict[str, List[int]] = {}
    for row in raw["sample_rows"]:
        if not isinstance(row, dict) or not isinstance(row.get("stats"), dict):
            return None
        name = raw["archetypes"].get(row.get("primary_tag_group_id"), "").strip()
        name = deck_names.canonical_name(aliases.get(name, name).strip(), "list")
        if _UNNAMED_ARCHETYPE.match(name) or is_plain(name):
            name = ""
        values = counts.setdefault(name, [0] * len(deck_names.LADDER_RANKS))
        for index, rank in enumerate(deck_names.LADDER_RANKS):
            stats = row["stats"].get(rank.lower(), {})
            n = stats.get("total_matches", 0) if isinstance(stats, dict) else None
            if type(n) is not int or n < 0:
                return None
            values[index] += n
    if not any(sum(values) for name, values in counts.items() if name):
        return None
    return dict(
        best_of=1 if raw["event"] == EVENTS[pool][0] else 3,
        start=raw["sample_start"],
        through=raw["sample_through"],
        counts=counts,
    )


def is_plain(name: str) -> bool:
    """True when the name is colour words only ("Mardu", "Mono-Red")."""
    words = _words(name)
    return bool(words) and all(w in _COLOUR_WORDS or w in _NEUTRAL_WORDS for w in words)


def _utc_text(value: Any) -> Optional[str]:
    """A source time, written through; a ``Z`` suffix becomes ``+00:00``."""
    if value is None:
        return None
    text = str(value).strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    return text


# --------------------------------------------------------------------------
# MTGOFormatData rules and roles


def _load_json(path: Path) -> Any:
    """A JSON file that may have trailing commas (MTGOFormatData's do)."""
    text = Path(path).read_text(encoding="utf-8-sig")
    return json.loads(_TRAILING_COMMA.sub(r"\1", text))


def read_rules(formats_dir: Path, fmt: str) -> List[dict]:
    """The naming rules of one format folder, in the file's shape (no ``own`` key).

    Reads ``<formats_dir>/<fmt>/Archetypes/*.json`` (MTGOFormatData) or, without that
    folder, ``<formats_dir>/<fmt>/*.json`` (the repository's ``deck_rules``). A
    variant is its own rule: the archetype's conditions and its own. A rule needing a
    card in the sideboard is left out, with its variants; files that do not parse
    are skipped.
    """
    folder = Path(formats_dir) / fmt
    archetypes = folder / "Archetypes"
    paths = sorted((archetypes if archetypes.is_dir() else folder).glob("*.json"))
    rules: List[dict] = []
    for path in paths:
        try:
            data = _load_json(path)
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        parts = _conditions(data.get("Conditions"))
        if parts is None:
            continue
        colour = bool(data.get("IncludeColorInName", False))
        rule = _rule(data.get("Name"), colour, parts)
        if rule is not None:
            rules.append(rule)
        for variant in data.get("Variants") or []:
            if not isinstance(variant, dict):
                continue
            extra = _conditions(variant.get("Conditions"))
            if extra is None:
                continue
            combined = {
                "all": parts["all"] | extra["all"],
                "any": parts["any"] + extra["any"],
                "two": parts["two"] + extra["two"],
                "none": parts["none"] | extra["none"],
            }
            variant_colour = bool(variant.get("IncludeColorInName", colour))
            rule = _rule(variant.get("Name"), variant_colour, combined)
            if rule is not None:
                rules.append(rule)
    return rules


def _conditions(conditions: Any) -> Optional[Dict[str, Any]]:
    """MTGOFormatData conditions as ``all`` / ``any`` / ``two`` / ``none``, or None
    when the rule cannot be judged on main-deck cards."""
    parts: Dict[str, Any] = {"all": set(), "any": [], "two": [], "none": set()}
    for condition in conditions or []:
        if not isinstance(condition, dict):
            return None
        kind = str(condition.get("Type") or "").lower()
        cards = set()
        for card in condition.get("Cards") or []:
            key = normalize_card(card) if isinstance(card, str) else ""
            if not key or len(key) > deck_names.MAX_CARD_NAME:
                return None
            cards.add(key)
        if kind in ("inmainboard", "inmainorsideboard"):
            parts["all"] |= cards
        elif kind in ("oneormoreinmainboard", "oneormoreinmainorsideboard"):
            if not cards:
                return None
            parts["any"].append(sorted(cards))
        elif kind in ("twoormoreinmainboard", "twoormoreinmainorsideboard"):
            if len(cards) < 2:
                return None
            parts["two"].append(sorted(cards))
        elif kind in ("doesnotcontain", "doesnotcontainmainboard"):
            parts["none"] |= cards
        elif kind == "doesnotcontainsideboard":
            continue
        else:  # a sideboard card required, or a kind this builder does not know
            return None
    return parts


def _rule(name: Any, colour: bool, parts: Dict[str, Any]) -> Optional[dict]:
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > deck_names.MAX_NAME:
        return None
    if not (parts["all"] or parts["any"] or parts["two"]):
        return None
    rule: Dict[str, Any] = {"name": name.strip(), "color": colour}
    if parts["all"]:
        rule["all"] = sorted(parts["all"])
    if parts["any"]:
        rule["any"] = [list(group) for group in parts["any"]]
    if parts["two"]:
        rule["two"] = [list(group) for group in parts["two"]]
    if parts["none"]:
        rule["none"] = sorted(parts["none"])
    return rule


def read_roles(formats_dir: Path) -> Dict[str, List[str]]:
    """Role card lists (MTGOFormatData's fallbacks) pooled over ``RULE_FORMATS``, with
    the role names folded (``GenericControl`` to Control and so on)."""
    pooled: Dict[str, Set[str]] = defaultdict(set)
    for fmt in RULE_FORMATS:
        for path in sorted((Path(formats_dir) / fmt / "Fallbacks").glob("*.json")):
            try:
                data = _load_json(path)
            except (OSError, ValueError):
                continue
            if not isinstance(data, dict):
                continue
            raw_name = data.get("Name") if isinstance(data.get("Name"), str) else path.stem
            name = raw_name.strip()
            name = ROLE_FOLDS.get(name.lower(), name)
            if not name or len(name) > deck_names.MAX_NAME:
                continue
            for card in data.get("CommonCards") or []:
                key = normalize_card(card) if isinstance(card, str) else ""
                if key and len(key) <= deck_names.MAX_CARD_NAME:
                    pooled[name].add(key)
    roles = {name: sorted(cards) for name, cards in pooled.items() if cards}
    if len(roles) > deck_names.MAX_ROLES:
        largest = sorted(roles, key=lambda name: (-len(roles[name]), name))
        roles = {name: roles[name] for name in largest[: deck_names.MAX_ROLES]}
    return dict(sorted(roles.items()))


def read_aliases(rules_dir: Path) -> Dict[str, str]:
    """``deck_rules/aliases.json``: a ladder name to the name it should become."""
    path = Path(rules_dir) / "aliases.json"
    if not path.exists():
        return {}
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected an object of name -> name")
    return {str(key).strip(): str(value).strip() for key, value in data.items()}


# --------------------------------------------------------------------------
# Vetting borrowed rules


def _rule_fires(rule: Mapping[str, Any], cards: FrozenSet[str]) -> bool:
    return (
        set(rule.get("all", ())) <= cards
        and all(set(group) & cards for group in rule.get("any", ()))
        and all(len(set(group) & cards) >= 2 for group in rule.get("two", ()))
        and not set(rule.get("none", ())) & cards
    )


def vet_borrowed(rule: Mapping[str, Any], decks: List[dict]) -> bool:
    """Keep a rule borrowed from another format when, over the format's ladder decks
    (each deck's cards at a share of 0.5 or more), it fires on some deck, at least
    70% of the play it fires on belongs to at most three names, and, when its name
    holds a colour word, at least 80% of that play has exactly those colours."""
    fired = [
        deck
        for deck in decks
        if _rule_fires(
            rule,
            frozenset(card for card, share in deck["cards"].items() if share >= VET_CORE_SHARE),
        )
    ]
    if not fired:
        return False
    by_name: Counter = Counter()
    for deck in fired:
        by_name[deck["name"]] += max(1, deck["played"])
    total = sum(by_name.values())
    top = sum(play for _, play in by_name.most_common(VET_NAMES))
    if top < VET_NAME_SHARE * total:
        return False
    stated = name_colours(rule["name"])
    if stated:
        exact = sum(max(1, deck["played"]) for deck in fired if deck.get("colors") == stated)
        if exact < VET_COLOUR_SHARE * total:
            return False
    return True


# --------------------------------------------------------------------------
# The checks: deal cards from the ladder lists and name them


def _newest_period(fmt: Mapping[str, Any]) -> Optional[dict]:
    periods = fmt.get("periods") or []
    return max(periods, key=lambda period: _when(period["start"])) if periods else None


def _when(text: str) -> datetime:
    return datetime.fromisoformat(text)


def _role_word(name: str) -> Optional[str]:
    words = name.split()
    return words[-1] if words and words[-1] in ROLE_WORDS else None


def _deals(
    file: Mapping[str, Any],
    pool: str,
    deals: int,
    cards: int,
    seed: int,
    keep: Callable[[dict], bool],
) -> Tuple[Optional[str], List[Tuple[dict, List[str]]]]:
    """``deals`` hands from the pool's newest period: a deck drawn by ``played``,
    then ``cards`` of its cards, each drawn by its share."""
    fmt = (file.get("formats") or {}).get(pool) or {}
    period = _newest_period(fmt)
    if period is None:
        return None, []
    decks = [deck for deck in period["decks"] if deck.get("cards") and keep(deck)]
    if not decks:
        return period["start"], []
    rng = random.Random(seed)
    weights = [max(1, deck["played"]) for deck in decks]
    hands = []
    for _ in range(deals):
        deck = rng.choices(decks, weights=weights)[0]
        left = list(deck["cards"].items())
        hand = []
        for _ in range(min(cards, len(left))):
            index = rng.choices(range(len(left)), weights=[share for _, share in left])[0]
            hand.append(left.pop(index)[0])
        hands.append((deck, hand))
    return period["start"], hands


def _hand_colours(hand: List[str], facts: Optional[Mapping[str, Tuple[str, bool]]]) -> str:
    facts = facts or {}
    return _letters("".join(facts.get(card, ("", False))[0] for card in hand))


def _score(
    deck_file: deck_names.DeckFile,
    pool: str,
    started: Optional[str],
    hands: List[Tuple[dict, List[str]]],
    facts: Optional[Mapping[str, Tuple[str, bool]]],
    card_info: Optional[Mapping[str, CardInfo]],
    right: Callable[[str, str], bool],
) -> Tuple[float, float]:
    """(share of hands named, share of the named ones named right). A hand dealt more
    than once is named once and counted as often as it was dealt."""
    if not hands:
        return 0.0, 0.0
    dealt = Counter((deck["name"], tuple(sorted(hand))) for deck, hand in hands)
    named = correct = 0
    for (name, hand), times in dealt.items():
        found = deck_names.match(
            deck_file, pool, hand, _hand_colours(list(hand), facts), started, card_info
        )
        if found is None:
            continue
        named += times
        if right(found.name, name):
            correct += times
    return named / len(hands), (correct / named if named else 0.0)


def _same_role(found: str, expected: str) -> bool:
    return _role_word(found) is not None and _role_word(found) == _role_word(expected)


def _only(file: Mapping[str, Any], pool: str, entry: Dict[str, Any]) -> deck_names.DeckFile:
    return deck_names.parse_file(
        {"schema": 1, "built": file.get("built", "1970-01-01"), "formats": {pool: entry}}
    )


def known_answer(
    file: Mapping[str, Any],
    pool: str,
    deals: int = 2000,
    cards: int = 5,
    seed: int = 7,
    facts: Optional[Mapping[str, Tuple[str, bool]]] = None,
    card_info: Optional[Mapping[str, CardInfo]] = None,
) -> Tuple[float, float]:
    """(share named, share right) of hands dealt from the pool's non-plain ladder
    decks and named with the whole file; right is the deck's own name."""
    started, hands = _deals(file, pool, deals, cards, seed, lambda deck: not deck.get("plain"))
    parsed = deck_names.parse_file(file)
    return _score(parsed, pool, started, hands, facts, card_info, _same_list_name)


def _same_list_name(found: str, expected: str) -> bool:
    """The deck's own name, or that name with the colour word the matcher puts in
    front of a list name that has none ("Walkers" -> "Mono-Red Walkers")."""
    if found == expected:
        return True
    colour, kind = deck_names.split_name(found, "list")
    return (
        colour is not None
        and deck_names.split_name(expected, "list")[0] is None
        and (kind == " ".join(expected.split()))
    )


def role_check(
    file: Mapping[str, Any],
    pool: str,
    deals: int = 2000,
    cards: int = 5,
    seed: int = 7,
    facts: Optional[Mapping[str, Tuple[str, bool]]] = None,
) -> Tuple[float, float]:
    """(share named, share right) of hands dealt from the decks whose name ends in
    Aggro, Midrange or Control, named by the pool's role lists alone; right is the
    same role word at the end of the name."""
    fmt = (file.get("formats") or {}).get(pool) or {}
    started, hands = _deals(file, pool, deals, cards, seed, lambda d: bool(_role_word(d["name"])))
    stripped = _only(file, pool, {"roles": fmt.get("roles") or {}})
    return _score(stripped, pool, started, hands, facts, None, _same_role)


def tune_makeup(
    file: Mapping[str, Any],
    pool: str,
    card_info: Optional[Mapping[str, CardInfo]] = None,
    deals: int = 2000,
    cards: int = 5,
    seed: int = 7,
    facts: Optional[Mapping[str, Tuple[str, bool]]] = None,
) -> Optional[dict]:
    """The best makeup block of ``MAKEUP_GRID`` over hands dealt as in
    ``role_check``, named by the makeup step alone; None without card info or when
    the best is right under 75% of the time."""
    if not card_info:
        return None
    started, hands = _deals(file, pool, deals, cards, seed, lambda d: bool(_role_word(d["name"])))
    if not hands:
        return None
    best: Optional[Tuple[Tuple[float, float], dict]] = None
    for block in _grid():
        stripped = _only(file, pool, {"makeup": block})
        named, right = _score(stripped, pool, started, hands, facts, card_info, _same_role)
        if best is None or (right, named) > best[0]:
            best = ((right, named), block)
    if best is None or best[0][0] < MAKEUP_BAR:
        return None
    return best[1]


def _grid() -> Iterable[dict]:
    keys = list(MAKEUP_GRID)

    def walk(index: int, block: dict) -> Iterable[dict]:
        if index == len(keys):
            yield dict(block, provisional=False)
            return
        for value in MAKEUP_GRID[keys[index]]:
            yield from walk(index + 1, dict(block, **{keys[index]: value}))

    return walk(0, {})


# --------------------------------------------------------------------------
# The build


def build(
    ladder: Mapping[str, List[RawPeriod]],
    formats_dir: Path,
    rules_dir: Path,
    previous: Optional[Mapping[str, Any]],
    today: str,
    facts: Optional[Mapping[str, Tuple[str, bool]]] = None,
    card_info: Optional[Mapping[str, CardInfo]] = None,
    log: Optional[Callable[[str], None]] = None,
    held_back: Optional[List[Tuple[str, str]]] = None,
    left_out: Optional[List[Tuple[str, str]]] = None,
) -> dict:
    """The new file: each pool's open period replaced, the period that just ended
    added when the ladder holds it, the newest four kept; its own rules then the vetted
    borrowed ones, the pooled roles when they pass the role check, and makeup
    cut-offs when they pass theirs. ``previous`` is not changed.

    A pool whose open period is not ready (``"ready": false`` on all its events), has
    no decks, is a new period (an id the previous file does not hold for the pool)
    with under half of the previous file's names, or names its ladder decks right
    under 85% of the time is held back: it
    keeps exactly the previous file's periods (none without one), plus a good ended
    period, and still gets its rules, roles and makeup. Each is appended to
    ``held_back`` as ``(pool, reason)``. An ended period that is not ready, has no
    decks, fails the source checks or the known-answer test is left out and appended
    to ``left_out``; it never refuses the build.

    Raises ``BuildRefused`` when a pool's names fall under half of the previous
    file's for the same period id, its open lists fail to decode or name their cards
    too often, or most of their play is in unnamed archetypes (the source is broken),
    and when no format other than Brawl ends up with a new open period that has decks.
    A Brawl list problem only leaves Brawl's lists out (``_brawl``).
    """
    say = log or (lambda message: None)
    facts = facts or {}
    aliases = read_aliases(rules_dir)
    roles = read_roles(formats_dir)
    format_rules = {fmt: read_rules(formats_dir, fmt) for fmt in RULE_FORMATS}
    previous_formats = (previous or {}).get("formats") or {}
    formats: Dict[str, dict] = {}
    held: List[Tuple[str, str]] = []
    dropped: List[Tuple[str, str]] = []
    fresh: List[str] = []

    for pool in EVENTS:
        if pool == "brawl":
            continue
        raws = ladder.get(pool) or []
        old_periods = [
            dict(period) for period in (previous_formats.get(pool) or {}).get("periods") or []
        ]
        open_raws = [raw for raw in raws if raw.get("end") is None]
        ended_raws = [raw for raw in raws if raw.get("end") is not None]
        new = _open_period(pool, open_raws, old_periods, aliases, facts, say, held)
        ended = _ended_period(pool, ended_raws, aliases, facts, say, dropped)
        base = _with_ended(ended, old_periods) if ended is not None else old_periods
        periods = _keep_periods(new, base) if new is not None else base
        decks = periods[0]["decks"] if periods else []

        own_format = OWN_RULES.get(pool)
        rules = [dict(rule, own=True) for rule in read_rules(rules_dir, pool)]
        if own_format:
            rules += [dict(rule, own=True) for rule in format_rules[own_format]]
        for fmt in RULE_FORMATS:
            if fmt != own_format:
                rules += [
                    dict(rule, own=False) for rule in format_rules[fmt] if vet_borrowed(rule, decks)
                ]
        entry: Dict[str, Any] = {}
        if rules:
            entry["rules"] = rules[: deck_names.MAX_RULES]
        if periods:
            entry["periods"] = periods

        if roles and decks:
            named, right = role_check(
                _file(today, {pool: dict(entry, roles=roles)}), pool, facts=facts
            )
            say(f"{pool}: roles name {named:.0%} of role decks, {right:.0%} right")
            if right >= ROLE_BAR:
                entry["roles"] = roles
        makeup = tune_makeup(_file(today, {pool: entry}), pool, card_info, facts=facts)
        if makeup is not None:
            entry["makeup"] = makeup
        if decks:
            say(f"{pool}: makeup cut-offs {'written' if makeup else 'left out'}")

        if ended is not None and any(not deck["plain"] for deck in ended["decks"]):
            named, right = known_answer(
                _file(today, {pool: dict(entry, periods=[ended])}),
                pool,
                facts=facts,
                card_info=card_info,
            )
            say(
                f"{pool}: ended period {ended['id']}, {len(ended['decks'])} names; "
                f"known answer named {named:.0%}, {right:.0%} right"
            )
            if right < KNOWN_ANSWER_BAR:
                reason = (
                    f"ended period {ended['id']}: known-answer test {right:.0%} right "
                    f"(named {named:.0%}), under {KNOWN_ANSWER_BAR:.0%}"
                )
                say(f"{pool}: left out the {reason}")
                dropped.append((pool, reason))
                entry["periods"] = [period for period in entry["periods"] if period is not ended]
                ended = None
                if not entry["periods"]:
                    entry.pop("periods")

        if new is not None:
            fresh.append(pool)
        if new is not None and any(not deck["plain"] for deck in new["decks"]):
            named, right = known_answer(
                _file(today, {pool: entry}), pool, facts=facts, card_info=card_info
            )
            say(
                f"{pool}: {len(new['decks'])} names; known answer named {named:.0%}, "
                f"{right:.0%} right"
            )
            if right < KNOWN_ANSWER_BAR:
                reason = (
                    f"known-answer test {right:.0%} right (named {named:.0%}), "
                    f"under {KNOWN_ANSWER_BAR:.0%}"
                )
                say(f"{pool}: held back, the previous periods kept: {reason}")
                held.append((pool, reason))
                fresh.remove(pool)
                kept = [
                    dict(period)
                    for period in (previous_formats.get(pool) or {}).get("periods") or []
                ]
                if ended is not None:
                    kept = _with_ended(ended, kept)
                if kept:
                    entry["periods"] = kept
                else:
                    entry.pop("periods", None)
        samples = (previous_formats.get(pool) or {}).get("ladder", [])
        if pool in fresh:
            samples = [sample for raw in open_raws if (sample := ladder_sample(pool, raw, aliases))]
        if samples:
            entry["ladder"] = samples
        if entry:
            formats[pool] = entry

    brawl = _brawl(
        ladder.get("brawl") or [], aliases, facts, card_info, roles, formats, today, say, dropped
    )
    if brawl:
        formats["brawl"] = brawl

    if not fresh:
        reasons = "; ".join(f"{pool}: {reason}" for pool, reason in held)
        raise BuildRefused(
            "no format has a new period with decks" + (f" ({reasons})" if reasons else "")
        )
    if held_back is not None:
        held_back.extend(held)
    if left_out is not None:
        left_out.extend(dropped)

    result = _file(today, formats)
    try:
        deck_names.parse_file(result)
    except deck_names.DeckFileError as exc:
        raise BuildRefused(f"the reader refuses the new file: {exc}") from None
    return result


def _ready(raws: List[RawPeriod]) -> Tuple[List[RawPeriod], List[str]]:
    """The raws the source had computed, and the events of those it had not."""
    ready = [raw for raw in raws if raw.get("ready", True)]
    waiting = [str(raw.get("event")) for raw in raws if not raw.get("ready", True)]
    return ready, waiting


def _open_period(
    pool: str,
    raws: List[RawPeriod],
    old_periods: List[dict],
    aliases: Mapping[str, str],
    facts: Mapping[str, Tuple[str, bool]],
    say: Callable[[str], None],
    held: List[Tuple[str, str]],
) -> Optional[dict]:
    """The pool's new open period, or None (none fetched, or held back)."""
    if not raws:
        return None
    ready, waiting = _ready(raws)
    if not ready:
        reason = f"the source has not computed {', '.join(waiting)} yet"
        say(f"{pool}: held back, the previous periods kept: {reason}")
        held.append((pool, reason))
        return None
    if waiting:
        say(f"{pool}: {', '.join(waiting)} not ready; built from the other events")
    merged = merge_events(ready)
    _check_counts(pool, merged["counts"], say)
    unnamed: Dict[str, int] = {}
    new = ladder_decks(merged, aliases, facts, unnamed)
    if unnamed["lists"]:
        say(
            f"{pool}: {unnamed['lists']} lists of unnamed archetypes left out "
            f"({unnamed['played']} of {unnamed['total']} play)"
        )
    if not old_periods and unnamed["played"] > MAX_UNNAMED_SHARE * unnamed["total"]:
        raise BuildRefused(
            f"{pool}: {unnamed['played']} of {unnamed['total']} play is in archetypes "
            f"the source did not name"
        )
    if not new["decks"]:
        reason = "the new period has no decks"
        say(f"{pool}: held back, the previous periods kept: {reason}")
        held.append((pool, reason))
        return None
    if old_periods:
        before = len(_newest_period({"periods": old_periods})["decks"])
        if len(new["decks"]) < before / 2:
            if new["id"] in {period["id"] for period in old_periods}:
                # The same period read again with half its names gone: the source broke.
                raise BuildRefused(
                    f"{pool}: {len(new['decks'])} names, under half of the previous file's "
                    f"{before}"
                )
            # A period change: the new period can be under a day old and thin.
            reason = (
                f"new period {new['id']} has {len(new['decks'])} names, under half of the "
                f"previous file's {before}"
            )
            say(f"{pool}: held back, the previous periods kept: {reason}")
            held.append((pool, reason))
            return None
    return new


def _ended_period(
    pool: str,
    raws: List[RawPeriod],
    aliases: Mapping[str, str],
    facts: Mapping[str, Tuple[str, bool]],
    say: Callable[[str], None],
    dropped: List[Tuple[str, str]],
) -> Optional[dict]:
    """The period that just ended, built like the open one; None, and reported in
    ``dropped``, when it is not ready, empty or fails a source check."""
    if not raws:
        return None
    label = f"ended period {raws[0]['id']}"
    ready, waiting = _ready(raws)

    def leave_out(reason: str) -> None:
        say(f"{pool}: left out the {label}: {reason}")
        dropped.append((pool, f"{label}: {reason}"))

    if not ready:
        leave_out(f"the source has not computed {', '.join(waiting)} yet")
        return None
    if waiting:
        say(f"{pool}: {label}: {', '.join(waiting)} not ready; built from the other events")
    merged = merge_events(ready)
    try:
        _check_counts(pool, merged["counts"], say)
    except BuildRefused as exc:
        leave_out(str(exc).split(": ", 1)[-1])
        return None
    unnamed: Dict[str, int] = {}
    period = ladder_decks(merged, aliases, facts, unnamed)
    if unnamed["played"] > MAX_UNNAMED_SHARE * unnamed["total"]:
        leave_out(
            f"{unnamed['played']} of {unnamed['total']} play is in archetypes the source "
            f"did not name"
        )
        return None
    if not period["decks"]:
        leave_out("it has no decks")
        return None
    return period


def _with_ended(ended: dict, periods: List[dict]) -> List[dict]:
    """``periods`` with the ended period in place of one with its id, an older open
    period closed at the ended one's start, newest first, at most ``KEEP_PERIODS``."""
    start = _when(ended["start"])
    kept = []
    for period in periods:
        if period["id"] == ended["id"]:
            continue
        if _when(period["start"]) < start and period.get("end") is None:
            period = dict(period, end=ended["start"])
        kept.append(period)
    kept.append(ended)
    kept.sort(key=lambda period: _when(period["start"]), reverse=True)
    return kept[:KEEP_PERIODS]


def _check_counts(pool: str, counts: Mapping[str, int], say: Callable[[str], None]) -> None:
    """Refuse a pool whose deck rows failed to decode, or whose card entries had no
    name, past the allowed shares."""
    rows, undecoded = counts.get("rows", 0), counts.get("undecoded", 0)
    found, unresolved = counts.get("cards", 0), counts.get("unresolved", 0)
    if rows:
        say(
            f"{pool}: {rows} lists read, {undecoded} not decoded; "
            f"{unresolved} of {found + unresolved} card entries without a name"
        )
    if rows and undecoded > MAX_UNDECODED_SHARE * rows:
        raise BuildRefused(f"{pool}: {undecoded} of {rows} lists failed to decode")
    if unresolved and unresolved > MAX_UNRESOLVED_SHARE * (found + unresolved):
        raise BuildRefused(
            f"{pool}: {unresolved} of {found + unresolved} card entries have no name"
        )


def _brawl(
    raws: List[RawPeriod],
    aliases: Mapping[str, str],
    facts: Mapping[str, Tuple[str, bool]],
    card_info: Optional[Mapping[str, CardInfo]],
    roles: Dict[str, List[str]],
    formats: Mapping[str, dict],
    today: str,
    say: Callable[[str], None],
    dropped: Optional[List[Tuple[str, str]]] = None,
) -> Dict[str, Any]:
    """Brawl: the pooled roles, and makeup cut-offs tuned on its own open ladder
    lists when their names carry a role and the tuning passes its bar. Otherwise a
    block marked provisional: Historic's, else Standard's, else another pool's written
    this run, else ``STARTING_MAKEUP``. No rules and no lists. Lists that fail the
    source checks are left out (appended to ``dropped``) and Brawl takes the
    provisional block: a Brawl problem never refuses the build."""
    entry: Dict[str, Any] = {}
    if roles:
        entry["roles"] = roles
    ready, _waiting = _ready([raw for raw in raws if raw.get("end") is None])
    period = None
    if ready:
        merged = merge_events(ready)
        try:
            _check_counts("brawl", merged["counts"], say)
        except BuildRefused as exc:
            reason = f"its open lists: {str(exc).split(': ', 1)[-1]}"
            say(f"brawl: left out its own lists ({reason})")
            if dropped is not None:
                dropped.append(("brawl", reason))
        else:
            period = ladder_decks(merged, aliases, facts)
    if period is not None and any(_role_word(deck["name"]) for deck in period["decks"]):
        makeup = tune_makeup(
            _file(today, {"brawl": {"periods": [period]}}), "brawl", card_info, facts=facts
        )
        if makeup is not None:
            say("brawl: makeup cut-offs tuned on its own lists")
            entry["makeup"] = makeup
            return entry
    order = list(BRAWL_MAKEUP_FROM) + [pool for pool in EVENTS if pool not in BRAWL_MAKEUP_FROM]
    source = next((pool for pool in order if (formats.get(pool) or {}).get("makeup")), None)
    if source is not None:
        say(f"brawl: provisional makeup cut-offs copied from {source}")
        entry["makeup"] = dict(formats[source]["makeup"], provisional=True)
    else:
        say("brawl: provisional makeup cut-offs from the starting values")
        entry["makeup"] = dict(STARTING_MAKEUP, provisional=True)
    return entry


def _keep_periods(new: Optional[dict], old: List[dict]) -> List[dict]:
    """The new period in place of the one with its id, an older open period closed at
    the new one's start, newest first, at most ``KEEP_PERIODS``."""
    periods = [period for period in old if new is None or period["id"] != new["id"]]
    if new is not None:
        start = _when(new["start"])
        kept = []
        for period in periods:
            if _when(period["start"]) >= start:
                continue
            if period.get("end") is None:
                period["end"] = new["start"]
            kept.append(period)
        periods = [new] + kept
    periods.sort(key=lambda period: _when(period["start"]), reverse=True)
    return periods[:KEEP_PERIODS]


def _file(today: str, formats: Mapping[str, Any]) -> dict:
    return {
        "schema": deck_names.SCHEMA,
        "built": today,
        "sources": list(SOURCES),
        "formats": dict(formats),
    }
