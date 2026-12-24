import json
import sqlite3

from mtga_tracker import dashboard, habits
from mtga_tracker.analytics import AnalyticsStore


def _history(tmp_path):
    db = tmp_path / "habits.db"
    with sqlite3.connect(db) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute("INSERT INTO tracker_sessions (id, started_at) VALUES ('s','2026-12-19')")
        conn.execute("INSERT INTO matches (id,session_id,format) VALUES ('m','s','Play')")
        for i, (start, outcome) in enumerate(
            [
                ("19T23:30", "win"),
                ("20T00:00", "loss"),
                ("20T04:30", "draw"),
                ("20T05:00", "win"),
                ("20T05:35", "loss"),
                ("20T06:05", "win"),
                ("20T06:35", "loss"),
                ("20T08:05", "win"),  # exactly an hour since the last game ended
                ("20T12:00", "win"),
                ("20T17:00", "draw"),
                ("20T22:00", "win"),
                ("20T22:30", "loss"),
            ]
        ):
            conn.execute(
                "INSERT INTO games (id,session_id,match_id,started_at,duration_seconds,outcome)"
                " VALUES (?,'s','m',?,1800,?)",
                (str(i), f"2026-12-{start}:00", outcome),
            )
            conn.execute(
                "INSERT INTO participants (id,game_id,seat_id,role,deck_name)"
                " VALUES (?,?,1,'player',?)",
                (str(i), str(i), "Test" if i != 11 else "Other"),
            )
    return db


def test_habits_schedule_and_filtered_games(tmp_path):
    db = _history(tmp_path)
    filters = dict(deck="Test", fmt="Play", since="2026-12-20")
    cells = habits.read(db, **filters)["cells"]
    assert [row["games"] for row in cells] == [5, 1, 1, 3]
    assert cells[3] == dict(weekday=0, bucket=3, games=3, wins=1, losses=1)
    assert cells[2]["wins"] == cells[2]["losses"] == 0
    rows = habits.read(db, (0, 3), **filters)["games"]
    assert [r["game_id"] for r in rows] == ["10", "2", "1"]
    with sqlite3.connect(db) as conn:
        schedule = dashboard._schedule_rows(conn, *dashboard._games_filter(**filters, days=None))
    for cell, row in zip(cells, schedule["by_time_of_day"]):
        assert all(cell[k] == row[k] for k in ("games", "wins", "losses", "bucket"))


def test_play_time_resets_at_midnight_and_after_break(tmp_path):
    rows = habits.read(_history(tmp_path), deck="Test")["playing"]
    assert [row["games"] for row in rows] == [7, 1, 1, 1, 1]
    assert rows[0]["losses"] == 1
    assert rows[-1]["losses"] == 1


def test_habits_cache_separates_drilldowns(tmp_path):
    db = _history(tmp_path)

    def get(**query):
        return habits.handle_get("/api/habits", {k: [v] for k, v in query.items()}, db)

    assert get(weekday="7", bucket="3")[0] == 400
    assert get(weekday="0")[0] == 400
    assert len(json.loads(get()[1])["cells"]) == 5
    assert len(json.loads(get(weekday="0", bucket="3")[1])["games"]) == 4
    assert len(json.loads(get(weekday="6", bucket="3")[1])["games"]) == 1
    assert json.loads(get(deck="Absent")[1]) == {"cells": [], "playing": []}
