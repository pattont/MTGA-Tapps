"""Second Opinion's routes and job (ai_review_api.py).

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
    monkeypatch.setitem(ai_prompts._BUDGETS, "game", (10, 1500, 1000))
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
    assert estimate["budget_tokens"] == 4096 - 1400 and estimate["max_tokens"] == 1000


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
    assert sent["body"]["max_completion_tokens"] == 1500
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
