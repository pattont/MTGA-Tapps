"""Versions 54 and 55 were each used for capture in development databases."""

import sqlite3

import pytest

from mtga_tracker import combat_history, review_store
from mtga_tracker.analytics import AnalyticsStore


@pytest.mark.parametrize("source", ["pre54", "main54", "parser54", "main55", "parser55"])
def test_capture_upgrade_from_both_histories(source, monkeypatch):
    conn = sqlite3.connect(":memory:")
    steps = AnalyticsStore.migration_steps()
    cutoff = {"main54": 54, "main55": 55, "parser55": 54}.get(source, 53)
    with monkeypatch.context() as setup:
        setup.setattr(
            AnalyticsStore, "migration_steps", lambda: [s for s in steps if s[0] <= cutoff]
        )
        AnalyticsStore.ensure_schema(conn)
    if cutoff >= 54:
        conn.execute("INSERT INTO review_reasons(label,side,created_at) VALUES ('Tempo','win','t')")
    else:
        conn.execute(
            "INSERT INTO review_reasons(label,side,created_at,hidden_loss,hidden_win) "
            "VALUES ('Tempo','win','t',1,0)"
        )
    if source.startswith("parser"):
        AnalyticsStore._capture_columns(conn)
        conn.execute("INSERT INTO schema_migrations VALUES (?, 'parser')", (cutoff + 1,))
        conn.execute("INSERT INTO live_status(id,updated_at,capture_json) VALUES (1,'t','{}')")
    # The current fresh-install baseline already has this column. An older
    # database only acquired it through main's version 55.
    if source != "main55":
        conn.execute("ALTER TABLE participants DROP COLUMN deck_ai_original")
    conn.commit()
    assert review_store.independent(conn) == (cutoff >= 54)
    assert ("capture_json" in columns(conn, "games")) == source.startswith("parser")

    # A failed backfill must leave a retriable v56, including any list conversion.
    def fail(_):
        raise RuntimeError("capture failure")

    with monkeypatch.context() as fault:
        fault.setattr(combat_history, "recover", fail)
        with pytest.raises(RuntimeError, match="capture failure"):
            AnalyticsStore.ensure_schema(conn)
    assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version=56").fetchone()
    assert review_store.independent(conn) == (source != "parser54")
    assert ("capture_json" in columns(conn, "games")) == source.startswith("parser")

    assert ("deck_ai_original" in columns(conn, "participants")) == (source != "parser55")
    AnalyticsStore.ensure_schema(conn)
    monkeypatch.setattr(combat_history, "recover", fail)
    AnalyticsStore.ensure_schema(conn)
    assert review_store.independent(conn)
    assert conn.execute("SELECT side,label,hidden FROM review_reasons").fetchall() == [
        ("win", "Tempo", 0)
    ]
    assert "deck_ai_original" in columns(conn, "participants")
    assert "capture_json" in columns(conn, "games")
    assert "capture_json" in columns(conn, "live_status")
    assert "combat_evidence" in columns(conn, "game_participant_stats")
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version=56").fetchone()
    if source.startswith("parser"):
        assert conn.execute("SELECT capture_json FROM live_status").fetchone() == ("{}",)
    AnalyticsStore(None)._upsert_live_status(
        conn, {"updated_at": "t", "in_game": 1, "capture_json": '{"summarized":1}'}
    )
    assert conn.execute("SELECT capture_json FROM live_status").fetchone() == ('{"summarized":1}',)
    conn.close()


def columns(conn, table):
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
