"""Deck Finder HTTP API: dashboard endpoints over the deck-downloader providers.

The terminal Deck Finder's provider layer (mtga_deck_downloader.providers) is
UI-agnostic; this module exposes it to the dashboard's React page. Scrapes run
as background jobs (they take seconds and are rate-limited), results are
cached by provider, format, source and limit. Import site clients lazily so
the dashboard stays stdlib-only until a site is actually requested.

Endpoints (all under /api/deckfinder/):
- GET  inventory                 -> latest recorded inventory for the wildcard strip
- GET  providers                 -> provider metadata for the picker
- GET  sources?provider=&format= -> source list for one provider
- POST fetch    {provider, format, source_url?, source_name?, limit?, refresh?}
                                 -> {done, decks, view} on cache hit or {job}
- GET  job?id=&wait=1            -> {status, note?, error?, decks?, view?}
- POST cancel   {job}           -> stop further requests for a superseded job
- POST hydrate  {provider, deck} -> {deck} with deck_text resolved
- POST variants {provider, format, deck, source_name?}
                                 -> {job} (archetype variants / event decklists)
- POST surprise {format?}        -> {job} resolving to one random hydrated deck
- POST card-info {deck_text}     -> {colors, card_info} from the local card database

A deck that carries its list also carries "colors" (WUBRG letters), worked out
from the same local card DB; a deck listed without its cards carries the colors
its site's results gave (including event and archetype listings), if any. Nothing
here asks a website for card data.

Result payloads carry a per-site table spec ("columns" on the view plus a
"cells" dict per deck) computed with the same column rules as the terminal
Deck Finder (_show_deck_table in mtga_deck_downloader.ui), so each site's
table looks the same in the dashboard as it does in the terminal. Creator
lists are edited in the desktop Settings dialog (settings_dialog.py) through
read_creator_config/write_creator_config below.
"""

from __future__ import annotations

import dataclasses
import json
import logging
import random
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from mtga_deck_downloader.fetching import FetchCache, check_cancelled

from . import deckfinder_jobs

_LOG = logging.getLogger(__name__)
_CACHE = FetchCache(capacity=64)
_PROVIDERS: Optional[list] = None
_PROVIDERS_LOCK = threading.Lock()


# --------------------------------------------------------------------------
# Provider access (lazy)


def _providers() -> list:
    global _PROVIDERS
    with _PROVIDERS_LOCK:
        if _PROVIDERS is None:
            from mtga_deck_downloader.providers.registry import load_providers

            _PROVIDERS = load_providers()
        return _PROVIDERS


def _invalidate_providers() -> None:
    """Drop provider instances and caches (after a config change)."""
    global _PROVIDERS
    with _PROVIDERS_LOCK:
        _PROVIDERS = None
    _CACHE.clear()


def _provider_by_key(key: str):
    for provider in _providers():
        if provider.key == key:
            return provider
    raise LookupError(f"Unknown Deck Finder provider: {key}")


def _match_format(raw: Optional[str]):
    from mtga_deck_downloader.models import MatchFormat

    value = str(raw or "any").lower()
    if value == "bo1":
        return MatchFormat.BO1
    if value == "bo3":
        return MatchFormat.BO3
    return MatchFormat.ANY


# --------------------------------------------------------------------------
# Serialization


def _serialize_source(source) -> Dict[str, Any]:
    return {
        "name": source.name,
        "url": source.url,
        "description": source.description,
        "formats": [fmt.value for fmt in source.formats],
    }


def _serialize_deck(deck) -> Dict[str, Any]:
    data = dataclasses.asdict(deck)
    # The list's own colors win over what a site's results say (a guess from
    # its color counts, for decks it lists without their cards).
    colors = _deck_colors(_deck_cards(data.get("deck_text"))) or data.get("colors")
    if colors:
        data["colors"] = colors
    else:
        data.pop("colors", None)
    return data


# --------------------------------------------------------------------------
# Card facts from Arena's local card DB (no network)


def _deck_cards(text: Any) -> Optional[List[Dict[str, Any]]]:
    """The deck text's cards as Deck Manager parses an import; None when unreadable."""
    if not isinstance(text, str) or not text.strip():
        return None
    try:
        from .deck_manager import parse_import

        return parse_import(text)["cards"] or None
    except Exception:
        return None


def _deck_colors(cards: Optional[List[Dict[str, Any]]]) -> Optional[str]:
    """WUBRG letters (C colorless) scored as Deck Manager's tiles; None when unknown."""
    if not cards:
        return None
    try:
        from .deck_colors import deck_colors

        return deck_colors(cards) or None
    except Exception:
        return None


def _handle_card_info(payload: Dict[str, Any]) -> Dict[str, Any]:
    """The open deck's colors, mana costs and types.

    Local lookups only (the indexes Deck Manager's dialogs use, kept in
    memory), so opening a deck asks no website for anything.
    """
    text = payload.get("deck_text")
    if not isinstance(text, str):
        raise ValueError("card-info requires deck_text")
    cards = _deck_cards(text)
    if not cards:
        return {"colors": None, "card_info": {}}
    from .deck_manager_api import _card_info

    return {"colors": _deck_colors(cards), "card_info": _card_info(cards)}


def _deck_from_payload(payload: Dict[str, Any]):
    from mtga_deck_downloader.models import DeckEntry

    fields = {field.name for field in dataclasses.fields(DeckEntry)}
    kwargs = {key: value for key, value in payload.items() if key in fields}
    return DeckEntry(**kwargs)


def _serialize_view(view) -> Dict[str, Any]:
    return {
        "title": view.title,
        "count_label": view.count_label,
        "name_column_label": view.name_column_label,
        "selection_label": view.selection_label,
        "selection_action": view.selection_action,
        "helper_text": view.helper_text,
        "show_notes": view.show_notes,
    }


def _format_options(provider) -> List[str]:
    """Formats to offer after the site is picked, mirroring the terminal
    app's _pick_format: Any-only providers skip the choice entirely, others
    offer only the formats their sources actually carry (plus Any)."""
    from mtga_deck_downloader.models import MatchFormat

    supported = provider.supported_formats
    if supported == {MatchFormat.ANY}:
        return ["any"]
    options = [fmt.value for fmt in (MatchFormat.BO1, MatchFormat.BO3) if fmt in supported]
    options.append("any")
    return options


def _serialize_provider(provider) -> Dict[str, Any]:
    return {
        "key": provider.key,
        "display_name": provider.display_name,
        "description": provider.description,
        "homepage": provider.homepage,
        "format_options": _format_options(provider),
        "uses_source_picker": provider.uses_source_picker,
        "allow_all_sources": provider.allow_all_sources,
        "source_picker_title": provider.source_picker_title,
        "source_picker_all_label": provider.source_picker_all_label,
        # Aetherhub shows its configured creators next to the format choice
        # (the terminal app's format screen); picking one fetches directly.
        "creators": [
            {
                "label": source.name.removeprefix("Creator: ").strip() or source.name,
                "name": source.name,
                "url": source.url,
                "description": source.description,
            }
            for source in provider.format_screen_sources
        ],
    }


# --------------------------------------------------------------------------
# Per-site table spec — a port of the terminal Deck Finder's column logic
# (_show_deck_table and friends in mtga_deck_downloader.ui). Keep the two in
# sync: each site's table should look the same in both UIs.


def _format_percent(value) -> str:
    if value is None:
        return "-"
    return f"{value:.2f}%"


def _note_value(notes: Optional[str], label: str) -> Optional[str]:
    if not notes:
        return None
    prefix = f"{label}:"
    for part in notes.split("|"):
        cleaned = part.strip()
        if cleaned.startswith(prefix):
            value = cleaned.removeprefix(prefix).strip()
            return value or None
    return None


def _display_note_parts(notes: str, source_site: str) -> List[str]:
    values: List[str] = []
    for part in notes.split("|"):
        cleaned = part.strip()
        if not cleaned:
            continue
        if source_site == "tcgplayer.com" and (
            cleaned.startswith("Creator:") or cleaned.startswith("Created:")
        ):
            continue
        values.append(cleaned)
    return values


def _aetherhub_creator_tags(notes: Optional[str]) -> str:
    if not notes:
        return "-"
    for part in notes.split("|"):
        cleaned = part.strip()
        if cleaned.startswith("Tags:"):
            tags = cleaned.removeprefix("Tags:").strip()
            return tags or "-"
    return "-"


def _is_magic_gg_ranked_decklist(event_name: Optional[str]) -> bool:
    lowered = (event_name or "").lower()
    return "standard ranked decklists" in lowered


def _table_note(
    deck,
    include_event_name: bool = True,
    source_name: str = "",
) -> str:
    if deck.source_site == "aetherhub.com" and source_name.startswith("Creator: "):
        return _aetherhub_creator_tags(deck.notes)
    if deck.source_site == "moxfield.com":
        return deck.event_date or _note_value(deck.notes, "Updated") or "-"
    if deck.source_site == "magic.gg" and _is_magic_gg_ranked_decklist(deck.event_name):
        return "-"

    note_parts: List[str] = []
    if include_event_name and deck.event_name:
        note_parts.append(deck.event_name)
    if deck.notes:
        note_parts.extend(_display_note_parts(deck.notes, deck.source_site))
    if not note_parts:
        return "-"
    # Let the dashboard wrap notes to the space it has. A fixed terminal
    # width can cut off a weekly change or the player in an event.
    return " | ".join(note_parts).replace("\n", " ").strip()


def _notes_column_label(provider_key: str) -> str:
    if provider_key == "moxfield":
        return "Updated"
    return "Event/Notes"


def _date_column_label(provider_key: str, decks) -> Optional[str]:
    if not any(deck.event_date for deck in decks):
        return None
    if provider_key in {"aetherhub", "youtube"}:
        return "Posted"
    if provider_key in ("magic_gg", "mtgo"):
        return "Date"
    if provider_key == "tcgplayer" and any(_note_value(deck.notes, "Created") for deck in decks):
        return "Created"
    return None


def _table_spec(
    provider,
    decks,
    view,
    source_name: str = "",
) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]]:
    """Column list + one display-cell dict per deck, matching the CLI table."""
    provider_key = provider.key
    show_win_rate = any(deck.win_rate is not None for deck in decks)
    show_matches = any(deck.matches is not None for deck in decks)
    show_placing = any(deck.placing is not None for deck in decks)
    all_creators = provider_key == "moxfield" and not source_name
    show_player = all_creators or (
        provider_key != "tcgplayer" and any(deck.player_name is not None for deck in decks)
    )
    show_notes = (
        provider_key not in {"magic_gg", "tcgplayer"}
        if view.show_notes is None
        else view.show_notes
    )
    date_label = _date_column_label(provider_key, decks)
    suppress_event_names = (
        provider_key == "tcgplayer" and source_name == "Events" and view.title.endswith("Top Decks")
    )

    columns: List[Dict[str, Any]] = [
        {"key": "index", "label": "#", "numeric": True},
        {"key": "name", "label": view.name_column_label},
    ]
    if show_win_rate:
        columns.append({"key": "win_rate", "label": "Win %", "numeric": True})
    if show_matches:
        columns.append({"key": "matches", "label": "Matches", "numeric": True})
    if show_placing:
        columns.append({"key": "placing", "label": "Place"})
    if show_player:
        label = "Creator" if all_creators or provider_key == "youtube" else "Player"
        columns.append({"key": "player", "label": label})
    columns.append({"key": "format", "label": "Format"})
    if show_notes:
        columns.append({"key": "notes", "label": _notes_column_label(provider_key)})
    if date_label:
        columns.append({"key": "date", "label": date_label})

    cells: List[Dict[str, str]] = []
    for idx, deck in enumerate(decks, start=1):
        row = {
            "index": str(idx),
            "name": deck.name,
            "format": deck.format_label,
        }
        if show_win_rate:
            row["win_rate"] = _format_percent(deck.win_rate)
        if show_matches:
            row["matches"] = str(deck.matches) if deck.matches is not None else "-"
        if show_placing:
            row["placing"] = deck.placing or "-"
        if show_player:
            player = _note_value(deck.notes, "Creator") if all_creators else deck.player_name
            row["player"] = player or "-"
        if show_notes:
            row["notes"] = _table_note(
                deck,
                include_event_name=not suppress_event_names,
                source_name=source_name,
            )
        if date_label:
            # A deck may be published days after the tournament. Keep the
            # event date intact for opening the event's own decklists.
            posted = _note_value(deck.notes, "Created") if date_label == "Created" else None
            row["date"] = posted or deck.event_date or "-"
        cells.append(row)
    return columns, cells


# --------------------------------------------------------------------------
# Fetch / hydrate / variants / surprise


def _resolve_source(provider, source_url: Optional[str], source_name: str = ""):
    """Find a source across ALL of the provider's sources (creator sources
    included — Aetherhub keeps those off list_sources). Some providers reuse
    one URL for several sources (TCGplayer's sections), so the name
    disambiguates when given."""
    if not source_url and not source_name:
        return None
    for source in provider.sources:
        if source_url and source.url != source_url:
            continue
        if source_name and source.name != source_name:
            continue
        return source
    raise LookupError(f"Unknown source for {provider.key}: {source_name or source_url}")


def _run_fetch(key) -> Dict[str, Any]:
    # Capture the generation when queued. A superseded fetch that finishes
    # after Refresh cannot repopulate the current cache.
    provider, _, fmt_value, source_url, source_name, limit = key
    provider_key = provider.key
    fmt = _match_format(fmt_value)
    source = _resolve_source(provider, source_url or None, source_name)
    decks = provider.fetch_decks(fmt, limit=limit, source=source)
    check_cancelled()
    view = provider.result_view_config(source)
    warnings = getattr(decks, "warnings", [])
    if warnings:
        view = dataclasses.replace(
            view, helper_text=" ".join([view.helper_text or "", *warnings]).strip()
        )
    if (
        provider_key == "untapped"
        and decks
        and not any(deck.win_rate is not None for deck in decks)
    ):
        # untapped.gg's free API carries win rates for the Bo1 ladder only;
        # Bo3 (Traditional) meta stats are Premium-gated upstream. Say so
        # instead of silently dropping the Win % column.
        import dataclasses as _dc

        note = (
            "untapped.gg only shares Bo3 win rates with Premium subscribers, "
            "so these archetypes are ranked by matches played."
        )
        view = _dc.replace(
            view,
            helper_text=f"{view.helper_text} {note}" if view.helper_text else note,
        )
    columns, cells = _table_spec(provider, decks, view, source.name if source else "")
    serialized = [{**_serialize_deck(deck), "cells": row} for deck, row in zip(decks, cells)]
    view_payload = {**_serialize_view(view), "columns": columns}
    result = {"decks": serialized, "view": view_payload}
    if getattr(decks, "cacheable", True):
        _CACHE[key] = result
    return result


def _handle_fetch(payload: Dict[str, Any]) -> Dict[str, Any]:
    provider_key = str(payload.get("provider") or "")
    fmt_value = str(payload.get("format") or "any").lower()
    source_url = str(payload.get("source_url") or "")
    source_name = str(payload.get("source_name") or "")
    limit = max(1, min(int(payload.get("limit") or 50), 100))
    refresh = bool(payload.get("refresh"))

    provider = _provider_by_key(provider_key)
    if refresh:
        _resolve_source(provider, source_url or None, source_name)
        provider.refresh()
    key = (provider, provider.generation, fmt_value, source_url, source_name, limit)
    cached = _CACHE.get(key)
    if cached is not None:
        _LOG.debug("Deck Finder %s list cache hit", provider_key)
        return {"done": True, **cached}

    job_id = deckfinder_jobs.start_job(
        lambda: _run_fetch(key),
        operation=f"Deck Finder {provider_key} list",
        note=(
            "Checking the latest 15 YouTube videos for decklists…"
            if provider_key == "youtube"
            else f"Fetching decks from {provider_key}…"
        ),
    )
    return {"job": job_id}


def _handle_variants(payload: Dict[str, Any]) -> Dict[str, Any]:
    provider_key = str(payload.get("provider") or "")
    fmt_value = str(payload.get("format") or "any").lower()
    source_name = str(payload.get("source_name") or "")
    deck_payload = payload.get("deck")
    if not isinstance(deck_payload, dict):
        raise ValueError("variants requires a deck payload")
    provider = _provider_by_key(provider_key)
    parent = _deck_from_payload(deck_payload)
    key = (provider, provider.generation, fmt_value, parent, source_name, "variants")

    def _run() -> Dict[str, Any]:
        fmt = _match_format(fmt_value)
        cached = _CACHE.get(key)
        if cached is not None:
            return cached
        variants = provider.fetch_deck_variants(parent, fmt) or []
        check_cancelled()
        if provider_key == "untapped":
            # Untapped's color byte can cover the whole archetype, including
            # splashes absent from an individual main deck. Score the encoded
            # titles locally without opening any of the variants.
            from .deck_colors import colors_from_title_ids

            for i, deck in enumerate(variants):
                colors = colors_from_title_ids(provider.color_title_ids(deck))
                if colors:
                    variants[i] = dataclasses.replace(deck, colors=colors)
        view = provider.result_view_config(None, variants=True, parent=parent)
        columns, cells = _table_spec(provider, variants, view, source_name)
        result = {
            "decks": [
                {**_serialize_deck(deck), "cells": row} for deck, row in zip(variants, cells)
            ],
            "view": {**_serialize_view(view), "columns": columns},
        }

        if variants and getattr(variants, "cacheable", True):
            _CACHE[key] = result
        return result

    return {
        "job": deckfinder_jobs.start_job(
            _run, f"Loading variants of {parent.name}…", f"Deck Finder {provider_key} variants"
        )
    }


def _handle_hydrate(payload: Dict[str, Any]) -> Dict[str, Any]:
    provider = _provider_by_key(str(payload.get("provider") or ""))
    deck_payload = payload.get("deck")
    if not isinstance(deck_payload, dict):
        raise ValueError("hydrate requires a deck payload")
    started = time.monotonic()
    hydrated = provider.hydrate_deck(_deck_from_payload(deck_payload))
    _LOG.debug(
        "Deck Finder %s detail in %.0f ms", provider.key, (time.monotonic() - started) * 1000
    )
    return {"deck": _serialize_deck(hydrated)}


def _handle_surprise(payload: Dict[str, Any]) -> Dict[str, Any]:
    fmt_value = str(payload.get("format") or "any").lower()

    def _run() -> Dict[str, Any]:
        fmt = _match_format(fmt_value)
        providers = _providers()
        # Openable rows only. An event or archetype index cannot produce deck text.
        cached = []
        for (site, generation, mode, *_), result in _CACHE.items():
            if site not in providers or site.generation != generation:
                continue
            if fmt.value != "any" and mode != fmt.value:
                continue
            if result["view"]["selection_action"] == "details":
                cached.extend((site, row) for row in result["decks"])

        def choices():
            for site, row in random.sample(cached, k=min(3, len(cached))):
                yield site, _deck_from_payload(row)
            for site in random.sample(providers, len(providers)):
                check_cancelled()
                if fmt.value != "any" and fmt not in site.supported_formats:
                    continue
                if site.result_view_config().selection_action != "details":
                    continue
                # One random profile/feed is enough, even for All Creators.
                source = None
                if site.key in ("aetherhub", "moxfield"):
                    sources = site.list_sources(fmt)
                    if not sources:
                        continue
                    source = random.choice(sources)
                try:
                    key = (
                        site,
                        site.generation,
                        fmt.value,
                        source.url if source else "",
                        source.name if source else "",
                        25,
                    )
                    result = _run_fetch(key)
                    decks = result["decks"]
                except Exception:
                    check_cancelled()
                    continue
                for row in random.sample(decks, k=min(3, len(decks))):
                    yield site, _deck_from_payload(row)

        for provider, deck in choices():
            check_cancelled()
            try:
                hydrated = deck if deck.deck_text else provider.hydrate_deck(deck)
            except Exception:
                check_cancelled()
                continue
            if hydrated.deck_text:
                return {"provider": provider.key, "deck": _serialize_deck(hydrated)}
        raise RuntimeError("No provider returned a copyable deck")

    return {
        "job": deckfinder_jobs.start_job(
            _run, "Finding you a surprise deck…", "Deck Finder surprise"
        )
    }


# --------------------------------------------------------------------------
# Creator config (read/written by the desktop Settings dialog)


def _creator_list(creators) -> List[Dict[str, Any]]:
    return [{"name": creator.name, "short_name": creator.short_name} for creator in creators]


def read_creator_config() -> Dict[str, Any]:
    from mtga_deck_downloader.config import load_config, resolve_config_path

    config = load_config()
    return {
        "path": str(resolve_config_path()),
        "moxfield": _creator_list(config.moxfield_creators),
        "aetherhub": _creator_list(config.aetherhub_creators),
        "tcgplayer": _creator_list(config.tcgplayer_creators),
        "youtube": [
            {"name": creator.name, "short_name": creator.short_name, "channel": creator.channel}
            for creator in config.youtube_creators
        ],
    }


def _writable_config_path() -> Path:
    from mtga_deck_downloader.config import (
        BUNDLED_CONFIG_PATH,
        resolve_config_path,
        user_config_path,
    )

    resolved = resolve_config_path()
    if resolved == BUNDLED_CONFIG_PATH:
        # Never write into the bundled default — promote to the user config.
        return user_config_path()
    return resolved


def write_creator_config(payload: Dict[str, Any]) -> Dict[str, Any]:
    def _entries(key: str) -> List[Dict[str, str]]:
        entries = []
        for item in payload.get(key) or []:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            entry: Dict[str, str] = {"Name": name}
            short = str(item.get("short_name") or "").strip()
            if short:
                entry["ShortName"] = short
            entries.append(entry)
        return entries

    path = _writable_config_path()
    document = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if not isinstance(document, dict):
        raise ValueError("Deck Finder configuration must be a JSON object.")
    document.update(
        {
            "MoxfieldNames": _entries("moxfield"),
            "AtherhubCreators": _entries("aetherhub"),
            "TcgplayerCreators": _entries("tcgplayer"),
        }
    )
    if "youtube" in payload:
        from mtga_deck_downloader.config import parse_youtube_creator

        if not isinstance(payload["youtube"], list):
            raise ValueError("YouTube creators must be a list.")
        entries = []
        for item in payload["youtube"]:
            creator = parse_youtube_creator(item)
            if creator is None:
                raise ValueError("Each YouTube creator needs a valid channel URL or @handle.")
            entries.append(
                {"Channel": creator.channel, "Name": creator.name, "ShortName": creator.short_name}
            )
        document["YouTubeCreators"] = entries
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    _invalidate_providers()
    return read_creator_config()


# --------------------------------------------------------------------------
# HTTP dispatch (called from dashboard.py; returns (status, json_dict) or None)


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Optional[Path] = None
) -> Optional[Tuple[int, Dict[str, Any]]]:
    try:
        if path == "/api/deckfinder/inventory":
            from .dashboard import _latest_inventory

            if db_path is None or not db_path.is_file():
                return 200, {"inventory": None}
            with closing(
                sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)
            ) as conn:
                return 200, {"inventory": _latest_inventory(conn)}
        if path == "/api/deckfinder/providers":
            providers = [_serialize_provider(p) for p in _providers()]
            # Providers that failed to load are swallowed by the registry so
            # one bad site never takes the rest down; when NONE loaded the
            # page needs to say why rather than show an empty list.
            from mtga_deck_downloader.providers.registry import LAST_PROVIDER_ERRORS

            return 200, {"providers": providers, "errors": list(LAST_PROVIDER_ERRORS)}
        if path == "/api/deckfinder/sources":
            provider = _provider_by_key(query.get("provider", [""])[0])
            fmt = _match_format(query.get("format", [None])[0])
            sources = provider.list_sources(fmt) if provider.uses_source_picker else []
            return 200, {"sources": [_serialize_source(s) for s in sources]}
        if path == "/api/deckfinder/job":
            return 200, deckfinder_jobs.job_payload(
                query.get("id", [""])[0], wait=query.get("wait") == ["1"]
            )
    except LookupError as exc:
        return 404, {"error": str(exc)}
    except Exception as exc:  # pragma: no cover - defensive surface
        return 500, {"error": f"{type(exc).__name__}: {exc}"}
    return None


def handle_post(path: str, payload: Dict[str, Any]) -> Optional[Tuple[int, Dict[str, Any]]]:
    try:
        if path == "/api/deckfinder/cancel":
            return 200, deckfinder_jobs.cancel_job(str(payload.get("job") or ""))
        if path == "/api/deckfinder/fetch":
            return 200, _handle_fetch(payload)
        if path == "/api/deckfinder/variants":
            return 200, _handle_variants(payload)
        if path == "/api/deckfinder/hydrate":
            return 200, _handle_hydrate(payload)
        if path == "/api/deckfinder/surprise":
            return 200, _handle_surprise(payload)
        if path == "/api/deckfinder/card-info":
            return 200, _handle_card_info(payload)
    except LookupError as exc:
        return 404, {"error": str(exc)}
    except (ValueError, TypeError) as exc:
        return 400, {"error": str(exc)}
    except Exception as exc:  # pragma: no cover - defensive surface
        return 500, {"error": f"{type(exc).__name__}: {exc}"}
    return None
