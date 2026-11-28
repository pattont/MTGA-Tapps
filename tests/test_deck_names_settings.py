"""Settings → Deck naming: the payload's ``deck_names`` and its switch."""

import json

import pytest

from mtga_tracker import deck_names_file, settings, settings_api


def test_settings_payload_carries_the_deck_names_status():
    status, body = settings_api.handle_get("/api/settings")

    assert status == 200
    assert body["deck_names"] == deck_names_file.status()
    assert body["deck_names"]["enabled"] is True


@pytest.mark.parametrize("enabled", [False, True])
def test_the_switch_saves_and_returns_the_new_status(enabled):
    status, body = settings_api.handle_post("/api/settings/deck-names", {"enabled": enabled})

    assert status == 200
    assert body == {"deck_names": deck_names_file.status()}
    assert body["deck_names"]["enabled"] is enabled
    document = json.loads(settings.SETTINGS_PATH.read_text(encoding="utf-8"))
    assert document["deck_names"] == {"update": enabled}
    assert settings_api.handle_get("/api/settings")[1]["deck_names"]["enabled"] is enabled


@pytest.mark.parametrize("payload", [{}, {"enabled": "no"}, {"enabled": 1}, {"enabled": None}])
def test_anything_but_a_boolean_is_refused(payload):
    status, body = settings_api.handle_post("/api/settings/deck-names", payload)

    assert status == 400
    assert "enabled" in body["error"]
    assert deck_names_file.load_enabled() is True


def test_restore_defaults_turns_deck_naming_updates_back_on(monkeypatch):
    from types import SimpleNamespace

    from mtga_tracker import overlay_launcher, paper_prices, updater

    settings_api.handle_post("/api/settings/deck-names", {"enabled": False})
    monkeypatch.setattr(settings_api, "_save_startup", lambda change: {})
    monkeypatch.setattr(settings_api, "_save_updates", lambda change: {})
    monkeypatch.setattr(
        updater, "_manager", SimpleNamespace(settings_changed=lambda: None, support=lambda: {})
    )
    monkeypatch.setattr(paper_prices, "status", lambda path=None: {"enabled": True})
    monkeypatch.setattr(
        overlay_launcher,
        "get_manager",
        lambda: SimpleNamespace(available=False, enabled=False, panels="both"),
    )

    status, body = settings_api.handle_post("/api/settings/restore-defaults", {"confirm": True})

    assert (status, body) == (200, {"restored": True, "errors": []})
    assert deck_names_file.load_enabled() is True


def test_a_failing_deck_naming_step_is_reported_and_the_rest_still_run(monkeypatch):
    from types import SimpleNamespace

    from mtga_tracker import overlay_launcher, paper_prices

    saved = []
    monkeypatch.setattr(settings_api, "_save_startup", lambda change: saved.append("startup"))
    monkeypatch.setattr(settings_api, "_save_updates", lambda change: saved.append("updates"))
    monkeypatch.setattr(paper_prices, "status", lambda path=None: {"enabled": True})
    monkeypatch.setattr(
        overlay_launcher,
        "get_manager",
        lambda: SimpleNamespace(available=False, enabled=False, panels="both"),
    )
    monkeypatch.setattr(deck_names_file, "load_enabled", lambda path=None: False)

    def fails(enabled, path=None):
        raise OSError("settings.json is read-only")

    monkeypatch.setattr(deck_names_file, "set_enabled", fails)

    status, body = settings_api.handle_post("/api/settings/restore-defaults", {"confirm": True})

    assert status == 200
    assert body["errors"] == ["Deck naming: settings.json is read-only"]
    assert saved == ["startup", "updates"]
