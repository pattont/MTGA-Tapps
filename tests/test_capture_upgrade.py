"""Migration 54 meant two different things in the pre-integration builds."""

import sqlite3

import pytest

from mtga_tracker import combat_history, review_store
from mtga_tracker.analytics import AnalyticsStore


@pytest.mark.parametrize("source", ["pre54", "main54", "parser54"])
def test_capture_upgrade_from_both_histories(source, monkeypatch):
    conn = sqlite3.connect(":memory:")
    steps = AnalyticsStore.migration_steps()
    cutoff = 54 if source == "main54" else 53
    with monkeypatch.context() as setup:
        setup.setattr(
            AnalyticsStore, "migration_steps", lambda: [s for s in steps if s[0] <= cutoff]
        )
        AnalyticsStore.ensure_schema(conn)
    if source == "main54":
        conn.execute("INSERT INTO review_reasons(label,side,created_at) VALUES ('Tempo','win','t')")
    else:
        conn.execute(
            "INSERT INTO review_reasons(label,side,created_at,hidden_loss,hidden_win) "
            "VALUES ('Tempo','win','t',1,0)"
        )
    if source == "parser54":
        AnalyticsStore._capture_columns(conn)
        conn.execute("INSERT INTO schema_migrations VALUES (54, 'parser')")
        conn.execute("INSERT INTO live_status(id,updated_at,capture_json) VALUES (1,'t','{}')")
    conn.commit()
    assert review_store.independent(conn) == (source == "main54")
    assert ("capture_json" in columns(conn, "games")) == (source == "parser54")

    # A failed backfill must leave a retriable v55, including any list conversion.
    def fail(_):
        raise RuntimeError("capture failure")

    with monkeypatch.context() as fault:
        fault.setattr(combat_history, "recover", fail)
        with pytest.raises(RuntimeError, match="capture failure"):
            AnalyticsStore.ensure_schema(conn)
    assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version=55").fetchone()
    assert review_store.independent(conn) == (source != "parser54")
    assert ("capture_json" in columns(conn, "games")) == (source == "parser54")

    AnalyticsStore.ensure_schema(conn)
    monkeypatch.setattr(combat_history, "recover", fail)
    AnalyticsStore.ensure_schema(conn)
    assert review_store.independent(conn)
    assert conn.execute("SELECT side,label,hidden FROM review_reasons").fetchall() == [
        ("win", "Tempo", 0)
    ]
    assert "capture_json" in columns(conn, "games")
    assert "capture_json" in columns(conn, "live_status")
    assert "combat_evidence" in columns(conn, "game_participant_stats")
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version=55").fetchone()
    if source == "parser54":
        assert conn.execute("SELECT capture_json FROM live_status").fetchone() == ("{}",)
    conn.close()


def columns(conn, table):
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
