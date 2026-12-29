"""Dashboard settings endpoints.

The dashboard only serves localhost, so the same values the desktop
Settings dialog edits (settings.json's "deck_ai" section and
deckfinder_config.json) are readable/writable from the web Settings page.

Endpoints (all under /api/settings):
- GET  /api/settings           -> tracker, startup, Deck AI/Finder, platform, overlay
- POST /api/settings/post-game-review -> {enabled} toggle the prompt or {sleeves} sync Replay colors
- POST /api/settings/startup   -> save login and automatic-browser preferences
- POST /api/settings/updates   -> save update preferences (partial booleans:
                                  check, auto_download, auto_install)
- POST /api/settings/deck-ai   -> save AI provider/keys/models/local addresses
- POST /api/settings/deck-ai/models -> {provider, api_key?, base_url?} list the
                                  models that key (or local server) can use
- POST /api/settings/deck-finder -> save the creator lists
- POST /api/settings/overlay   -> {enabled} start/stop the in-game overlay,
                                  {panels: "both"|"deck"|"opponent"} which panels
                                  it draws, {minimized: "rail"|"bar"|"minimal"} how it
                                  looks minimized, or {request: "open-settings"}
                                  to open its ⚙ flyout, or request preview / end-preview
- POST /api/settings/buy-on-paper -> {enabled} show Buy on Paper; off stops store
                                  price downloads and deletes the saved lists
- POST /api/settings/deck-names -> {enabled} the daily deck-names download;
                                  off keeps naming with the file in use
- POST /api/settings/ai        -> any subset of settings.json's "ai" section
                                  (the master switch, the review switches, the
                                  local-model limits); 400 on an unknown key
- POST /api/settings/ai/prices -> {provider, model} a model picked in the form:
                                  its price is looked up in the background;
                                  answers the prices as they are now
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from . import settings


def _ai_providers():
    from .deck_llm import PROVIDERS

    return PROVIDERS


def _deck_ai_payload() -> Dict[str, Any]:
    from . import deck_llm

    stored = deck_llm.load_settings()
    providers = []
    for info in _ai_providers():
        providers.append(
            {
                "key": info.key,
                "label": info.label,
                "api_key": str(
                    stored.get(info.api_key_setting) or deck_llm._get_api_key(info.key) or ""
                ),
                "model": deck_llm.stored_model(info.key),
                "default_model": info.default_model,
                "models_url": info.models_url,
                # Ollama / LM Studio: no key needed, an address instead.
                "local": info.local,
                "base_url": deck_llm.stored_local_url(info.key),
                "default_base_url": info.default_url,
            }
        )
    return {
        # Deck AI's own switch: Settings → AI's switch is shown and saved
        # apart, so turning AI off and on again leaves Deck AI as it was.
        "enabled": deck_llm.deck_ai_switch(),
        "provider": deck_llm._get_provider(),
        "providers": providers,
    }


def _save_deck_ai(payload: Dict[str, Any]) -> Dict[str, Any]:
    from . import deck_llm

    provider = str(payload.get("provider") or "").strip().lower()
    if provider not in {p.key for p in _ai_providers()}:
        raise ValueError(f"Unknown AI provider: {provider!r}")
    keys = payload.get("keys") if isinstance(payload.get("keys"), dict) else {}
    models = payload.get("models") if isinstance(payload.get("models"), dict) else {}
    urls = payload.get("urls") if isinstance(payload.get("urls"), dict) else {}

    values: Dict[str, Any] = {
        "DECK_LLM_ENABLED": bool(payload.get("enabled")),
        "DECK_LLM_PROVIDER": provider,
    }
    for info in _ai_providers():
        internal, key_name, model_name = info.key, info.api_key_setting, info.model_setting
        key_value = str(keys.get(internal) or "").strip()
        model_value = str(models.get(internal) or "").strip()
        if internal == provider:
            # The selected provider's fields are authoritative (an empty key
            # clears it). An empty model is stored empty so it follows the
            # provider default when that changes.
            values[key_name] = key_value
            values[model_name] = model_value
        else:
            # Keep edits to non-selected providers without clearing values
            # the page never loaded.
            if key_value:
                values[key_name] = key_value
            if model_value:
                values[model_name] = model_value
        if info.local and internal in urls:
            # Blank (or the default itself) stores "" so it follows the default.
            typed = str(urls.get(internal) or "").strip()
            try:
                address = deck_llm.normalize_local_url(typed, info.default_url)
            except ValueError as exc:
                raise ValueError(f"{info.label} server address: {exc}") from exc
            values[info.url_setting] = "" if address == info.default_url else address
    deck_llm.save_settings(values)
    # The saved models' prices, if not known yet.
    _start_price_lookup("model saved")
    return _deck_ai_payload()


def _list_deck_ai_models(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Ask the provider which models the key can use. The key may be one the
    page has not saved yet; it goes only to that provider."""
    from . import deck_llm

    from . import ai_prices

    if not deck_llm.ai_enabled():
        # Off means nothing is sent to any AI provider, a model list included.
        raise ValueError("AI is off (Settings → AI). Turn it on to load the model list.")
    provider = str(payload.get("provider") or "").strip().lower()
    api_key = str(payload.get("api_key") or "").strip() or None
    base_url = str(payload.get("base_url") or "").strip() or None
    models = deck_llm.list_models(provider, api_key, base_url)
    if provider in ai_prices.CLOUD_PROVIDERS:
        # The price table lists these models: keep (and look up) their prices.
        ids = [str(entry["id"]) for entry in models]
        ai_prices.note_model_list(provider, ids)
        _start_price_lookup("model list", {provider: set(ids)}, asked=True)
    return {"provider": provider, "models": models}


def _ai_payload(db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Settings → AI: the section's values, and whether the provider is set up."""
    from . import ai_settings, deck_llm

    payload: Dict[str, Any] = dict(ai_settings.load(deck_llm.settings_path()))
    try:
        status = deck_llm.diagnose()
    except Exception:  # pragma: no cover - defensive surface
        status = {}
    missing = status.get("missing")
    payload.update(
        {
            "provider_ready": bool(status) and missing is None,
            "provider_missing": missing,
            "provider": status.get("provider"),
            "model": status.get("model"),
            "local": bool(status.get("local")),
            # This month's requests (ai_usage), without the rows.
            "usage_month": _ai_usage_month(db_path),
            "prices": _ai_prices_payload(db_path),
            # Saved AI Coach answers per kind (each review card's count).
            "review_counts": _ai_review_counts(db_path),
        }
    )
    return payload


def _ai_review_counts(db_path: Optional[Path]) -> Optional[Dict[str, int]]:
    """Saved answers per kind; None when the database is not known here."""
    if db_path is None:
        return None
    from . import ai_reviews

    try:
        return ai_reviews.counts(Path(db_path))
    except Exception:  # pragma: no cover - the counts never cost the Settings page
        return None


def _ai_usage_month(db_path: Optional[Path]) -> Optional[Dict[str, Any]]:
    """This month's AI requests and cost; None when the log cannot be read."""
    if db_path is None:
        return None
    from . import ai_usage

    try:
        return ai_usage.month_summary(Path(db_path), include_rows=False)
    except Exception:  # pragma: no cover - the log never costs the Settings page
        return None


def _ai_settings_read(db_path: Optional[Path]) -> Dict[str, Any]:
    """The AI section as Settings opens it; prices older than a day are
    looked up again in the background."""
    payload = _ai_payload(db_path)
    _start_price_lookup("settings")
    return payload


def _ai_prices_payload(db_path: Optional[Path] = None) -> Dict[str, Any]:
    """The cached model prices, each with what a typical game review would
    cost: the measured sizes, or a model's own medians once it has five
    reported game reviews (``ai_usage.calibrations``; ``calibrated`` says so).
    Reads only the cache: a lookup runs on its own thread."""
    from . import ai_prices, ai_usage

    try:
        status = ai_prices.status()
    except Exception:  # pragma: no cover - a broken cache is "no prices", never an error
        return {"looked_up": None, "source": None, "error": None, "running": False, "models": {}}
    typical = ai_prices.TYPICAL_GAME_REVIEW
    measured: Dict[Any, Dict[str, Optional[float]]] = {}
    deck_names: Dict[Any, Dict[str, Optional[float]]] = {}
    if db_path is not None:
        try:
            measured = ai_usage.calibrations(Path(db_path), "game")
            deck_names = ai_usage.calibrations(Path(db_path), "deck_name")
        except Exception:  # pragma: no cover - no history means the measured sizes
            measured = {}
    for provider, entries in status["models"].items():
        for model, entry in entries.items():
            price = ai_prices.ModelPrice(**entry)
            own = measured.get((provider, model)) or {}
            cost = ai_prices.estimate_with(
                provider,
                model,
                price,
                int(own.get("median_input") or typical["input_tokens"]),
                max_tokens=typical["max_tokens"],
                expected_output=int(own.get("median_output") or typical["expected_output"]),
                reasoning_allowance=ai_prices.review_allowance(
                    provider, model, own, typical["reasoning_allowance"]
                ),
            )
            entry["calibrated"] = any(value is not None for value in own.values())
            entry["typical_usd"] = cost.about_usd
            entry["typical_at_most_usd"] = cost.at_most_usd
            entry["counts_reasoning"] = ai_prices.counts_reasoning(provider, model, price)
            history = deck_names.get((provider, model)) or {}
            entry["deck_name_usd"] = ai_prices.deck_name_cost(
                price, entry["counts_reasoning"], history
            )
            entry["deck_name_calibrated"] = (
                history.get("median_input") is not None
                and history.get("median_billed_output") is not None
            )
    status["typical"] = dict(typical)
    return status


def _start_price_lookup(
    reason: str, models: Optional[Dict[str, Any]] = None, asked: bool = False
) -> None:
    """Look prices up in the background (never on this request's thread).
    ``asked``: the player's own act in the form, which needs no saved key."""
    from . import ai_prices

    try:
        ai_prices.refresh_async(reason, models=models, asked=asked)
    except Exception:  # pragma: no cover - a lookup never costs a page
        pass


def _save_ai(payload: Dict[str, Any], db_path: Optional[Path] = None) -> Dict[str, Any]:
    from . import ai_settings, deck_llm

    ai_settings.save(payload, deck_llm.settings_path())
    if payload.get("enabled") is True:
        _start_price_lookup("ai on")
    return _ai_payload(db_path)


def _lookup_model_prices(payload: Dict[str, Any], db_path: Optional[Path] = None) -> Dict[str, Any]:
    """A model picked in Settings: look its price up (in the background) and
    answer with the prices as they are now; the page asks again while
    ``running``."""
    from . import ai_prices

    provider = str(payload.get("provider") or "").strip().lower()
    model = str(payload.get("model") or "").strip()
    if provider in ai_prices.CLOUD_PROVIDERS and model and len(model) <= 200:
        _start_price_lookup("model", {provider: {model}}, asked=True)
    return _ai_prices_payload(db_path)


def _tilde(value: Any) -> Optional[str]:
    """Hide the username in a path shown on the Settings page.

    ``~/...`` on macOS and Linux; ``%USERPROFILE%\\...`` on Windows, where
    ``~`` means nothing to Explorer or cmd but ``%USERPROFILE%`` expands, so
    the shown path still pastes straight into the address bar.
    """
    if not value:
        return None
    from .rendering import display_path_without_username

    return display_path_without_username(value)


def _deck_ai_summary() -> str:
    from . import deck_llm

    try:
        status = deck_llm.diagnose()
    except Exception:
        return "unknown"
    if not status.get("enabled"):
        return "disabled"
    provider_label = deck_llm.provider_label(str(status.get("provider") or ""))
    missing = status.get("missing")
    if missing:
        return f"enabled — {provider_label} (no {missing} set)"
    return f"enabled — {provider_label} ({status.get('model') or '?'})"


def _tracker_info(db_path: Optional[Path]) -> Dict[str, Any]:
    """Startup facts the tracker records into live_status (refreshed every
    time the tracker starts), plus the Deck AI summary and version."""
    from . import __version__ as tracker_version

    info: Dict[str, Any] = {
        "monitoring": None,
        "card_db": None,
        "log_db": _tilde(db_path),
        "deck_ai": _deck_ai_summary(),
        "version": tracker_version,
        # None when the database can't be read; 0 is a real "nothing yet".
        "games": None,
        "first_game_at": None,
        "last_game_at": None,
    }
    if db_path is not None and Path(db_path).is_file():
        import sqlite3

        try:
            db_uri = Path(db_path).expanduser().resolve().as_uri() + "?mode=ro"
            conn = sqlite3.connect(db_uri, uri=True)
        except Exception:
            return info
        try:
            try:
                count, first, last = conn.execute(
                    "SELECT COUNT(*), MIN(started_at), MAX(started_at) FROM games"
                ).fetchone()
                info["games"] = int(count)
                info["first_game_at"] = first
                info["last_game_at"] = last
            except sqlite3.Error:
                pass
            try:
                row = conn.execute(
                    "SELECT log_path, card_db_path, db_path, tracker_version "
                    "FROM live_status WHERE id = 1"
                ).fetchone()
            except sqlite3.Error:
                row = None
            if row is not None:
                info["monitoring"] = _tilde(row[0])
                info["card_db"] = _tilde(row[1])
                info["log_db"] = _tilde(row[2]) or info["log_db"]
                info["version"] = row[3] or info["version"]
        finally:
            conn.close()
    return info


def _platform_info() -> Dict[str, Any]:
    import sys

    system = (
        "macos" if sys.platform == "darwin" else "windows" if sys.platform == "win32" else "other"
    )
    return {
        "system": system,
        # Collection export reads process memory, which only the macOS/Windows
        # readers implement.
        "collection_export": system in {"macos", "windows"},
    }


def _overlay_status() -> Dict[str, Any]:
    """Whether the in-game overlay is shipped, enabled, and running."""
    try:
        from .overlay_launcher import get_manager

        return get_manager().refresh()
    except Exception:
        # A failed probe says nothing about the installed binary or saved preferences.
        logging.getLogger(__name__).exception("Could not read overlay status")
        return {
            "enabled": None,
            "available": None,
            "running": None,
            "binary": None,
            "log": None,
            "error": "Could not check the overlay. Reload Settings to try again.",
        }


def _startup_payload() -> Dict[str, Any]:
    from .settings import load_app_settings
    from .startup import registration_status

    settings = load_app_settings(create=False)
    return {
        "start_at_login": settings.start_at_login,
        "open_dashboard_on_launch": settings.open_dashboard_on_launch,
        **registration_status().to_dict(),
    }


def _save_startup(payload: Dict[str, Any]) -> Dict[str, Any]:
    from .settings import load_app_settings, save_startup_settings
    from .startup import set_start_at_login

    keys = ("start_at_login", "open_dashboard_on_launch")
    if not any(key in payload for key in keys):
        raise ValueError("A startup setting is required.")
    for key in keys:
        if key in payload and not isinstance(payload[key], bool):
            raise ValueError(f"'{key}' must be a boolean")

    current = load_app_settings(create=False)
    start_at_login = payload.get("start_at_login", current.start_at_login)
    open_dashboard = payload.get("open_dashboard_on_launch", current.open_dashboard_on_launch)
    registration_changed = "start_at_login" in payload
    if registration_changed:
        set_start_at_login(start_at_login)
    try:
        save_startup_settings(
            start_at_login=start_at_login,
            open_dashboard_on_launch=open_dashboard,
        )
    except Exception:
        if registration_changed:
            try:
                set_start_at_login(current.start_at_login)
            except Exception:
                pass
        raise
    return _startup_payload()


UPDATE_SETTING_KEYS = ("check", "auto_download", "auto_install")


def _updates_payload() -> Dict[str, Any]:
    from .settings import load_app_settings
    from .updater import get_manager

    settings = load_app_settings(create=False)
    try:
        support = get_manager().support()
    except Exception:  # pragma: no cover - defensive surface
        support = {"supported": False, "install_kind": "unknown"}
    return {
        "check": settings.update_check,
        "auto_download": settings.update_auto_download,
        "auto_install": settings.auto_install_updates,
        "channel": settings.update_channel,
        "skipped_version": settings.skipped_update_version,
        "supported": bool(support.get("supported")),
        "install_kind": str(support.get("install_kind") or "unknown"),
    }


def _save_updates(payload: Dict[str, Any]) -> Dict[str, Any]:
    from .settings import load_app_settings, save_update_settings
    from .updater import get_manager

    if not any(key in payload for key in UPDATE_SETTING_KEYS):
        raise ValueError("An update setting is required.")
    for key in UPDATE_SETTING_KEYS:
        if key in payload and not isinstance(payload[key], bool):
            raise ValueError(f"'{key}' must be a boolean")

    current = load_app_settings(create=False)
    save_update_settings(
        check=payload.get("check", current.update_check),
        auto_download=payload.get("auto_download", current.update_auto_download),
        auto_install=payload.get("auto_install", current.auto_install_updates),
        channel=current.update_channel,
        skipped_version=current.skipped_update_version,
    )
    try:
        get_manager().settings_changed()
    except Exception:  # pragma: no cover - the save itself succeeded
        pass
    return _updates_payload()


def _tracking_payload() -> Dict[str, Any]:
    from .settings import tracked_modes

    return dict(tracked_modes())


def _set_overlay_enabled(payload: Dict[str, Any]) -> Dict[str, Any]:
    from .overlay_launcher import get_manager

    manager = get_manager()
    if "request" in payload:
        # e.g. {"request": "open-settings"} — the overlay's ⚙ flyout.
        if not manager.send(str(payload["request"])):
            raise ValueError("The overlay is not running.")
        return manager.status()
    if "panels" in payload:
        # {"panels": "both" | "deck" | "opponent"}: which panels it draws.
        return manager.set_panels(str(payload["panels"]))
    if "minimized" in payload:
        # {"minimized": "rail" | "bar" | "minimal"}: how it looks minimized.
        return manager.set_minimized(str(payload["minimized"]))
    if "enabled" not in payload:
        raise ValueError("'enabled' is required")
    enabled = bool(payload.get("enabled"))
    if enabled and not manager.available:
        raise ValueError("The overlay is not included in this build.")
    status = manager.set_enabled(enabled)
    if enabled and not status.get("running"):
        raise ValueError(status.get("error") or "The overlay could not be started.")
    return status


def _restore_defaults(payload: Dict[str, Any], db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Settings → Restore defaults: put the page's preferences back as shipped.

    Startup, update preferences, saved game modes, the
    overlay, Buy on Paper, deck naming updates, the Deck AI switch, the
    AI review switches and local-model limits, Post-game review and the built-in review
    reasons (their names, shown on their sides, deleted ones back) go back
    to their defaults.
    What is the user's own (Settings → AI's switch, Deck AI keys, provider and
    models, Deck Finder creators, the backup folder, Stream Kit links, the
    review reasons they added, games and decks) stays.
    Each setting is restored on its own, so one failure (an overlay that
    cannot start) does not leave the rest unrestored; failures are listed.
    """
    if payload.get("confirm") is not True:
        raise ValueError('Restoring defaults needs {"confirm": true}')
    from . import ai_settings, dashboard, deck_llm, deck_names_file, paper_prices
    from .overlay_launcher import (
        OVERLAY_ENABLED_DEFAULT,
        OVERLAY_MINIMIZED_DEFAULT,
        OVERLAY_PANELS_DEFAULT,
        get_manager,
    )
    from .settings import (
        DEFAULT_OPEN_DASHBOARD_ON_LAUNCH,
        DEFAULT_START_AT_LOGIN,
        DEFAULT_UPDATE_AUTO_DOWNLOAD,
        DEFAULT_UPDATE_AUTO_INSTALL,
        DEFAULT_UPDATE_CHECK,
        TRACKED_MODE_DEFAULTS,
        load_app_settings,
        save_tracked_modes,
    )

    def startup() -> None:
        change: Dict[str, Any] = {"open_dashboard_on_launch": DEFAULT_OPEN_DASHBOARD_ON_LAUNCH}
        # Only touch the OS login item when it has to change.
        if load_app_settings(create=False).start_at_login != DEFAULT_START_AT_LOGIN:
            change["start_at_login"] = DEFAULT_START_AT_LOGIN
        _save_startup(change)

    def tracking() -> None:
        save_tracked_modes(dict(TRACKED_MODE_DEFAULTS))
        dashboard.note_tracking_changed()

    def buy_on_paper() -> None:
        if not paper_prices.status()["enabled"]:
            paper_prices.set_enabled(True)

    def deck_names() -> None:
        if deck_names_file.load_enabled() != deck_names_file.ENABLED_DEFAULT:
            deck_names_file.set_enabled(deck_names_file.ENABLED_DEFAULT)

    def deck_ai() -> None:
        # Only the switch: keys, provider and models are the user's own.
        deck_llm.save_settings({"DECK_LLM_ENABLED": False})

    def review_reasons() -> None:
        # The built-in reasons as the code has them; the player's own stay.
        if db_path is None:
            return
        from . import review_edits

        review_edits.restore_builtin_defaults(db_path)
        dashboard.clear_response_cache()

    def overlay() -> None:
        manager = get_manager()
        if manager.panels != OVERLAY_PANELS_DEFAULT:
            manager.set_panels(OVERLAY_PANELS_DEFAULT)
        if manager.minimized != OVERLAY_MINIMIZED_DEFAULT:
            manager.set_minimized(OVERLAY_MINIMIZED_DEFAULT)
        if manager.available and manager.enabled != OVERLAY_ENABLED_DEFAULT:
            _set_overlay_enabled({"enabled": OVERLAY_ENABLED_DEFAULT})

    steps = (
        ("Startup", startup),
        (
            "Updates",
            lambda: _save_updates(
                {
                    "check": DEFAULT_UPDATE_CHECK,
                    "auto_download": DEFAULT_UPDATE_AUTO_DOWNLOAD,
                    "auto_install": DEFAULT_UPDATE_AUTO_INSTALL,
                }
            ),
        ),
        ("Saved game modes", tracking),
        ("In-game overlay", overlay),
        ("Buy on Paper", buy_on_paper),
        ("Deck naming", deck_names),
        ("Deck AI", deck_ai),
        # The review switches and local limits; never the AI switch itself.
        ("AI", lambda: ai_settings.restore_defaults(deck_llm.settings_path())),
        (
            "Post-game review",
            lambda: settings.save_post_game_review(settings.DEFAULT_POST_GAME_REVIEW),
        ),
        ("Review reasons", review_reasons),
    )
    errors = []
    for name, step in steps:
        try:
            step()
        except Exception as exc:  # noqa: BLE001 - reported, and the other steps still run
            errors.append(f"{name}: {exc}")
    return {"restored": True, "errors": errors}


def handle_get(path: str, db_path: Optional[Path] = None) -> Optional[Tuple[int, Dict[str, Any]]]:
    if path == "/api/settings/tracking":
        # Which game modes are saved: the Challenges page reads it without
        # loading the whole Settings page.
        return 200, {"tracking": _tracking_payload()}
    if path != "/api/settings":
        return None
    try:
        from . import deck_names_file, paper_prices
        from .deckfinder_api import read_creator_config

        return 200, {
            "tracker": _tracker_info(db_path),
            "deck_ai": _deck_ai_payload(),
            "ai": _ai_settings_read(db_path),
            "deck_finder": read_creator_config(),
            # Drives the collection-export section: the macOS admin-prompt
            # warning shows only on darwin, and export is offered only where
            # a memory reader exists.
            "platform": _platform_info(),
            "startup": _startup_payload(),
            "overlay": _overlay_status(),
            "updates": _updates_payload(),
            "buy_on_paper": paper_prices.status(),
            "deck_names": deck_names_file.status(),
            "tracking": _tracking_payload(),
            "post_game_review": settings.post_game_review_enabled(),
        }
    except Exception as exc:  # pragma: no cover - defensive surface
        return 500, {"error": f"{type(exc).__name__}: {exc}"}


def handle_post(
    path: str, payload: Dict[str, Any], db_path: Optional[Path] = None
) -> Optional[Tuple[int, Dict[str, Any]]]:
    try:
        if path == "/api/settings/deck-ai":
            return 200, {"deck_ai": _save_deck_ai(payload)}
        if path == "/api/settings/ai":
            return 200, {"ai": _save_ai(payload, db_path)}
        if path == "/api/settings/ai/prices":
            return 200, {"prices": _lookup_model_prices(payload, db_path)}
        if path == "/api/settings/deck-ai/models":
            return 200, _list_deck_ai_models(payload)
        if path == "/api/settings/deck-finder":
            from .deckfinder_api import write_creator_config

            return 200, {"deck_finder": write_creator_config(payload)}
        if path == "/api/settings/post-game-review":
            if set(payload) == {"sleeves"}:
                settings.save_review_sleeves(payload["sleeves"])
                return 200, {"ok": True}
            if set(payload) != {"enabled"}:
                raise ValueError("Send the post-game review switch or sleeve colors separately.")
            return 200, {"post_game_review": settings.save_post_game_review(payload["enabled"])}
        if path == "/api/settings/startup":
            return 200, {"startup": _save_startup(payload)}
        if path == "/api/settings/tracking":
            from . import dashboard
            from .settings import save_tracked_modes

            save_tracked_modes(payload)
            # Pages hide the games of a mode that is not saved: rebuild them.
            dashboard.note_tracking_changed()
            return 200, {"tracking": _tracking_payload()}
        if path == "/api/settings/overlay":
            return 200, {"overlay": _set_overlay_enabled(payload)}
        if path == "/api/settings/restore-defaults":
            return 200, _restore_defaults(payload, db_path)
        if path == "/api/settings/updates":
            return 200, {"updates": _save_updates(payload)}
        if path == "/api/settings/buy-on-paper":
            from . import paper_prices

            if not isinstance(payload.get("enabled"), bool):
                raise ValueError("'enabled' must be a boolean")
            return 200, {"buy_on_paper": paper_prices.set_enabled(payload["enabled"])}
        if path == "/api/settings/deck-names":
            from . import deck_names_file

            if not isinstance(payload.get("enabled"), bool):
                raise ValueError("'enabled' must be a boolean")
            return 200, {"deck_names": deck_names_file.set_enabled(payload["enabled"])}
    except (ValueError, TypeError) as exc:
        return 400, {"error": str(exc)}
    except Exception as exc:  # pragma: no cover - defensive surface
        return 500, {"error": f"{type(exc).__name__}: {exc}"}
    return None
