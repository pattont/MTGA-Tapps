"""What an AI request costs: model prices looked up from public lists.

Nobody maintains a price file for Tapps. The app looks the prices up itself,
only for the models it needs, from public, community-kept lists:

1. xAI's own model list, when Settings loads it (``note_api_prices``): USD
   cents per 100 million tokens.
2. ``MODELS_DEV_URL`` (models.dev): providers are top-level keys; each model's
   ``cost.input`` / ``cost.output`` are dollars per million tokens, with
   ``cache_read`` and context ``tiers``.
3. ``LITELLM_URL`` (LiteLLM's list), for a model models.dev lacks or when it
   fails: keys are model ids (some prefixed ``xai/``, ``gemini/``), prices in
   dollars per token.

Both lists also say whether a model can reason (models.dev ``reasoning``,
LiteLLM ``supports_reasoning``). That is a capability, not what a call
costs: it is kept as ``ModelPrice.reasoning``, and ``estimate`` counts a
model as reasoning only where the app's request lets it reason.

A lookup runs on a daemon thread, never on a request's thread or in the
tracker loop: when a model is picked or saved, when Settings' AI section is
read, and otherwise at most once a day (``start_daily``). It runs only while
Settings → AI is on, a cloud provider is chosen and
``MTGA_TRACKER_DISABLE_UPDATES`` is not ``1``. On its own (Settings read,
the daily check) it also waits for that provider's key (``provider_set_up``):
an install that never set AI up downloads nothing. Before a key is saved only
the player's own pick in the form looks a price up. It sends nothing but the
request (a generic User-Agent, no query string), reads at most ``MAX_BYTES``
and stream-parses only the entries it needs. A failed or malformed fetch
keeps the last cache and is never an error on a page; no price found means
the page shows tokens only and the provider's pricing link.

The cache (``<data dir>/ai_prices/prices.json``) holds only the configured
models and the models of the last loaded Settings model list, at most
``MAX_ENTRIES``. The big lists are never kept.
"""

import json
import os
import re
import sys
import tempfile
import threading
import urllib.request
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, ContextManager, Dict, Iterable, List, Optional, Set, Tuple

from .ai_prompts import HOSTED_COACH_TOKENS
from .paths import DATA_DIR

MODELS_DEV_URL = "https://models.dev/api.json"
LITELLM_URL = (
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json"
)
MAX_BYTES = 16 * 1024 * 1024
MAX_ENTRIES = 200
#: The highest price per million tokens taken as real.
MAX_PRICE = 1000.0
DISABLE_ENV = "MTGA_TRACKER_DISABLE_UPDATES"
USER_AGENT = "TappsTracker (prices)"
FETCH_TIMEOUT = 30

#: A price this old is looked up again; a model no list had, after an hour.
FRESH_FOR = timedelta(hours=24)
MISS_RETRY = timedelta(hours=1)
WAKE_SECONDS = 60 * 60

#: The app's provider keys and their names in each list.
MODELS_DEV_PROVIDERS = {
    "openai": "openai",
    "claude": "anthropic",
    "gemini": "google",
    "grok": "xai",
}
_LITELLM_PREFIXES = {
    "openai": "openai/",
    "claude": "anthropic/",
    "gemini": "gemini/",
    "grok": "xai/",
}
#: A bare LiteLLM key counts only when its ``litellm_provider`` is the provider's own.
_LITELLM_OWNERS = {
    "openai": {"openai"},
    "claude": {"anthropic"},
    "gemini": {"gemini"},
    "grok": {"xai"},
}
CLOUD_PROVIDERS = tuple(MODELS_DEV_PROVIDERS)

#: What "a typical game review" means in Settings' price table: the prompt and
#: reply sizes measured on real games (docs/AI_COACH.md, Cost).
TYPICAL_GAME_REVIEW = {
    "input_tokens": 3000,
    "expected_output": 800,
    "reasoning_allowance": 600,
    "max_tokens": HOSTED_COACH_TOKENS,
}

#: Google gives some keys a free tier: a note beside the price, never a price.
FREE_TIER_PROVIDERS = ("gemini",)

_DATE_SUFFIX_RE = re.compile(r"-(\d{4}-\d{2}-\d{2}|\d{8})$")
_LITELLM_LONG_RE = re.compile(r"input_cost_per_token_above_(\d+)k_tokens")


@dataclass(frozen=True)
class ModelPrice:
    input: float  # dollars per million tokens
    output: float
    cached_input: Optional[float]
    reasoning: Optional[bool]  # the list says the model can reason
    long_from: Optional[int]  # prompt tokens from which the long-context prices apply
    long_input: Optional[float]
    long_output: Optional[float]
    source: str  # "xai", "models.dev" or "litellm"
    looked_up: str  # ISO time, UTC


@dataclass(frozen=True)
class CostEstimate:
    about_usd: Optional[float]
    at_most_usd: Optional[float]
    priced: bool
    local: bool
    free_tier: bool
    pricing_url: Optional[str]
    source: Optional[str]


# --------------------------------------------------------------------------
# Reading the lists


def _price(value: Any, scale: float = 1.0) -> Optional[float]:
    """A price per million tokens, or None when it is not a number from 0 to MAX_PRICE."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = round(float(value) * scale, 6)
    if number != number or number < 0 or number > MAX_PRICE:  # NaN or out of range
        return None
    return number


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def strip_date(model: str) -> str:
    """``gpt-6-luna-2026-11-03`` or ``...-20261103`` -> ``gpt-6-luna``."""
    return _DATE_SUFFIX_RE.sub("", model)


def _lookup_ids(models: Iterable[str]) -> Dict[str, str]:
    """Each id to look for -> the id asked for: the exact id, then without its date."""
    ids: Dict[str, str] = {}
    for model in models:
        ids.setdefault(model, model)
        bare = strip_date(model)
        if bare != model:
            ids.setdefault(bare, model)
    return ids


def _from_models_dev(entry: Any, looked_up: str) -> Optional[ModelPrice]:
    if not isinstance(entry, dict) or not isinstance(entry.get("cost"), dict):
        return None
    cost = entry["cost"]
    price_in, price_out = _price(cost.get("input")), _price(cost.get("output"))
    if price_in is None or price_out is None:
        return None
    long_from = long_in = long_out = None
    tiers = [
        tier
        for tier in cost.get("tiers") or []
        if isinstance(tier, dict)
        and isinstance(tier.get("tier"), dict)
        and tier["tier"].get("type") == "context"
        and isinstance(tier["tier"].get("size"), int)
        and not isinstance(tier["tier"].get("size"), bool)
        and tier["tier"]["size"] > 0
    ]
    if tiers:
        first = min(tiers, key=lambda tier: tier["tier"]["size"])
        tier_in, tier_out = _price(first.get("input")), _price(first.get("output"))
        if tier_in is not None and tier_out is not None:
            long_from, long_in, long_out = int(first["tier"]["size"]), tier_in, tier_out
    reasoning = entry.get("reasoning")
    return ModelPrice(
        input=price_in,
        output=price_out,
        cached_input=_price(cost.get("cache_read")),
        reasoning=reasoning if isinstance(reasoning, bool) else None,
        long_from=long_from,
        long_input=long_in,
        long_output=long_out,
        source="models.dev",
        looked_up=looked_up,
    )


def _from_litellm(entry: Any, looked_up: str) -> Optional[ModelPrice]:
    if not isinstance(entry, dict):
        return None
    price_in = _price(entry.get("input_cost_per_token"), 1_000_000)
    price_out = _price(entry.get("output_cost_per_token"), 1_000_000)
    if price_in is None or price_out is None:
        return None
    long_from = long_in = long_out = None
    sizes = []
    for key in entry:
        match = _LITELLM_LONG_RE.fullmatch(str(key))
        if match:
            sizes.append(int(match.group(1)))
    if sizes:
        size = min(sizes)
        tier_in = _price(entry.get(f"input_cost_per_token_above_{size}k_tokens"), 1_000_000)
        tier_out = _price(entry.get(f"output_cost_per_token_above_{size}k_tokens"), 1_000_000)
        if tier_in is not None and tier_out is not None:
            long_from, long_in, long_out = size * 1000, tier_in, tier_out
    reasoning = entry.get("supports_reasoning")
    return ModelPrice(
        input=price_in,
        output=price_out,
        cached_input=_price(entry.get("cache_read_input_token_cost"), 1_000_000),
        reasoning=reasoning if isinstance(reasoning, bool) else None,
        long_from=long_from,
        long_input=long_in,
        long_output=long_out,
        source="litellm",
        looked_up=looked_up,
    )


def _events(stream: Any) -> Iterable[Tuple[str, str, Any]]:
    import ijson

    return ijson.parse(stream, use_float=True)


def parse_models_dev(stream: Any, wanted: Dict[str, Set[str]]) -> Dict[str, Dict[str, ModelPrice]]:
    """The wanted models' prices from models.dev's list: {provider: {model: price}}.

    Builds only the wanted providers' entries and stops once it has read them all.
    """
    from ijson.common import ObjectBuilder

    looked_up = _now()
    by_name = {
        MODELS_DEV_PROVIDERS[provider]: provider
        for provider, models in wanted.items()
        if models and provider in MODELS_DEV_PROVIDERS
    }
    found: Dict[str, Dict[str, ModelPrice]] = {}
    remaining = set(by_name)
    builder: Optional[Any] = None
    current: Optional[str] = None
    depth = 0

    def finish() -> None:
        provider = by_name[current]  # type: ignore[index]
        value = builder.value  # type: ignore[union-attr]
        models = value.get("models") if isinstance(value, dict) else None
        if not isinstance(models, dict):
            return
        for look, asked in _lookup_ids(wanted[provider]).items():
            if asked in found.get(provider, {}):
                continue
            price = _from_models_dev(models.get(look), looked_up)
            if price is not None:
                found.setdefault(provider, {})[asked] = price

    for _prefix, event, value in _events(stream):
        if builder is not None:
            builder.event(event, value)
            if event in ("start_map", "start_array"):
                depth += 1
            elif event in ("end_map", "end_array"):
                depth -= 1
            if depth == 0:
                finish()
                remaining.discard(current)  # type: ignore[arg-type]
                builder, current = None, None
                if not remaining:
                    break
            continue
        if event == "map_key" and _prefix == "" and value in by_name:
            current, builder, depth = value, ObjectBuilder(), 0
    return found


def parse_litellm(stream: Any, wanted: Dict[str, Set[str]]) -> Dict[str, Dict[str, ModelPrice]]:
    """The wanted models' prices from LiteLLM's list: the provider-prefixed key
    first (``xai/grok-...``), then the bare id when it is the provider's own."""
    from ijson.common import ObjectBuilder

    looked_up = _now()
    # Every key to build -> (provider, id asked for, rank: prefixed before bare).
    keys: Dict[str, List[Tuple[str, str, int]]] = {}
    for provider, models in wanted.items():
        prefix = _LITELLM_PREFIXES.get(provider)
        if prefix is None:
            continue
        for look, asked in _lookup_ids(models).items():
            exact = 0 if look == asked else 2
            keys.setdefault(prefix + look, []).append((provider, asked, exact))
            keys.setdefault(look, []).append((provider, asked, exact + 1))
    candidates: Dict[Tuple[str, str], List[Tuple[int, ModelPrice]]] = {}
    builder: Optional[Any] = None
    current: Optional[str] = None
    depth = 0
    for prefix, event, value in _events(stream):
        if builder is not None:
            builder.event(event, value)
            if event in ("start_map", "start_array"):
                depth += 1
            elif event in ("end_map", "end_array"):
                depth -= 1
            if depth == 0:
                entry = builder.value
                for provider, asked, rank in keys[current]:  # type: ignore[index]
                    if rank % 2 == 1:
                        owner = entry.get("litellm_provider") if isinstance(entry, dict) else None
                        if owner not in _LITELLM_OWNERS[provider]:
                            continue
                    price = _from_litellm(entry, looked_up)
                    if price is not None:
                        candidates.setdefault((provider, asked), []).append((rank, price))
                builder, current = None, None
            continue
        if event == "map_key" and prefix == "" and value in keys:
            current, builder, depth = value, ObjectBuilder(), 0
    found: Dict[str, Dict[str, ModelPrice]] = {}
    for (provider, asked), options in candidates.items():
        found.setdefault(provider, {})[asked] = min(options, key=lambda option: option[0])[1]
    return found


def _xai_price(row: Dict[str, Any], looked_up: str) -> Optional[ModelPrice]:
    """A row of xAI's model list: prices in USD cents per 100 million tokens."""
    # Cents per 100 million tokens -> dollars per million: 20000 is $2.00.
    scale = 1 / 10_000
    price_in = _price(row.get("prompt_text_token_price"), scale)
    price_out = _price(row.get("completion_text_token_price"), scale)
    if price_in is None or price_out is None:
        return None
    return ModelPrice(
        input=price_in,
        output=price_out,
        cached_input=_price(row.get("cached_prompt_text_token_price"), scale),
        reasoning=None,
        long_from=None,
        long_input=None,
        long_output=None,
        source="xai",
        looked_up=looked_up,
    )


# --------------------------------------------------------------------------
# The cache


_LOCK = threading.RLock()


def _cache_dir() -> Path:
    return DATA_DIR / "ai_prices"


def _cache_path() -> Path:
    return _cache_dir() / "prices.json"


def _read_cache() -> Dict[str, Any]:
    try:
        data = json.loads(_cache_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _write_cache(state: Dict[str, Any]) -> None:
    target = _cache_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix="prices-", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(state, handle, indent=1, sort_keys=True)
        os.replace(temp_name, target)
    finally:
        Path(temp_name).unlink(missing_ok=True)


def _entry_price(entry: Any) -> Optional[ModelPrice]:
    if not isinstance(entry, dict):
        return None
    try:
        price = ModelPrice(**entry)
    except TypeError:
        return None
    if _price(price.input) is None or _price(price.output) is None:
        return None
    return price


def _cached_models(state: Dict[str, Any]) -> Dict[str, Dict[str, ModelPrice]]:
    models: Dict[str, Dict[str, ModelPrice]] = {}
    raw = state.get("models")
    if not isinstance(raw, dict):
        return models
    for provider, entries in raw.items():
        if provider not in CLOUD_PROVIDERS or not isinstance(entries, dict):
            continue
        for model, entry in entries.items():
            price = _entry_price(entry)
            if price is not None:
                models.setdefault(provider, {})[str(model)] = price
    return models


def _parse_time(value: Any) -> Optional[datetime]:
    try:
        moment = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def price_for(provider: str, model: str) -> Optional[ModelPrice]:
    """The cached price of a model: its exact id, then the id without its date."""
    if not model:
        return None
    with _LOCK:
        cached = _cached_models(_read_cache()).get(provider, {})
    return cached.get(model) or cached.get(strip_date(model))


def _store(
    found: Dict[str, Dict[str, ModelPrice]],
    *,
    asked: Dict[str, Set[str]],
    complete: bool,
    error: Optional[str],
    source: Optional[str],
) -> None:
    """Merge a lookup into the cache. A model asked for and not found keeps
    its old price when a list could not be read, and is dropped (and noted
    as missed) when every list was read."""
    with _LOCK:
        state = _read_cache()
        models = _cached_models(state)
        missed = state.get("missed") if isinstance(state.get("missed"), dict) else {}
        now = _now()
        for provider, ids in asked.items():
            for model in ids:
                price = found.get(provider, {}).get(model)
                if price is not None:
                    if models.get(provider, {}).get(model, price).source == "xai":
                        continue  # xAI's own list wins
                    models.setdefault(provider, {})[model] = price
                    missed.get(provider, {}).pop(model, None)
                elif complete:
                    old = models.get(provider, {}).get(model)
                    if old is not None and old.source != "xai":
                        models[provider].pop(model, None)
                    if old is None or old.source != "xai":
                        missed.setdefault(provider, {})[model] = now
        state["models"] = _trim(models, asked)
        state["missed"] = {
            provider: dict(list(entries.items())[-MAX_ENTRIES:])
            for provider, entries in missed.items()
            if isinstance(entries, dict) and provider in CLOUD_PROVIDERS
        }
        state["looked_up"] = now
        state["error"] = error
        state["source"] = source
        _write_cache(state)


def _trim(
    models: Dict[str, Dict[str, ModelPrice]], also: Optional[Dict[str, Set[str]]] = None
) -> Dict[str, Dict[str, Any]]:
    """Only the models in use (and ``also``: a model just picked, not yet
    saved), at most MAX_ENTRIES."""
    keep = wanted_models()
    for provider, ids in (also or {}).items():
        keep.setdefault(provider, set()).update(ids)
    out: Dict[str, Dict[str, Any]] = {}
    count = 0
    for provider, entries in models.items():
        wanted_ids = _lookup_ids(keep.get(provider, set()))
        for model, price in entries.items():
            if model not in wanted_ids and strip_date(model) not in wanted_ids:
                continue
            if count >= MAX_ENTRIES:
                break
            out.setdefault(provider, {})[model] = asdict(price)
            count += 1
    return out


def note_model_list(provider: str, model_ids: Iterable[str]) -> None:
    """Remember the models of the model list Settings just loaded, so their
    prices are kept (and looked up); at most MAX_ENTRIES across providers."""
    if provider not in CLOUD_PROVIDERS:
        return
    ids = [str(model) for model in model_ids if model][:MAX_ENTRIES]
    with _LOCK:
        state = _read_cache()
        listed = state.get("listed") if isinstance(state.get("listed"), dict) else {}
        listed = {key: value for key, value in listed.items() if key in CLOUD_PROVIDERS}
        listed[provider] = ids
        state["listed"] = listed
        try:
            _write_cache(state)
        except OSError as exc:
            print(f"AI prices: could not save the model list ({exc})", file=sys.stderr)


def note_api_prices(provider: str, rows: Iterable[Dict[str, Any]]) -> None:
    """Prices from xAI's own model list (rows of its JSON); they win over the
    public lists. Rows without prices change nothing."""
    if provider != "grok":
        return
    looked_up = _now()
    prices = {}
    for row in rows:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        price = _xai_price(row, looked_up)
        if price is not None:
            prices[str(row["id"])] = price
    if not prices:
        return
    with _LOCK:
        state = _read_cache()
        models = _cached_models(state)
        models.setdefault(provider, {}).update(prices)
        state["models"] = _trim(models)
        try:
            _write_cache(state)
        except OSError as exc:
            print(f"AI prices: could not save xAI's prices ({exc})", file=sys.stderr)


def wanted_models() -> Dict[str, Set[str]]:
    """Provider -> the model ids whose prices are kept: each cloud provider's
    configured model and the models of the last loaded Settings model list."""
    from . import deck_llm

    wanted: Dict[str, Set[str]] = {provider: set() for provider in CLOUD_PROVIDERS}
    for provider in CLOUD_PROVIDERS:
        try:
            model = deck_llm._get_model(provider)
        except Exception:  # noqa: BLE001 - a bad setting only leaves the model out
            model = ""
        if model:
            wanted[provider].add(model)
    listed = _read_cache().get("listed")
    if isinstance(listed, dict):
        for provider, ids in listed.items():
            if provider in wanted and isinstance(ids, list):
                wanted[provider].update(str(model) for model in ids if isinstance(model, str))
    return wanted


# --------------------------------------------------------------------------
# Fetching


class _TooLarge(ValueError):
    pass


class _Capped:
    """A response body read in pieces, refused past ``limit`` bytes."""

    def __init__(self, raw: Any, limit: int) -> None:
        self._raw = raw
        self._limit = limit
        self._read = 0

    def read(self, size: int = -1) -> bytes:
        if size == 0:
            return b""  # ijson asks for nothing first, to learn bytes from text
        data = self._raw.read(size if size > 0 else 64 * 1024)
        self._read += len(data)
        if self._read > self._limit:
            raise _TooLarge(f"the list is larger than {self._limit} bytes")
        return data


def open_list(url: str) -> ContextManager[Any]:
    """The list's response; nothing is sent but the request itself: no query
    string, no cookie, only a generic User-Agent and Accept."""
    req = urllib.request.Request(url, method="GET")
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    return urllib.request.urlopen(req, timeout=FETCH_TIMEOUT)


#: What lookups use (tests replace it, so no test can reach the network).
_default_fetch = open_list


Fetch = Callable[[str], ContextManager[Any]]


def _read_list(
    url: str, parse: Callable[..., Dict[str, Dict[str, ModelPrice]]], wanted, fetch: Fetch
) -> Dict[str, Dict[str, ModelPrice]]:
    with fetch(url) as response:
        status = getattr(response, "status", 200)
        if status != 200:
            raise ValueError(f"HTTP {status}")
        return parse(_Capped(response, MAX_BYTES), wanted)


def _missing(wanted: Dict[str, Set[str]], found: Dict[str, Dict[str, ModelPrice]]):
    return {
        provider: {model for model in models if model not in found.get(provider, {})}
        for provider, models in wanted.items()
    }


def lookup_now(models: Dict[str, Set[str]], fetch: Optional[Fetch] = None) -> Dict[str, ModelPrice]:
    """Look the models' prices up (models.dev, then LiteLLM for what it lacks),
    store them in the cache and return them as {"provider/model": price}.
    Never raises: a failed list keeps the cached prices."""
    fetch = fetch or _default_fetch
    asked = {
        provider: {str(model) for model in ids if model}
        for provider, ids in models.items()
        if provider in CLOUD_PROVIDERS
    }
    asked = {provider: ids for provider, ids in asked.items() if ids}
    if not asked:
        return {}
    found: Dict[str, Dict[str, ModelPrice]] = {}
    errors: List[str] = []
    sources: List[str] = []
    for name, url, parse in (
        ("models.dev", MODELS_DEV_URL, parse_models_dev),
        ("litellm", LITELLM_URL, parse_litellm),
    ):
        missing = {provider: ids for provider, ids in _missing(asked, found).items() if ids}
        if not missing:
            break
        try:
            result = _read_list(url, parse, missing, fetch)
        except Exception as exc:  # noqa: BLE001 - any failure means "no price" from this list
            errors.append(f"{name}: {type(exc).__name__}: {exc}"[:300])
            continue
        sources.append(name)
        for provider, prices in result.items():
            for model, price in prices.items():
                found.setdefault(provider, {}).setdefault(model, price)
    try:
        _store(
            found,
            asked=asked,
            complete=not errors,
            error="; ".join(errors) or None,
            source=", ".join(sources) or None,
        )
    except OSError as exc:
        print(f"AI prices: could not save the prices ({exc})", file=sys.stderr)
    if errors:
        print(f"AI prices: lookup failed ({'; '.join(errors)})", file=sys.stderr)
    return {
        f"{provider}/{model}": price
        for provider, prices in found.items()
        for model, price in prices.items()
    }


# --------------------------------------------------------------------------
# When lookups run


_RUNNING = threading.Event()
# A key preview, the provider's model list and a new selection can overlap.
# Keep only model IDs for the public price lists. No AI requests are queued.
_PENDING: Dict[str, Set[str]] = {}
_WORKER: Optional[threading.Thread] = None
_THREAD: Optional[threading.Thread] = None
_STOP: Optional[threading.Event] = None


def allowed() -> bool:
    """Lookups run only while Settings → AI is on, a cloud provider is
    chosen and updates are not disabled."""
    if os.environ.get(DISABLE_ENV) == "1":
        return False
    try:
        from . import deck_llm

        if not deck_llm.ai_enabled():
            return False
        return deck_llm._get_provider() in CLOUD_PROVIDERS
    except Exception:  # noqa: BLE001 - unreadable settings: no lookup
        return False


def provider_set_up() -> bool:
    """The chosen cloud provider has a key. Lookups nobody asked for (Settings
    being read, the daily check) wait for this, so an install that never set
    AI up fetches nothing."""
    try:
        from . import deck_llm

        key = deck_llm._get_api_key(deck_llm._get_provider())
        return bool(key and key.strip())
    except Exception:  # noqa: BLE001 - unreadable settings: no lookup
        return False


def _due(models: Dict[str, Set[str]]) -> Dict[str, Set[str]]:
    """The models whose price is older than a day (or none), skipping a
    model no list had within the last hour."""
    state = _read_cache()
    cached = _cached_models(state)
    missed = state.get("missed") if isinstance(state.get("missed"), dict) else {}
    now = datetime.now(timezone.utc)
    due: Dict[str, Set[str]] = {}
    for provider, ids in models.items():
        for model in ids:
            price = cached.get(provider, {}).get(model) or cached.get(provider, {}).get(
                strip_date(model)
            )
            if price is not None:
                when = _parse_time(price.looked_up)
                if when is not None and now - when < FRESH_FOR:
                    continue
            else:
                when = _parse_time((missed.get(provider) or {}).get(model))
                if when is not None and now - when < MISS_RETRY:
                    continue
            due.setdefault(provider, set()).add(model)
    return due


def refresh_async(
    reason: str,
    *,
    models: Optional[Dict[str, Set[str]]] = None,
    fetch: Optional[Fetch] = None,
    asked: bool = False,
) -> bool:
    """Look prices up on a daemon thread for ``models`` (default: every model
    in use) that have no fresh price. False, and nothing fetched, when lookups
    are off, a lookup is already running, or every price is fresh.

    ``asked`` is the player's own act in the Settings form (a model or
    provider picked, a model list loaded). Without it the lookup also needs
    the provider's key (``provider_set_up``)."""
    if not allowed():
        return False
    if not asked and not provider_set_up():
        return False
    wanted = models if models is not None else wanted_models()
    with _LOCK:
        if _RUNNING.is_set():
            if asked:
                for provider, ids in wanted.items():
                    _PENDING.setdefault(provider, set()).update(ids)
            return False
        due = _due(wanted)
        if not due:
            return False
        _RUNNING.set()

    def work() -> None:
        batch = due
        try:
            while True:
                lookup_now(batch, fetch)
                with _LOCK:
                    batch = _due(_PENDING) if _PENDING and allowed() else {}
                    _PENDING.clear()
                    if not batch:
                        _RUNNING.clear()
                        return
        except Exception as exc:  # noqa: BLE001 - never raises out of the thread
            print(f"AI prices: lookup failed ({reason}: {exc})", file=sys.stderr)
            with _LOCK:
                _PENDING.clear()
                _RUNNING.clear()

    global _WORKER
    try:
        _WORKER = threading.Thread(target=work, name="ai-prices", daemon=True)
        _WORKER.start()
    except RuntimeError:
        with _LOCK:
            _PENDING.clear()
            _RUNNING.clear()
        return False
    return True


def running() -> bool:
    return _RUNNING.is_set()


def _run(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            refresh_async("daily")
        except Exception as exc:  # noqa: BLE001 - the thread must outlive one bad check
            print(f"AI prices: daily check failed ({exc})", file=sys.stderr)
        stop.wait(WAKE_SECONDS)


def start_daily() -> bool:
    """One daemon thread that wakes hourly and looks up prices older than a
    day. False when it is already running or MTGA_TRACKER_DISABLE_UPDATES=1;
    each wake does nothing while lookups are off (``allowed``)."""
    return _start_daily()


def _start_daily() -> bool:
    global _THREAD, _STOP
    if os.environ.get(DISABLE_ENV) == "1":
        return False
    with _LOCK:
        if _THREAD is not None and _THREAD.is_alive():
            return False
        _STOP = threading.Event()
        _THREAD = threading.Thread(target=_run, args=(_STOP,), name="ai-prices-daily", daemon=True)
        _THREAD.start()
    return True


def _reset_for_tests() -> None:
    global _THREAD, _STOP, _WORKER
    with _LOCK:
        thread, stop, worker = _THREAD, _STOP, _WORKER
        _THREAD = _STOP = _WORKER = None
    if stop is not None:
        stop.set()
    for running_thread in (thread, worker):
        if running_thread is not None:
            running_thread.join(5)
    _RUNNING.clear()


# --------------------------------------------------------------------------
# Costs


def _models_url(provider: str) -> Optional[str]:
    from . import deck_llm

    info = deck_llm.get_provider_info(provider)
    return info.models_url if info else None


def review_allowance(provider: str, model: str, calibration: Dict[str, Any], default: int) -> int:
    """Estimated extra output tokens for both the Settings table and a review."""
    from . import deck_llm

    if deck_llm.adaptive_claude(provider, model):
        # Issue 70 reported 4,592 total tokens vs 800 expected visible. Anthropic
        # reports combined output, so a measured median already includes thinking.
        return 3800 if calibration.get("median_output") is None else 0
    return int(calibration.get("median_reasoning") or default)


def counts_reasoning(provider: str, model: str, price: Optional[ModelPrice]) -> bool:
    """Whether this request may bill hidden reasoning."""
    from . import deck_llm

    if provider == "claude":
        return deck_llm.adaptive_claude(provider, model)
    return bool(
        (price is not None and price.reasoning) or deck_llm._wants_low_effort(provider, model)
    )


def rates(price: ModelPrice, input_tokens: int) -> Tuple[float, float]:
    """The prices per million tokens (in, out) for a prompt this long."""
    if price.long_from and input_tokens >= price.long_from:
        return (
            price.long_input if price.long_input is not None else price.input,
            price.long_output if price.long_output is not None else price.output,
        )
    return price.input, price.output


def cost_usd(price: ModelPrice, input_tokens: int, output_tokens: int) -> float:
    """Dollars for a request's tokens (output includes any hidden reasoning)."""
    rate_in, rate_out = rates(price, input_tokens)
    return (max(0, input_tokens) * rate_in + max(0, output_tokens) * rate_out) / 1_000_000


def deck_name_cost(
    price: ModelPrice, reasoning: bool, history: Optional[Dict[str, Optional[float]]] = None
) -> float:
    """One automatic identification, in USD. The sample allows for ten cards,
    a format's type list and a short label. Reported output includes thinking
    and any billed retry, so never add the allowance to measured output."""
    history = history or {}
    inputs = history.get("median_input")
    output = history.get("median_billed_output")
    if inputs is not None and output is not None:
        return cost_usd(price, round(inputs), round(output))
    return cost_usd(price, 600, 12 + (600 if reasoning else 0))


def estimate(
    provider: str,
    model: str,
    input_tokens: int,
    *,
    max_tokens: int,
    expected_output: int,
    reasoning_allowance: int,
) -> CostEstimate:
    """Estimate one hosted request, including an upper estimate where the
    reply cap includes reasoning.
    Local providers are free. No price found is ``priced=False``."""
    return estimate_with(
        provider,
        model,
        price_for(provider, model),
        input_tokens,
        max_tokens=max_tokens,
        expected_output=expected_output,
        reasoning_allowance=reasoning_allowance,
    )


def estimate_with(
    provider: str,
    model: str,
    price: Optional[ModelPrice],
    input_tokens: int,
    *,
    max_tokens: int,
    expected_output: int,
    reasoning_allowance: int,
) -> CostEstimate:
    """``estimate`` with the price already read (a page pricing many models)."""
    from . import deck_llm

    info = deck_llm.get_provider_info(provider)
    if info is not None and info.local:
        return CostEstimate(0.0, None, True, True, False, None, None)
    free_tier = provider in FREE_TIER_PROVIDERS
    if price is None:
        return CostEstimate(None, None, False, False, free_tier, _models_url(provider), None)
    reasoning = counts_reasoning(provider, model, price)
    output = expected_output + (reasoning_allowance if reasoning else 0)
    about = cost_usd(price, input_tokens, output)
    at_most = None
    # Grok 4.7 reported 2,083 billed output tokens on one 1,500-token
    # request. Reasoning can fall outside the cap, even with low effort.
    if reasoning and provider != "grok":
        at_most = cost_usd(price, input_tokens, max_tokens)
    return CostEstimate(about, at_most, True, False, free_tier, _models_url(provider), price.source)


def status() -> Dict[str, Any]:
    """The cache for the Settings page: when prices were last looked up,
    from where, the last error, and every kept price."""
    with _LOCK:
        state = _read_cache()
        models = _cached_models(state)
    return {
        "looked_up": state.get("looked_up") if isinstance(state.get("looked_up"), str) else None,
        "source": state.get("source") if isinstance(state.get("source"), str) else None,
        "error": state.get("error") if isinstance(state.get("error"), str) else None,
        "running": running(),
        "models": {
            provider: {model: asdict(price) for model, price in entries.items()}
            for provider, entries in models.items()
        },
    }
