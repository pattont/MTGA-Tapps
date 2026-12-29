"""Settings → AI: the "ai" section of settings.json and its endpoints."""

import json
import threading
from http.client import HTTPConnection

import pytest

from mtga_tracker import ai_settings, dashboard, deck_llm, settings, settings_api

DECK_AI = {
    "DECK_LLM_ENABLED": True,
    "DECK_LLM_PROVIDER": "openai",
    "CHATGPT_API_KEY": "test-key-not-real",
}


@pytest.fixture
def settings_file(tmp_path, monkeypatch):
    path = tmp_path / "settings.json"
    monkeypatch.setattr(settings, "SETTINGS_PATH", path)
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    for name in ("DECK_LLM_ENABLED", "DECK_LLM_PROVIDER", "CHATGPT_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None

    def write(document):
        path.write_text(json.dumps(document), encoding="utf-8")
        deck_llm._settings_cache = None
        deck_llm._settings_mtime = None

    yield path, write
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None


def test_an_empty_file_gives_the_defaults(settings_file):
    path, write = settings_file
    assert ai_settings.load(path) == ai_settings.DEFAULTS
    write({})
    assert ai_settings.load(path) == ai_settings.DEFAULTS
    assert ai_settings.master_enabled(path) is True
    assert all(ai_settings.feature_enabled(kind, path) for kind in ("game", "sideboard", "losses"))


def test_missing_and_bad_values_read_as_their_default(settings_file):
    path, write = settings_file
    write(
        {
            "ai": {
                "game_review": False,
                "local_context_tokens": 5000,
                "local_timeout_seconds": True,
                "losses_review": "no",
            }
        }
    )
    values = ai_settings.load(path)
    assert values["game_review"] is False
    assert values["local_context_tokens"] == 4096
    assert values["local_timeout_seconds"] == 600
    assert values["losses_review"] is True
    assert values["enabled"] is True


def test_save_keeps_the_other_keys_and_sections(settings_file):
    path, write = settings_file
    write({"deck_ai": dict(DECK_AI), "ai": {"game_review": False}, "custom": {"x": 1}})
    values = ai_settings.save({"enabled": False}, path)
    assert values["enabled"] is False and values["game_review"] is False
    document = json.loads(path.read_text(encoding="utf-8"))
    assert document["deck_ai"] == DECK_AI
    assert document["custom"] == {"x": 1}
    ai_settings.save({"local_context_tokens": 16384, "local_timeout_seconds": 1200}, path)
    assert ai_settings.load(path)["local_context_tokens"] == 16384
    assert json.loads(path.read_text(encoding="utf-8"))["deck_ai"] == DECK_AI


@pytest.mark.parametrize(
    "changes",
    [{}, {"foo": 1}, {"enabled": "yes"}, {"local_context_tokens": 5000}, {"game_review": 1}],
)
def test_save_refuses_bad_input(settings_file, changes):
    path, _write = settings_file
    with pytest.raises(ValueError):
        ai_settings.save(changes, path)


def test_features_follow_the_master_switch(settings_file):
    path, write = settings_file
    write({"ai": {"enabled": False}})
    assert ai_settings.feature_enabled("game", path) is False
    write({"ai": {"enabled": True, "sideboard_plan": False}})
    assert ai_settings.feature_enabled("game", path) is True
    assert ai_settings.feature_enabled("sideboard", path) is False
    assert ai_settings.feature_enabled("chat", path) is False


def test_restore_defaults_leaves_the_master_switch_and_the_key(settings_file):
    path, write = settings_file
    write(
        {
            "deck_ai": dict(DECK_AI),
            "ai": {
                "enabled": False,
                "game_review": False,
                "sideboard_plan": False,
                "local_context_tokens": 32768,
                "local_timeout_seconds": 120,
            },
        }
    )
    ai_settings.restore_defaults(path)
    assert ai_settings.load(path) == {**ai_settings.DEFAULTS, "enabled": False}
    assert json.loads(path.read_text(encoding="utf-8"))["deck_ai"] == DECK_AI


def test_settings_get_carries_the_ai_section(settings_file, monkeypatch, tmp_path):
    from mtga_tracker import startup

    path, write = settings_file
    monkeypatch.setattr(startup, "_launch_target", lambda: None)
    write({"deck_ai": {"DECK_LLM_PROVIDER": "openai"}, "ai": {"losses_review": False}})
    status, body = settings_api.handle_get("/api/settings", tmp_path / "missing.sqlite3")
    assert status == 200
    ai = body["ai"]
    assert ai["losses_review"] is False and ai["enabled"] is True
    assert ai["provider_ready"] is False and ai["provider_missing"] == "API key"
    assert ai["provider"] == "openai" and ai["local"] is False
    write({"deck_ai": dict(DECK_AI)})
    _status, body = settings_api.handle_get("/api/settings", tmp_path / "missing.sqlite3")
    assert body["ai"]["provider_ready"] is True and body["ai"]["provider_missing"] is None


def test_turning_ai_off_keeps_deck_ais_own_switch(settings_file):
    path, write = settings_file
    write({"deck_ai": dict(DECK_AI)})
    status, body = settings_api.handle_post("/api/settings/ai", {"enabled": False})
    assert status == 200 and body["ai"]["enabled"] is False
    assert deck_llm.is_deck_llm_enabled() is False
    # The Deck AI card still shows (and saves) its own switch as it was.
    assert settings_api._deck_ai_payload()["enabled"] is True
    assert json.loads(path.read_text(encoding="utf-8"))["deck_ai"] == DECK_AI
    settings_api.handle_post("/api/settings/ai", {"enabled": True})
    assert deck_llm.is_deck_llm_enabled() is True


def test_post_refuses_unknown_keys_and_bad_values(settings_file):
    assert settings_api.handle_post("/api/settings/ai", {"foo": 1})[0] == 400
    assert settings_api.handle_post("/api/settings/ai", {"local_timeout_seconds": 7})[0] == 400
    assert settings_api.handle_post("/api/settings/ai", {})[0] == 400


@pytest.fixture
def server(tmp_path, settings_file):
    instance = dashboard.create_dashboard_server("127.0.0.1", 0, db_path=tmp_path / "t.sqlite3")
    thread = threading.Thread(target=instance.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    yield instance
    instance.shutdown()
    instance.server_close()


def _post(server, path, body, headers=None):
    connection = HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
    request_headers = {"Content-Type": "application/json"}
    request_headers.update(headers or {})
    connection.request("POST", path, body=json.dumps(body).encode("utf-8"), headers=request_headers)
    response = connection.getresponse()
    raw = response.read()
    connection.close()
    return response.status, json.loads(raw.decode("utf-8")) if raw else None


def test_ai_settings_post_only_from_the_local_dashboard(server, settings_file):
    path, _write = settings_file
    status, _body = _post(
        server, "/api/settings/ai", {"enabled": False}, {"Origin": "https://example.com"}
    )
    assert status == 403
    status, _body = _post(
        server, "/api/settings/ai", {"enabled": False}, {"Content-Type": "text/plain"}
    )
    assert status == 403
    assert ai_settings.master_enabled(path) is True
    status, body = _post(
        server, "/api/settings/ai", {"enabled": False}, {"Origin": "http://127.0.0.1:8765"}
    )
    assert status == 200 and body["ai"]["enabled"] is False
    assert ai_settings.master_enabled(path) is False


def test_no_model_list_is_asked_for_while_ai_is_off(settings_file, monkeypatch):
    _path, write = settings_file
    write({"deck_ai": dict(DECK_AI), "ai": {"enabled": False}})

    def fail(*args, **kwargs):
        raise AssertionError("a request was sent")

    monkeypatch.setattr(deck_llm.urllib.request, "urlopen", fail)
    status, body = settings_api.handle_post("/api/settings/deck-ai/models", {"provider": "openai"})
    assert status == 400 and "AI is off" in body["error"]


def test_limit_follows_the_tracker_across_keys_and_restore(settings_file):
    path, write = settings_file
    write({})
    settings_api._save_deck_ai({"provider": "openai", "keys": {"openai": "test-key"}})
    assert settings_api._ai_payload()["monthly_limit_cents"] is None
    assert deck_llm.deck_ai_switch() is False
    assert deck_llm.diagnose()["missing"] is None
    assert settings_api.handle_post("/api/settings/ai", {"monthly_limit_cents": 125})[0] == 200
    settings_api._save_deck_ai({"provider": "claude", "keys": {"claude": "other-test-key"}})
    ai_settings.restore_defaults(path)
    assert settings_api._ai_payload()["monthly_limit_cents"] == 125
    for bad in (True, -1, 0.5, "10", 100_000_000):
        assert settings_api.handle_post("/api/settings/ai", {"monthly_limit_cents": bad})[0] == 400
    assert ai_settings.load(path)["monthly_limit_cents"] == 125
    assert settings_api.handle_post("/api/settings/ai", {"monthly_limit_cents": None})[0] == 200
    assert ai_settings.load(path)["monthly_limit_cents"] is None
