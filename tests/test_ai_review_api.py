"""The AI Coach's routes and job (ai_review_api.py).

The provider is a local fake server speaking OpenAI's chat-completions shape:
OpenAI's address is pointed at it, so the "OpenAI" in these tests never
leaves 127.0.0.1. Nothing reaches a real provider.
"""

import http.client
import json
import socket
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from mtga_tracker import ai_prompts, ai_review_api, ai_reviews, deck_llm, settings
from tests.ai_game_fixtures import OPPONENT_NAME, PLAYER_NAME, load_replay_fixture
from tests.test_sideboard_plans import _request
from tests.test_updater import Harness

FAKE_KEY = "test-key-not-real"
GAME = "mulligan_counter_unknown"
REPLY = {
    "verdict": "You lost the race after turn 7.",
    "answer": None,
    "moments": [
        {
            "turn": 4,
            "title": "Gran-Gran attacks",
            "decision": 20,
            "prior": 5,
            "card": "Gran-Gran",
            "what_happened": "You attacked with Gran-Gran and looted.",
            "assessment": "good",
            "advice": None,
        }
    ],
    "takeaways": ["Keep the looter attacking."],
    "confidence": "medium",
    "limits": "The opponent's hand was hidden.",
}


class _Provider:
    """A fake OpenAI-style server: replies, a status code, or a wait."""

    def __init__(self):
        self.requests = []
        self.status = 200
        self.reply = json.dumps(REPLY)
        self.usage = {"prompt_tokens": 2900, "completion_tokens": 700}
        self.hold = threading.Event()
        self.hold.set()
        self.started = threading.Event()
        provider = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
                provider.requests.append({"path": self.path, "body": body})
                provider.started.set()
                if provider.status != 200:
                    data = b'{"error": {"message": "bad key"}}'
                    self.send_response(provider.status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                text = provider.reply
                for start in range(0, len(text), 40):
                    if start and not provider.hold.wait(10):
                        return
                    chunk = {"choices": [{"delta": {"content": text[start : start + 40]}}]}
                    try:
                        self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                        self.wfile.flush()
                    except OSError:
                        return
                tail = {"choices": [{"delta": {}, "finish_reason": "stop"}]}
                done = {"choices": [], "usage": provider.usage}
                for item in (tail, done):
                    self.wfile.write(f"data: {json.dumps(item)}\n\n".encode())
                self.wfile.write(b"data: [DONE]\n\n")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1/chat/completions"

    def close(self):
        self.hold.set()
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def provider(monkeypatch):
    fake = _Provider()
    monkeypatch.setitem(deck_llm._CHAT_COMPLETIONS_URLS, "openai", fake.url)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
    for name in ("HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"):
        monkeypatch.delenv(name, raising=False)
    yield fake
    ai_review_api._reset_for_tests()
    fake.close()


def _settings(deck_ai=None, ai=None):
    document = {
        "deck_ai": {
            "DECK_LLM_PROVIDER": "openai",
            "CHATGPT_API_KEY": FAKE_KEY,
            "DECK_LLM_OPENAI_MODEL": "gpt-test-mini",
            **(deck_ai or {}),
        }
    }
    if ai is not None:
        document["ai"] = ai
    settings.SETTINGS_PATH.write_text(json.dumps(document), encoding="utf-8")
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None


@pytest.fixture
def game(tmp_path, monkeypatch):
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    for name in ("CHATGPT_API_KEY", "OPENAI_API_KEY", "DECK_LLM_PROVIDER"):
        monkeypatch.delenv(name, raising=False)
    _settings()
    db_path = tmp_path / "t.sqlite3"
    game_id = load_replay_fixture(db_path, GAME)
    yield db_path, game_id
    ai_review_api._reset_for_tests()


def _post(db_path, path, body, headers=None):
    return _request(db_path, "POST", path, body, headers)


def _get(db_path, path):
    return _request(db_path, "GET", path)


def _wait(job_id, states=("done", "error", "cancelled"), seconds=10):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        payload = ai_review_api.job_payload(job_id)
        if payload and payload["state"] in states:
            return payload
        time.sleep(0.02)
    raise AssertionError(f"job still {ai_review_api.job_payload(job_id)}")


def _usage_rows(db_path):
    with sqlite3.connect(db_path) as conn:
        return conn.execute(
            "SELECT kind, provider, model, reported, input_tokens, output_tokens FROM ai_usage"
        ).fetchall()


# --- switches and guards -------------------------------------------------------


@pytest.mark.parametrize("ai", [{"enabled": False}, {"game_review": False}])
def test_every_route_but_status_answers_403_while_off(game, provider, ai):
    db_path, game_id = game
    _settings(ai=ai)
    body = {"kind": "game", "game_id": game_id}
    for path in ("/api/ai-review/estimate", "/api/ai-review/preview", "/api/ai-review/start"):
        status, payload = _post(db_path, path, body)
        assert status == 403, path
        assert payload["error_code"] == "disabled"
    status, _payload = _get(db_path, f"/api/ai-review?kind=game&game_id={game_id}")
    assert status == 403
    status, payload = _get(db_path, "/api/ai-review/status")
    assert status == 200 and payload["features"]["game"] is False
    assert provider.requests == []


def test_a_foreign_origin_or_plain_form_is_refused(game, provider):
    db_path, game_id = game
    body = {"kind": "game", "game_id": game_id}
    status, _ = _post(db_path, "/api/ai-review/start", body, {"Origin": "http://evil.test"})
    assert status == 403
    status, _ = _post(db_path, "/api/ai-review/start", body, {"Content-Type": "text/plain"})
    assert status == 403
    status, _ = _request(db_path, "POST", "/api/ai-review/start", raw=b"x" * 70_000, headers={})
    assert status == 400
    assert provider.requests == []


def test_no_provider_answers_409(game, provider):
    db_path, game_id = game
    _settings(deck_ai={"CHATGPT_API_KEY": ""})
    status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    assert status == 409 and payload["error_code"] == "no_provider"
    assert provider.requests == []


def test_too_long_answers_422(game, provider, monkeypatch):
    db_path, game_id = game
    monkeypatch.setattr(ai_prompts, "HOSTED_COACH_TOKENS", 10)
    status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    assert status == 422 and payload["error_code"] == "too_long"
    status, payload = _post(
        db_path, "/api/ai-review/estimate", {"kind": "game", "game_id": game_id}
    )
    assert status == 200 and payload["fits"] is False and payload["cut_level"] == 6
    assert provider.requests == []


def test_a_name_left_in_the_question_answers_422_and_sends_nothing(game, provider, monkeypatch):
    db_path, game_id = game
    from mtga_tracker import name_scrub

    monkeypatch.setattr(name_scrub, "scrub", lambda text, **_names: text)
    status, payload = _post(
        db_path,
        "/api/ai-review/start",
        {"kind": "game", "game_id": game_id, "question": f"Was {OPPONENT_NAME} bluffing?"},
    )
    assert status == 422 and payload["error_code"] == "name_left"
    assert provider.requests == []


def test_estimate_and_preview_never_open_a_connection(game, monkeypatch):
    db_path, game_id = game

    def refuse(*args, **kwargs):
        raise AssertionError("no connection may be opened")

    monkeypatch.setattr(socket, "create_connection", refuse)
    monkeypatch.setattr(http.client.HTTPConnection, "connect", refuse)
    body = {"kind": "game", "game_id": game_id, "question": "Keep or mulligan?"}
    estimate = ai_review_api.estimate_payload(db_path, body)
    assert estimate["fits"] is True and estimate["cut_level"] == 0
    assert estimate["provider"] == "openai" and estimate["provider_label"] == "OpenAI"
    assert estimate["model"] == "gpt-test-mini"
    assert estimate["input_tokens"] == round(estimate["input_chars"] / 3.8)
    assert estimate["cost"]["priced"] is False  # no price cached: tokens only
    preview = ai_review_api.handle_post("/api/ai-review/preview", body, db_path)
    assert preview[0] == 200
    text = preview[1]["text"]
    assert text.startswith(ai_prompts.SYSTEM_GAME)
    assert "QUESTION\nKeep or mulligan?" in text
    assert PLAYER_NAME not in text and OPPONENT_NAME not in text


def test_a_local_estimate_is_free(game):
    db_path, game_id = game
    _settings(deck_ai={"DECK_LLM_PROVIDER": "ollama", "DECK_LLM_OLLAMA_MODEL": "small:8b"})
    estimate = ai_review_api.estimate_payload(db_path, {"kind": "game", "game_id": game_id})
    assert estimate["local"] is True
    assert estimate["cost"]["local"] is True and estimate["cost"]["about_usd"] == 0
    assert 0 < estimate["budget_tokens"] <= 4096 - 1400 and estimate["max_tokens"] == 1000


# --- a job ---------------------------------------------------------------------


def test_a_reply_is_stored_with_its_usage(game, provider):
    db_path, game_id = game
    status, payload = _post(
        db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id, "question": "Why?"}
    )
    assert status == 202
    done = _wait(payload["job"])
    assert done["state"] == "done", done
    review = done["review"]
    assert review["status"] == "structured"
    assert review["reply"]["moments"][0]["turn"] == 4
    assert review["question"] == "Why?"
    assert review["usage"]["reported"] is True
    assert review["usage"]["input_tokens"] == 2900
    assert _usage_rows(db_path) == [("game", "openai", "gpt-test-mini", 1, 2900, 700)]
    # One request, streamed, with the system message and the cloud reply cap.
    [sent] = provider.requests
    assert sent["body"]["stream"] is True
    assert sent["body"]["messages"][0]["role"] == "system"
    assert sent["body"]["max_completion_tokens"] == 16000
    assert PLAYER_NAME not in json.dumps(sent["body"])
    assert OPPONENT_NAME not in json.dumps(sent["body"])
    status, listed = _get(db_path, f"/api/ai-review?kind=game&game_id={game_id}")
    assert status == 200 and listed["ready"] is True
    assert [row["id"] for row in listed["reviews"]] == [review["id"]]
    assert ai_review_api.job_running() is False


def test_a_plain_reply_is_kept_as_written(game, provider):
    db_path, game_id = game
    provider.reply = "You lost mainly on turn 7. Keep removal for the flyer."
    _status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    done = _wait(payload["job"])
    assert done["review"]["status"] == "plain"
    assert done["review"]["text"].startswith("You lost mainly")


def test_a_second_start_while_one_runs_is_busy(game, provider):
    db_path, game_id = game
    provider.hold.clear()
    _status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    assert provider.started.wait(5)
    status, again = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    assert status == 409 and again["error_code"] == "busy"
    status, state = _get(db_path, "/api/ai-review/status")
    assert state["job"]["id"] == payload["job"]
    provider.hold.set()
    assert _wait(payload["job"])["state"] == "done"
    assert len(provider.requests) == 1


def test_cancel_stores_nothing(game, provider):
    db_path, game_id = game
    provider.hold.clear()
    _status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    assert provider.started.wait(5)
    deadline = time.monotonic() + 5
    while ai_review_api.job_payload(payload["job"])["step"] != "writing":
        assert time.monotonic() < deadline
        time.sleep(0.02)
    status, body = _post(db_path, "/api/ai-review/cancel", {"job": payload["job"]})
    assert status == 200 and body["cancelled"] is True
    done = _wait(payload["job"])
    assert done["state"] == "cancelled" and done["review"] is None
    time.sleep(0.3)  # the job thread winds down after the connection closes
    assert ai_reviews.list_reviews(db_path, kind="game", game_id=game_id) == []
    # The stream was cut before the provider counted anything: no usage row.
    assert _usage_rows(db_path) == []


def test_a_rejected_key_is_an_error_and_nothing_is_stored(game, provider):
    db_path, game_id = game
    provider.status = 401
    _status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    done = _wait(payload["job"])
    assert done["state"] == "error"
    assert done["error"] == "OpenAI did not accept the API key (401)"
    assert done["error_hint"] == "Check it in Settings → AI provider."
    assert done["error_code"] == "auth"
    assert ai_reviews.list_reviews(db_path, kind="game", game_id=game_id) == []
    # A request went out but nothing was counted or answered: logged unpriced.
    assert [row[3] for row in _usage_rows(db_path)] == [0]


def test_without_the_ai_tables_start_answers_not_ready(tmp_path, provider, monkeypatch):
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    _settings()
    db_path = tmp_path / "old.sqlite3"
    sqlite3.connect(db_path).execute("CREATE TABLE games (id TEXT)").connection.close()
    status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": "g"})
    assert status == 409 and payload["error_code"] == "NOT_READY"


def test_remove_answers(game, provider):
    db_path, game_id = game
    _status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    _wait(payload["job"])
    status, body = _post(db_path, "/api/ai-review/remove", {"kind": "game"})
    assert status == 200 and body == {"removed": 1, "counts": {}}
    status, body = _post(db_path, "/api/ai-review/remove", {})
    assert status == 400


def test_user_errors_read_plainly():
    local = {"provider_label": "LM Studio", "local": True, "base_url": "http://localhost:1234/v1"}
    assert ai_review_api.user_error("network: timed out", local, 600)[0] == (
        "No answer from LM Studio at localhost:1234 after 10 minutes"
    )
    assert ai_review_api.user_error("network: [Errno 61] refused", local, 600)[0] == (
        "Could not reach LM Studio at localhost:1234"
    )
    cloud = {"provider_label": "Anthropic", "local": False, "model": "m"}
    assert ai_review_api.user_error("HTTP 429: slow down", cloud, 120)[2] == "rate_limited"
    assert ai_review_api.user_error("HTTP 503: x", cloud, 120)[0] == "Anthropic had a problem (503)"


def test_the_updater_waits_for_a_review_only_when_unattended(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_review_api, "job_running", lambda: True)
    h = Harness(tmp_path)
    assert "second-opinion" in h.manager.busy_reasons("auto")
    assert "second-opinion" not in h.manager.busy_reasons("manual")
    assert "second-opinion" not in h.manager.busy_reasons("forced")


def test_the_list_carries_local_card_images_and_makes_no_request(game, provider, monkeypatch):
    db_path, game_id = game
    _status, payload = _post(db_path, "/api/ai-review/start", {"kind": "game", "game_id": game_id})
    _wait(payload["job"])

    def refuse(*args, **kwargs):
        raise AssertionError("no connection may be opened")

    monkeypatch.setattr(socket, "create_connection", refuse)
    status, listed = ai_review_api.handle_get(
        "/api/ai-review", {"kind": ["game"], "game_id": [game_id]}, db_path
    )
    assert status == 200
    # The moment's card and the hand's cards, each with its local urls (or none).
    assert "Gran-Gran" in listed["images"]
    assert "Riverpyre Verge" in listed["images"]
    assert set(listed["images"]["Gran-Gran"]) == {"image_url", "art_url"}


# --- the sideboard kind ----------------------------------------------------------

SB_REPLY = {
    "summary": "Their deck gains life with cheap creatures.",
    "in": [{"card": "Duress", "count": 2, "why": "Takes Helix."}],
    "out": [
        {"card": "Cut Down", "count": 2, "why": "Few targets."},
        {"card": "Wrath of Test", "count": 1, "why": "not in the deck"},
    ],
    "on_play_vs_draw": None,
    "watch_for": [{"card": "Lightning Helix", "why": "Keep life above 3."}],
    "confidence": "low",
}


@pytest.fixture
def matchup(tmp_path, monkeypatch):
    from tests.test_ai_prompts import _sideboard_db

    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    for name in ("CHATGPT_API_KEY", "OPENAI_API_KEY", "DECK_LLM_PROVIDER"):
        monkeypatch.delenv(name, raising=False)
    _settings()
    yield _sideboard_db(tmp_path, monkeypatch)
    ai_review_api._reset_for_tests()


SB_BODY = {"kind": "sideboard", "deck": "Golgari Midrange", "group": "Lifegain"}
SB_LIST = "/api/ai-review?kind=sideboard&deck=Golgari%20Midrange&group=Lifegain"


@pytest.mark.parametrize("ai", [{"enabled": False}, {"sideboard_plan": False}])
def test_sideboard_routes_answer_403_while_off(matchup, provider, ai):
    _settings(ai=ai)
    for path in ("/api/ai-review/estimate", "/api/ai-review/preview", "/api/ai-review/start"):
        status, payload = _post(matchup, path, SB_BODY)
        assert status == 403 and payload["error_code"] == "disabled", path
    status, _payload = _get(matchup, SB_LIST)
    assert status == 403
    assert provider.requests == []


def test_a_sideboard_estimate_carries_its_evidence(matchup, monkeypatch):
    def refuse(*args, **kwargs):
        raise AssertionError("no connection may be opened")

    monkeypatch.setattr(socket, "create_connection", refuse)
    estimate = ai_review_api.estimate_payload(matchup, SB_BODY)
    assert estimate["kind"] == "sideboard" and estimate["fits"] is True
    assert estimate["max_tokens"] == estimate["budget_tokens"] == 16000
    assert estimate["evidence"] == {
        "bo3_matches": 2,
        "post_games": 2,
        "games": 5,
        "cards_seen": 3,
        "cards_sent": 3,
    }
    assert estimate["plan_group"] == "Lifegain"
    status, preview = ai_review_api.handle_post(
        "/api/ai-review/preview",
        {"kind": "sideboard", "deck": "Golgari Midrange", "opponent_deck": "Azorius Lifegain"},
        matchup,
    )
    assert status == 200 and preview["text"].startswith(ai_prompts.SYSTEM_SIDEBOARD)


def test_a_sideboard_request_needs_a_deck_and_an_opponent(matchup, provider):
    for body in (
        {"kind": "sideboard", "group": "Lifegain"},
        {"kind": "sideboard", "deck": "Golgari Midrange"},
        {"kind": "sideboard", "deck": "Golgari Midrange", "opponent_deck": []},
        {"kind": "sideboard", "deck": "x" * 201, "group": "Lifegain"},
    ):
        status, payload = _post(matchup, "/api/ai-review/start", body)
        assert status == 400, body
    status, payload = _post(
        matchup, "/api/ai-review/start", {**SB_BODY, "deck": "A Deck Never Played"}
    )
    assert status == 422 and payload["error"] == "No decklist recorded for A Deck Never Played yet."
    status, payload = _post(matchup, "/api/ai-review/start", {**SB_BODY, "group": "Nobody"})
    assert status == 400 and payload["error"].startswith("No constructed games")
    assert provider.requests == []


def test_a_suggested_plan_is_stored_and_listed_by_deck_and_group(matchup, provider):
    provider.reply = json.dumps(SB_REPLY)
    status, payload = _post(matchup, "/api/ai-review/start", SB_BODY)
    assert status == 202 and payload["kind"] == "sideboard"
    assert payload["deck"] == "Golgari Midrange" and payload["opponent"] == "Lifegain"
    done = _wait(payload["job"])
    assert done["state"] == "done", done
    review = done["review"]
    assert review["kind"] == "sideboard" and review["status"] == "structured"
    assert review["own_deck"] == "Golgari Midrange" and review["opponent"] == "Lifegain"
    assert review["own_deck_id"] == "arena-1"
    assert review["reply"]["in"] == [{"card": "Duress", "count": 2, "why": "Takes Helix."}]
    assert [line["card"] for line in review["reply"]["out"]] == ["Cut Down"]
    assert review["reply"]["dropped"] == ["1 Wrath of Test, which is not in your main deck"]
    scope = review["scope"]
    assert scope["decklist_digest"] and sorted(scope["match_ids"]) == ["m1", "m2"]
    # What the reply check read is not stored.
    assert "decklist" not in scope and "opponent_cards" not in scope
    assert _usage_rows(matchup) == [("sideboard", "openai", "gpt-test-mini", 1, 2900, 700)]
    [sent] = provider.requests
    assert sent["body"]["max_completion_tokens"] == 16000
    assert PLAYER_NAME not in json.dumps(sent["body"])
    assert OPPONENT_NAME not in json.dumps(sent["body"])
    # Listed by deck and group (the group without regard to case), and nowhere else.
    status, listed = _get(matchup, SB_LIST)
    assert status == 200 and listed["ready"] is True
    assert [row["id"] for row in listed["reviews"]] == [review["id"]]
    assert listed["reviews"][0]["stale"] is False
    assert {"Duress", "Cut Down", "Lightning Helix"} <= set(listed["images"])
    _status, other = _get(matchup, "/api/ai-review?kind=sideboard&deck=Other&group=Lifegain")
    assert other["reviews"] == []
    _status, folded = _get(matchup, SB_LIST.replace("Lifegain", "lifegain"))
    assert len(folded["reviews"]) == 1
    # The player's own plan is untouched: a suggestion is never saved as a plan.
    with sqlite3.connect(matchup) as conn:
        assert conn.execute("SELECT COUNT(*) FROM sideboard_plans").fetchone()[0] == 0


def test_a_new_decklist_marks_the_suggestion_stale(matchup, provider):
    provider.reply = json.dumps(SB_REPLY)
    _status, payload = _post(matchup, "/api/ai-review/start", SB_BODY)
    assert _wait(payload["job"])["state"] == "done"
    # A newer game 1 with another list: the deck's newest list changed.
    with sqlite3.connect(matchup) as conn:
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, game_number, started_at, outcome) "
            "VALUES ('m9-1', 's', 'm1', 1, '2026-07-01T01:00:00', 'win')"
        )
        conn.execute(
            "INSERT INTO participants (id, game_id, seat_id, role, display_name, deck_name) "
            "VALUES ('p-m9-1', 'm9-1', 1, 'player', 'x', 'Golgari Midrange')"
        )
        for zone, name, quantity in (("deck", "Llanowar Elves", 4), ("sideboard", "Duress", 1)):
            conn.execute(
                "INSERT INTO game_deck_cards (game_id, participant_id, arena_id, display_name, deck_zone, "
                "quantity) VALUES ('m9-1', 'p-m9-1', 1, ?, ?, ?)",
                (name, zone, quantity),
            )
    _status, listed = _get(matchup, SB_LIST)
    assert listed["reviews"][0]["stale"] is True
    assert listed["decklist_digest"] != listed["reviews"][0]["scope"]["decklist_digest"]


def test_a_deck_without_a_sideboard_answers_422(matchup, provider):
    with sqlite3.connect(matchup) as conn:
        conn.execute("DELETE FROM game_deck_cards WHERE deck_zone = 'sideboard'")
    status, payload = _post(matchup, "/api/ai-review/start", SB_BODY)
    assert status == 422 and payload["error_code"] == "no_decklist"
    assert provider.requests == []


def test_the_status_names_a_running_sideboard_job(matchup, provider):
    provider.hold.clear()
    provider.reply = json.dumps(SB_REPLY)
    _status, payload = _post(matchup, "/api/ai-review/start", SB_BODY)
    assert provider.started.wait(5)
    _status, state = _get(matchup, "/api/ai-review/status")
    assert state["job"] == {
        "id": payload["job"],
        "kind": "sideboard",
        "game_id": None,
        "deck": "Golgari Midrange",
        "opponent": "Lifegain",
    }
    provider.hold.set()
    assert _wait(payload["job"])["state"] == "done"


# --- the losses review --------------------------------------------------------------

LOSSES_REPLY = {
    "summary": "Most of these losses were races you fell behind in by turn 5.",
    "patterns": [
        {
            "title": "Behind on board early",
            "games": ["A", "C", "Z"],
            "explanation": "Their two-drops hit for 6 by turn 5.",
            "kind": "play",
            "advice": "Keep removal for the first attacker.",
        }
    ],
    "luck_note": "Lands were close to the deck's rate.",
    "next_steps": ["Watch game A in the replay."],
    "confidence": "medium",
}
LOSSES_BODY = {"kind": "losses", "deck": "Golgari Midrange", "n": 5}
LOSSES_LIST = "/api/ai-review?kind=losses&deck=Golgari%20Midrange"


@pytest.fixture
def losses(tmp_path, monkeypatch):
    from tests.test_ai_prompts import _losses_db

    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    for name in ("CHATGPT_API_KEY", "OPENAI_API_KEY", "DECK_LLM_PROVIDER"):
        monkeypatch.delenv(name, raising=False)
    _settings()
    yield _losses_db(tmp_path, monkeypatch)
    ai_review_api._reset_for_tests()


@pytest.mark.parametrize("ai", [{"enabled": False}, {"losses_review": False}])
def test_losses_routes_answer_403_while_off(losses, provider, ai):
    _settings(ai=ai)
    for path in ("/api/ai-review/estimate", "/api/ai-review/preview", "/api/ai-review/start"):
        status, payload = _post(losses, path, LOSSES_BODY)
        assert status == 403 and payload["error_code"] == "disabled", path
    status, _payload = _get(losses, LOSSES_LIST)
    assert status == 403
    assert provider.requests == []


def test_a_losses_request_is_checked(losses, provider):
    for body in (
        {"kind": "losses"},
        {"kind": "losses", "deck": "Golgari Midrange", "n": 7},
        {"kind": "losses", "deck": "Golgari Midrange", "n": True},
        {"kind": "losses", "deck": "Golgari Midrange", "opponent_deck": []},
        {"kind": "losses", "deck": "Golgari Midrange", "group": "Elves"},
    ):
        status, payload = _post(losses, "/api/ai-review/start", body)
        assert status == 400, (body, payload)
    status, payload = _post(losses, "/api/ai-review/start", {**LOSSES_BODY, "deck": "Mono-Blue"})
    assert status == 422 and payload["error_code"] == "too_few_losses"
    assert "needs 3 losses" in payload["error"]
    assert provider.requests == []


def test_a_losses_estimate_says_what_it_reads(losses, monkeypatch):
    def refuse(*args, **kwargs):
        raise AssertionError("no connection may be opened")

    monkeypatch.setattr(socket, "create_connection", refuse)
    estimate = ai_review_api.estimate_payload(losses, LOSSES_BODY)
    assert estimate["kind"] == "losses" and estimate["fits"] is True
    assert estimate["max_tokens"] == estimate["budget_tokens"] == 16000
    assert estimate["losses"] == {
        "n": 5,
        "losses_sent": 5,
        "losses_total": 12,
        "games": 16,
        "wins": 4,
    }
    assert estimate["opponent"] is None
    # Ten losses when the page sends no number.
    ten = ai_review_api.estimate_payload(losses, {"kind": "losses", "deck": "Golgari Midrange"})
    assert ten["losses"]["losses_sent"] == 10
    status, preview = ai_review_api.handle_post(
        "/api/ai-review/preview", {**LOSSES_BODY, "opponent_deck": "Mono-Red Aggro"}, losses
    )
    assert status == 200 and preview["text"].startswith(ai_prompts.SYSTEM_LOSSES)
    assert "OPPONENT DECK: Mono-Red Aggro" in preview["text"]


def test_a_losses_review_is_stored_and_listed_by_deck_and_opponent(losses, provider):
    provider.reply = json.dumps(LOSSES_REPLY)
    status, payload = _post(losses, "/api/ai-review/start", LOSSES_BODY)
    assert status == 202 and payload["kind"] == "losses"
    assert payload["deck"] == "Golgari Midrange" and payload["opponent"] is None
    done = _wait(payload["job"])
    assert done["state"] == "done", done
    review = done["review"]
    assert review["kind"] == "losses" and review["status"] == "structured"
    assert review["own_deck"] == "Golgari Midrange" and review["opponent"] is None
    assert review["reply"]["patterns"][0]["games"] == ["A", "C"]
    assert review["reply"]["dropped"] == [
        "game Z in Behind on board early, which is not one of these losses"
    ]
    scope = review["scope"]
    assert len(scope["game_ids"]) == 5 and scope["losses_total"] == 12
    assert _usage_rows(losses) == [("losses", "openai", "gpt-test-mini", 1, 2900, 700)]
    [sent] = provider.requests
    assert sent["body"]["max_completion_tokens"] == 16000
    assert PLAYER_NAME not in json.dumps(sent["body"])
    assert OPPONENT_NAME not in json.dumps(sent["body"])
    # Listed for every opponent, with the losses it read; not for one opponent deck.
    status, listed = _get(losses, LOSSES_LIST)
    assert status == 200 and listed["ready"] is True
    assert [row["id"] for row in listed["reviews"]] == [review["id"]]
    assert listed["loss_count"] == 12
    assert listed["record"] == {"games": 16, "wins": 4, "losses": 12}
    assert set(listed["loss_games"]) == set(scope["game_ids"])
    first = listed["loss_games"][scope["game_ids"][0]]
    assert first["total_turns"] == 9 and first["outcome_reason"] == "You reached 0 life"
    _status, other = _get(losses, LOSSES_LIST + "&opponent_deck=Mono-Red%20Aggro")
    assert other["reviews"] == [] and other["loss_count"] == 4
    _status, grouped = _get(losses, LOSSES_LIST + "&group=Lifegain")
    assert grouped["reviews"] == [] and grouped["loss_count"] == 8


def test_the_matchup_variant_sends_the_opponent_and_is_saved_under_it(losses, provider):
    provider.reply = json.dumps(LOSSES_REPLY)
    body = {**LOSSES_BODY, "group": "lifegain"}
    _status, payload = _post(losses, "/api/ai-review/start", body)
    assert payload["opponent"] == "lifegain"
    review = _wait(payload["job"])["review"]
    assert review["opponent"] == "lifegain"
    [sent] = provider.requests
    assert "OPPONENT DECK: lifegain" in sent["body"]["messages"][1]["content"]
    # The group is matched without regard to case; every opponent lists nothing.
    _status, listed = _get(losses, LOSSES_LIST + "&group=Lifegain")
    assert [row["id"] for row in listed["reviews"]] == [review["id"]]
    _status, every = _get(losses, LOSSES_LIST)
    assert every["reviews"] == []


# Issue 70. Exercise the real prompt, provider adapter, usage log and review store.
@pytest.mark.parametrize(
    "fixture,model,payload,answer",
    [
        ("game", "claude-opus-5-5", None, REPLY),
        ("matchup", "claude-sonnet-5-5", SB_BODY, SB_REPLY),
        ("losses", "claude-haiku-5-5", LOSSES_BODY, LOSSES_REPLY),
    ],
)
@pytest.mark.parametrize("outcome", ["thinking", "partial", "complete"])
def test_claude_coach_reply(request, monkeypatch, fixture, model, payload, answer, outcome):
    from mtga_tracker import ai_prices

    if fixture == "game":
        db, game_id = request.getfixturevalue(fixture)
        payload = {"kind": "game", "game_id": game_id}
    else:
        db = request.getfixturevalue(fixture)
    _settings(
        {"DECK_LLM_PROVIDER": "claude", "DECK_LLM_CLAUDE_MODEL": model, "CLAUDE_API_KEY": FAKE_KEY}
    )
    calls = []
    complete = outcome == "complete"

    def respond(url, body, headers, timeout, cancel):
        calls.append(body)
        blocks = [{"type": "thinking", "thinking": "private"}]
        if complete:
            blocks.append({"type": "text", "text": json.dumps(answer)})
        elif outcome == "partial":
            blocks.append({"type": "text", "text": '{"answer": "unfinished'})
        return {
            "content": blocks,
            "stop_reason": "end_turn" if complete else "max_tokens",
            "usage": {
                "input_tokens": 5392,
                "output_tokens": 4592 if complete else body["max_tokens"],
            },
        }

    monkeypatch.setattr(deck_llm, "_post", respond)
    price = ai_prices.ModelPrice(1, 5, None, None, None, None, None, "models.dev", "")
    monkeypatch.setattr(ai_prices, "price_for", lambda *args: price)
    estimate = ai_review_api.estimate_payload(db, payload)
    job = _wait(ai_review_api.start_job(db, payload))
    (call,) = calls
    with sqlite3.connect(db) as conn:
        rows = conn.execute("SELECT status, reply_json FROM ai_reviews").fetchall()
        usage = conn.execute("SELECT output_tokens, ok, cost_usd FROM ai_usage").fetchall()
    if complete:
        assert job["state"] == "done"
        assert len(rows) == 1 and rows[0][0] == "structured" and "private" not in rows[0][1]
    else:
        assert job["state"] == "error" and job["error_code"] == "output_limit"
        assert "max_tokens" in job["error"] and "charge" in job["error_hint"]
        assert rows == []
    assert call["max_tokens"] == estimate["max_tokens"] == 16000
    assert call["output_config"] == {"effort": "low"}
    tokens = 4592 if complete else 16000
    assert usage == [(tokens, int(complete), pytest.approx((5392 + tokens * 5) / 1e6))]
    assert estimate["cost"]["at_most_usd"] == pytest.approx(
        (estimate["input_tokens"] + 16000 * 5) / 1e6
    )
    assert estimate["cost"]["about_usd"] > (estimate["input_tokens"] + 4000 * 5) / 1e6


@pytest.mark.parametrize("provider_key", [p.key for p in deck_llm.PROVIDERS])
@pytest.mark.parametrize(
    "fixture,response",
    [
        ("game", "limit"),
        ("game", "partial"),
        ("game", "refused"),
        ("game", "complete"),
        ("matchup", "complete"),
        ("losses", "complete"),
    ],
)
def test_coach_provider_contract(request, monkeypatch, provider_key, fixture, response):
    """Each adapter must preserve usage, avoid saving prefixes and respect its retry policy."""
    import io

    if fixture == "game":
        db, game_id = request.getfixturevalue(fixture)
        payload, answer = {"kind": "game", "game_id": game_id}, REPLY
    else:
        db = request.getfixturevalue(fixture)
        payload, answer = (
            (SB_BODY, SB_REPLY) if fixture == "matchup" else (LOSSES_BODY, LOSSES_REPLY)
        )
    info = deck_llm.get_provider_info(provider_key)
    model = info.default_model or "local-test"
    _settings(
        {
            "DECK_LLM_PROVIDER": provider_key,
            info.model_setting: model,
            info.api_key_setting: FAKE_KEY,
        }
    )
    estimate = ai_review_api.estimate_payload(db, payload)
    caps = []
    text = {"complete": json.dumps(answer), "partial": '{"verdict":"cut off'}.get(response, "")
    index = {"complete": 0, "refused": 1}.get(response, 2)

    def fake_open(req, timeout, cancel):
        body = json.loads(req.data)
        if provider_key == "gemini":
            assert f"/models/{model}:" in req.full_url
        else:
            assert body["model"] == model
        if provider_key == "claude":
            caps.append(body["max_tokens"])
            reply = {
                "content": [
                    {"type": "thinking", "thinking": "private"},
                    {"type": "text", "text": text},
                ],
                "stop_reason": ("end_turn", "refusal", "max_tokens")[index],
                "usage": {"input_tokens": 150, "output_tokens": 400},
            }
        elif provider_key == "gemini":
            caps.append(body["generationConfig"]["maxOutputTokens"])
            reply = {
                "candidates": [
                    {
                        "content": {
                            "parts": [{"thought": True, "text": "private"}, {"text": text}]
                        },
                        "finishReason": ("STOP", "SAFETY", "MAX_TOKENS")[index],
                    }
                ],
                "usageMetadata": {
                    "promptTokenCount": 150,
                    "thoughtsTokenCount": 100,
                    "candidatesTokenCount": 300,
                },
            }
        else:
            assert body["stream"]
            caps.append(body["max_tokens" if info.local else "max_completion_tokens"])
            usage = {
                "prompt_tokens": 150,
                "completion_tokens": 400,
                "total_tokens": 550,
                "completion_tokens_details": {"reasoning_tokens": 100},
            }
            if provider_key == "grok":
                usage["completion_tokens"] = 300
            choice = {
                "delta": {"content": text, "reasoning_content": "private"},
                "finish_reason": ("stop", "content_filter", "length")[index],
            }
            if provider_key == "openai" and response == "refused":
                # A streamed refusal can end with an ordinary stop.
                choice["delta"]["refusal"] = "Declined"
                choice["finish_reason"] = "stop"
            chunks = [{"choices": [choice]}, {"choices": [], "usage": usage}]
            stream = "".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks)
            return io.BytesIO((stream + "data: [DONE]\n\n").encode())
        return io.BytesIO(json.dumps(reply).encode())

    monkeypatch.setattr(deck_llm, "_open", fake_open)
    job = _wait(ai_review_api.start_job(db, payload))
    assert caps[0] == estimate["max_tokens"]
    if info.local:
        expected = [800 if fixture == "matchup" else 1000]
        room = estimate["context_tokens"] - estimate["input_tokens"]
        if response == "limit" and room > expected[0]:
            expected.append(min(room, 4000))
    else:
        assert estimate["budget_tokens"] == 16000
        expected = [16000]
    assert caps == expected
    ok = response == "complete"
    if ok:
        assert job["state"] == "done" and job["review"]["status"] == "structured"
    else:
        assert job["state"] == "error"
        assert job["error_code"] == ("refused" if response == "refused" else "output_limit")
        assert ("charge" in job["error_hint"]) == (not info.local)
    with sqlite3.connect(db) as conn:
        assert conn.execute("SELECT count(*) FROM ai_reviews").fetchone() == (int(ok),)
        assert conn.execute("SELECT ok, input_tokens, output_tokens FROM ai_usage").fetchall() == [
            (int(ok), 150 * len(expected), 400 * len(expected))
        ]


@pytest.mark.parametrize(
    "text",
    [
        "<think>unfinished",
        "<think>done</think>",
        '{"verdict":"unfinished',
        '```json\n{"moments":[{"turn":1}',
    ],
)
def test_local_model_unfinished_even_with_normal_stop(game, monkeypatch, text):
    db, game_id = game
    _settings({"DECK_LLM_PROVIDER": "ollama", "DECK_LLM_OLLAMA_MODEL": "test"})
    reply = {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}
    monkeypatch.setattr(deck_llm, "_post_stream", lambda *args: reply)
    job = _wait(ai_review_api.start_job(db, {"kind": "game", "game_id": game_id}))
    assert job["state"] == "error" and job["error_code"] == "incomplete"
    assert "charge" not in job["error_hint"]
    with sqlite3.connect(db) as conn:
        assert conn.execute("SELECT ok FROM ai_usage").fetchall() == [(0,)]
        assert conn.execute("SELECT count(*) FROM ai_reviews").fetchone() == (0,)


@pytest.mark.parametrize("fixture", ["game", "matchup", "losses"])
def test_shared_monthly_limit_before_send(request, monkeypatch, fixture):
    from mtga_tracker import ai_usage

    if fixture == "game":
        db, game_id = request.getfixturevalue(fixture)
        payload = {"kind": "game", "game_id": game_id}
    else:
        db = request.getfixturevalue(fixture)
        payload = SB_BODY if fixture == "matchup" else LOSSES_BODY
    _settings()
    monkeypatch.setattr(ai_usage, "current_month", lambda: "2026-12")
    with sqlite3.connect(db) as conn:
        conn.executemany(
            "INSERT INTO ai_usage (kind,provider,model,local,reported,cost_usd,ok,created_at) "
            "VALUES ('deck_name','claude','test',0,1,?,1,'2026-12-01T00:00:00')",
            [(9.999,), (0.001,)],
        )
    assert ai_review_api.estimate_payload(db, payload)["spending_pause"] is None
    _settings(ai={"monthly_limit_cents": 1000})
    assert "$10.00" in ai_review_api.estimate_payload(db, payload)["spending_pause"]
    status, body = _post(db, "/api/ai-review/start", payload)
    assert status == 409 and body["error_code"] == "spending_paused"
    assert len(_usage_rows(db)) == 2
    _settings(
        deck_ai={"DECK_LLM_PROVIDER": "ollama", "DECK_LLM_OLLAMA_MODEL": "local"},
        ai={"monthly_limit_cents": 1000},
    )
    assert ai_review_api.estimate_payload(db, payload)["spending_pause"] is None
    _settings(ai={"monthly_limit_cents": 1000})
    monkeypatch.setattr(ai_usage, "current_month", lambda: "2027-01")
    assert ai_review_api.estimate_payload(db, payload)["spending_pause"] is None
    _settings(ai={"monthly_limit_cents": 0})
    assert _post(db, "/api/ai-review/start", payload)[0] == 409


def test_recheck_after_waiting_for_automatic_deck_ai(game, monkeypatch):
    db, game_id = game
    monkeypatch.setattr(deck_llm, "_open", lambda *_: pytest.fail("must not send"))
    with deck_llm.request_slot("openai"):
        job_id = ai_review_api.start_job(db, {"kind": "game", "game_id": game_id})
        _settings(ai={"monthly_limit_cents": 0})
    assert _wait(job_id)["error_code"] == "spending_paused"
    assert _usage_rows(db) == []


def test_local_worker_cannot_switch_to_a_paid_key_after_the_budget_check(game, monkeypatch):
    monkeypatch.setattr(deck_llm, "_open", lambda *_: pytest.fail("must not send"))
    with deck_llm.request_slot("ollama") as local:
        assert local
        result = deck_llm.complete("example", purpose="game")
    assert result.requests == 0 and result.error == "provider changed"


def test_stale_preview_refuses_changed_question_or_provider(game):
    db, g = game
    _settings()
    request = dict(kind="game", game_id=g, question="Why?", include_notes=False)
    request["estimate_id"] = ai_review_api.estimate_payload(db, request)["estimate_id"]
    with pytest.raises(ai_review_api.Changed):
        ai_review_api._prompt(db, dict(request, question="What changed?"))
    _settings(deck_ai={"DECK_LLM_OPENAI_MODEL": "another-model"})
    with pytest.raises(ai_review_api.Changed):
        ai_review_api._prompt(db, request)


def test_match_review_one_request_from_any_game(matchup, provider):
    from mtga_tracker import review

    body = {"kind": "match", "game_id": "m1-2", "question": f"What did {OPPONENT_NAME} show?"}
    estimate = ai_review_api.estimate_payload(matchup, body)
    assert estimate["fits"] and estimate["budget_tokens"] is None
    assert estimate["cut_level"] == 0 and estimate["max_tokens"] == 16000
    assert estimate["match"]["games"] == 5
    assert estimate["match"]["bo3_matches"] == 2
    assert estimate["match"]["game_ids"] == ["m1-1", "m1-2"]
    assert estimate["match"]["plan_group"] == "Lifegain"
    body["estimate_id"] = estimate["estimate_id"]
    status, preview = _post(matchup, "/api/ai-review/preview", body)
    assert status == 200
    assert "Into G2 from G1" in preview["text"] and "NEXT TIME ONLY" in preview["text"]
    assert PLAYER_NAME not in preview["text"] and OPPONENT_NAME not in preview["text"]
    assert not provider.requests
    swaps = {**SB_REPLY, "out": SB_REPLY["out"][:1]}
    provider.reply = json.dumps(
        {
            "verdict": "Two wins.",
            "boarding": [{**swaps, "game": 2, "assessment": "Good cuts."}],
            "moments": [{"game": 3, "turn": 1}],
            "plan": {"summary": "Next time", "on_play": swaps, "on_draw": SB_REPLY},
        }
    )
    status, started = _post(matchup, "/api/ai-review/start", body)
    assert status == 202
    done = _wait(started["job"])
    assert done["state"] == "done", done
    assert len(provider.requests) == 1
    for n in (1, 2):
        _, saved = _get(matchup, f"/api/ai-review?kind=match&game_id=m1-{n}")
        (answer,) = saved["reviews"]
        assert answer["id"] == done["review"]["id"]
        assert not {"original", "checks", "decklist"} & answer["scope"].keys()
        reply = answer["reply"]
        assert reply["boarding"][0]["out"][0]["why"] == "Few targets."
        assert reply["moments"] == [] and reply["dropped"]
        assert not reply["plan"]["on_play"]["dropped"]
        assert reply["plan"]["on_draw"]["dropped"]
        assert not ai_reviews.list_reviews(matchup, kind="game", game_id=f"m1-{n}")
    assert any(
        r.get("match", {}).get("review")
        for r in review.review_payload(matchup, result="win")["loss_games"]
    )
    with sqlite3.connect(matchup) as conn:
        assert conn.execute("SELECT kind FROM ai_usage").fetchall() == [("match",)]
        assert not conn.execute("SELECT 1 FROM sideboard_plans").fetchall()


def test_match_log_choice_and_local_limit(matchup, provider, monkeypatch):
    from mtga_tracker import ai_evidence

    events = {1: [("tap " + "extra " * 11000, False, 321), ("retained", True, 322)]}
    monkeypatch.setattr(ai_evidence, "read_evidence", lambda *args, **kwargs: (events, []))
    body = {"kind": "match", "game_id": "m1-1"}
    full = ai_review_api.estimate_payload(matchup, body)
    assert full["fits"] and full["cut_level"] == 0 and full["input_tokens"] > 16000
    short = full["alternative"]
    assert short["fits"] and short["cut_level"] == 1 and short["budget_tokens"] == 16000
    compact = dict(body, short_log=True, estimate_id=short["estimate_id"])
    priced = ai_review_api.estimate_payload(matchup, compact)
    assert short == {k: priced[k] for k in short}
    status, preview = _post(matchup, "/api/ai-review/preview", body)
    assert status == 200 and "extra" in preview["text"]
    status, preview = _post(matchup, "/api/ai-review/preview", compact)
    assert status == 200 and "extra" not in preview["text"] and "retained" in preview["text"]
    assert _post(matchup, "/api/ai-review/start", dict(body, short_log="no"))[0] == 400
    wrong = dict(compact, estimate_id=full["estimate_id"])
    assert _post(matchup, "/api/ai-review/start", wrong)[0] == 409
    assert not provider.requests
    provider.reply = json.dumps({"verdict": "Good.", "takeaways": ["Keep testing."]})
    status, started = _post(matchup, "/api/ai-review/start", compact)
    assert status == 202
    assert _wait(started["job"])["state"] == "done"
    (sent,) = provider.requests
    content = sent["body"]["messages"][-1]["content"]
    assert content in preview["text"] and "retained" in content and "extra" not in content

    _settings(
        deck_ai={"DECK_LLM_PROVIDER": "ollama", "DECK_LLM_OLLAMA_MODEL": "small:8b"},
        ai={"local_context_tokens": 8192},
    )
    local = ai_review_api.estimate_payload(matchup, body)
    assert not local["fits"] and local["alternative"]["fits"]
    assert _post(matchup, "/api/ai-review/start", body)[0] == 422


def test_match_review_permissions_history_and_changed_inputs(matchup, provider):
    body = {"kind": "match", "game_id": "m1-1", "history": False}
    estimate = ai_review_api.estimate_payload(matchup, body)
    assert not estimate["match"]["history"]
    status, result = _post(
        matchup,
        "/api/ai-review/start",
        dict(body, history=True, estimate_id=estimate["estimate_id"]),
    )
    assert status == 409
    _settings(ai={"sideboard_plan": False})
    assert not ai_review_api.estimate_payload(matchup, body)["match"]["plan_group"]
    _settings(ai={"match_review": False})
    assert _get(matchup, "/api/ai-review?kind=match&game_id=m1-2")[0] == 403
    assert _post(matchup, "/api/ai-review/start", body)[0] == 403
    _settings()
    with sqlite3.connect(matchup) as conn:
        conn.execute("UPDATE games SET outcome='loss' WHERE id='m1-2'")
    for gid in ("b1-1", "m1-1"):
        assert _post(matchup, "/api/ai-review/start", dict(body, game_id=gid))[0] == 400
    assert not provider.requests


def test_bo3_review_loss_in_won_match_keeps_both_swap_baselines(tmp_path, monkeypatch):
    from mtga_tracker import dashboard, review
    from tests.test_ai_prompts import _sideboard_db
    from tests.test_matchup_sideboard import BO3, MAIN, _game

    boarded = dict(MAIN, Duress=2)
    del boarded["Cut Down"]
    games = [_game(1, "win"), _game(2, "loss", 0, boarded), _game(3, "win")]
    db = _sideboard_db(tmp_path, monkeypatch, [("m1", BO3, 3, "2026-06-01", games)])
    (row,) = review.review_payload(db)["loss_games"]
    assert row["game_number"] == 2
    assert [g["outcome"] for g in row["match"]["games"]] == ["win", "loss", "win"]
    assert PLAYER_NAME not in json.dumps(row["match"])
    detail = dashboard.game_detail(db, row["game_id"])
    assert detail["game"]["match_result"] == "win"
    _, second, third = detail["match_games"]
    assert second["changes"]["in"] == third["changes"]["out"] == [{"name": "Duress", "quantity": 2}]
    assert third["from_first"] == {"in": [], "out": []}


def test_match_plan_recheck_and_private_notes(matchup):
    from mtga_tracker import sideboard_plans as plans

    request = {"kind": "match", "game_id": "m1-1"}
    estimate = ai_review_api.estimate_payload(matchup, request)
    scope = ai_review_api._prompt(matchup, request)[3].scope
    plan = {
        "deck": SB_BODY["deck"],
        "opponent": scope["plan_group"],
        "kind": "group",
        "side": "any",
        "check_suggestion": True,
        "expected_updated_at": None,
        "decklist_digest": scope["decklist_digest"],
        "cards_in": [{"name": "Duress", "quantity": 2}],
        "cards_out": [{"name": "Cut Down", "quantity": 2}],
        "note": "Private thoughts",
    }
    saved = plans.save_plan(matchup, plan)
    with pytest.raises(ai_review_api.Changed):
        ai_review_api._prompt(matchup, dict(request, estimate_id=estimate["estimate_id"]))
    assert ai_review_api.estimate_payload(matchup, request)["match"]["had_plan"]
    _, preview = _post(matchup, "/api/ai-review/preview", request)
    assert "Saved plan: in" in preview["text"] and plan["note"] not in preview["text"]
    with pytest.raises(plans.PlanRefused, match="plan changed"):
        plans.save_plan(matchup, plan)
    plan["expected_updated_at"] = saved["updated_at"]
    with pytest.raises(plans.PlanRefused, match="list changed"):
        plans.save_plan(matchup, dict(plan, decklist_digest="old"))
    replacement = plans.save_plan(matchup, dict(plan, note="Edited"))
    assert replacement["note"] == "Edited"
    assert replacement["created_at"] == saved["created_at"]


def test_match_history_counts_all_siblings_even_with_different_labels(matchup, monkeypatch):
    from mtga_tracker import dashboard

    # Test a label present on only one game in a finished match, a second
    # fully labelled match and one Bo1. All five games contribute exactly once.
    with sqlite3.connect(matchup) as conn:
        conn.execute("UPDATE participants SET deck_match=NULL WHERE id='o-m1-2'")
        conn.execute(
            """INSERT INTO game_card_summary
          (game_id,participant_id,display_name,type_category,played_count)
          VALUES ('m1-2','o-m1-2','Unique Test','Instant',1)"""
        )
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 2)
    body = dict(kind="match", game_id="m1-2")
    prompt = ai_review_api._prompt(matchup, body)[3]
    assert prompt.scope["games"] == 5
    assert prompt.scope["bo3_matches"] == 2
    assert prompt.scope["post_games"] == 2
    assert "Unique Test 1/1" in prompt.user and "Lightning Helix 5/2" in prompt.user
    assert (
        "Unique Test 1/1" not in ai_review_api._prompt(matchup, dict(body, history=False))[3].user
    )
