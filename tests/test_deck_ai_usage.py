"""Deck AI's automatic call logs its usage, and Settings → AI off stops it.

These run the tracker's real game-end path (``_start_opponent_archetype_lookup``)
with the real ``deck_llm``: only the HTTP layer is fake, and the background
thread runs inline.
"""

import io
import json
import sqlite3

import pytest

from mtga_tracker import ai_usage, deck_llm
from mtga_tracker import tracker_analytics as ta
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.state import CardEvent
from tests.test_tracker_combat_winner import _InlineThread, make_tracker

FAKE_KEY = "test-key-not-real"
REPLY = {
    "content": [{"type": "text", "text": "Izzet Control"}],
    "usage": {"input_tokens": 420, "output_tokens": 6},
}


class _Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def game(tmp_path, monkeypatch):
    """A finished game's tracker with a real database and settings file."""
    db_path = tmp_path / "t.sqlite3"
    AnalyticsStore(db_path).connect().close()
    settings_file = tmp_path / "settings.json"
    monkeypatch.setattr(deck_llm, "settings_path", lambda: settings_file)
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    for name in ("DECK_LLM_ENABLED", "DECK_LLM_PROVIDER", "CLAUDE_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(ta.threading, "Thread", _InlineThread)
    monkeypatch.setattr(ta.time, "sleep", lambda seconds: None)
    requests = []

    def fake_urlopen(req, timeout=None):
        requests.append(req.full_url)
        return _Response(json.dumps(REPLY).encode())

    monkeypatch.setattr(deck_llm.urllib.request, "urlopen", fake_urlopen)

    def settings(ai=None):
        document = {
            "deck_ai": {
                "DECK_LLM_ENABLED": True,
                "DECK_LLM_PROVIDER": "claude",
                "CLAUDE_API_KEY": FAKE_KEY,
            }
        }
        if ai is not None:
            document["ai"] = ai
        settings_file.write_text(json.dumps(document), encoding="utf-8")
        deck_llm._settings_cache = None
        deck_llm._settings_mtime = None

    tracker = make_tracker()
    tracker._console_db_path = db_path
    tracker.game_state.in_match = True
    tracker.opponent_cards = [
        CardEvent("Opt", "opponent"),
        CardEvent("Lightning Bolt", "opponent"),
        CardEvent("Counterspell", "opponent"),
    ]
    yield tracker, db_path, settings, requests
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None


def _usage_rows(db_path):
    with sqlite3.connect(db_path) as conn:
        return conn.execute(
            "SELECT kind, provider, model, input_tokens, output_tokens, reported, ok "
            "FROM ai_usage"
        ).fetchall()


def test_one_completed_lookup_writes_one_usage_row(game):
    tracker, db_path, settings, requests = game
    settings()
    game_id = tracker._current_game_id()
    tracker._start_opponent_archetype_lookup(game_id)
    tracker._start_opponent_archetype_lookup(game_id)  # never a second call
    assert len(requests) == 1
    assert tracker._opponent_archetype(game_id) == "Izzet Control"
    assert _usage_rows(db_path) == [("deck_name", "claude", "claude-haiku-5-5", 420, 6, 1, 1)]


def test_a_failing_usage_write_does_not_stop_the_name(game, monkeypatch):
    tracker, db_path, settings, _requests = game
    settings()

    def broken(*args, **kwargs):
        raise RuntimeError("disk full")

    monkeypatch.setattr(ai_usage, "_log", broken)
    game_id = tracker._current_game_id()
    tracker._start_opponent_archetype_lookup(game_id)
    assert tracker._opponent_archetype(game_id) == "Izzet Control"
    assert _usage_rows(db_path) == []


def test_a_failed_request_is_logged_without_a_name(game, monkeypatch):
    tracker, db_path, settings, _requests = game
    settings()
    monkeypatch.setattr(
        deck_llm.urllib.request,
        "urlopen",
        lambda req, timeout=None: _Response(json.dumps({"content": []}).encode()),
    )
    game_id = tracker._current_game_id()
    tracker._start_opponent_archetype_lookup(game_id)
    assert tracker._opponent_archetype(game_id) is None
    assert [row[-1] for row in _usage_rows(db_path)] == [0]  # sent, nothing usable back


def test_with_ai_off_no_lookup_starts_no_request_and_no_row(game, monkeypatch):
    tracker, db_path, settings, requests = game
    settings(ai={"enabled": False})
    started = []
    monkeypatch.setattr(
        ta.threading, "Thread", lambda *args, **kwargs: started.append(kwargs) or _InlineThread()
    )
    game_id = tracker._current_game_id()
    tracker._start_opponent_archetype_lookup(game_id)
    assert started == []  # no background job at all
    assert requests == []  # nothing sent to the provider
    assert tracker._opponent_archetype(game_id) is None
    assert _usage_rows(db_path) == []
    # Deck AI's own switch is still on: turning AI back on brings it back.
    settings(ai={"enabled": True})
    monkeypatch.setattr(ta.threading, "Thread", _InlineThread)
    tracker._start_opponent_archetype_lookup(game_id)
    assert len(requests) == 1


def test_automatic_lookup_pauses_at_shared_monthly_limit(game):
    tracker, db, settings, requests = game
    settings({"monthly_limit_cents": 1000})
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO ai_usage (kind,provider,model,local,reported,cost_usd,ok,created_at) "
            "VALUES ('game','openai','test',0,1,10,0,?)",
            (ai_usage.current_month() + "-01T00:00:00",),
        )
    tracker._start_opponent_archetype_lookup("first")
    assert requests == []
    settings({"monthly_limit_cents": 1001})
    tracker._start_opponent_archetype_lookup("second")
    assert len(requests) == 1
