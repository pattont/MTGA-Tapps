"""Saved Second Opinion answers (ai_reviews.py)."""

import sqlite3

import pytest

from mtga_tracker import ai_reviews, ai_usage, backup, dashboard
from mtga_tracker.ai_prices import ModelPrice
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.deck_llm import Completion

PRICE = ModelPrice(0.1, 0.5, None, True, None, None, None, "models.dev", "2026-12-01T00:00:00")
REPLY = {"verdict": "Lost the race on turn 6.", "moments": [], "takeaways": []}


def _store(tmp_path, name="t.sqlite3"):
    path = tmp_path / name
    AnalyticsStore(path).connect().close()
    return path


def _usage(path):
    completion = Completion(
        text="{}",
        input_tokens=3512,
        output_tokens=1684,
        reasoning_tokens=900,
        cached_tokens=None,
        reported=True,
        finish_reason="stop",
        error=None,
        provider="openai",
        model="gpt-6-luna",
        requests=1,
        input_chars=13_300,
    )
    return ai_usage.log_usage(
        path,
        kind="game",
        provider="openai",
        model="gpt-6-luna",
        local=False,
        completion=completion,
        input_chars=13_300,
        price=PRICE,
    )


def _save(path, *, kind="game", game_id="g1", usage_id=None, text="plain words", **extra):
    values = dict(
        kind=kind,
        provider="openai",
        model="gpt-6-luna",
        prompt_version=1,
        status="structured" if kind == "game" else "plain",
        reply_text=text,
        reply_json=REPLY if kind == "game" else None,
        input_chars=13_300,
        cut_level=0,
        usage_id=usage_id,
        game_id=game_id,
        question="Keep or mulligan?",
        scope={"turns": 9},
    )
    values.update(extra)
    return ai_reviews.save_review(path, **values)


def test_round_trip_with_the_usage_join(tmp_path):
    path = _store(tmp_path)
    usage_id = _usage(path)
    review_id = _save(path, usage_id=usage_id)
    [row] = ai_reviews.list_reviews(path, kind="game", game_id="g1")
    assert row["id"] == review_id
    assert row["reply"] == REPLY
    assert row["status"] == "structured"
    assert row["question"] == "Keep or mulligan?"
    assert row["scope"] == {"turns": 9}
    assert row["provider_label"] == "OpenAI (ChatGPT)"
    assert row["local"] is False
    assert row["usage"]["input_tokens"] == 3512
    assert row["usage"]["output_tokens"] == 1684
    assert row["usage"]["reasoning_tokens"] == 900
    assert row["usage"]["reported"] is True
    assert row["usage"]["cost_usd"] == pytest.approx((3512 * 0.1 + 1684 * 0.5) / 1e6)


def test_newest_first_and_without_usage(tmp_path):
    path = _store(tmp_path)
    first = _save(path, text="first")
    second = _save(path, text="second")
    _save(path, game_id="other")
    rows = ai_reviews.list_reviews(path, kind="game", game_id="g1")
    assert [row["id"] for row in rows] == [second, first]
    assert rows[0]["usage"] is None


def test_remove_one_kind_keeps_the_others_and_the_usage_log(tmp_path):
    path = _store(tmp_path)
    usage_id = _usage(path)
    _save(path, usage_id=usage_id)
    _save(path, game_id="g2")
    _save(path, kind="losses", game_id=None, own_deck="Deck A")
    assert ai_reviews.counts(path) == {"game": 2, "losses": 1}
    assert ai_reviews.remove(path, kind="game") == 2
    assert ai_reviews.counts(path) == {"losses": 1}
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM ai_usage").fetchone()[0] == 1
    [kept] = ai_reviews.list_reviews(path, kind="losses")
    assert ai_reviews.remove(path, review_id=kept["id"]) == 1
    _save(path)
    assert ai_reviews.remove(path, all_=True) == 1
    assert ai_reviews.counts(path) == {}
    with pytest.raises(ValueError):
        ai_reviews.remove(path)
    with pytest.raises(ValueError):
        ai_reviews.remove(path, kind="poems")


def test_a_reset_deletes_the_answers_and_keeps_the_usage(tmp_path):
    path = _store(tmp_path)
    _save(path, usage_id=_usage(path))
    dashboard.reset_database(path, arena_probe=lambda: False)
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM ai_reviews").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM ai_usage").fetchone()[0] == 1


def test_merge_adds_the_backups_answers_once(tmp_path):
    local = _store(tmp_path, "local.sqlite3")
    snapshot = _store(tmp_path, "snapshot.sqlite3")
    _save(snapshot, usage_id=_usage(snapshot), text="from the laptop")
    _save(snapshot, game_id="g2", text="another")
    with sqlite3.connect(snapshot) as conn:
        created = conn.execute("SELECT created_at FROM ai_reviews WHERE game_id = 'g1'").fetchone()
    # The same answer is already here: the local copy is kept.
    _save(local, text="local copy")
    with sqlite3.connect(local) as conn:
        conn.execute("UPDATE ai_reviews SET created_at = ?", created)
    conn = sqlite3.connect(local)
    try:
        counts = backup.merge_snapshot_into(conn, snapshot)
        assert counts["ai_reviews"] == 1
        assert backup.merge_snapshot_into(conn, snapshot)["ai_reviews"] == 0
        rows = conn.execute(
            "SELECT game_id, reply_text, usage_id FROM ai_reviews ORDER BY id"
        ).fetchall()
        assert rows == [("g1", "local copy", None), ("g2", "another", None)]
        # Usage is never merged.
        assert conn.execute("SELECT COUNT(*) FROM ai_usage").fetchone()[0] == 0
    finally:
        conn.close()


def test_without_the_tables_writes_answer_not_ready_and_reads_are_empty(tmp_path):
    path = tmp_path / "old.sqlite3"
    sqlite3.connect(path).execute("CREATE TABLE games (id TEXT)").connection.close()
    with pytest.raises(ai_reviews.NotReady) as raised:
        _save(path)
    assert raised.value.status == 409
    with pytest.raises(ai_reviews.NotReady):
        ai_reviews.remove(path, kind="game")
    assert ai_reviews.list_reviews(path, kind="game", game_id="g1") == []
    assert ai_reviews.counts(path) == {}


def test_a_busy_database_answers_busy(tmp_path):
    path = _store(tmp_path)
    blocker = sqlite3.connect(path, isolation_level=None)
    blocker.execute("BEGIN IMMEDIATE")
    try:
        original = ai_reviews.WRITE_WAIT_SECONDS
        ai_reviews.WRITE_WAIT_SECONDS = 0.1
        with pytest.raises(ai_reviews.DatabaseBusy) as raised:
            _save(path)
        assert raised.value.status == 503
    finally:
        ai_reviews.WRITE_WAIT_SECONDS = original
        blocker.execute("ROLLBACK")
        blocker.close()


def test_latest_for_games_takes_the_newest_answer_of_each_game(tmp_path):
    path = _store(tmp_path)
    _save(path, text="old")
    newest = _save(path, text="new")
    _save(path, game_id="g2", text="other")
    _save(path, kind="losses", game_id="g3", own_deck="Deck A")
    with sqlite3.connect(path) as conn:
        found = ai_reviews.latest_for_games(conn, ["g1", "g2", "g3", "missing"])
    assert set(found) == {"g1", "g2"}
    assert found["g1"]["id"] == newest
