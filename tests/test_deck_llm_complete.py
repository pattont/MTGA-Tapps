"""deck_llm.complete(): system messages, usage, streaming, cancel, and the switches.

No real provider is called: hosted providers' requests are captured by a fake
``urlopen``, and streaming and cancel run against a local fake server playing
an OpenAI-style one (a local provider's address points at it).
"""

import io
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from mtga_tracker import deck_llm

FAKE_KEY = "test-key-not-real"


@pytest.fixture
def ai_settings_file(monkeypatch, tmp_path):
    """Point deck_llm at a temporary settings.json; returns write(deck_ai, ai)."""
    settings_file = tmp_path / "settings.json"
    monkeypatch.setattr(deck_llm, "settings_path", lambda: settings_file)
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    for name in (
        "DECK_LLM_ENABLED",
        "DECK_LLM_PROVIDER",
        "CHATGPT_API_KEY",
        "OPENAI_API_KEY",
        "CLAUDE_API_KEY",
        "GEMINI_API_KEY",
        "GROK_API_KEY",
        "XAI_API_KEY",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")

    def write(deck_ai, ai=None):
        document = {"deck_ai": deck_ai}
        if ai is not None:
            document["ai"] = ai
        settings_file.write_text(json.dumps(document), encoding="utf-8")
        deck_llm._settings_cache = None
        deck_llm._settings_mtime = None

    yield write
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None


class _Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _capture(monkeypatch, reply):
    calls = []

    def fake_urlopen(req, timeout=None):
        calls.append(
            {
                "url": req.full_url,
                "headers": dict(req.header_items()),
                "body": json.loads(req.data.decode()),
                "timeout": timeout,
            }
        )
        return _Response(json.dumps(reply).encode())

    monkeypatch.setattr(deck_llm.urllib.request, "urlopen", fake_urlopen)
    return calls


OPENAI_REPLY = {
    "choices": [{"message": {"content": "An answer"}, "finish_reason": "stop"}],
    "usage": {
        "prompt_tokens": 3512,
        "completion_tokens": 1684,
        "completion_tokens_details": {"reasoning_tokens": 900},
        "prompt_tokens_details": {"cached_tokens": 128},
    },
}
CLAUDE_REPLY = {
    "content": [{"type": "text", "text": "An answer"}],
    "stop_reason": "end_turn",
    "usage": {"input_tokens": 2100, "output_tokens": 400, "cache_read_input_tokens": 0},
}
GEMINI_REPLY = {
    "candidates": [{"content": {"parts": [{"text": "An answer"}]}, "finishReason": "STOP"}],
    "usageMetadata": {
        "promptTokenCount": 2000,
        "candidatesTokenCount": 300,
        "thoughtsTokenCount": 250,
    },
}


@pytest.mark.parametrize(
    "provider, settings, reply",
    [
        ("openai", {"CHATGPT_API_KEY": FAKE_KEY}, OPENAI_REPLY),
        ("grok", {"GROK_API_KEY": FAKE_KEY}, OPENAI_REPLY),
        ("claude", {"CLAUDE_API_KEY": FAKE_KEY}, CLAUDE_REPLY),
        ("gemini", {"GEMINI_API_KEY": FAKE_KEY}, GEMINI_REPLY),
    ],
)
def test_system_message_goes_in_each_providers_field(
    ai_settings_file, monkeypatch, provider, settings, reply
):
    ai_settings_file({"DECK_LLM_PROVIDER": provider, **settings})
    calls = _capture(monkeypatch, reply)
    result = deck_llm.complete("The game log", purpose="game", system="You are a coach.")
    assert result.text == "An answer" and result.error is None
    assert result.requests == 1 and result.provider == provider
    assert result.input_chars == len("The game log") + len("You are a coach.")
    body = calls[0]["body"]
    if provider in ("openai", "grok"):
        assert body["messages"][0] == {"role": "system", "content": "You are a coach."}
        assert body["messages"][1] == {"role": "user", "content": "The game log"}
    elif provider == "claude":
        assert body["system"] == "You are a coach."
        assert body["messages"] == [{"role": "user", "content": "The game log"}]
    else:
        assert body["systemInstruction"] == {"parts": [{"text": "You are a coach."}]}
        assert body["contents"] == [{"parts": [{"text": "The game log"}]}]


def test_no_system_message_sends_the_old_body(ai_settings_file, monkeypatch):
    ai_settings_file({"DECK_LLM_PROVIDER": "claude", "CLAUDE_API_KEY": FAKE_KEY})
    calls = _capture(monkeypatch, CLAUDE_REPLY)
    deck_llm.complete("cards", purpose="game")
    assert "system" not in calls[0]["body"]


@pytest.mark.parametrize(
    "provider, settings, reply, counts",
    [
        # OpenAI: completion_tokens already holds the reasoning.
        ("openai", {"CHATGPT_API_KEY": FAKE_KEY}, OPENAI_REPLY, (3512, 1684, 900, 128)),
        ("claude", {"CLAUDE_API_KEY": FAKE_KEY}, CLAUDE_REPLY, (2100, 400, None, 0)),
        # Gemini counts thinking apart; output is everything billed as output.
        ("gemini", {"GEMINI_API_KEY": FAKE_KEY}, GEMINI_REPLY, (2000, 550, 250, None)),
    ],
)
def test_usage_is_read_for_each_provider(
    ai_settings_file, monkeypatch, provider, settings, reply, counts
):
    ai_settings_file({"DECK_LLM_PROVIDER": provider, **settings})
    _capture(monkeypatch, reply)
    result = deck_llm.complete("cards", purpose="game")
    assert (
        result.input_tokens,
        result.output_tokens,
        result.reasoning_tokens,
        result.cached_tokens,
    ) == counts
    assert result.reported is True
    assert result.finish_reason in ("stop", "end_turn", "STOP")


def test_a_reply_without_usage_is_not_reported(ai_settings_file, monkeypatch):
    ai_settings_file({"DECK_LLM_PROVIDER": "openai", "CHATGPT_API_KEY": FAKE_KEY})
    _capture(monkeypatch, {"choices": [{"message": {"content": "x"}, "finish_reason": "stop"}]})
    result = deck_llm.complete("cards", purpose="game")
    assert result.reported is False and result.input_tokens is None and result.requests == 1


def test_token_starvation_retry_adds_both_requests_usage(ai_settings_file, monkeypatch):
    ai_settings_file({"DECK_LLM_PROVIDER": "openai", "CHATGPT_API_KEY": FAKE_KEY})
    replies = [
        {
            "choices": [{"message": {"content": ""}, "finish_reason": "length"}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 1024},
        },
        {
            "choices": [{"message": {"content": "Mono-Red Aggro"}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 1500},
        },
    ]
    bodies = []

    def fake_urlopen(req, timeout=None):
        bodies.append(json.loads(req.data.decode()))
        return _Response(json.dumps(replies[len(bodies) - 1]).encode())

    monkeypatch.setattr(deck_llm.urllib.request, "urlopen", fake_urlopen)
    ai_settings_file(
        {"DECK_LLM_ENABLED": True, "DECK_LLM_PROVIDER": "openai", "CHATGPT_API_KEY": FAKE_KEY}
    )
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text == "Mono-Red Aggro"
    assert result.requests == 2
    assert (result.input_tokens, result.output_tokens) == (200, 2524)
    # Deck AI's retry budget is what it always was.
    assert bodies[1]["max_completion_tokens"] == 2048


# --- Gemini's thinking models ---------------------------------------------------

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent"


def _gemini(ai_settings_file, model, **extra):
    ai_settings_file(
        {
            "DECK_LLM_ENABLED": True,
            "DECK_LLM_PROVIDER": "gemini",
            "GEMINI_API_KEY": FAKE_KEY,
            "DECK_LLM_GEMINI_MODEL": model,
            **extra,
        }
    )


def _gemini_replies(monkeypatch, replies):
    """Answer each request with the next reply; an int is that HTTP error."""
    calls = []

    def fake_urlopen(req, timeout=None):
        calls.append(
            {
                "url": req.full_url,
                "headers": dict(req.header_items()),
                "body": json.loads(req.data.decode()),
                "timeout": timeout,
            }
        )
        reply = replies[len(calls) - 1]
        if isinstance(reply, int):
            raise deck_llm.urllib.error.HTTPError(
                req.full_url, reply, "refused", {}, io.BytesIO(b'{"error": "thinking_config"}')
            )
        return _Response(json.dumps(reply).encode())

    monkeypatch.setattr(deck_llm.urllib.request, "urlopen", fake_urlopen)
    return calls


def test_gemini_key_goes_in_a_header_never_the_url(ai_settings_file, monkeypatch):
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    calls = _capture(monkeypatch, GEMINI_REPLY)
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text == "An answer"
    assert calls[0]["url"] == GEMINI_URL.format("gemini-4-hydrogen")
    assert FAKE_KEY not in calls[0]["url"]
    assert calls[0]["headers"]["X-goog-api-key"] == FAKE_KEY
    assert calls[0]["timeout"] == 30


@pytest.mark.parametrize(
    "model, level",
    [
        ("gemini-4-hydrogen", "low"),
        ("gemini-3.6-flash", "low"),
        ("gemini-3.1-pro-preview", "low"),
        # The lite models think as little as they can already: nothing is asked.
        ("gemini-3.5-flash-lite", None),
        ("gemini-2.5-flash-lite", None),
    ],
)
def test_gemini_thinking_models_are_asked_for_low_thinking(
    ai_settings_file, monkeypatch, model, level
):
    _gemini(ai_settings_file, model)
    calls = _capture(monkeypatch, GEMINI_REPLY)
    deck_llm.complete("cards", purpose="deck_name")
    config = calls[0]["body"]["generationConfig"]
    assert config["maxOutputTokens"] == 1024
    assert config.get("thinkingConfig") == ({"thinkingLevel": level} if level else None)


def test_gemini_model_that_refuses_the_thinking_level_is_asked_once_more_without_it(
    ai_settings_file, monkeypatch
):
    _gemini(ai_settings_file, "gemini-2.5-pro")
    calls = _gemini_replies(monkeypatch, [400, GEMINI_REPLY])
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text == "An answer" and result.requests == 2
    assert "thinkingConfig" in calls[0]["body"]["generationConfig"]
    assert "thinkingConfig" not in calls[1]["body"]["generationConfig"]


def test_gemini_thinking_past_the_budget_is_retried_once_with_more(ai_settings_file, monkeypatch):
    """The reported case: 1,358 thinking tokens against a 1,024 cap, no text."""
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    starved = {
        # Cut while thinking: no content at all.
        "candidates": [{"finishReason": "MAX_TOKENS"}],
        "usageMetadata": {"promptTokenCount": 400, "thoughtsTokenCount": 1020},
    }
    answered = {
        "candidates": [
            {
                "finishReason": "STOP",
                "content": {
                    "parts": [
                        {"thought": True, "text": "private thinking"},
                        {"text": "Dimir "},
                        {"text": "Reanimator\n"},
                    ]
                },
            }
        ],
        "usageMetadata": {
            "promptTokenCount": 400,
            "candidatesTokenCount": 245,
            "thoughtsTokenCount": 1358,
        },
    }
    calls = _gemini_replies(monkeypatch, [starved, answered])
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text == "Dimir Reanimator" and result.error is None
    assert result.requests == 2 and result.finish_reason == "STOP"
    assert [c["body"]["generationConfig"]["maxOutputTokens"] for c in calls] == [1024, 2048]
    # Both requests are billed, the starved one's thinking included.
    assert (result.input_tokens, result.output_tokens) == (800, 1020 + 245 + 1358)


def test_gemini_review_stops_after_one_billed_generation(ai_settings_file, monkeypatch):
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    starved = {"candidates": [{"finishReason": "MAX_TOKENS", "content": {}}]}
    calls = _gemini_replies(monkeypatch, [starved])
    result = deck_llm.complete("The game log", purpose="game", max_tokens=16000)
    assert result.text is None and result.requests == 1 and result.finish_reason == "MAX_TOKENS"
    assert [c["body"]["generationConfig"]["maxOutputTokens"] for c in calls] == [16000]


def test_gemini_still_empty_after_the_retry_says_why_and_stops(ai_settings_file, monkeypatch):
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    starved = {"candidates": [{"finishReason": "MAX_TOKENS"}]}
    calls = _gemini_replies(monkeypatch, [starved, starved])
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text is None and len(calls) == 2
    assert result.finish_reason == "MAX_TOKENS"
    assert result.error.startswith("empty reply (finishReason=MAX_TOKENS)")


@pytest.mark.parametrize(
    "reply, error",
    [
        # An empty answer that was not cut is not asked for again.
        (
            {"candidates": [{"finishReason": "STOP", "content": {"parts": []}}]},
            "empty reply (finishReason=STOP)",
        ),
        ({"candidates": [{"finishReason": "SAFETY"}]}, "empty reply (finishReason=SAFETY)"),
        # A refused prompt has no candidates, only the reason.
        (
            {"promptFeedback": {"blockReason": "OTHER"}},
            "empty reply (finishReason=OTHER)",
        ),
        ({}, "empty reply (finishReason=None)"),
    ],
)
def test_gemini_empty_reply_is_one_request_and_a_plain_error(
    ai_settings_file, monkeypatch, reply, error
):
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    calls = _capture(monkeypatch, reply)
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text is None and len(calls) == 1
    assert result.error == error


def test_gemini_cut_answer_with_text_is_kept_as_it_is(ai_settings_file, monkeypatch):
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    cut = {"candidates": [{"finishReason": "MAX_TOKENS", "content": {"parts": [{"text": "Di"}]}}]}
    calls = _capture(monkeypatch, cut)
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text == "Di" and len(calls) == 1 and result.finish_reason == "MAX_TOKENS"


def test_deck_ai_asks_once_more_after_a_503(ai_settings_file, monkeypatch):
    """Overloaded, nothing generated or billed: Deck AI waits and asks again."""
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    waits = []
    monkeypatch.setattr(deck_llm.time, "sleep", waits.append)
    calls = _gemini_replies(monkeypatch, [503, GEMINI_REPLY])
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text == "An answer" and result.error is None
    assert len(calls) == 2 and result.requests == 2
    assert waits == [deck_llm._UNAVAILABLE_RETRY_SECONDS]
    # Only the answered request counted tokens.
    assert (result.input_tokens, result.output_tokens) == (2000, 550)


def test_deck_ai_gives_up_after_a_second_503(ai_settings_file, monkeypatch):
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    monkeypatch.setattr(deck_llm.time, "sleep", lambda seconds: None)
    calls = _gemini_replies(monkeypatch, [503, 503, GEMINI_REPLY])
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text is None and len(calls) == 2
    assert result.error.startswith("HTTP 503") and FAKE_KEY not in result.error


def test_deck_ai_does_not_repeat_other_errors(ai_settings_file, monkeypatch):
    _gemini(ai_settings_file, "gemini-3.5-flash-lite")
    monkeypatch.setattr(deck_llm.time, "sleep", lambda seconds: pytest.fail("no wait expected"))
    for code in (401, 429, 500):
        calls = _gemini_replies(monkeypatch, [code, GEMINI_REPLY])
        result = deck_llm.complete("cards", purpose="deck_name")
        assert result.text is None and len(calls) == 1
        assert result.error.startswith(f"HTTP {code}")


def test_a_review_reports_a_503_and_asks_once(ai_settings_file, monkeypatch):
    """The AI Coach is one request per click: Try again is the player's."""
    _gemini(ai_settings_file, "gemini-4-hydrogen")
    monkeypatch.setattr(deck_llm.time, "sleep", lambda seconds: pytest.fail("no wait expected"))
    calls = _gemini_replies(monkeypatch, [503, GEMINI_REPLY])
    result = deck_llm.complete("The game log", purpose="game")
    assert result.text is None and len(calls) == 1
    assert result.error.startswith("HTTP 503")


# --- the switches -------------------------------------------------------------


def _no_requests(monkeypatch):
    def fail(*args, **kwargs):
        raise AssertionError("a request was sent")

    monkeypatch.setattr(deck_llm.urllib.request, "urlopen", fail)
    monkeypatch.setattr(deck_llm, "_cancellable_opener", fail)


def test_a_review_with_its_feature_off_sends_nothing(ai_settings_file, monkeypatch):
    _no_requests(monkeypatch)
    ai_settings_file(
        {"DECK_LLM_PROVIDER": "openai", "CHATGPT_API_KEY": FAKE_KEY}, {"game_review": False}
    )
    result = deck_llm.complete("log", purpose="game")
    assert result.error == "disabled" and result.text is None and result.requests == 0


def test_master_off_stops_every_purpose(ai_settings_file, monkeypatch):
    _no_requests(monkeypatch)
    ai_settings_file(
        {"DECK_LLM_ENABLED": True, "DECK_LLM_PROVIDER": "openai", "CHATGPT_API_KEY": FAKE_KEY},
        {"enabled": False},
    )
    assert deck_llm.is_deck_llm_enabled() is False
    assert deck_llm.deck_ai_switch() is True  # Deck AI's own switch is kept
    for purpose in ("game", "losses", "sideboard"):
        assert deck_llm.complete("log", purpose=purpose).error == "disabled"
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.error == "deck LLM disabled" and result.requests == 0
    assert deck_llm.identify_deck(["Opt", "Lightning Bolt", "Counterspell"]) is None
    assert deck_llm.last_error() == "deck LLM disabled"
    assert deck_llm.diagnose()["enabled"] is False


def test_no_ai_section_means_deck_ai_as_before(ai_settings_file):
    ai_settings_file({"DECK_LLM_ENABLED": True})
    assert deck_llm.is_deck_llm_enabled() is True
    ai_settings_file({"DECK_LLM_ENABLED": False})
    assert deck_llm.is_deck_llm_enabled() is False


def test_unknown_purpose_is_a_programming_error(ai_settings_file):
    ai_settings_file({})
    with pytest.raises(ValueError):
        deck_llm.complete("x", purpose="chat")


def test_identify_deck_reports_its_usage_once(ai_settings_file, monkeypatch):
    ai_settings_file(
        {"DECK_LLM_ENABLED": True, "DECK_LLM_PROVIDER": "claude", "CLAUDE_API_KEY": FAKE_KEY}
    )
    _capture(
        monkeypatch,
        {
            "content": [{"type": "text", "text": "Izzet Control"}],
            "usage": {"input_tokens": 300, "output_tokens": 5},
        },
    )
    seen = []
    label = deck_llm.identify_deck(["Opt", "Lightning Bolt", "Counterspell"], on_usage=seen.append)
    assert label == "Izzet Control"
    assert len(seen) == 1
    assert (seen[0].input_tokens, seen[0].output_tokens, seen[0].model) == (
        300,
        5,
        "claude-haiku-5-5",
    )

    def broken(_completion):
        raise RuntimeError("log full")

    # A failing usage hook never costs the name.
    assert deck_llm.identify_deck(["Opt", "Lightning Bolt", "Counterspell"], on_usage=broken) == (
        "Izzet Control"
    )


def test_identify_deck_without_a_request_reports_nothing(ai_settings_file):
    ai_settings_file({"DECK_LLM_ENABLED": True, "DECK_LLM_PROVIDER": "openai"})  # no key
    seen = []
    assert deck_llm.identify_deck(["Opt", "Bolt", "Counterspell"], on_usage=seen.append) is None
    assert seen == []


# --- streaming and cancel, against a local fake server ------------------------


class _FakeServer:
    """An OpenAI-style server on 127.0.0.1. ``mode`` picks its behaviour."""

    def __init__(self, mode):
        self.mode = mode
        self.bodies = []
        self.release = threading.Event()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                outer.bodies.append(json.loads(self.rfile.read(length)))
                if outer.mode == "hang":
                    outer.release.wait(10)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                words = ["Keep ", "the ", "hand."]
                for index, word in enumerate(words):
                    chunk = {"choices": [{"delta": {"content": word}, "finish_reason": None}]}
                    if index == len(words) - 1:
                        chunk["choices"][0]["finish_reason"] = "stop"
                    self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                    self.wfile.flush()
                    if outer.mode == "slow" and index == 0:
                        outer.release.wait(10)
                        return
                usage = {
                    "choices": [],
                    "usage": {"prompt_tokens": 40, "completion_tokens": 3},
                }
                self.wfile.write(f"data: {json.dumps(usage)}\n\n".encode())
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        self.thread.start()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.server.server_address[1]}/v1"

    def close(self):
        self.release.set()
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def fake_server():
    servers = []

    def start(mode):
        server = _FakeServer(mode)
        servers.append(server)
        return server

    yield start
    for server in servers:
        server.close()


def _local(ai_settings_file, server):
    ai_settings_file(
        {
            "DECK_LLM_PROVIDER": "ollama",
            "DECK_LLM_OLLAMA_URL": server.url,
            "DECK_LLM_OLLAMA_MODEL": "test-model",
        }
    )


def test_a_streamed_answer_is_assembled(ai_settings_file, fake_server):
    server = fake_server("stream")
    _local(ai_settings_file, server)
    progress = []
    result = deck_llm.complete("log", purpose="game", stream_progress=progress.append)
    assert result.text == "Keep the hand." and result.error is None
    assert progress == [5, 9, 14]
    assert (result.input_tokens, result.output_tokens, result.reported) == (40, 3, True)
    assert result.finish_reason == "stop" and result.local is True
    assert server.bodies[0]["stream"] is True
    assert server.bodies[0]["stream_options"] == {"include_usage": True}


def test_cancel_during_a_stream_ends_within_a_second(ai_settings_file, fake_server):
    server = fake_server("slow")
    _local(ai_settings_file, server)
    token = deck_llm.CancelToken()
    started = []

    def progress(count):
        if not started:
            started.append(time.monotonic())
            threading.Timer(0.1, token.set).start()

    result = deck_llm.complete(
        "log", purpose="game", stream_progress=progress, cancel=token, timeout=30
    )
    ended = time.monotonic()
    assert result.error == "cancelled" and result.text is None
    assert started and ended - started[0] < 1.0


def test_cancel_while_waiting_for_a_reply(ai_settings_file, fake_server):
    server = fake_server("hang")
    _local(ai_settings_file, server)
    token = deck_llm.CancelToken()
    threading.Timer(0.2, token.set).start()
    begun = time.monotonic()
    result = deck_llm.complete("log", purpose="game", cancel=token, timeout=30)
    assert result.error == "cancelled"
    assert time.monotonic() - begun < 1.5


def test_a_cancelled_token_sends_nothing(ai_settings_file, fake_server):
    server = fake_server("stream")
    _local(ai_settings_file, server)
    token = deck_llm.CancelToken()
    token.set()
    result = deck_llm.complete("log", purpose="game", cancel=token)
    assert result.error == "cancelled" and result.requests == 0
    assert server.bodies == []


def test_claude_legacy_and_non_limit_stop(ai_settings_file, monkeypatch):
    model = "claude-sonnet-4-6"
    ai_settings_file(
        {"DECK_LLM_PROVIDER": "claude", "DECK_LLM_CLAUDE_MODEL": model, "CLAUDE_API_KEY": FAKE_KEY}
    )
    calls = _capture(monkeypatch, {"content": [], "stop_reason": "refusal"})
    result = deck_llm.complete("log", purpose="game", max_tokens=16000)
    assert calls[0]["body"]["max_tokens"] == 16000
    assert len(calls) == 1 and "output_config" not in calls[0]["body"]
    assert result.text is None and result.finish_reason == "refusal"
    assert result.error == "refused (finish_reason=refusal)"


def test_default_claude_deck_name_stays_at_one_small_request(ai_settings_file, monkeypatch):
    ai_settings_file(
        {"DECK_LLM_ENABLED": True, "DECK_LLM_PROVIDER": "claude", "CLAUDE_API_KEY": FAKE_KEY}
    )
    calls = _capture(
        monkeypatch,
        {
            "content": [{"type": "thinking"}],
            "stop_reason": "max_tokens",
            "usage": {"input_tokens": 300, "output_tokens": 1024},
        },
    )
    result = deck_llm.complete("cards", purpose="deck_name")
    assert result.text is None and result.finish_reason == "max_tokens"
    assert result.output_tokens == 1024 and result.requests == len(calls) == 1
    assert calls[0]["body"]["max_tokens"] == 1024
    assert calls[0]["body"]["output_config"] == {"effort": "low"}


def test_grok_combined_output_does_not_count_reasoning_twice(ai_settings_file, monkeypatch):
    ai_settings_file(
        {"DECK_LLM_PROVIDER": "grok", "GROK_API_KEY": FAKE_KEY, "DECK_LLM_GROK_MODEL": "grok-4"}
    )
    reply = {**OPENAI_REPLY, "usage": {**OPENAI_REPLY["usage"], "total_tokens": 3512 + 1684}}
    calls = _capture(monkeypatch, reply)
    result = deck_llm.complete("cards", purpose="game")
    assert calls[0]["body"]["reasoning_effort"] == "low"
    assert result.output_tokens == 1684 and result.reasoning_tokens == 900


@pytest.mark.parametrize("room,expected", [(900, [1000]), (1000, [1000]), (1300, [1000, 1300])])
def test_local_retry_needs_room_for_a_larger_answer(ai_settings_file, monkeypatch, room, expected):
    ai_settings_file({"DECK_LLM_PROVIDER": "ollama", "DECK_LLM_OLLAMA_MODEL": "test"})
    calls = _capture(monkeypatch, {"choices": [{"message": {}, "finish_reason": "length"}]})
    result = deck_llm.complete("cards", purpose="game", max_tokens=1000, local_reply_room=room)
    assert result.text is None and result.finish_reason == "length"
    assert [c["body"]["max_tokens"] for c in calls] == expected
