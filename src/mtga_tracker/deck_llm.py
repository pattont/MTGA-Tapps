"""Deck archetype identification via LLM (OpenAI, Claude, Gemini, Grok, or a
local model through Ollama or LM Studio).

Configuration is resolved in this order (first hit wins per value):
  1. settings.json at the project top level, next to config.py (written by
     the Settings dialog; installed builds keep it in the per-user data dir)
  2. config.py at the project root (source checkouts)
  3. Environment variables

Recognized values (same names in settings.json, config.py, and env):
  DECK_LLM_ENABLED         - True/False (default: False)
  DECK_LLM_PROVIDER        - "OpenAI" | "Claude" | "Gemini" | "Grok" | "Ollama" |
                             "LMStudio" (default: "Gemini")
  CHATGPT_API_KEY          - API key for OpenAI ("OPENAI_API_KEY" also honored in env)
  CLAUDE_API_KEY           - API key for Anthropic Claude
  GEMINI_API_KEY           - API key for Google Gemini
  GROK_API_KEY             - API key for xAI Grok ("XAI_API_KEY" also honored in env)
  DECK_LLM_OPENAI_MODEL    - OpenAI model (default: "gpt-6-luna")
  DECK_LLM_CLAUDE_MODEL    - Claude model (default: "claude-haiku-5-5")
  DECK_LLM_GEMINI_MODEL    - Gemini model (default: "gemini-3.5-flash-lite")
  DECK_LLM_GROK_MODEL      - Grok model (default: "grok-4.20-0309-non-reasoning")
  DECK_LLM_OLLAMA_URL      - Ollama's OpenAI-style address (default: http://localhost:11434/v1)
  DECK_LLM_OLLAMA_MODEL    - a model pulled in Ollama (no default: required)
  OLLAMA_API_KEY           - optional, only for a server behind a key (settings.json only)
  DECK_LLM_LMSTUDIO_URL    - LM Studio's server address (default: http://localhost:1234/v1)
  DECK_LLM_LMSTUDIO_MODEL  - a model downloaded in LM Studio (no default: required)
  LMSTUDIO_API_KEY         - optional, for LM Studio's "Require API key" (settings.json only)

Local providers speak the same OpenAI-style chat completions as OpenAI and
Grok, so they share that code path. They need no key, have no default model
(nothing is right for every computer), and wait longer for a reply, since a
model loads into memory on its first request.

PROVIDERS is the single list of providers; the Settings page, the Qt dialog
and the console status lines all read their labels and setting names from it.

The archetype call is intentionally cheap: one small request per game, made
after the game completes, with reasoning-class models asked for low effort.

Every request goes through ``complete(prompt, purpose=...)``, which returns a
``Completion``: the reply text and the provider's own token counts. Settings →
AI (settings.json "ai") is the master switch: while it is off nothing is sent
for any purpose, Deck AI's automatic call included. Deck AI's own switch
(``DECK_LLM_ENABLED``) and each review feature's switch sit under it.
"""

import json
import os
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

from .colors import COLOR_NAMES, COMBO_NAMES, HYBRID, colors_from_label, normalize_colors
from .deck_names import ROLE_TYPES, canonical_name

_config: Any = None


@dataclass(frozen=True)
class Provider:
    key: str  # internal name stored as DECK_LLM_PROVIDER
    label: str  # shown in the Settings provider dropdown
    api_key_setting: str
    model_setting: str
    default_model: str
    env_keys: Tuple[str, ...]  # environment fallbacks for the API key
    models_url: str  # the provider's public model list
    #: Earlier defaults. Saving used to write the default into settings.json,
    #: so a stored copy of one of these means "the default", not a choice.
    old_defaults: Tuple[str, ...] = ()
    #: A server on the user's machine (or network): no key needed, the
    #: address is a setting, and the user must name a model.
    local: bool = False
    url_setting: str = ""
    default_url: str = ""


#: Dropdown order.
PROVIDERS: Tuple[Provider, ...] = (
    Provider(
        "openai",
        "OpenAI (ChatGPT)",
        "CHATGPT_API_KEY",
        "DECK_LLM_OPENAI_MODEL",
        # OpenAI's replacement for gpt-4o-mini (shut down 2027-01-14).
        "gpt-6-luna",
        ("CHATGPT_API_KEY", "OPENAI_API_KEY"),
        "https://developers.openai.com/api/docs/models",
        ("gpt-4o-mini",),
    ),
    Provider(
        "claude",
        "Anthropic (Claude)",
        "CLAUDE_API_KEY",
        "DECK_LLM_CLAUDE_MODEL",
        "claude-haiku-5-5",
        ("CLAUDE_API_KEY",),
        "https://platform.claude.com/docs/en/models/overview",
        ("claude-3-5-haiku-20241022",),
    ),
    Provider(
        "gemini",
        "Google (Gemini)",
        "GEMINI_API_KEY",
        "DECK_LLM_GEMINI_MODEL",
        # Thinks minimally by default; gemini-2.0-flash is shut down.
        "gemini-3.5-flash-lite",
        ("GEMINI_API_KEY",),
        "https://ai.google.dev/gemini-api/docs/models",
        ("gemini-2.0-flash",),
    ),
    Provider(
        "grok",
        "xAI (Grok)",
        "GROK_API_KEY",
        "DECK_LLM_GROK_MODEL",
        # Non-reasoning: no hidden reasoning tokens to pay for.
        "grok-4.20-0309-non-reasoning",
        ("GROK_API_KEY", "XAI_API_KEY"),
        "https://docs.x.ai/developers/models",
    ),
    # Local servers read no environment key: OLLAMA_API_KEY is also the
    # ollama.com cloud key, which must not go to whatever address is set.
    Provider(
        "ollama",
        "Ollama (local)",
        "OLLAMA_API_KEY",
        "DECK_LLM_OLLAMA_MODEL",
        "",
        (),
        "https://ollama.com/search",
        local=True,
        url_setting="DECK_LLM_OLLAMA_URL",
        default_url="http://localhost:11434/v1",
    ),
    Provider(
        "lmstudio",
        "LM Studio (local)",
        "LMSTUDIO_API_KEY",
        "DECK_LLM_LMSTUDIO_MODEL",
        "",
        (),
        "https://lmstudio.ai/models",
        local=True,
        url_setting="DECK_LLM_LMSTUDIO_URL",
        default_url="http://localhost:1234/v1",
    ),
)

_PROVIDER_BY_KEY: Dict[str, Provider] = {p.key: p for p in PROVIDERS}
#: Other spellings accepted for DECK_LLM_PROVIDER.
_PROVIDER_ALIASES = {
    "chatgpt": "openai",
    "anthropic": "claude",
    "google": "gemini",
    "xai": "grok",
    "lm studio": "lmstudio",
    "lm-studio": "lmstudio",
    "lm_studio": "lmstudio",
}

#: Seconds to wait for a reply. A local model loads into memory on its first
#: request, which can take a minute on a slow disk; the call runs on a
#: background thread, so waiting never holds up tracking.
_CLOUD_TIMEOUT = 30
_LOCAL_TIMEOUT = 180
#: A model list is asked for while the Settings page waits: fail fast when
#: the local server is not running.
_LOCAL_LIST_TIMEOUT = 5


def get_provider_info(provider: str) -> Optional[Provider]:
    return _PROVIDER_BY_KEY.get(provider)


def _get_provider_alias(raw: str) -> str:
    """The provider key for a spelling of its name ("LM Studio" -> "lmstudio")."""
    p = (raw or "").strip().lower()
    return _PROVIDER_ALIASES.get(p, p)


def provider_label(provider: str) -> str:
    info = _PROVIDER_BY_KEY.get(provider)
    return info.label if info else (provider or "?")


def _load_config() -> Any:
    global _config
    if _config is None:
        try:
            import sys

            # Ensure project root is on path so config.py is found when run from any CWD
            _here = Path(__file__).resolve().parent
            _root = _here.parent.parent
            if str(_root) not in sys.path:
                sys.path.insert(0, str(_root))
            import config as _config_mod  # type: ignore[import-not-found]

            _config = _config_mod
        except ImportError:
            _config = False  # no config module
    return _config if _config else None


def _env(key: str, default: str = "") -> str:
    return (os.environ.get(key) or "").strip() or default


# ---------------------------------------------------------------------------
# Deck AI section of settings.json (written by the menu bar Settings dialog).
# The file lives at the project top level next to config.py (see settings.py)
# and is shared with the desktop app's other settings (window size,
# dashboard port) — this module only touches the "deck_ai" key.
# ---------------------------------------------------------------------------

_settings_cache: Optional[Dict[str, Any]] = None
_settings_mtime: Optional[float] = None


def settings_path() -> Path:
    from .settings import SETTINGS_PATH

    return SETTINGS_PATH


def load_settings() -> Dict[str, Any]:
    """Read the "deck_ai" section of settings.json, cached by mtime so a
    running tracker picks up Settings-dialog edits without a restart."""
    global _settings_cache, _settings_mtime
    path = settings_path()
    try:
        mtime = path.stat().st_mtime
    except OSError:
        _settings_cache, _settings_mtime = {}, None
        return {}
    if _settings_cache is not None and _settings_mtime == mtime:
        return _settings_cache
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        section = data.get("deck_ai") if isinstance(data, dict) else None
        _settings_cache = section if isinstance(section, dict) else {}
    except (OSError, json.JSONDecodeError):
        _settings_cache = {}
    _settings_mtime = mtime
    return _settings_cache


def ai_enabled() -> bool:
    """Settings → AI's master switch (settings.json "ai.enabled", on unless
    turned off), read from the same file as the "deck_ai" section."""
    from . import ai_settings

    return ai_settings.master_enabled(settings_path())


def feature_enabled(kind: str) -> bool:
    """A review feature's effective switch: the master switch and its own."""
    from . import ai_settings

    return ai_settings.feature_enabled(kind, settings_path())


def save_settings(values: Dict[str, Any]) -> Path:
    """Merge `values` into settings.json's "deck_ai" section, leaving every
    other section (window size, dashboard port, ...) untouched."""
    global _settings_cache, _settings_mtime
    path = settings_path()
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(document, dict):
            document = {}
    except (OSError, json.JSONDecodeError):
        document = {}
    section = document.get("deck_ai")
    if not isinstance(section, dict):
        section = {}
    section.update(values)
    document["deck_ai"] = section
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    _settings_cache = None
    _settings_mtime = None
    return path


def _setting(key: str) -> Any:
    """Value from settings.json, or None if absent/blank."""
    value = load_settings().get(key)
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def is_deck_llm_enabled() -> bool:
    """Deck AI's effective state: Settings → AI on and Deck AI's own switch on."""
    return ai_enabled() and deck_ai_switch()


def deck_ai_switch() -> bool:
    """Deck AI's own switch as saved (settings.json, config.py, env), whatever
    the master switch says. The Settings page shows and saves this one, so
    turning AI off and on again leaves Deck AI as it was."""
    v = _setting("DECK_LLM_ENABLED")
    if isinstance(v, bool):
        return v
    cfg = _load_config()
    if cfg is not None and hasattr(cfg, "DECK_LLM_ENABLED"):
        cv = getattr(cfg, "DECK_LLM_ENABLED")
        if isinstance(cv, bool):
            return cv
    return _env("DECK_LLM_ENABLED", "0").lower() in ("1", "true", "yes")


def _get_provider() -> str:
    for raw in (
        _setting("DECK_LLM_PROVIDER"),
        getattr(_load_config(), "DECK_LLM_PROVIDER", None) if _load_config() else None,
        _env("DECK_LLM_PROVIDER"),
    ):
        p = _get_provider_alias(raw) if isinstance(raw, str) else ""
        if p in _PROVIDER_BY_KEY:
            return p
    return "gemini"


def _get_api_key(provider: str) -> Optional[str]:
    def _val(cfg_key: str, env_keys: tuple) -> Optional[str]:
        s = _setting(cfg_key)
        if isinstance(s, str) and s:
            return s
        cfg = _load_config()
        if cfg is not None and hasattr(cfg, cfg_key):
            k = getattr(cfg, cfg_key)
            if k and isinstance(k, str) and k.strip():
                return k.strip()
        for ek in env_keys:
            v = _env(ek)
            if v:
                return v
        return None

    info = _PROVIDER_BY_KEY.get(provider)
    if info is None:
        return None
    return _val(info.api_key_setting, info.env_keys)


def _get_model(provider: str) -> str:
    """Model name for the given provider, from settings.json / config.py / env."""
    info = _PROVIDER_BY_KEY.get(provider)
    if info is None:
        return ""
    key = info.model_setting
    s = stored_model(provider)
    if s:
        return s
    cfg = _load_config()
    if cfg is not None and hasattr(cfg, key):
        m = getattr(cfg, key, None)
        if m and isinstance(m, str) and m.strip():
            return m.strip()
    v = _env(key)
    if provider == "openai":
        v = v or _env("OPENAI_MODEL")
    if v:
        return v
    return info.default_model


def stored_model(provider: str) -> str:
    """The model chosen in settings.json, or "" for the provider default
    (including a stored copy of an earlier default)."""
    info = _PROVIDER_BY_KEY.get(provider)
    if info is None:
        return ""
    value = _setting(info.model_setting)
    if not isinstance(value, str) or value in info.old_defaults:
        return ""
    return value


def normalize_local_url(value: Optional[str], default: str) -> str:
    """A local server's OpenAI-style base address, as the requests use it.

    Accepts what people paste: "localhost:11434", "http://host:1234/", or the
    full ".../v1". A bare host gets http:// and an empty path gets /v1. Blank
    means `default`. Raises ValueError for anything that is not an http(s)
    address with a host.
    """
    text = (value or "").strip()
    if not text:
        return default
    if "://" not in text:
        text = "http://" + text
    parts = urllib.parse.urlsplit(text)
    host = parts.hostname or ""
    if parts.scheme not in ("http", "https") or not host or any(c.isspace() for c in text):
        raise ValueError(f"Not a server address: {value!r}. Use something like {default}")
    path = parts.path.rstrip("/") or "/v1"
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, "", ""))


def stored_local_url(provider: str) -> str:
    """The address saved in settings.json, or "" for the default."""
    info = _PROVIDER_BY_KEY.get(provider)
    if info is None or not info.local:
        return ""
    value = _setting(info.url_setting)
    return value if isinstance(value, str) else ""


def local_url(provider: str) -> str:
    """A local provider's base address: settings.json, config.py, env, default."""
    info = _PROVIDER_BY_KEY.get(provider)
    if info is None or not info.local:
        return ""
    cfg = _load_config()
    for raw in (
        stored_local_url(provider),
        getattr(cfg, info.url_setting, None) if cfg is not None else None,
        _env(info.url_setting),
    ):
        if isinstance(raw, str) and raw.strip():
            try:
                return normalize_local_url(raw, info.default_url)
            except ValueError:
                continue
    return info.default_url


def _get_gemini_model() -> str:
    return getattr(_calls, "destination", (None, None))[0] or _get_model("gemini")


def _seen_colors(colors_by_name: Optional[Mapping[str, str]]) -> str:
    """WUBRG letters supported by the seen cards, excluding flexible mana."""
    return normalize_colors(
        "".join(
            value for value in (colors_by_name or {}).values() if value and value != HYBRID
        ).replace("C", "")
    )


def _color_tag(identity: str) -> str:
    if identity == HYBRID:
        return HYBRID
    letters = normalize_colors(str(identity or "").replace("C", ""))
    return letters or "colorless"


#: Community color names, so the reply uses words colors_from_label can read.
#: Four colors are "4c", as every deck name writes them outside the ladder lists.
_COLOR_NAME_GUIDE = "; ".join(
    [", ".join(f"Mono-{name} ({letter})" for letter, name in COLOR_NAMES.items())]
    + [
        ", ".join(
            f"{name} ({letters})" for letters, name in COMBO_NAMES.items() if len(letters) <= 3
        )
    ]
    + ["4c (any four colors), 5c (all five), Colorless (none)"]
)

#: The most of a format's deck types the prompt lists, most played first.
MAX_PROMPT_TYPES = 40


def _type_rules(types: Optional[Sequence[str]]) -> str:
    """The prompt's lines on the deck type: the format's types (at most
    ``MAX_PROMPT_TYPES``, the six roles left for the fallback line) when there
    are any, then the six roles."""
    roles = {role.casefold() for role in ROLE_TYPES}
    offered: List[str] = []
    for kind in types or ():
        text = " ".join(str(kind or "").split())
        if text and text.casefold() not in roles and text not in offered:
            offered.append(text)
        if len(offered) >= MAX_PROMPT_TYPES:
            break
    lines = ""
    if offered:
        lines = (
            "- Types played in this format, most played first: "
            f"{', '.join(offered)}. Use one of them when one fits.\n"
        )
    otherwise = "Otherwise use" if offered else "Use"
    return lines + f"- {otherwise} one of these types: {', '.join(ROLE_TYPES)}.\n"


def _build_prompt(
    card_names: List[str],
    colors_by_name: Optional[Mapping[str, str]] = None,
    types: Optional[Sequence[str]] = None,
) -> str:
    colors_by_name = colors_by_name or {}
    shown = card_names[:80]  # cap for token safety
    lines = "\n".join(
        (
            f"  - {name} [{_color_tag(colors_by_name[name])}]"
            if name in colors_by_name
            else f"  - {name}"
        )
        for name in shown
    )
    seen = _seen_colors({name: colors_by_name[name] for name in shown if name in colors_by_name})
    colors_line = color_rule = ""
    if seen:
        seen_names = ", ".join(COLOR_NAMES[letter] for letter in seen)
        colors_line = (
            f"\nColors seen: {seen_names} ({seen}). Each card's deck color evidence is in brackets"
            " (W white, U blue, B black, R red, G green).\n"
        )
        color_rule = (
            "- Use ONLY colors seen. Never add a color none of these cards has, even when a"
            " known archetype usually plays it.\n"
        )
    # No sample archetype names here: given only a few cards, models copy a
    # named example ("Selesnya Enchantments" for a white/blue/red deck).
    return f"""You are an expert on Magic: The Gathering Arena deck archetypes. A player was seen with these cards in a single game, played or revealed (not necessarily their full deck):

{lines}
{colors_line}
Respond with exactly one deck name: a color word followed by the deck's type, as "<color word> <type>". Rules:
{color_rule}- Name the deck by its DOMINANT colors and strategy. If a color appears in only a card or two (often just a land), it is a splash — leave it out of the name.
- Color words: {_COLOR_NAME_GUIDE}.
{_type_rules(types)}- If you do not recognize the specific cards (they may be from a newer set than you know), infer the strategy from the card names and types — never refuse.

Reply with ONLY the deck name, one short phrase."""


def fits_seen_colors(archetype: Optional[str], colors_by_name: Optional[Mapping[str, str]]) -> bool:
    """False when the archetype names a color none of the seen cards has.

    A deck's other colors can't be known from what wasn't shown, so an
    answer that adds one is a guess (models copy familiar archetype names).
    Names without a color word, colorless names, and games with a card of
    unknown color (it could be any color) always pass.
    """
    named = colors_from_label(archetype)
    if not named or named == "C" or not colors_by_name:
        return True
    if any(value is None for value in colors_by_name.values()):
        return True
    seen = set(_seen_colors(colors_by_name))
    return not seen or set(named) <= seen


_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)


def _parse_reply(raw: Optional[str]) -> Optional[str]:
    if not raw or not isinstance(raw, str):
        return None
    # Local "thinking" models (Qwen3, DeepSeek-R1...) can write their
    # reasoning into the reply. An unclosed block ran out of tokens mid-thought.
    raw = _THINK_BLOCK_RE.sub("", raw).strip()
    if "<think>" in raw.lower():
        return None
    if not raw or raw.lower() in ("unknown", "n/a", "?"):
        return None
    # Take first line and clean
    first = raw.split("\n")[0].strip()
    first = re.sub(r"^['\"]|['\"]$", "", first)
    if len(first) > 120:
        first = first[:120].rsplit(" ", 1)[0] or first[:120]
    return first if first else None


#: Last _complete_raw failure, for diagnostics (scripts/test_deck_ai.py).
_last_error: Optional[str] = None


def last_error() -> Optional[str]:
    return _last_error


#: OpenAI models that spend completion tokens on hidden reasoning.
_REASONING_MODEL_RE = re.compile(r"^(o\d|gpt-([5-9]|\d{2}))", re.IGNORECASE)

#: OpenAI-compatible chat completion endpoints.
_CHAT_COMPLETIONS_URLS = {
    "openai": "https://api.openai.com/v1/chat/completions",
    "grok": "https://api.x.ai/v1/chat/completions",
}

#: Seconds Claude is given (Deck AI's call; a review passes its own). Gemini
#: gets _CLOUD_TIMEOUT, as the OpenAI-style providers do: its models think.
_CLAUDE_TIMEOUT = 15

#: What each request is for. Deck AI's automatic call follows its own switch;
#: the review features follow Settings → AI's switch for that feature.
PURPOSES = ("deck_name", "game", "losses", "sideboard", "match")

#: Seconds Deck AI waits before its one retry after an HTTP 503.
_UNAVAILABLE_RETRY_SECONDS = 2.0

_DECK_RETRY_TOKENS = 2048
_LOCAL_REVIEW_RETRY_TOKENS = 4000

# These are successful HTTP responses, even when generation stopped before
# the first text block. Never pass a prefix to the Coach's plain-text fallback.
OUTPUT_LIMIT_REASONS = ("length", "max_tokens", "MAX_TOKENS", "model_context_window_exceeded")
REFUSAL_REASONS = ("refusal", "content_filter", "SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT")


def adaptive_claude(provider: str, model: str) -> bool:
    """Models with thinking on by default in Anthropic's Messages API.
    Older Claude models may support thinking but require an explicit opt-in.
    https://platform.claude.com/docs/en/build-with-claude/thinking
    """
    return provider == "claude" and bool(
        re.match(
            r"^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|mythos-preview)(?:-|$)",
            model or "",
            re.I,
        )
    )


def _wants_low_effort(provider: str, model: str) -> bool:
    """Whether to ask the model for low reasoning effort.

    Grok's reasoning models default to "high" effort and cannot turn
    reasoning off; only the "-non-reasoning" variants skip it.
    """
    if provider == "claude":
        return adaptive_claude(provider, model)
    if provider == "grok":
        return "non-reasoning" not in model.lower()
    if provider == "openai":
        return bool(_REASONING_MODEL_RE.match(model))
    if provider == "gemini":
        # Every current Gemini model thinks, most at medium or high unless
        # told otherwise. The "-lite" ones already think as little as they
        # can (or not at all), so asking them for "low" would raise it.
        return "lite" not in model.lower()
    # Local servers: reasoning_effort means different things (or nothing)
    # from one server and model to the next.
    return False


@dataclass(frozen=True)
class Completion:
    """One call's answer and what the provider counted for it.

    ``output_tokens`` is every output token billed, hidden reasoning
    included (Gemini reports its thinking apart; it is added in here), and
    ``reasoning_tokens`` the part of it that was reasoning. With the
    token-starvation retry the counts are both requests' together.
    ``reported`` is True when the provider returned its counts.
    """

    text: Optional[str]  # None on failure; <think> NOT stripped here
    input_tokens: Optional[int]
    output_tokens: Optional[int]
    reasoning_tokens: Optional[int]
    cached_tokens: Optional[int]
    reported: bool
    finish_reason: Optional[str]
    error: Optional[str]  # same wording as last_error()
    provider: str = ""
    model: str = ""
    local: bool = False
    #: HTTP requests sent (0 when nothing went out: switched off, no key...).
    requests: int = 0
    #: Characters sent: the prompt and the system message.
    input_chars: int = 0


class CancelToken:
    """Stops a request from another thread: ``set()`` closes the connection,
    so a reply still on its way (a local model thinking for minutes) ends at
    once and the call returns ``error == "cancelled"``."""

    def __init__(self) -> None:
        self._event = threading.Event()
        self._lock = threading.Lock()
        self._connections: List[Any] = []

    def set(self) -> None:
        self._event.set()
        with self._lock:
            connections = list(self._connections)
        for connection in connections:
            _close_connection(connection)

    def is_set(self) -> bool:
        return self._event.is_set()

    def _attach(self, connection: Any) -> None:
        with self._lock:
            self._connections.append(connection)


def _close_connection(connection: Any) -> None:
    # urllib drops ``connection.sock`` once the reply's headers are in (the
    # reply's file keeps the socket open), so connect() keeps it aside too.
    sock = getattr(connection, "_cancel_sock", None) or getattr(connection, "sock", None)
    if sock is None:
        return
    try:
        # The plain socket's shutdown, also for TLS: it wakes a read blocked
        # in another thread without touching the TLS state that read is using.
        socket.socket.shutdown(sock, socket.SHUT_RDWR)
    except (OSError, TypeError, ValueError):
        pass


class _Cancelled(Exception):
    pass


def _cancellable_opener(cancel: CancelToken) -> urllib.request.OpenerDirector:
    """urllib's opener (proxies, TLS) whose connections ``cancel`` can close."""

    def wrap(http_class: Any) -> Callable[..., Any]:
        def factory(host: str, **kwargs: Any) -> Any:
            connection = http_class(host, **kwargs)
            original_connect = connection.connect

            def connect() -> None:
                original_connect()
                connection._cancel_sock = connection.sock
                if cancel.is_set():
                    _close_connection(connection)

            connection.connect = connect
            cancel._attach(connection)
            return connection

        return factory

    class _HTTP(urllib.request.HTTPHandler):
        def do_open(self, http_class, req, **kwargs):  # type: ignore[override]
            return super().do_open(wrap(http_class), req, **kwargs)

    class _HTTPS(urllib.request.HTTPSHandler):
        def do_open(self, http_class, req, **kwargs):  # type: ignore[override]
            return super().do_open(wrap(http_class), req, **kwargs)

    return urllib.request.build_opener(_HTTP(), _HTTPS())


def _open(req: urllib.request.Request, timeout: float, cancel: Optional[CancelToken]) -> Any:
    if cancel is None:
        return urllib.request.urlopen(req, timeout=timeout)
    if cancel.is_set():
        raise _Cancelled()
    return _cancellable_opener(cancel).open(req, timeout=timeout)


def _post(
    url: str,
    body: Dict[str, Any],
    headers: Dict[str, str],
    timeout: float,
    cancel: Optional[CancelToken],
) -> Dict[str, Any]:
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST")
    req.add_header("Content-Type", "application/json")
    for name, value in headers.items():
        req.add_header(name, value)
    with _open(req, timeout, cancel) as resp:
        data = json.loads(resp.read().decode())
    if not isinstance(data, dict):
        raise KeyError("reply is not an object")
    return data


def _post_stream(
    url: str,
    body: Dict[str, Any],
    headers: Dict[str, str],
    timeout: float,
    cancel: Optional[CancelToken],
    progress: Callable[[int], None],
) -> Dict[str, Any]:
    """An OpenAI-style streamed chat completion, assembled into the shape of
    a plain reply: ``{"choices": [{"message", "finish_reason"}], "usage"}``."""
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "text/event-stream")
    for name, value in headers.items():
        req.add_header(name, value)
    parts: List[str] = []
    length = 0
    refused = False
    finish: Optional[str] = None
    usage: Optional[Dict[str, Any]] = None
    with _open(req, timeout, cancel) as resp:
        while True:
            line = resp.readline()
            if not line:
                break
            text = line.decode("utf-8", errors="replace").strip()
            if not text.startswith("data:"):
                continue
            payload = text[5:].strip()
            if payload == "[DONE]":
                break
            chunk = json.loads(payload)
            if not isinstance(chunk, dict):
                continue
            if isinstance(chunk.get("usage"), dict):
                usage = chunk["usage"]
            for choice in chunk.get("choices") or []:
                if not isinstance(choice, dict):
                    continue
                delta = choice.get("delta") or {}
                if isinstance(delta, dict) and delta.get("refusal"):
                    refused = True
                piece = delta.get("content") if isinstance(delta, dict) else None
                if isinstance(piece, str) and piece:
                    parts.append(piece)
                    length += len(piece)
                    try:
                        progress(length)
                    except Exception:  # noqa: BLE001 - a progress hook never costs the answer
                        pass
                if choice.get("finish_reason"):
                    finish = str(choice["finish_reason"])
    if cancel is not None and cancel.is_set():
        raise _Cancelled()
    if refused:
        finish = "refusal"
    reply: Dict[str, Any] = {
        "choices": [{"message": {"content": "".join(parts)}, "finish_reason": finish}]
    }
    if usage is not None:
        reply["usage"] = usage
    return reply


def _count(value: Any) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        return None
    return int(value)


class _Usage:
    """Token counts added up over a call's requests."""

    def __init__(self) -> None:
        self.input: Optional[int] = None
        self.output: Optional[int] = None
        self.reasoning: Optional[int] = None
        self.cached: Optional[int] = None
        self.reported = False

    @staticmethod
    def _add(total: Optional[int], value: Optional[int]) -> Optional[int]:
        if value is None:
            return total
        return value if total is None else total + value

    def add(
        self,
        input_tokens: Optional[int],
        output_tokens: Optional[int],
        reasoning: Optional[int] = None,
        cached: Optional[int] = None,
    ) -> None:
        if input_tokens is None and output_tokens is None:
            return
        self.reported = True
        self.input = self._add(self.input, input_tokens)
        self.output = self._add(self.output, output_tokens)
        self.reasoning = self._add(self.reasoning, reasoning)
        self.cached = self._add(self.cached, cached)

    def add_openai(self, data: Dict[str, Any], provider: str) -> None:
        usage = data.get("usage")
        if not isinstance(usage, dict):
            return
        details = usage.get("completion_tokens_details")
        prompt_details = usage.get("prompt_tokens_details")
        prompt = _count(usage.get("prompt_tokens"))
        output = _count(usage.get("completion_tokens"))
        reasoning = _count(details.get("reasoning_tokens")) if isinstance(details, dict) else None
        # Some xAI replies count reasoning outside completion_tokens. Require
        # the reported total to confirm that split before adding it.
        if provider == "grok" and reasoning and prompt is not None and output is not None:
            if _count(usage.get("total_tokens")) == prompt + output + reasoning:
                output += reasoning
        self.add(
            prompt,
            output,
            reasoning,
            (
                _count(prompt_details.get("cached_tokens"))
                if isinstance(prompt_details, dict)
                else None
            ),
        )

    def add_claude(self, data: Dict[str, Any]) -> None:
        usage = data.get("usage")
        if not isinstance(usage, dict):
            return
        self.add(
            _count(usage.get("input_tokens")),
            _count(usage.get("output_tokens")),
            None,
            _count(usage.get("cache_read_input_tokens")),
        )

    def add_gemini(self, data: Dict[str, Any]) -> None:
        usage = data.get("usageMetadata")
        if not isinstance(usage, dict):
            return
        answer = _count(usage.get("candidatesTokenCount"))
        thoughts = _count(usage.get("thoughtsTokenCount"))
        # Gemini bills its thinking as output but counts it apart.
        output = None if answer is None and thoughts is None else (answer or 0) + (thoughts or 0)
        self.add(
            _count(usage.get("promptTokenCount")),
            output,
            thoughts,
            _count(usage.get("cachedContentTokenCount")),
        )


def _openai_complete(
    prompt: str,
    api_key: str,
    max_tokens: int,
    provider: str,
    *,
    system: Optional[str],
    timeout: Optional[float],
    stream_progress: Optional[Callable[[int], None]],
    cancel: Optional[CancelToken],
    usage: _Usage,
    sent: List[int],
    retry_tokens: int,
) -> Tuple[Optional[str], Optional[str]]:
    """OpenAI-style chat completion (OpenAI, xAI Grok, or a local server),
    tolerant of reasoning-family models. Returns (text, finish_reason).

    Reasoning models (gpt-5 family, o-series, most of Grok 4) burn completion
    tokens on hidden reasoning before emitting any visible text — and those
    hidden tokens are billed. Two mitigations, both cost-savers: request low
    reasoning effort when the model looks reasoning-class, and for Deck AI
    or local reviews only, retry an empty length-limited reply with more room.
    """
    global _last_error
    pinned, base = getattr(_calls, "destination", (None, None))
    model = pinned or _get_model(provider)
    info = _PROVIDER_BY_KEY[provider]
    if info.local:
        url = f"{base or local_url(provider)}/chat/completions"
    else:
        url = _CHAT_COMPLETIONS_URLS[provider]
    messages: List[Dict[str, str]] = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})
    wait = timeout if timeout is not None else (_LOCAL_TIMEOUT if info.local else _CLOUD_TIMEOUT)
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}

    def _call(tokens: int, effort: Optional[str]) -> dict:
        body: dict = {"model": model, "messages": messages}
        if info.local:
            # Every local server honors max_tokens; not all know the newer name.
            body["max_tokens"] = tokens
            body["temperature"] = 0.2
        else:
            body["max_completion_tokens"] = tokens
        if effort:
            body["reasoning_effort"] = effort
        sent[0] += 1
        if stream_progress is not None:
            body["stream"] = True
            body["stream_options"] = {"include_usage": True}
            data = _post_stream(url, body, headers, wait, cancel, stream_progress)
        else:
            data = _post(url, body, headers, wait, cancel)
        usage.add_openai(data, provider)
        return data["choices"][0]

    # "low" is accepted across reasoning families (gpt-5, o-series, Grok 4);
    # the cheapest label varies by model, so don't chase it. Non-reasoning
    # models (gpt-4.1 etc.) get no effort parameter at all.
    effort: Optional[str] = "low" if _wants_low_effort(provider, model) else None
    try:
        choice = _call(max_tokens, effort)
    except urllib.error.HTTPError as exc:
        if effort and exc.code == 400:
            # Model rejected reasoning_effort — drop it for every call.
            effort = None
            choice = _call(max_tokens, effort)
        else:
            raise
    text = (choice.get("message", {}).get("content") or "").strip()
    if not text and choice.get("finish_reason") == "length" and retry_tokens > max_tokens:
        # Hidden reasoning consumed the whole budget; one modest retry.
        choice = _call(retry_tokens, effort)
        text = (choice.get("message", {}).get("content") or "").strip()
    finish = choice.get("finish_reason")
    finish = str(finish) if finish is not None else None
    if not text:
        _last_error = f"empty reply (finish_reason={finish})"
        return None, finish
    return text, finish


def _gemini_text(data: Dict[str, Any]) -> Tuple[str, Optional[str]]:
    """(visible text, finish reason) of a generateContent reply. A reply cut
    while the model was still thinking has no parts at all, sometimes no
    ``content``; a refused prompt has no candidates, only a block reason."""
    candidates = data.get("candidates") or []
    if not candidates or not isinstance(candidates[0], dict):
        feedback = data.get("promptFeedback")
        reason = feedback.get("blockReason") if isinstance(feedback, dict) else None
        return "", (str(reason) if reason is not None else None)
    candidate = candidates[0]
    finish = candidate.get("finishReason")
    content = candidate.get("content")
    parts = content.get("parts") if isinstance(content, dict) else None
    text = "".join(
        str(part["text"])
        for part in (parts if isinstance(parts, list) else [])
        if isinstance(part, dict) and part.get("text") is not None and not part.get("thought")
    )
    return text.strip(), (str(finish) if finish is not None else None)


def _gemini_complete(
    prompt: str,
    api_key: str,
    max_tokens: int,
    *,
    system: Optional[str],
    timeout: Optional[float],
    cancel: Optional[CancelToken],
    usage: _Usage,
    sent: List[int],
    retry_tokens: int,
) -> Tuple[Optional[str], Optional[str]]:
    """Gemini generateContent, tolerant of thinking models. Returns (text,
    finish_reason).

    Gemini bills its thinking as output and counts it against
    maxOutputTokens: a model that thinks past the cap answers with no text at
    all (finishReason MAX_TOKENS), and the thinking is still billed. Ask for
    low effort where supported. A model that refuses it with HTTP 400 gets
    the request once more without it. Only Deck AI retries an empty
    MAX_TOKENS response. The key goes in a header, never the URL.
    """
    global _last_error
    model = _get_gemini_model()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    headers = {"x-goog-api-key": api_key}
    wait = timeout if timeout is not None else _CLOUD_TIMEOUT

    def _call(tokens: int, level: Optional[str]) -> Tuple[str, Optional[str]]:
        config: Dict[str, Any] = {"maxOutputTokens": tokens, "temperature": 0.2}
        if level:
            config["thinkingConfig"] = {"thinkingLevel": level}
        body: Dict[str, Any] = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": config,
        }
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        sent[0] += 1
        data = _post(url, body, headers, wait, cancel)
        usage.add_gemini(data)
        return _gemini_text(data)

    level: Optional[str] = "low" if _wants_low_effort("gemini", model) else None
    try:
        text, finish = _call(max_tokens, level)
    except urllib.error.HTTPError as exc:
        if level and exc.code == 400:
            # Model rejected the thinking level: drop it for every call.
            level = None
            text, finish = _call(max_tokens, level)
        else:
            raise
    if not text and finish == "MAX_TOKENS" and retry_tokens > max_tokens:
        # Only Deck AI gets a larger second attempt.
        text, finish = _call(retry_tokens, level)
    if not text:
        _last_error = f"empty reply (finishReason={finish})"
        return None, finish
    return text, finish


def _claude_complete(
    prompt: str,
    model: str,
    api_key: str,
    max_tokens: int,
    *,
    system: Optional[str],
    timeout: Optional[float],
    cancel: Optional[CancelToken],
    usage: _Usage,
    sent: List[int],
) -> Tuple[Optional[str], Optional[str]]:
    body: Dict[str, Any] = {
        "model": model,
        "max_tokens": max_tokens,
        "messages": [{"role": "user", "content": prompt}],
    }
    if system:
        body["system"] = system
    if _wants_low_effort("claude", model):
        body["output_config"] = {"effort": "low"}
    headers = {"x-api-key": api_key, "anthropic-version": "2023-06-01"}
    sent[0] += 1
    data = _post(
        "https://api.anthropic.com/v1/messages",
        body,
        headers,
        timeout if timeout is not None else _CLAUDE_TIMEOUT,
        cancel,
    )
    usage.add_claude(data)
    finish = data.get("stop_reason")
    texts = [
        str(block.get("text") or "")
        for block in (data.get("content") or [])
        if isinstance(block, dict) and block.get("type") == "text"
    ]
    text = "".join(texts)
    return text if text.strip() else None, str(finish) if finish is not None else None


def _purpose_allowed(purpose: str) -> bool:
    if purpose == "deck_name":
        return is_deck_llm_enabled()
    return feature_enabled(purpose)


def complete(
    prompt: str,
    *,
    purpose: str,
    system: Optional[str] = None,
    max_tokens: int = 1024,
    timeout: Optional[float] = None,
    stream_progress: Optional[Callable[[int], None]] = None,
    cancel: Optional[CancelToken] = None,
    local_reply_room: Optional[int] = None,
) -> Completion:
    """Send a prompt to the configured provider; never raises.

    ``purpose`` is what the request is for (``PURPOSES``): Deck AI's call
    needs Deck AI on, a review needs its feature on, and every one needs
    Settings → AI on; otherwise nothing is sent and ``error`` says why.
    ``stream_progress`` streams an OpenAI-style reply (OpenAI, Grok, local
    servers) and is called with the characters received so far; the other
    providers answer in one piece. ``timeout`` None means the provider's
    usual wait. ``cancel`` lets another thread end the request.

    local_reply_room bounds a local retry by the context left after the prompt.
    """
    global _last_error
    if purpose not in PURPOSES:
        raise ValueError(f"Unknown AI request purpose: {purpose!r}")
    _last_error = None
    provider = _get_provider()
    info = _PROVIDER_BY_KEY[provider]
    model = _get_model(provider)
    input_chars = len(prompt) + len(system or "")

    def done(
        text: Optional[str],
        error: Optional[str],
        finish: Optional[str] = None,
        usage: Optional[_Usage] = None,
        requests: int = 0,
    ) -> Completion:
        global _last_error
        _last_error = error
        counted = usage or _Usage()
        return Completion(
            text=text,
            input_tokens=counted.input,
            output_tokens=counted.output,
            reasoning_tokens=counted.reasoning,
            cached_tokens=counted.cached,
            reported=counted.reported,
            finish_reason=finish,
            error=error,
            provider=provider,
            model=model,
            local=info.local,
            requests=requests,
            input_chars=input_chars,
        )

    # Settings can change between the budget check and calling the adapter.
    if getattr(_calls, "expected_provider", provider) != provider:
        return done(None, "provider changed")
    expected_model, expected_url = getattr(_calls, "destination", (None, None))
    if (expected_model and model != expected_model) or (
        info.local and expected_url and expected_url != local_url(provider)
    ):
        return done(None, "provider changed")
    if not _purpose_allowed(purpose):
        return done(None, "deck LLM disabled" if purpose == "deck_name" else "disabled")
    api_key = _get_api_key(provider)
    if info.local:
        if not model:
            return done(None, f"no model chosen for {info.label}")
        api_key = api_key or ""
    elif not api_key:
        return done(None, "no API key")
    if cancel is not None and cancel.is_set():
        return done(None, "cancelled")

    usage = _Usage()
    sent = [0]
    text: Optional[str] = None
    finish: Optional[str] = None
    error: Optional[str] = None
    # Deck AI runs with nobody there to click again, so a provider that
    # answers 503 (overloaded: nothing was generated or billed) is asked once
    # more after a short wait. A review reports it; Try again is the retry.
    # Hosted reviews already use the full output budget. A second generation
    # could bill for the entire prompt again without giving the answer more room.
    retry_tokens = 0
    if purpose == "deck_name":
        retry_tokens = _DECK_RETRY_TOKENS
    elif info.local:
        retry_tokens = _LOCAL_REVIEW_RETRY_TOKENS
        if local_reply_room is not None:
            retry_tokens = min(retry_tokens, local_reply_room)
    attempts = 2 if purpose == "deck_name" else 1
    for attempt in range(attempts):
        text, finish, error = None, None, None
        unavailable = False
        try:
            if provider == "gemini":
                text, finish = _gemini_complete(
                    prompt,
                    api_key,
                    max_tokens,
                    system=system,
                    timeout=timeout,
                    cancel=cancel,
                    usage=usage,
                    sent=sent,
                    retry_tokens=retry_tokens,
                )
                if text is None:
                    error = _last_error
            elif info.local or provider in _CHAT_COMPLETIONS_URLS:
                text, finish = _openai_complete(
                    prompt,
                    api_key,
                    max_tokens,
                    provider,
                    system=system,
                    timeout=timeout,
                    stream_progress=stream_progress,
                    cancel=cancel,
                    usage=usage,
                    sent=sent,
                    retry_tokens=retry_tokens,
                )
                if text is None:
                    error = _last_error
            elif provider == "claude":
                text, finish = _claude_complete(
                    prompt,
                    model,
                    api_key,
                    max_tokens,
                    system=system,
                    timeout=timeout,
                    cancel=cancel,
                    usage=usage,
                    sent=sent,
                )
                if text is None:
                    error = f"no text in response (stop_reason={finish})"
            if purpose != "deck_name":
                if finish in OUTPUT_LIMIT_REASONS:
                    text, error = None, f"output limit (finish_reason={finish})"
                elif finish in REFUSAL_REASONS:
                    text, error = None, f"refused (finish_reason={finish})"
                elif text:
                    from .ai_replies import incomplete_reason

                    error = incomplete_reason(text)
                    if error:
                        text = None
        except _Cancelled:
            text, error = None, "cancelled"
        except urllib.error.HTTPError as exc:
            try:
                detail = exc.read().decode()[:300]
            except Exception:
                detail = ""
            text, error = None, f"HTTP {exc.code}: {detail}"
            unavailable = exc.code == 503
        except urllib.error.URLError as exc:
            text, error = None, f"network: {exc.reason}"
        except OSError as exc:
            # A read timeout (a local model still loading) is not a URLError.
            text, error = None, f"network: {exc}"
        except (json.JSONDecodeError, KeyError, IndexError, TypeError, AttributeError) as exc:
            text, error = None, f"unexpected response shape: {exc}"
        if not unavailable or attempt + 1 >= attempts:
            break
        if cancel is not None and cancel.is_set():
            break
        time.sleep(_UNAVAILABLE_RETRY_SECONDS)
    if cancel is not None and cancel.is_set():
        # A closed connection surfaces as any of the errors above.
        text, error = None, "cancelled"
    return done(text, error, finish, usage, sent[0])


#: The Completion behind the last _complete_raw call on this thread, so
#: identify_deck can report its usage (tests replace _complete_raw itself).
_calls = threading.local()
_HOSTED_LOCK = threading.Lock()


@contextmanager
def request_slot(provider: str, model=None, base=None):
    """On worker threads only, serialize hosted spending checks through the
    usage write. A local job must never switch to a paid provider mid-flight."""
    local = _PROVIDER_BY_KEY[provider].local
    with nullcontext() if local else _HOSTED_LOCK:
        _calls.expected_provider = provider
        _calls.destination = (model, base)
        try:
            yield local
        finally:
            del _calls.expected_provider, _calls.destination


def _complete_raw(prompt: str, max_tokens: int = 1024) -> Optional[str]:
    """Deck AI's request: ``complete(purpose="deck_name")``'s reply text."""
    result = complete(prompt, purpose="deck_name", max_tokens=max_tokens)
    _calls.completion = result
    return result.text


# ---------------------------------------------------------------------------
# Model lists for the Settings page. Listing models is free on every
# provider and happens only when the Settings page asks; it never runs from
# the tracker.
# ---------------------------------------------------------------------------


class ModelListError(ValueError):
    """A model list could not be fetched; the message is shown on the page."""


#: Words in a model id that mark it as something other than a text chat
#: model (images, audio, embeddings...) or one the chat endpoint rejects.
_NON_CHAT_MODEL_WORDS = (
    "audio",
    "codex",
    "computer-use",
    "deep-research",
    "embed",
    "image",
    "imagen",
    "imagine",
    "live",
    "moderation",
    "realtime",
    "robotics",
    "search",
    "transcribe",
    "tts",
    "veo",
    "video",
    "voice",
)
#: OpenAI's "-pro" models answer only on the Responses API.
_OPENAI_CHAT_PREFIX_RE = re.compile(r"^(gpt-|chatgpt-|o\d)", re.IGNORECASE)


def _is_chat_model(model_id: str) -> bool:
    lowered = model_id.lower()
    return not any(word in lowered for word in _NON_CHAT_MODEL_WORDS)


def _get_json(url: str, headers: Dict[str, str], timeout: float = 15) -> Any:
    req = urllib.request.Request(url, method="GET")
    for name, value in headers.items():
        req.add_header(name, value)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode())


def _note_xai_prices(rows: List[Dict[str, Any]]) -> None:
    """xAI's model list carries each model's prices: keep them (ai_prices)."""
    try:
        from . import ai_prices

        ai_prices.note_api_prices("grok", rows)
    except Exception:  # noqa: BLE001 - prices never cost the model list
        pass


def _fetch_models(provider: str, api_key: str, base_url: str = "") -> List[Dict[str, str]]:
    info = _PROVIDER_BY_KEY.get(provider)
    if info is not None and info.local:
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        data = _get_json(f"{base_url}/models", headers, timeout=_LOCAL_LIST_TIMEOUT)
        # The server's own order (Ollama: most recently pulled first).
        return [
            {"id": str(row["id"]), "label": str(row["id"])}
            for row in data.get("data", [])
            if isinstance(row, dict) and row.get("id") and _is_chat_model(str(row["id"]))
        ]
    if provider in ("openai", "grok"):
        base = "https://api.openai.com" if provider == "openai" else "https://api.x.ai"
        data = _get_json(f"{base}/v1/models", {"Authorization": f"Bearer {api_key}"})
        rows = [row for row in data.get("data", []) if isinstance(row, dict) and row.get("id")]
        rows.sort(key=lambda row: row.get("created") or 0, reverse=True)
        if provider == "grok":
            _note_xai_prices(rows)
        models = []
        for row in rows:
            model_id = str(row["id"])
            if not _is_chat_model(model_id):
                continue
            if provider == "openai" and (
                not _OPENAI_CHAT_PREFIX_RE.match(model_id)
                or "-pro" in model_id
                or "instruct" in model_id
            ):
                continue
            models.append({"id": model_id, "label": model_id})
        return models
    if provider == "claude":
        data = _get_json(
            "https://api.anthropic.com/v1/models?limit=1000",
            {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        )
        # Anthropic lists newest first.
        return [
            {"id": str(row["id"]), "label": str(row.get("display_name") or row["id"])}
            for row in data.get("data", [])
            if isinstance(row, dict) and row.get("id")
        ]
    if provider == "gemini":
        models = []
        page_token = ""
        for _page in range(5):
            url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000"
            if page_token:
                url += f"&pageToken={urllib.parse.quote(page_token)}"
            data = _get_json(url, {"x-goog-api-key": api_key})
            for row in data.get("models", []):
                if not isinstance(row, dict):
                    continue
                model_id = str(row.get("name") or "").split("/", 1)[-1]
                if (
                    model_id.startswith("gemini-")
                    and "generateContent" in (row.get("supportedGenerationMethods") or [])
                    and _is_chat_model(model_id)
                ):
                    models.append(
                        {"id": model_id, "label": str(row.get("displayName") or model_id)}
                    )
            page_token = str(data.get("nextPageToken") or "")
            if not page_token:
                break
        return models
    raise ModelListError(f"Unknown AI provider: {provider!r}")


def list_models(
    provider: str, api_key: Optional[str] = None, base_url: Optional[str] = None
) -> List[Dict[str, str]]:
    """Text models the key can use, as [{"id", "label"}].

    Uses `api_key` when given (the Settings page may hold an unsaved key),
    otherwise the stored one; a local provider needs none and asks the
    server at `base_url` (unsaved too), or the stored address. Raises
    ModelListError with a readable message.
    """
    info = _PROVIDER_BY_KEY.get(provider)
    if info is None:
        raise ModelListError(f"Unknown AI provider: {provider!r}")
    key = (api_key or "").strip() or _get_api_key(provider) or ""
    address = ""
    if info.local:
        try:
            address = (
                normalize_local_url(base_url, info.default_url)
                if (base_url or "").strip()
                else local_url(provider)
            )
        except ValueError as exc:
            raise ModelListError(str(exc)) from exc
    elif not key:
        raise ModelListError("Enter an API key to load the model list.")
    try:
        return _fetch_models(provider, key, address)
    except urllib.error.HTTPError as exc:
        if exc.code in (400, 401, 403):
            raise ModelListError(f"{info.label} did not accept this API key.") from exc
        raise ModelListError(f"{info.label} answered HTTP {exc.code}.") from exc
    except OSError as exc:  # URLError, refused connections, timeouts
        if info.local:
            name = info.label.replace(" (local)", "")
            raise ModelListError(
                f"Could not reach {name} at {address}. Is it running, with its server on?"
            ) from exc
        reason = getattr(exc, "reason", exc)
        raise ModelListError(f"Could not reach {info.label}: {reason}") from exc
    except (json.JSONDecodeError, KeyError, TypeError, AttributeError) as exc:
        raise ModelListError(f"{info.label} sent an unexpected model list.") from exc


def diagnose() -> dict:
    """Return config/API status for debugging (scripts/test_deck_ai.py)."""
    cfg = _load_config()
    enabled = is_deck_llm_enabled()
    provider = _get_provider()
    info = _PROVIDER_BY_KEY[provider]
    api_key = _get_api_key(provider)
    model = _get_model(provider)
    # A local server needs no key, but has no default model.
    has_key = info.local or bool(api_key and api_key.strip())
    missing = None if has_key else "API key"
    if info.local and not model:
        missing = "model"
    return {
        "config_loaded": cfg is not None,
        "settings_file": settings_path().is_file(),
        "enabled": enabled,
        # Deck AI's own switch, and Settings → AI's: enabled needs both.
        "switch": deck_ai_switch(),
        "ai_enabled": ai_enabled(),
        "provider": provider,
        "model": model,
        "has_api_key": has_key,
        # What stops identification: "API key", "model", or None.
        "missing": missing,
        "local": info.local,
        "base_url": local_url(provider) if info.local else "",
    }


def identify_deck(
    card_names: List[str],
    colors_by_name: Optional[Mapping[str, Optional[str]]] = None,
    types: Optional[Sequence[str]] = None,
    on_usage: Optional[Callable[[Completion], None]] = None,
) -> Optional[str]:
    """Identify the opponent's deck archetype from observed card names.

    ``on_usage`` is called once with the request's ``Completion`` when a
    request was sent (whatever came back), for the usage log; a failing
    ``on_usage`` never costs the name.

    colors_by_name maps a card name to its WUBRG deck color evidence ("" or "C"
    for colorless, HYBRID for flexible mana alone, None when unknown).
    The prompt shows it and fits_seen_colors drops unsupported colors. ``types``
    are the format's deck types, most played first (``deck_names.deck_types``):
    the prompt asks for "<color word> <type>" with one of them when one fits,
    else one of the six roles; a reply in that shape with another type is kept,
    its type written as ``deck_names.TYPE_ALIASES`` says. One cheap API call.
    Returns a short string (e.g. "Izzet Control") or None when disabled,
    keyless, or the reply is unusable. Callers should invoke this
    off the tracking thread — it can take seconds.
    """
    cards = [str(c).strip() for c in card_names if c and str(c).strip()]
    if not cards:
        return None
    given = {str(k).strip(): v for k, v in (colors_by_name or {}).items()}
    # Every card gets an entry; a card missing from the map counts as unknown.
    colors = {name: given.get(name) for name in cards} if given else {}
    known = {name: value for name, value in colors.items() if value is not None}
    _calls.completion = None
    archetype = _parse_reply(_complete_raw(_build_prompt(cards, known, types)))
    sent = getattr(_calls, "completion", None)
    _calls.completion = None
    if on_usage is not None and isinstance(sent, Completion) and sent.requests:
        try:
            on_usage(sent)
        except Exception:  # noqa: BLE001 - the usage log never costs the name
            pass
    if archetype and not fits_seen_colors(archetype, colors):
        global _last_error
        _last_error = f"reply {archetype!r} names a color not seen ({_seen_colors(known)})"
        return None
    # A type with another name is stored under its one name ("Lifedrain" -> "Lifegain").
    return canonical_name(archetype) if archetype else archetype
