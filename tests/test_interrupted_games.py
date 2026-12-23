"""Partial-game cleanup uses the same evidence at startup and in Database Health."""

import sqlite3
from datetime import datetime, timedelta

import pytest

from mtga_tracker import dashboard, db_audit, interrupted_games as recovery
from mtga_tracker.analytics import AnalyticsStore
from tests.test_tracker_combat_winner import make_tracker


SESSION = "previous"
MATCH = SESSION + ":match:1"
GAME = MATCH + ":game:2"
START = "2026-12-19T21:16:48"
LAST = "2026-12-19T21:18:06"


@pytest.fixture
def history(tmp_path, monkeypatch):
    monkeypatch.setattr(AnalyticsStore, "CONSOLE_LOG_RETENTION_DAYS", 100_000)
    path = tmp_path / "history.sqlite3"
    store = AnalyticsStore(path)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO tracker_sessions(id, started_at, runtime_seconds) VALUES (?, ?, 78)",
            (SESSION, START),
        )
        conn.executemany(
            "INSERT INTO console_logs(session_id,created_at,match_started_at,text) VALUES (?,?,?,?)",
            [
                (SESSION, START, None, "Ready"),
                (SESSION, START, START, "GAME STARTED"),
                (SESSION, LAST, START, "Turn 5 - YOUR TURN"),
            ],
        )
        conn.executemany(
            """INSERT INTO game_events(session_id, match_id, game_id, event_time,
               turn_number, text, visible, event_subtype) VALUES (?, ?, ?, ?, 5, 'draw', ?, ?)""",
            [(SESSION, MATCH, GAME, LAST, 1, "move"), ("", None, GAME, LAST, 0, "untap")],
        )
    yield path, conn
    store.close()


def live(conn, age=0, active=True):
    with conn:
        conn.execute(
            """INSERT OR REPLACE INTO live_status
               (id, session_id, updated_at, in_game, game_id, match_id)
               VALUES (1, ?, ?, ?, ?, ?)""",
            (
                SESSION,
                (datetime.now() - timedelta(seconds=age)).isoformat(),
                active,
                GAME if active else None,
                MATCH if active else None,
            ),
        )


def test_health_scan_then_startup_with_a_saved_bo3_game(history):
    path, conn = history
    saved = MATCH + ":game:1"
    with conn:
        conn.execute(
            "INSERT INTO matches(id,session_id,best_of,games_played) VALUES (?,?,3,1)",
            (MATCH, SESSION),
        )
        conn.execute(
            """INSERT INTO games(id,session_id,match_id,game_number,started_at,ended_at,
               duration_seconds,outcome,total_turns,player_turns,opponent_turns) VALUES (?,?,?,1,
               '2026-12-19T21:14:00','2026-12-19T21:16:00',120,'win',8,4,4)""",
            (saved, SESSION, MATCH),
        )
        conn.execute("UPDATE tracker_sessions SET games_played=1,wins=1,runtime_seconds=198")
        conn.execute(
            """INSERT INTO console_logs(session_id,created_at,match_started_at,text)
               VALUES (?, '2026-12-19T21:16:00','2026-12-19T21:14:00','GAME ENDED - YOU WON')""",
            (SESSION,),
        )
        for game in (GAME, saved):
            conn.execute("INSERT INTO game_turns(game_id,turn_number) VALUES (?,1)", (game,))
            conn.execute(
                "INSERT INTO replay_bookmarks(game_id,created_at,pending) VALUES (?,?,1)",
                (game, LAST),
            )
            conn.execute(
                """INSERT INTO raw_game_payloads(session_id,game_id,created_at,payload_json)
                   VALUES (?,?,?,'{}')""",
                (SESSION, game, LAST),
            )
        conn.execute(
            """INSERT INTO raw_game_payloads(session_id,created_at,payload_json)
               VALUES (?,?,'{}')""",
            (SESSION, LAST),
        )
        conn.execute(
            """INSERT INTO rank_snapshots(session_id,game_id,match_id,captured_at,season_ordinal,
               rank_class,rank_level,rank_step,rank_steps) VALUES (?,?,?,?,1,'Gold',1,1,6)""",
            (SESSION, GAME, MATCH, LAST),
        )
    live(conn, age=300)
    report = dashboard.audit_report(path)
    assert report["by_code"] == [{"code": "INTERRUPTED_GAME", "count": 1}]
    (finding,) = report["findings"]
    assert finding["row_id"] == GAME and finding["repairable"]
    assert "turn 5" in finding["message"]
    assert finding["current_value"] == "2 events"
    assert conn.execute("SELECT COUNT(*) FROM game_events").fetchone() == (2,)

    tracker = make_tracker()
    tracker._console_db_path = path
    tracker._recover_interrupted_games()
    tracker._recover_interrupted_games()
    tracker.analytics.close()
    (backup,) = tmp_backups(path)
    with sqlite3.connect(backup) as copy:
        assert copy.execute("SELECT COUNT(*) FROM game_events").fetchone() == (2,)
        assert copy.execute("SELECT COUNT(*) FROM replay_bookmarks").fetchone() == (2,)
    assert conn.execute("SELECT id FROM games").fetchall() == [(saved,)]
    assert conn.execute("SELECT id,games_played FROM matches").fetchall() == [(MATCH, 1)]
    assert conn.execute("SELECT game_id FROM game_turns").fetchall() == [(saved,)]
    assert conn.execute("SELECT game_id FROM replay_bookmarks").fetchall() == [(saved,)]
    assert set(conn.execute("SELECT game_id FROM raw_game_payloads")) == {(saved,), (None,)}
    assert conn.execute("SELECT game_id,match_id FROM rank_snapshots").fetchall() == [(None, MATCH)]
    for table in ("game_events", "deleted_games"):
        assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone() == (0,)
    assert not conn.execute("SELECT 1 FROM live_status WHERE game_id=?", (GAME,)).fetchone()
    assert conn.execute(
        "SELECT text FROM console_logs WHERE session_id=? ORDER BY id", (SESSION,)
    ).fetchall() == [("Ready",), ("GAME ENDED - YOU WON",)]
    assert conn.execute(
        "SELECT runtime_seconds,games_played,wins FROM tracker_sessions WHERE id=?", (SESSION,)
    ).fetchone() == (120, 1, 1)
    assert not dashboard.audit_report(path)["findings"]


def tmp_backups(path):
    return list(path.parent.glob("*.backup.*.interrupted"))


@pytest.mark.parametrize("active", [True, False])
def test_an_online_session_is_never_an_interruption(history, active):
    path, conn = history
    live(conn, active=active)
    assert not dashboard.audit_report(path)["findings"]
    assert db_audit.repair_database(path).repaired_count == 0
    assert recovery.recover(conn, "new") == 0
    assert not tmp_backups(path)
    assert conn.execute("SELECT COUNT(*) FROM game_events").fetchone() == (2,)
    live(conn, age=300)
    assert recovery.recover(conn, "new") == 1


@pytest.mark.parametrize(
    "kind", ["replay_end", "console_end", "tombstone", "result_counted", "current"]
)
def test_protect_result_evidence_and_current_session(history, kind):
    path, conn = history
    with conn:
        if kind == "replay_end":
            conn.execute("UPDATE game_events SET event_subtype='game_end' WHERE visible=0")
        if kind == "console_end":
            conn.execute(
                "INSERT INTO console_logs(session_id,created_at,match_started_at,text) VALUES (?,?,?,'GAME ENDED - YOU WON')",
                (SESSION, LAST, START),
            )
        if kind == "tombstone":
            conn.execute(
                "INSERT INTO deleted_games(game_id,session_id,deleted_at) VALUES (?,?,?)",
                (GAME, SESSION, LAST),
            )
        if kind == "result_counted":
            conn.execute("UPDATE tracker_sessions SET games_played=1,losses=1")
    assert recovery.recover(conn, SESSION if kind == "current" else "new") == 0
    assert not tmp_backups(path)
    assert conn.execute("SELECT COUNT(*) FROM game_events").fetchone() == (2,)
    if kind == "console_end":
        assert dashboard.audit_report(path)["by_code"] == [
            {"code": "MISSING_COMPLETED_GAME_RECORD", "count": 1}
        ]
        assert db_audit.repair_database(path).repaired_count == 1
        assert conn.execute("SELECT outcome FROM games").fetchone() == ("win",)


@pytest.mark.parametrize("evidence", ["old", "opening", "silent", "bookmark"])
def test_audit_repair_is_idempotent_and_backed_up(history, evidence):
    path, conn = history
    with conn:
        if evidence == "old":
            conn.execute("DELETE FROM console_logs")
        if evidence == "silent":
            conn.execute("DELETE FROM game_events WHERE visible=1")
        if evidence in ("opening", "bookmark"):
            conn.execute("DELETE FROM game_events")
        if evidence == "bookmark":
            conn.execute(
                "INSERT INTO replay_bookmarks(game_id,created_at,pending) VALUES (?,?,1)",
                (GAME, LAST),
            )
    result = db_audit.repair_database(path, backup=True)
    assert result.repaired_count == 1
    with sqlite3.connect(result.backup_path) as copy:
        assert copy.execute("SELECT runtime_seconds FROM tracker_sessions").fetchone() == (78,)
    assert conn.execute("SELECT runtime_seconds FROM tracker_sessions").fetchone() == (0,)
    assert not conn.execute("SELECT * FROM game_events").fetchall()
    assert not conn.execute("SELECT * FROM replay_bookmarks").fetchall()
    assert not conn.execute(
        "SELECT * FROM console_logs WHERE match_started_at IS NOT NULL"
    ).fetchall()
    assert not conn.execute("SELECT * FROM games").fetchall()
    assert db_audit.repair_database(path).repaired_count == 0


def test_failed_backup_and_failed_cleanup_can_be_retried(history, monkeypatch):
    path, conn = history

    def fail(*args):
        raise OSError("no space")

    with monkeypatch.context() as patch:
        patch.setattr(recovery, "online_backup", fail)
        tracker = make_tracker()
        tracker._console_db_path = path
        tracker._recover_interrupted_games()
        tracker.analytics.close()
    assert not tmp_backups(path)
    conn.execute(
        "CREATE TRIGGER fail BEFORE DELETE ON console_logs BEGIN SELECT RAISE(ABORT,'no space'); END"
    )
    with pytest.raises(sqlite3.IntegrityError):
        recovery.recover(conn, "new")
    assert conn.execute("SELECT COUNT(*) FROM game_events").fetchone() == (2,)
    conn.execute("DROP TRIGGER fail")
    assert recovery.recover(conn, "new") == 1


def test_result_arriving_between_scan_and_repair_is_preserved(history, monkeypatch):
    path, conn = history
    backup = recovery.online_backup

    def finish_during_backup(path, tag):
        snapshot = backup(path, tag)
        with conn:
            conn.execute("UPDATE game_events SET event_subtype='game_end' WHERE visible=0")
        return snapshot

    monkeypatch.setattr(recovery, "online_backup", finish_during_backup)
    result = db_audit.repair_database(path)
    assert result.backup_path.is_file()
    assert result.repaired_count == 0
    assert conn.execute("SELECT COUNT(*) FROM game_events").fetchone() == (2,)
    assert conn.execute("SELECT runtime_seconds FROM tracker_sessions").fetchone() == (78,)


def test_silent_event_after_opening_and_anonymous_live_row(history):
    path, conn = history
    live(conn)
    with conn:
        conn.execute("UPDATE live_status SET session_id=NULL")
        conn.execute("DELETE FROM game_events WHERE visible=1")
        conn.execute("DELETE FROM console_logs WHERE created_at=?", (LAST,))
    assert recovery.find(conn) == []
    live(conn, age=300)
    assert recovery.recover(conn, "new") == 1
    assert not dashboard.audit_report(path)["findings"]


def test_later_crashes_after_watermark_and_backup_rotation(history):
    path, conn = history
    manual = path.with_name(path.name + ".backup.manual.interrupted")
    other = path.with_name("other.sqlite3.backup.20200101000000000000.interrupted")
    manual.touch()
    other.touch()
    assert recovery.recover(conn, "new") == 1
    for i in range(3):
        session = f"next-{i}"
        with conn:
            conn.execute(
                "INSERT INTO tracker_sessions(id,started_at) VALUES (?,?)", (session, START)
            )
            conn.execute(
                "INSERT INTO game_events(session_id,game_id,event_time,text) VALUES (?,?,?,?)",
                (session, f"{session}:match:1:game:1", LAST, "Draw"),
            )
        assert recovery.recover(conn, "new") == 1
        assert recovery.recover(conn, "new") == 0
    assert manual.is_file() and other.is_file()
    assert len(set(tmp_backups(path)) - {manual, other}) == recovery.BACKUPS_KEPT
