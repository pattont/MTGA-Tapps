"""AI model prices: the public lists, the cache, when lookups run, estimates.

The lists are small slices of the real models.dev and LiteLLM files
(tests/fixtures/ai_prices/), served by a fake fetch: no test reaches the network.
"""

import io
import json
import urllib.error
from pathlib import Path

import pytest

from mtga_tracker import ai_prices, deck_llm

FIXTURES = Path(__file__).parent / "fixtures" / "ai_prices"
DEFAULTS = {
    "openai": {"gpt-6-luna"},
    "claude": {"claude-haiku-5-5"},
    "gemini": {"gemini-3.5-flash-lite"},
    "grok": {"grok-4.20-0309-non-reasoning"},
}


def _models_dev(edit=None):
    data = json.loads((FIXTURES / "modelsdev_slice.json").read_text(encoding="utf-8"))
    if edit:
        edit(data)
    return json.dumps(data).encode("utf-8")


def _litellm(edit=None):
    data = json.loads((FIXTURES / "litellm_slice.json").read_text(encoding="utf-8"))
    if edit:
        edit(data)
    return json.dumps(data).encode("utf-8")


class _Body(io.BytesIO):
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _fetch(models_dev=None, litellm=None):
    """A fake fetch: bytes to serve, or an exception to raise, per list."""
    asked = []
    replies = {
        ai_prices.MODELS_DEV_URL: _models_dev() if models_dev is None else models_dev,
        ai_prices.LITELLM_URL: _litellm() if litellm is None else litellm,
    }

    def fetch(url):
        asked.append(url)
        reply = replies[url]
        if isinstance(reply, Exception):
            raise reply
        return _Body(reply)

    fetch.asked = asked
    return fetch


@pytest.fixture
def ai_on(tmp_path, monkeypatch):
    """Settings with AI on and a cloud provider (Gemini, the default)."""
    settings_file = tmp_path / "settings.json"
    monkeypatch.setattr(deck_llm, "settings_path", lambda: settings_file)
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    monkeypatch.delenv("MTGA_TRACKER_DISABLE_UPDATES", raising=False)
    for name in ("DECK_LLM_PROVIDER", "DECK_LLM_OPENAI_MODEL", "OPENAI_MODEL"):
        monkeypatch.delenv(name, raising=False)
    # No key from this machine's environment: a test sets one in settings.
    for name in ("CHATGPT_API_KEY", "OPENAI_API_KEY", "CLAUDE_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    for name in ("GROK_API_KEY", "XAI_API_KEY"):
        monkeypatch.delenv(name, raising=False)

    def write(document):
        settings_file.write_text(json.dumps(document), encoding="utf-8")
        deck_llm._settings_cache = None
        deck_llm._settings_mtime = None

    write({})
    yield write
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None


#: The default provider (Gemini) with a made-up key: set up.
WITH_KEY = {"deck_ai": {"GEMINI_API_KEY": "test-key-not-real"}}


def _pairs(found):
    return {
        (provider, model): (price.input, price.output, price.source)
        for provider, prices in found.items()
        for model, price in prices.items()
    }


def test_models_dev_gives_the_default_models_prices_and_only_the_wanted_ones():
    def vertex_differs(data):
        # Another provider's copy of a Gemini model is never taken.
        data["google-vertex"]["models"]["gemini-3.5-flash-lite"]["cost"]["input"] = 9.9

    wanted = {provider: set(ids) | {"no-such-model"} for provider, ids in DEFAULTS.items()}
    found = ai_prices.parse_models_dev(io.BytesIO(_models_dev(vertex_differs)), wanted)
    assert _pairs(found) == {
        ("openai", "gpt-6-luna"): (0.1, 0.5, "models.dev"),
        ("claude", "claude-haiku-5-5"): (0.1, 0.5, "models.dev"),
        ("gemini", "gemini-3.5-flash-lite"): (0.3, 2.5, "models.dev"),
        ("grok", "grok-4.20-0309-non-reasoning"): (1.25, 2.5, "models.dev"),
    }
    haiku = found["claude"]["claude-haiku-5-5"]
    # The first context tier, the cache price and the list's reasoning flag.
    assert (haiku.long_from, haiku.long_input, haiku.long_output) == (100000, 0.5, 2.5)
    assert haiku.cached_input == 0.01 and haiku.reasoning is True
    assert found["grok"]["grok-4.20-0309-non-reasoning"].reasoning is False


def test_litellm_gives_the_same_through_its_prefixes():
    def vertex_differs(data):
        data["gemini-3.5-flash-lite"]["input_cost_per_token"] = 9e-06

    found = ai_prices.parse_litellm(io.BytesIO(_litellm(vertex_differs)), DEFAULTS)
    assert _pairs(found) == {
        ("openai", "gpt-6-luna"): (0.1, 0.5, "litellm"),
        ("claude", "claude-haiku-5-5"): (0.1, 0.5, "litellm"),
        ("gemini", "gemini-3.5-flash-lite"): (0.3, 2.5, "litellm"),
        ("grok", "grok-4.20-0309-non-reasoning"): (1.25, 2.5, "litellm"),
    }
    grok = found["grok"]["grok-4.20-0309-non-reasoning"]
    assert (grok.long_from, grok.long_input, grok.long_output) == (200000, 2.5, 5.0)
    assert found["openai"]["gpt-6-luna"].reasoning is True


def test_a_bare_litellm_key_must_be_the_providers_own():
    def vertex_only(data):
        del data["gemini/gemini-3.5-flash-lite"]

    found = ai_prices.parse_litellm(io.BytesIO(_litellm(vertex_only)), DEFAULTS)
    assert "gemini" not in found  # the bare key is Vertex AI's, not the Gemini API's


def test_litellm_fills_in_what_models_dev_lacks_and_only_that(ai_on):
    def without_mini(data):
        del data["openai"]["models"]["gpt-5-mini"]

    fetch = _fetch(models_dev=_models_dev(without_mini))
    result = ai_prices.lookup_now({"openai": {"gpt-6-luna", "gpt-5-mini"}}, fetch)
    assert result["openai/gpt-6-luna"].source == "models.dev"
    assert result["openai/gpt-5-mini"].source == "litellm"
    assert (result["openai/gpt-5-mini"].input, result["openai/gpt-5-mini"].output) == (0.25, 2.0)
    assert fetch.asked == [ai_prices.MODELS_DEV_URL, ai_prices.LITELLM_URL]


def test_models_dev_failing_falls_back_to_litellm(ai_on):
    error = urllib.error.HTTPError(ai_prices.MODELS_DEV_URL, 500, "down", {}, None)
    result = ai_prices.lookup_now(DEFAULTS, _fetch(models_dev=error))
    assert {price.source for price in result.values()} == {"litellm"}
    assert len(result) == 4
    assert "models.dev" in (ai_prices.status()["error"] or "")


def test_no_second_fetch_when_models_dev_has_everything(ai_on):
    fetch = _fetch()
    ai_prices.lookup_now(DEFAULTS, fetch)
    assert fetch.asked == [ai_prices.MODELS_DEV_URL]


def test_a_list_over_the_size_cap_keeps_the_old_cache(ai_on, monkeypatch):
    ai_prices.lookup_now(DEFAULTS, _fetch())
    before = ai_prices.price_for("openai", "gpt-6-luna")
    monkeypatch.setattr(ai_prices, "MAX_BYTES", 2000)

    def cheaper(data):
        data["openai"]["models"]["gpt-6-luna"]["cost"]["input"] = 0.01

    result = ai_prices.lookup_now(DEFAULTS, _fetch(models_dev=_models_dev(cheaper)))
    assert result == {}
    assert ai_prices.price_for("openai", "gpt-6-luna") == before
    assert "larger than" in ai_prices.status()["error"]


@pytest.mark.parametrize("bad", [-0.1, 1000.5, "0.10", None, True])
def test_a_price_that_is_not_a_number_from_0_to_1000_is_no_price(bad):
    def broken(data):
        data["openai"]["models"]["gpt-6-luna"]["cost"]["input"] = bad

    found = ai_prices.parse_models_dev(io.BytesIO(_models_dev(broken)), {"openai": {"gpt-6-luna"}})
    assert found == {}


def test_a_malformed_list_is_no_price_and_never_raises(ai_on):
    result = ai_prices.lookup_now(DEFAULTS, _fetch(models_dev=b"{not json", litellm=b"[1, 2"))
    assert result == {}
    assert ai_prices.status()["error"]


def test_the_cache_keeps_only_the_models_in_use(ai_on):
    ai_prices.note_model_list("openai", ["gpt-6-luna", "gpt-5-mini"])
    ai_prices.lookup_now(ai_prices.wanted_models(), _fetch())
    cache = ai_prices._cache_path()
    state = json.loads(cache.read_text(encoding="utf-8"))
    assert {provider: set(models) for provider, models in state["models"].items()} == {
        "openai": {"gpt-6-luna", "gpt-5-mini"},
        "claude": {"claude-haiku-5-5"},
        "gemini": {"gemini-3.5-flash-lite"},
        "grok": {"grok-4.20-0309-non-reasoning"},
    }
    assert cache.stat().st_size < 64 * 1024
    # A new model list replaces the old one: its models are dropped next time.
    ai_prices.note_model_list("openai", ["gpt-6-luna"])
    ai_prices.lookup_now({"claude": {"claude-haiku-5-5"}}, _fetch())
    state = json.loads(cache.read_text(encoding="utf-8"))
    assert set(state["models"]["openai"]) == {"gpt-6-luna"}


def test_a_dated_model_id_finds_its_undated_price(ai_on):
    ai_prices.lookup_now(DEFAULTS, _fetch())
    assert ai_prices.price_for("openai", "gpt-6-luna-2026-11-03").input == 0.1
    assert ai_prices.price_for("openai", "gpt-6-luna-20261103").input == 0.1
    assert ai_prices.price_for("openai", "gpt-unknown") is None
    # Looked up by its dated name, it is found under the dated name.
    result = ai_prices.lookup_now({"openai": {"gpt-6-luna-2026-11-03"}}, _fetch())
    assert result["openai/gpt-6-luna-2026-11-03"].output == 0.5


def test_xai_model_list_prices_win_over_models_dev(ai_on):
    ai_prices.note_api_prices(
        "grok",
        [
            {
                "id": "grok-4.20-0309-non-reasoning",
                "prompt_text_token_price": 20000,
                "completion_text_token_price": 80000,
                "cached_prompt_text_token_price": 5000,
            },
            {"id": "grok-without-prices"},
        ],
    )
    price = ai_prices.price_for("grok", "grok-4.20-0309-non-reasoning")
    assert (price.input, price.output, price.cached_input, price.source) == (2.0, 8.0, 0.5, "xai")
    ai_prices.lookup_now(DEFAULTS, _fetch())
    assert ai_prices.price_for("grok", "grok-4.20-0309-non-reasoning").source == "xai"
    assert ai_prices.price_for("grok", "grok-without-prices") is None


def test_xai_model_list_rows_reach_the_cache(ai_on, monkeypatch):
    ai_on({"deck_ai": {"GROK_API_KEY": "test-key-not-real"}})

    class _Reply(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    rows = {
        "data": [
            {
                "id": "grok-4.20-0309-non-reasoning",
                "created": 1,
                "prompt_text_token_price": 12500,
                "completion_text_token_price": 25000,
            }
        ]
    }
    monkeypatch.setattr(
        deck_llm.urllib.request,
        "urlopen",
        lambda req, timeout=None: _Reply(json.dumps(rows).encode()),
    )
    assert [m["id"] for m in deck_llm.list_models("grok")] == ["grok-4.20-0309-non-reasoning"]
    assert ai_prices.price_for("grok", "grok-4.20-0309-non-reasoning").source == "xai"


# --- when lookups run -----------------------------------------------------------


def _ran(fetch):
    if ai_prices._WORKER is not None:
        ai_prices._WORKER.join(5)
    return fetch.asked


def test_refresh_runs_in_the_background_when_allowed(ai_on):
    ai_on(WITH_KEY)
    fetch = _fetch()
    assert ai_prices.refresh_async("test", models=DEFAULTS, fetch=fetch) is True
    assert _ran(fetch) == [ai_prices.MODELS_DEV_URL]
    assert ai_prices.price_for("gemini", "gemini-3.5-flash-lite").output == 2.5
    # Fresh prices are not looked up again.
    again = _fetch()
    assert ai_prices.refresh_async("test", models=DEFAULTS, fetch=again) is False
    assert again.asked == []


def test_model_list_arriving_during_key_preview_keeps_both_prices(ai_on):
    fetch = _fetch()

    def with_model_list(url):
        if not fetch.asked:
            ai_prices.refresh_async(
                "model list", models={"openai": {"gpt-6-luna", "gpt-5-mini"}}, asked=True
            )
        return fetch(url)

    assert ai_prices.refresh_async(
        "key preview", models={"openai": {"gpt-6-luna"}}, asked=True, fetch=with_model_list
    )
    assert _ran(fetch) == [ai_prices.MODELS_DEV_URL] * 2
    assert ai_prices.price_for("openai", "gpt-6-luna").input == 0.1
    assert ai_prices.price_for("openai", "gpt-5-mini").input == 0.25
    assert not ai_prices.running()


def test_without_a_key_only_the_players_own_pick_looks_a_price_up(ai_on):
    # AI is on by default; an install that never set a provider up fetches nothing.
    assert ai_prices.provider_set_up() is False
    fetch = _fetch()
    assert ai_prices.refresh_async("daily", fetch=fetch) is False
    assert ai_prices.refresh_async("settings", models=DEFAULTS, fetch=fetch) is False
    assert _ran(fetch) == []
    # A model picked in the form is the player asking.
    assert ai_prices.refresh_async("model", models=DEFAULTS, fetch=fetch, asked=True) is True
    assert _ran(fetch) == [ai_prices.MODELS_DEV_URL]
    assert ai_prices.price_for("openai", "gpt-6-luna").input == 0.1


def test_a_pick_never_overrides_the_master_switch(ai_on):
    ai_on({"ai": {"enabled": False}, **WITH_KEY})
    fetch = _fetch()
    assert ai_prices.refresh_async("model", models=DEFAULTS, fetch=fetch, asked=True) is False
    assert _ran(fetch) == []


def test_a_model_no_list_has_is_not_asked_for_again_within_the_hour(ai_on):
    ai_on(WITH_KEY)
    ai_prices.lookup_now({"openai": {"no-such-model"}}, _fetch())
    fetch = _fetch()
    assert (
        ai_prices.refresh_async("test", models={"openai": {"no-such-model"}}, fetch=fetch) is False
    )


@pytest.mark.parametrize(
    "setup",
    ["master off", "disabled updates", "local provider"],
)
def test_refresh_fetches_nothing_when_off(ai_on, monkeypatch, setup):
    if setup == "master off":
        ai_on({"ai": {"enabled": False}, **WITH_KEY})
    elif setup == "disabled updates":
        ai_on(WITH_KEY)
        monkeypatch.setenv("MTGA_TRACKER_DISABLE_UPDATES", "1")
    else:
        ai_on({"deck_ai": {"DECK_LLM_PROVIDER": "ollama", "DECK_LLM_OLLAMA_MODEL": "m"}})
    fetch = _fetch()
    assert ai_prices.refresh_async("test", models=DEFAULTS, fetch=fetch) is False
    assert _ran(fetch) == []


def test_daily_lookups_do_not_start_with_updates_disabled(monkeypatch):
    monkeypatch.setenv("MTGA_TRACKER_DISABLE_UPDATES", "1")
    assert ai_prices._start_daily() is False
    assert ai_prices._THREAD is None


def test_the_request_carries_nothing_but_the_request(monkeypatch):
    sent = []

    def fake_urlopen(req, timeout=None):
        sent.append(req)
        return _Body(b"{}")

    monkeypatch.setattr(ai_prices.urllib.request, "urlopen", fake_urlopen)
    for url in (ai_prices.MODELS_DEV_URL, ai_prices.LITELLM_URL):
        with ai_prices.open_list(url):
            pass
    for req in sent:
        assert "?" not in req.full_url
        assert req.data is None
        assert {name.lower() for name, _value in req.header_items()} == {"user-agent", "accept"}
        assert req.get_header("User-agent") == "TappsTracker (prices)"
    assert [req.full_url for req in sent] == [ai_prices.MODELS_DEV_URL, ai_prices.LITELLM_URL]


# --- estimates -----------------------------------------------------------------


def test_estimates(ai_on):
    ai_prices.lookup_now(DEFAULTS, _fetch())
    luna = ai_prices.estimate(
        "openai", "gpt-6-luna", 3000, max_tokens=16000, expected_output=800, reasoning_allowance=0
    )
    assert luna.about_usd == pytest.approx(0.0007)
    assert luna.at_most_usd == pytest.approx((3000 * 0.1 + 16000 * 0.5) / 1e6)
    assert luna.priced and not luna.local and luna.source == "models.dev"
    haiku = ai_prices.estimate(
        "claude",
        "claude-haiku-5-5",
        3000,
        max_tokens=16000,
        expected_output=800,
        reasoning_allowance=3800,
    )
    assert haiku.about_usd == pytest.approx((3000 * 0.1 + 4600 * 0.5) / 1e6)
    assert haiku.at_most_usd == pytest.approx((3000 * 0.1 + 16000 * 0.5) / 1e6)
    gemini = ai_prices.estimate(
        "gemini",
        "gemini-3.5-flash-lite",
        3000,
        max_tokens=16000,
        expected_output=800,
        reasoning_allowance=600,
    )
    assert gemini.at_most_usd == pytest.approx((3000 * 0.3 + 16000 * 2.5) / 1e6)
    assert gemini.free_tier is True
    assert gemini.about_usd == pytest.approx((3000 * 0.3 + 1400 * 2.5) / 1e6)
    local = ai_prices.estimate(
        "ollama", "llama3.1:8b", 3000, max_tokens=1000, expected_output=800, reasoning_allowance=0
    )
    assert local.local is True and local.about_usd == 0
    unknown = ai_prices.estimate(
        "openai", "gpt-unknown", 3000, max_tokens=16000, expected_output=800, reasoning_allowance=0
    )
    assert unknown.priced is False and unknown.about_usd is None
    assert unknown.pricing_url == deck_llm.get_provider_info("openai").models_url


def test_grok_estimates_reasoning_without_promising_a_spending_limit():
    price = ai_prices.ModelPrice(2, 6, None, None, None, None, None, "xai", "")
    estimate = ai_prices.estimate_with(
        "grok",
        "grok-4.7",
        price,
        2832,
        max_tokens=16000,
        expected_output=800,
        reasoning_allowance=600,
    )
    assert estimate.about_usd == pytest.approx((2832 * 2 + 1400 * 6) / 1e6)
    assert estimate.at_most_usd is None


def test_the_long_tier_applies_from_its_size(ai_on):
    ai_prices.lookup_now(DEFAULTS, _fetch())
    price = ai_prices.price_for("claude", "claude-haiku-5-5")
    assert ai_prices.cost_usd(price, 99_999, 0) == pytest.approx(99_999 * 0.1 / 1e6)
    assert ai_prices.cost_usd(price, 100_000, 1000) == pytest.approx(
        (100_000 * 0.5 + 1000 * 2.5) / 1e6
    )


def test_settings_carry_the_prices_and_a_typical_review(ai_on, tmp_path):
    from mtga_tracker import settings_api

    ai_prices.lookup_now(DEFAULTS, _fetch())
    prices = settings_api._ai_prices_payload()
    entry = prices["models"]["openai"]["gpt-6-luna"]
    assert (entry["input"], entry["output"], entry["source"]) == (0.1, 0.5, "models.dev")
    assert entry["typical_usd"] == pytest.approx((3000 * 0.1 + 1400 * 0.5) / 1e6)
    assert prices["typical"]["max_tokens"] == 16000
    assert entry["counts_reasoning"] is True
    assert entry["typical_at_most_usd"] == pytest.approx((3000 * 0.1 + 16000 * 0.5) / 1e6)
    claude = prices["models"]["claude"]["claude-haiku-5-5"]
    assert claude["counts_reasoning"]
    assert claude["typical_usd"] == pytest.approx((3000 * 0.1 + 4600 * 0.5) / 1e6)
    assert claude["typical_at_most_usd"] == pytest.approx((3000 * 0.1 + 16000 * 0.5) / 1e6)
    assert prices["typical"]["input_tokens"] == 3000


def test_a_picked_model_and_the_settings_read_start_lookups(ai_on, monkeypatch, tmp_path):
    from mtga_tracker import settings_api, startup

    monkeypatch.setattr(startup, "_launch_target", lambda: None)
    fetch = _fetch()
    monkeypatch.setattr(ai_prices, "_default_fetch", fetch)
    status, body = settings_api.handle_post(
        "/api/settings/ai/prices", {"provider": "openai", "model": "gpt-5-mini"}
    )
    assert status == 200 and "models" in body["prices"]
    _ran(fetch)
    assert ai_prices.price_for("openai", "gpt-5-mini").input == 0.25
    # Reading Settings fetches nothing until the provider has a key...
    asked_before = list(fetch.asked)
    settings_api.handle_get("/api/settings", tmp_path / "missing.sqlite3")
    assert _ran(fetch) == asked_before
    assert ai_prices.price_for("gemini", "gemini-3.5-flash-lite") is None
    # ...then it looks up the configured models' prices it lacks.
    ai_on(WITH_KEY)
    settings_api.handle_get("/api/settings", tmp_path / "missing.sqlite3")
    _ran(fetch)
    assert ai_prices.price_for("gemini", "gemini-3.5-flash-lite") is not None
    # A local model is never looked up.
    settings_api.handle_post("/api/settings/ai/prices", {"provider": "ollama", "model": "m"})
    assert ai_prices.running() is False


def test_anthropic_measured_output_already_includes_thinking(ai_on, tmp_path, monkeypatch):
    from mtga_tracker import ai_usage, settings_api

    ai_prices.lookup_now(DEFAULTS, _fetch())
    model = "claude-haiku-5-5"
    measured = {("claude", model): {"median_output": 2567, "median_reasoning": None}}
    monkeypatch.setattr(ai_usage, "calibrations", lambda db, kind: measured)
    entry = settings_api._ai_prices_payload(tmp_path / "test.db")["models"]["claude"][model]
    assert entry["typical_usd"] == pytest.approx((3000 * 0.1 + 2567 * 0.5) / 1e6)
