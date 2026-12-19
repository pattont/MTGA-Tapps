"""The AI tables (migration 45) and the usage log (ai_usage.py)."""

import sqlite3
from datetime import datetime

import pytest

from mtga_tracker import ai_store, ai_usage, backup, dashboard
from mtga_tracker.ai_prices import ModelPrice
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.deck_llm import Completion
from mtga_tracker.game_derived import WRITE_LOCK

PRICE = ModelPrice(
    input=0.1,
    output=0.5,
    cached_input=0.01,
    reasoning=True,
    long_from=None,
    long_input=None,
    long_output=None,
    source="models.dev",
    looked_up="2026-12-01T12:00:00+00:00",
)


def _store(tmp_path, name="t.sqlite3"):
    path = tmp_path / name
    AnalyticsStore(path).connect().close()
    return path


def _completion(text="Mono-Red Aggro", reported=True, **counts):
    return Completion(
        text=text,
        input_tokens=counts.get("input_tokens", 3512 if reported else None),
        output_tokens=counts.get("output_tokens", 1684 if reported else None),
        reasoning_tokens=counts.get("reasoning_tokens", 900 if reported else None),
        cached_tokens=counts.get("cached_tokens", None),
        reported=reported,
        finish_reason="stop",
        error=None if text is not None else "HTTP 401: no",
        provider="openai",
        model="gpt-6-luna",
        requests=1,
        input_chars=13_300,
    )


def _log(path, completion, *, kind="deck_name", local=False, price=PRICE, **extra):
    return ai_usage.log_usage(
        path,
        kind=kind,
        provider="ollama" if local else "openai",
        model="llama3.1:8b" if local else "gpt-6-luna",
        local=local,
        completion=completion,
        input_chars=13_300,
        price=price,
        **extra,
    )


def _rows(path):
    with sqlite3.connect(path) as conn:
        conn.row_factory = sqlite3.Row
        return [dict(row) for row in conn.execute("SELECT * FROM ai_usage ORDER BY id")]


def test_migration_45_runs_once_and_the_baseline_is_idempotent(tmp_path):
    path = _store(tmp_path)
    with sqlite3.connect(path) as conn:
        assert ai_store.tables_ready(conn)
        assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 45").fetchone()
    # A database from before migration 45 gets both tables at the next launch.
    with sqlite3.connect(path) as conn:
        conn.execute("DROP TABLE ai_usage")
        conn.execute("DROP TABLE ai_reviews")
        conn.execute("DELETE FROM schema_migrations WHERE version = 45")
        assert not ai_store.tables_ready(conn)
    AnalyticsStore(path).connect().close()
    AnalyticsStore(path).connect().close()
    with sqlite3.connect(path) as conn:
        assert ai_store.tables_ready(conn)
        assert (
            conn.execute("SELECT COUNT(*) FROM schema_migrations WHERE version = 45").fetchone()[0]
            == 1
        )
        indexes = {row[1] for row in conn.execute("PRAGMA index_list(ai_usage)")}
        assert "idx_ai_usage_created" in indexes


def test_without_the_tables_nothing_is_written_and_the_log_reads_not_ready(tmp_path):
    path = _store(tmp_path)
    with sqlite3.connect(path) as conn:
        conn.execute("DROP TABLE ai_usage")
    assert _log(path, _completion()) is None
    assert ai_usage.handle_get("/api/ai-usage", {}, path) == (
        200,
        {**ai_usage._empty(ai_usage.current_month(), False)},
    )
    assert ai_usage.month_summary(tmp_path / "missing.sqlite3")["ready"] is False


def test_reported_counts_and_cost_are_stored(tmp_path):
    path = _store(tmp_path)
    row_id = _log(path, _completion())
    assert row_id is not None
    (row,) = _rows(path)
    assert row["kind"] == "deck_name" and row["provider"] == "openai"
    assert (row["input_tokens"], row["output_tokens"], row["reasoning_tokens"]) == (3512, 1684, 900)
    assert row["reported"] == 1 and row["ok"] == 1 and row["local"] == 0
    assert (row["input_price"], row["output_price"]) == (0.1, 0.5)
    assert row["cost_usd"] == pytest.approx((3512 * 0.1 + 1684 * 0.5) / 1e6)
    assert row["input_chars"] == 13_300
    datetime.fromisoformat(row["created_at"])


def test_unreported_rows_store_the_estimate(tmp_path):
    path = _store(tmp_path)
    _log(path, _completion(reported=False), estimate_tokens=600)
    (row,) = _rows(path)
    assert row["reported"] == 0
    assert row["input_tokens"] == round(13_300 / 3.8)
    assert row["output_tokens"] == 600
    assert row["cost_usd"] == pytest.approx((3500 * 0.1 + 600 * 0.5) / 1e6)


def test_local_and_unpriced_rows_have_no_cost(tmp_path):
    path = _store(tmp_path)
    _log(path, _completion(), local=True, price=None)
    _log(path, _completion(), price=None)
    local, unpriced = _rows(path)
    assert local["local"] == 1 and local["cost_usd"] is None
    assert unpriced["local"] == 0 and unpriced["cost_usd"] is None
    # A failed request that counted nothing is not priced either.
    _log(path, _completion(text=None, reported=False))
    failed = _rows(path)[-1]
    assert failed["ok"] == 0 and failed["cost_usd"] is None
    summary = ai_usage.month_summary(path)
    # The unpriced answer counts as "without a price"; the failed request was not charged.
    assert (summary["requests"], summary["local"], summary["unpriced"]) == (3, 1, 1)


def test_a_failed_write_is_reported_once_and_dropped(tmp_path, monkeypatch, capsys):
    path = _store(tmp_path)
    monkeypatch.setattr(ai_usage, "WRITE_WAIT_SECONDS", 0.05)
    with WRITE_LOCK:
        assert _log(path, _completion()) is None
    assert capsys.readouterr().err.count("AI usage:") == 1
    assert _rows(path) == []
    # Not a database at all (no AI tables to find): nothing written, never an exception.
    broken = tmp_path / "broken.sqlite3"
    broken.write_text("not a database", encoding="utf-8")
    assert _log(broken, _completion()) is None


def _insert(path, kind, created_at, cost=0.001, local=0, reported=1, **counts):
    with sqlite3.connect(path) as conn:
        conn.execute(
            "INSERT INTO ai_usage (kind, provider, model, local, input_chars, input_tokens, "
            "output_tokens, reasoning_tokens, reported, cost_usd, ok, created_at) "
            "VALUES (?, 'openai', 'gpt-6-luna', ?, ?, ?, ?, ?, ?, ?, 1, ?)",
            (
                kind,
                local,
                counts.get("chars", 3800),
                counts.get("input_tokens", 1000),
                counts.get("output", 500),
                counts.get("reasoning"),
                reported,
                cost,
                created_at,
            ),
        )


def test_month_summary_counts_by_kind_within_the_local_month(tmp_path):
    path = _store(tmp_path)
    _insert(path, "deck_name", "2026-10-31T23:59:59")  # the month before
    _insert(path, "deck_name", "2026-11-01T00:00:00", cost=0.0003)
    _insert(path, "deck_name", "2026-11-15T12:00:00", cost=0.0004)
    _insert(path, "game", "2026-11-30T23:59:59", cost=0.002)
    _insert(path, "game", "2026-11-20T10:00:00", cost=None)  # no price found
    _insert(path, "game", "2026-11-21T10:00:00", cost=None, local=1)
    _insert(path, "deck_name", "2026-12-01T00:00:00")  # the month after
    summary = ai_usage.month_summary(path, "2026-11")
    assert summary["ready"] is True
    assert summary["requests"] == 5
    assert summary["by_kind"] == {"deck_name": 2, "game": 3}
    assert summary["cost_by_kind"] == pytest.approx({"deck_name": 0.0007, "game": 0.002})
    assert summary["cost_usd"] == pytest.approx(0.0027)
    assert summary["unpriced"] == 1 and summary["local"] == 1
    assert [row["created_at"] for row in summary["rows"]][:2] == [
        "2026-11-30T23:59:59",
        "2026-11-21T10:00:00",
    ]
    assert "rows" not in ai_usage.month_summary(path, "2026-11", include_rows=False)
    december = ai_usage.month_summary(path, "2026-12")
    assert december["requests"] == 1 and december["by_kind"] == {"deck_name": 1}
    assert ai_usage.handle_get("/api/ai-usage", {"month": ["2026-13"]}, path)[0] == 400
    status, body = ai_usage.handle_get("/api/ai-usage", {"month": ["2026-11"]}, path)
    assert status == 200 and body["requests"] == 5


def test_calibration_needs_five_reported_rows(tmp_path):
    path = _store(tmp_path)
    for index in range(4):
        _insert(
            path,
            "game",
            f"2026-11-0{index + 1}T10:00:00",
            chars=4000,
            input_tokens=1000,
            output=900 + index * 100,
            reasoning=100,
        )
    assert ai_usage.calibration(path, "openai", "gpt-6-luna", "game") == {
        "chars_per_token": None,
        "median_output": None,
        "median_reasoning": None,
    }
    _insert(
        path,
        "game",
        "2026-11-09T10:00:00",
        chars=4000,
        input_tokens=1000,
        output=1300,
        reasoning=100,
    )
    _insert(path, "game", "2026-11-09T11:00:00", reported=0, output=99999)  # an estimate
    figures = ai_usage.calibration(path, "openai", "gpt-6-luna", "game")
    assert figures["chars_per_token"] == 4.0
    assert figures["median_output"] == 1000.0  # visible reply: output less reasoning
    assert figures["median_reasoning"] == 100.0
    assert ai_usage.calibration(path, "openai", "gpt-6-luna", "losses")["median_output"] is None


def test_reset_and_merge_treatment():
    assert "ai_reviews" in dashboard.RESET_TABLES
    assert "ai_usage" in dashboard.RESET_KEPT_TABLES
    assert {"ai_usage", "ai_reviews"} <= backup.MERGE_SKIP_TABLES


def test_a_merge_skips_the_usage_log_and_merges_answers_by_key(tmp_path):
    # The answers are added by merge_reviews (tests/test_ai_reviews.py), not
    # copied as rows; the usage log is never merged.
    local = _store(tmp_path, "local.sqlite3")
    snapshot = _store(tmp_path, "snapshot.sqlite3")
    _insert(snapshot, "deck_name", "2026-11-01T00:00:00")
    with sqlite3.connect(snapshot) as conn:
        conn.execute(
            "INSERT INTO ai_reviews (kind, game_id, provider, model, prompt_version, status, "
            "reply_text, created_at) VALUES ('game', 'g1', 'openai', 'm', 1, 'plain', 'x', "
            "'2026-11-01T00:00:00')"
        )
    conn = sqlite3.connect(local)
    try:
        backup.merge_snapshot_into(conn, snapshot)
        assert conn.execute("SELECT COUNT(*) FROM ai_usage").fetchone()[0] == 0
        assert conn.execute("SELECT usage_id FROM ai_reviews").fetchall() == [(None,)]
    finally:
        conn.close()


def test_settings_carry_this_months_total_without_rows(tmp_path):
    from mtga_tracker import settings_api

    path = _store(tmp_path)
    _log(path, _completion())
    month = settings_api._ai_usage_month(path)
    assert month["ready"] is True and month["requests"] == 1
    assert month["by_kind"] == {"deck_name": 1} and "rows" not in month
    assert settings_api._ai_usage_month(None) is None


def test_the_settings_price_table_uses_a_models_own_game_reviews(tmp_path, monkeypatch):
    from mtga_tracker import ai_prices, settings_api

    path = _store(tmp_path)
    for index in range(5):
        _insert(
            path,
            "game",
            f"2026-11-0{index + 1}T10:00:00",
            chars=20000,
            input_tokens=5000,
            output=2600,
            reasoning=600,
        )
    figures = ai_usage.calibrations(path, "game")
    assert figures[("openai", "gpt-6-luna")]["median_input"] == 5000.0
    assert figures[("openai", "gpt-6-luna")]["median_output"] == 2000.0
    assert ai_usage.calibrations(path, "losses") == {}

    monkeypatch.setattr(
        ai_prices,
        "status",
        lambda: {
            "looked_up": None,
            "source": None,
            "error": None,
            "running": False,
            "models": {
                "openai": {
                    "gpt-6-luna": {
                        "input": 0.1,
                        "output": 0.5,
                        "cached_input": None,
                        "reasoning": True,
                        "long_from": None,
                        "long_input": None,
                        "long_output": None,
                        "source": "models.dev",
                        "looked_up": "2026-12-01T00:00:00",
                    }
                }
            },
        },
    )
    measured = settings_api._ai_prices_payload(path)["models"]["openai"]["gpt-6-luna"]
    typical = settings_api._ai_prices_payload(None)["models"]["openai"]["gpt-6-luna"]
    assert measured["calibrated"] is True and typical["calibrated"] is False
    # 5,000 in and 2,000 + 600 out against 3,000 in and 800 + 600 out.
    assert measured["typical_usd"] == pytest.approx((5000 * 0.1 + 2600 * 0.5) / 1e6)
    assert typical["typical_usd"] == pytest.approx((3000 * 0.1 + 1400 * 0.5) / 1e6)


def test_deck_price_is_independent_and_keeps_history_when_prices_refresh(tmp_path, monkeypatch):
    from dataclasses import asdict

    from mtga_tracker import ai_prices, settings_api

    path = _store(tmp_path)
    monkeypatch.setattr(
        ai_prices, "status", lambda: {"models": {"openai": {"gpt-6-luna": asdict(PRICE)}}}
    )
    for _ in range(5):
        _log(path, _completion(), kind="game")
    for _ in range(4):
        _log(path, _completion(input_tokens=420, output_tokens=16, reasoning_tokens=10))
    before = settings_api._ai_prices_payload(path)["models"]["openai"]["gpt-6-luna"]
    assert before["calibrated"] and not before["deck_name_calibrated"]
    assert before["deck_name_usd"] == pytest.approx((600 * 0.1 + 612 * 0.5) / 1e6)
    assert ai_prices.deck_name_cost(PRICE, False) == pytest.approx((600 * 0.1 + 12 * 0.5) / 1e6)

    _log(path, _completion(input_tokens=600, output_tokens=750, reasoning_tokens=None))
    status, body = settings_api.handle_post("/api/settings/ai/prices", {"provider": "openai"}, path)
    assert status == 200
    after = body["prices"]["models"]["openai"]["gpt-6-luna"]
    assert after["deck_name_calibrated"] and after["calibrated"]
    assert after["deck_name_usd"] == pytest.approx((420 * 0.1 + 16 * 0.5) / 1e6)
    assert after["typical_usd"] == before["typical_usd"]


def test_settings_carry_the_saved_answer_counts(tmp_path):
    from mtga_tracker import settings_api

    path = _store(tmp_path)
    with sqlite3.connect(path) as conn:
        conn.execute(
            "INSERT INTO ai_reviews (kind, game_id, provider, model, prompt_version, status, "
            "reply_text, created_at) VALUES ('game', 'g1', 'openai', 'm', 1, 'plain', 'x', "
            "'2026-11-01T00:00:00')"
        )
    assert settings_api._ai_payload(path)["review_counts"] == {"game": 1}
    assert settings_api._ai_payload(None)["review_counts"] is None
