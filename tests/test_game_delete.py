"""Deleting games and decks (game_delete.py, migration 49): every row a game
owns, whole matches, tombstones (merge, audit, a running tracker), the live
refusals, the backup first, and the routes. Made-up names only."""

import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from mtga_tracker import backup, dashboard, game_delete
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.db_audit import audit_database
from tests.test_review import _db, _g
from tests.test_sideboard_plans import _request

NOW = datetime(2026, 12, 3, 12, 0, 0)


def _fresh(tmp_path, name="fresh.sqlite3"):
    path = tmp_path / name
    AnalyticsStore(path).connect().close()
    return path


def _schema(conn):
    tables = {}
    for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'"):
        tables[table] = [row for row in conn.execute(f"PRAGMA table_info({table})")]
    return tables


# --- the lists cover the schema -------------------------------------------------------


def test_every_table_with_a_game_participant_or_match_column_is_handled(tmp_path):
    """A new table with a game_id, a participant id or a match_id must be
    sorted into one of game_delete's lists, or deleted games leave rows."""
    with sqlite3.connect(_fresh(tmp_path)) as conn:
        schema = _schema(conn)
    handled = (
        set(game_delete.GAME_TABLES)
        | set(game_delete.PARTICIPANT_TABLES)
        | set(game_delete.UNLINKED_TABLES)
        | set(game_delete.CORE_TABLES)
        | set(game_delete.NOT_GAME_ROWS)
    )
    missing = []
    for table, columns in schema.items():
        names = {column[1] for column in columns}
        has_game = "game_id" in names
        has_participant = any(name.endswith("participant_id") for name in names)
        has_match = "match_id" in names
        if (has_game or has_participant or has_match) and table not in handled:
            missing.append(table)
        if has_participant and not has_game and table not in handled:
            missing.append(table)
        if (
            has_match
            and not has_game
            and table not in set(game_delete.CORE_TABLES) | set(game_delete.NOT_GAME_ROWS)
        ):
            missing.append(table)
    assert missing == []
    # Every listed table exists (a renamed table would otherwise be skipped).
    for table in handled:
        assert table in schema, table
    # The participant-only tables really are keyed by participant_id.
    for table in game_delete.PARTICIPANT_TABLES:
        assert "participant_id" in {column[1] for column in schema[table]}
    for table in game_delete.MATCH_TABLES:
        assert {"game_id", "match_id"} <= {column[1] for column in schema[table]}


def test_the_tombstone_table_is_reset_and_skipped_by_merges():
    assert game_delete.TOMBSTONE_TABLE in dashboard.RESET_TABLES
    assert game_delete.TOMBSTONE_TABLE not in dashboard.RESET_KEPT_TABLES
    assert game_delete.TOMBSTONE_TABLE in backup.MERGE_SKIP_TABLES


def test_migration_49_adds_the_tombstone_table(tmp_path):
    path = _fresh(tmp_path)
    with sqlite3.connect(path) as conn:
        conn.execute(f"DROP TABLE {game_delete.TOMBSTONE_TABLE}")
        conn.execute("DELETE FROM schema_migrations WHERE version = 49")
    AnalyticsStore(path).connect().close()
    with sqlite3.connect(path) as conn:
        assert game_delete.table_ready(conn)
        assert (
            conn.execute("SELECT COUNT(*) FROM schema_migrations WHERE version = 49").fetchone()[0]
            == 1
        )


# --- one row in every table, for two games ----------------------------------------------


def _fill_value(column_type):
    kind = (column_type or "").upper()
    if "INT" in kind or "REAL" in kind or "NUM" in kind:
        return 0
    return "x"


def _row_for(conn, table, values):
    """Insert one row into ``table`` with ``values``, filling every other
    NOT NULL column without a default."""
    columns = list(conn.execute(f"PRAGMA table_info({table})"))
    names = {column[1] for column in columns}
    row = {key: value for key, value in values.items() if key in names}
    for _cid, name, column_type, notnull, default, pk in columns:
        if name in row or pk == 1 and "INT" in (column_type or "").upper():
            continue
        if notnull and default is None:
            row[name] = _fill_value(column_type) if not pk else f"{table}-{values.get('game_id')}"
    marks = ",".join("?" * len(row))
    conn.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({marks})", list(row.values()))


def _bo3_db(tmp_path):
    """Match m-bo3 (three games of a Bo3), a Bo1 x1 and a game of another deck."""
    return _db(
        tmp_path,
        [
            _g("g1", "2026-11-20T10:00:00", "win", match="m-bo3", best_of=3, number=1),
            _g("g2", "2026-11-20T10:15:00", "loss", match="m-bo3", best_of=3, number=2),
            _g("g3", "2026-11-20T10:30:00", "win", match="m-bo3", best_of=3, number=3),
            _g("x1", "2026-11-21T10:00:00", "win"),
            _g("o1", "2026-11-22T10:00:00", "loss", deck="Other Deck"),
        ],
        name="delete.sqlite3",
    )


def _fill_every_table(db_path):
    with sqlite3.connect(db_path) as conn:
        for game_id in ("g2", "x1"):
            participant = f"p-{game_id}"
            match_id = conn.execute(
                "SELECT match_id FROM games WHERE id = ?", (game_id,)
            ).fetchone()[0]
            for table in game_delete.GAME_TABLES:
                _row_for(
                    conn,
                    table,
                    {
                        "game_id": game_id,
                        "participant_id": participant,
                        "session_id": "s",
                        "match_id": match_id,
                        "reason": "Flood",
                        "kind": "game",
                    },
                )
            _row_for(
                conn, "participant_commanders", {"participant_id": participant, "card_name": "C"}
            )
            _row_for(
                conn,
                "rank_snapshots",
                {
                    "game_id": game_id,
                    "match_id": match_id,
                    "session_id": "s",
                    "captured_at": game_id,
                },
            )
            # A row of the match between its games.
            _row_for(
                conn,
                "game_events",
                {"game_id": None, "match_id": match_id, "session_id": "s", "text": "between"},
            )


def _game_rows(conn, game_id):
    found = {}
    for table in game_delete.GAME_TABLES:
        found[table] = conn.execute(
            f"SELECT COUNT(*) FROM {table} WHERE game_id = ?", (game_id,)
        ).fetchone()[0]
    return found


def test_delete_games_removes_every_row_of_the_whole_match(tmp_path):
    db_path = _bo3_db(tmp_path)
    _fill_every_table(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE tracker_sessions SET games_played = 5, wins = 3, losses = 2 WHERE id = 's'"
        )
        doomed = game_delete.expand_to_matches(conn, ["g2"])
        assert doomed == ["g1", "g2", "g3"]
        counts = game_delete.delete_games(conn, doomed, now=NOW)
        conn.commit()
        assert counts == {"games": 3, "matches": 1, "sessions": 1}
        assert all(count == 0 for count in _game_rows(conn, "g2").values())
        # The other game keeps every row.
        assert all(count == 1 for count in _game_rows(conn, "x1").values())
        assert (
            conn.execute("SELECT COUNT(*) FROM participants WHERE game_id LIKE 'g%'").fetchone()[0]
            == 0
        )
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM participant_commanders WHERE participant_id = 'p-g2'"
            ).fetchone()[0]
            == 0
        )
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM participant_commanders WHERE participant_id = 'p-x1'"
            ).fetchone()[0]
            == 1
        )
        assert conn.execute("SELECT id FROM matches ORDER BY id").fetchall() == [
            ("m-o1",),
            ("m-x1",),
        ]
        # The match's rows between games go; the other match's stay.
        assert conn.execute(
            "SELECT match_id FROM game_events WHERE game_id IS NULL ORDER BY match_id"
        ).fetchall() == [("m-x1",)]
        # The rank snapshot stays, without its game.
        assert conn.execute(
            "SELECT game_id, match_id FROM rank_snapshots ORDER BY game_id"
        ).fetchall() == [(None, None), ("x1", "m-x1")]
        # Tombstones, one a game, with what the session counted.
        assert conn.execute(
            "SELECT game_id, match_id, session_id, outcome FROM deleted_games ORDER BY game_id"
        ).fetchall() == [
            ("g1", "m-bo3", "s", "win"),
            ("g2", "m-bo3", "s", "loss"),
            ("g3", "m-bo3", "s", "win"),
        ]
        assert conn.execute(
            "SELECT games_played, wins, losses, draws, unknown_results FROM tracker_sessions"
        ).fetchone() == (2, 1, 1, 0, 0)


def test_a_match_that_keeps_games_is_counted_again(tmp_path):
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE matches SET games_played = 3 WHERE id = 'm-bo3'")
        game_delete.delete_games(conn, ["g3"], tombstone=False)
        assert conn.execute("SELECT games_played FROM matches WHERE id = 'm-bo3'").fetchone() == (
            2,
        )
        assert conn.execute("SELECT COUNT(*) FROM deleted_games").fetchone()[0] == 0


def test_ids_that_are_no_game_are_left_out(tmp_path):
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        assert game_delete.expand_to_matches(conn, ["x1", "nope", ""]) == ["x1"]
        assert game_delete.unknown_games(conn, ["x1", "nope"]) == ["nope"]


def test_the_frozen_last_game_is_cleared_when_deleted(tmp_path):
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO live_status (id, updated_at, in_game, last_game_json) VALUES (1, ?, 0, ?)",
            ("2026-01-01T00:00:00", json.dumps({"game_id": "x1", "match_id": "m-x1"})),
        )
        game_delete.delete_games(conn, ["x1"])
        assert conn.execute("SELECT last_game_json FROM live_status").fetchone() == (None,)


# --- the old helpers use the one list ---------------------------------------------------


def test_the_purge_migration_helper_deletes_every_row_and_empty_sessions(tmp_path):
    db_path = _bo3_db(tmp_path)
    _fill_every_table(db_path)
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore._delete_games_and_recompute_sessions(conn, {"g1", "g2", "g3", "x1", "o1"})
        assert all(count == 0 for count in _game_rows(conn, "x1").values())
        assert conn.execute("SELECT COUNT(*) FROM tracker_sessions").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM matches").fetchone()[0] == 0
        # Migrations write no tombstones: these modes are never saved again.
        assert conn.execute("SELECT COUNT(*) FROM deleted_games").fetchone()[0] == 0


def test_the_audit_deletes_an_empty_game_with_every_row_and_keeps_its_session(tmp_path):
    from mtga_tracker.db_audit import _delete_empty_game

    db_path = _bo3_db(tmp_path)
    _fill_every_table(db_path)
    with sqlite3.connect(db_path) as conn:
        assert _delete_empty_game(conn, "x1") == 1
        assert _delete_empty_game(conn, "x1") == 0
        assert all(count == 0 for count in _game_rows(conn, "x1").values())
        assert conn.execute("SELECT games_played FROM tracker_sessions").fetchone() == (4,)
        assert conn.execute("SELECT COUNT(*) FROM deleted_games").fetchone()[0] == 0


# --- live refusals ----------------------------------------------------------------------


def _live(db_path, *, in_game, updated=NOW, **fields):
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM live_status")
        columns = {"id": 1, "updated_at": updated.isoformat(), "in_game": int(in_game), **fields}
        conn.execute(
            f"INSERT INTO live_status ({','.join(columns)}) VALUES ({','.join('?' * len(columns))})",
            list(columns.values()),
        )


def _refusal(db_path, ids, now=NOW, **kwargs):
    with sqlite3.connect(db_path) as conn:
        return game_delete.live_refusal(conn, ids, now=now, **kwargs)


def test_a_stopped_tracker_never_blocks(tmp_path):
    db_path = _bo3_db(tmp_path)
    _live(db_path, in_game=True, match_id="m-bo3", updated=NOW - timedelta(minutes=5))
    assert _refusal(db_path, ["g1", "g2", "g3"]) is None


def test_the_match_being_played_is_refused(tmp_path):
    db_path = _bo3_db(tmp_path)
    _live(db_path, in_game=True, match_id="m-bo3", game_id="g4", deck_name="Mono-Green Ramp")
    assert "being played" in _refusal(db_path, ["g1", "g2", "g3"])
    assert _refusal(db_path, ["o1"]) is None
    # Deleting the deck on screen waits for the match too.
    assert "right now" in _refusal(db_path, ["o1"], deck_names=["Mono-Green Ramp"])


def test_a_bo3_between_games_is_refused_until_it_is_over(tmp_path):
    db_path = _db(
        tmp_path,
        [_g("b1", "2026-12-03T11:30:00", "win", match="m-b", best_of=3)],
        name="between.sqlite3",
    )
    _live(db_path, in_game=False)
    # Game 1 ended at 11:40: at noon game 2 may still come.
    assert "still being played" in _refusal(db_path, ["b1"])
    # Two hours on, it is over by match_results' rule.
    assert _refusal(db_path, ["b1"], now=NOW + timedelta(hours=2)) is None


def test_a_game_that_just_ended_is_refused(tmp_path):
    db_path = _db(tmp_path, [_g("j1", "2026-12-03T11:49:30", "win")], name="just.sqlite3")
    _live(db_path, in_game=False)
    assert "just ended" in _refusal(db_path, ["j1"])
    assert _refusal(db_path, ["j1"], now=NOW + timedelta(minutes=3)) is None


# --- the routes -------------------------------------------------------------------------


def _post(db_path, path, body):
    return game_delete.handle_post(path, body, db_path)


def test_the_games_preview_lists_the_whole_match(tmp_path):
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) VALUES ('g1', 'n', '', 't')"
        )
    status, body = _post(db_path, game_delete.GAMES_PREVIEW_PATH, {"game_ids": ["g2"]})
    assert status == 200, body
    assert [row["game_id"] for row in body["games"]] == ["g3", "g2", "g1"]
    assert [row["selected"] for row in body["games"]] == [False, True, False]
    assert body["asked"] == 1 and body["added"] == 2
    assert body["matches"] == 1 and body["bo3_matches"] == 1
    assert body["notes"] == 1
    assert body["blocked"] is None
    assert body["games"][0]["deck_name"] and body["games"][0]["format_label"]
    # A preview writes nothing.
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] == 5


def test_the_games_routes_refuse_bad_bodies_and_unknown_games(tmp_path):
    db_path = _bo3_db(tmp_path)
    assert _post(db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["g1"]})[0] == 400
    assert (
        _post(db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": [], "confirm": True})[0] == 400
    )
    assert (
        _post(db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": [3], "confirm": True})[0] == 400
    )
    status, body = _post(
        db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["g1", "nope"], "confirm": True}
    )
    assert status == 404 and body["missing"] == ["nope"]
    assert _post(db_path, game_delete.GAMES_PREVIEW_PATH, {"game_ids": ["nope"]})[0] == 404
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] == 5


def test_deleting_games_backs_up_first_and_answers_counts(tmp_path):
    db_path = _bo3_db(tmp_path)
    status, body = _post(
        db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["g1"], "confirm": True}
    )
    assert status == 200, body
    assert body["deleted"] == {"games": 3, "matches": 1, "sessions": 1}
    backup_path = Path(body["backup"]["path"])
    assert backup_path.is_file() and "pre-delete" in backup_path.name
    assert backup_path.parent == db_path.parent / backup.SAFETY_DIR_NAME
    with sqlite3.connect(db_path) as conn:
        assert [row[0] for row in conn.execute("SELECT id FROM games ORDER BY id")] == ["o1", "x1"]
    # The backup still holds them.
    preview = backup.inspect_backup(backup_path, db_path)
    assert preview["manifest"]["games"] == 5


def test_pre_delete_backups_keep_the_newest_three(tmp_path):
    db_path = _bo3_db(tmp_path)
    folder = db_path.parent / backup.SAFETY_DIR_NAME
    folder.mkdir()
    for index in range(4):
        (folder / f"pc-2026010{index}-000000-pre-delete{backup.BACKUP_SUFFIX}").write_bytes(b"")
    (folder / f"pc-20260101-000000-pre-update-1.0{backup.BACKUP_SUFFIX}").write_bytes(b"")
    backup.pre_delete_backup(db_path, keep=3)
    names = sorted(path.name for path in folder.iterdir())
    assert len([name for name in names if "pre-delete" in name]) == 3
    assert any("pre-update" in name for name in names)


def test_a_failed_backup_deletes_nothing(tmp_path, monkeypatch):
    db_path = _bo3_db(tmp_path)

    def broken(*_args, **_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(backup, "pre_delete_backup", broken)
    status, body = _post(
        db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["x1"], "confirm": True}
    )
    assert status == 500 and "disk full" in body["error"]
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] == 5


def test_a_live_match_is_refused_by_the_route(tmp_path):
    db_path = _bo3_db(tmp_path)
    _live(db_path, in_game=True, match_id="m-bo3", updated=datetime.now())
    status, body = _post(
        db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["g1"], "confirm": True}
    )
    assert status == 409 and "being played" in body["error"]
    status, body = _post(db_path, game_delete.GAMES_PREVIEW_PATH, {"game_ids": ["g1"]})
    assert status == 200 and "being played" in body["blocked"]
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] == 5
    assert not (db_path.parent / backup.SAFETY_DIR_NAME).exists()


def test_a_database_without_the_tombstones_is_not_ready(tmp_path):
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE deleted_games")
    status, body = _post(
        db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["x1"], "confirm": True}
    )
    assert status == 409 and "open the tracker" in body["error"]
    status, body = _post(db_path, game_delete.GAMES_PREVIEW_PATH, {"game_ids": ["x1"]})
    assert status == 200 and body["ready"] is False


def test_the_http_route_takes_local_json_only(tmp_path):
    db_path = _bo3_db(tmp_path)
    body = {"game_ids": ["x1"], "confirm": True}
    status, _ = _request(
        db_path, "POST", "/api/games/delete", body, headers={"Origin": "http://evil.example"}
    )
    assert status == 403
    status, _ = _request(
        db_path, "POST", "/api/games/delete", body, headers={"Content-Type": "text/plain"}
    )
    assert status == 403
    status, _ = _request(db_path, "POST", "/api/games/delete", raw=b"not json")
    assert status == 400
    status, answer = _request(db_path, "POST", "/api/games/delete/preview", {"game_ids": ["x1"]})
    assert status == 200 and answer["game_count"] == 1
    status, answer = _request(db_path, "POST", "/api/games/delete", body)
    assert status == 200 and answer["deleted"]["games"] == 1


def test_deleting_clears_the_cached_pages(tmp_path):
    db_path = _bo3_db(tmp_path)
    status, before = _request(db_path, "GET", "/api/games")
    assert status == 200 and before["total"] == 5
    status, _ = _request(
        db_path, "POST", "/api/games/delete", {"game_ids": ["x1"], "confirm": True}
    )
    assert status == 200
    status, after = _request(db_path, "GET", "/api/games")
    assert after["total"] == 4


# --- decks ------------------------------------------------------------------------------


def _plan(conn, deck, opponent="Boros"):
    cursor = conn.execute(
        "INSERT INTO sideboard_plans (own_deck, opponent, opponent_kind, side, created_at, "
        "updated_at) VALUES (?, ?, 'group', 'any', 't', 't')",
        (deck, opponent),
    )
    conn.execute(
        "INSERT INTO sideboard_plan_cards (plan_id, direction, position, display_name, quantity) "
        "VALUES (?, 'in', 0, 'Shock', 2)",
        (cursor.lastrowid,),
    )


def _review(conn, kind, deck, game_id=None):
    _row_for(
        conn,
        "ai_reviews",
        {"kind": kind, "own_deck": deck, "game_id": game_id, "created_at": "t", "status": "ok"},
    )


def test_deleting_a_deck_takes_its_games_plans_and_answers_only(tmp_path):
    from tests.test_review import DECK

    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        _plan(conn, DECK)
        _plan(conn, "Other Deck")
        _review(conn, "losses", DECK)
        _review(conn, "sideboard", "Other Deck")
        _review(conn, "game", DECK, "g1")
        _row_for(conn, "managed_decks", {"id": "d1", "name": DECK})
    status, preview = _post(db_path, game_delete.DECKS_PREVIEW_PATH, {"deck_names": [DECK]})
    assert status == 200, preview
    assert preview["decks"] == [
        {"deck_name": DECK, "games": 4, "matches": 2, "sideboard_plans": 1, "ai_answers": 2}
    ]
    assert preview["game_count"] == 4 and preview["other_deck_games"] == 0
    status, body = _post(
        db_path, game_delete.DECKS_DELETE_PATH, {"deck_names": [DECK], "confirm": True}
    )
    assert status == 200, body
    assert body["deleted"]["games"] == 4 and body["deleted"]["sideboard_plans"] == 1
    with sqlite3.connect(db_path) as conn:
        assert [row[0] for row in conn.execute("SELECT id FROM games")] == ["o1"]
        assert conn.execute("SELECT own_deck FROM sideboard_plans").fetchall() == [("Other Deck",)]
        assert conn.execute("SELECT COUNT(*) FROM sideboard_plan_cards").fetchone()[0] == 1
        assert conn.execute("SELECT own_deck FROM ai_reviews").fetchall() == [("Other Deck",)]
        # Deck Manager's library is never touched.
        assert conn.execute("SELECT COUNT(*) FROM managed_decks").fetchone()[0] == 1
    assert _post(db_path, game_delete.DECKS_PREVIEW_PATH, {"deck_names": [DECK]})[0] == 404


def test_deck_routes_refuse_bad_names(tmp_path):
    db_path = _bo3_db(tmp_path)
    assert _post(db_path, game_delete.DECKS_PREVIEW_PATH, {"deck_names": []})[0] == 400
    assert _post(db_path, game_delete.DECKS_PREVIEW_PATH, {"deck_names": [""]})[0] == 400
    assert _post(db_path, game_delete.DECKS_DELETE_PATH, {"deck_names": ["Other Deck"]})[0] == 400


def test_the_unknown_deck_is_the_games_without_a_name(tmp_path):
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE participants SET deck_name = NULL WHERE game_id = 'o1'")
        assert game_delete.deck_games(conn, ["(unknown)"]) == {"(unknown)": ["o1"]}


def test_the_all_decks_payload_lists_every_deck(tmp_path):
    from tests.test_review import DECK

    db_path = _bo3_db(tmp_path)
    body = dashboard.deck_list(db_path)
    rows = {row["deck_name"]: row for row in body["decks"]}
    assert set(rows) == {DECK, "Other Deck"}
    assert rows[DECK]["games"] == 4 and rows[DECK]["matches"] == 2
    assert rows[DECK]["wins"] == 3 and rows[DECK]["losses"] == 1
    assert rows[DECK]["last_played"] == "2026-11-21T10:00:00"
    assert "deck_visual" in rows[DECK] and "colors" in rows[DECK]
    assert body["total"] == 2
    assert "formats" in body["filter_options"]


def test_the_all_decks_payload_takes_a_list_of_formats(tmp_path):
    """The page's format pills: a family is several raw formats."""
    db_path = _bo3_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE matches SET format = 'Made_Up_Queue' "
            "WHERE id IN (SELECT match_id FROM games WHERE id = 'o1')"
        )
        every = [
            row[0]
            for row in conn.execute("SELECT DISTINCT COALESCE(format, '(unknown)') FROM matches")
        ]
    everything = dashboard.deck_list(db_path)
    # None, and every format there is, change nothing.
    assert dashboard.deck_list(db_path, formats=every)["decks"] == everything["decks"]
    only = dashboard.deck_list(db_path, formats=["Made_Up_Queue", "Made_Up_Queue"])
    assert [row["deck_name"] for row in only["decks"]] == ["Other Deck"]
    assert only["decks"][0]["games"] == 1 and only["total"] == 1
    rest = dashboard.deck_list(db_path, formats=[name for name in every if name != "Made_Up_Queue"])
    assert (
        sum(row["games"] for row in rest["decks"])
        == sum(row["games"] for row in everything["decks"]) - 1
    )
    # A pill no recorded format belongs to shows no deck.
    assert dashboard.deck_list(db_path, formats=[])["decks"] == []
    assert dashboard.deck_list(db_path, formats=["No Such Format"])["total"] == 0
    # The filter lists stay the Overview's.
    assert only["filter_options"] == everything["filter_options"]


# --- deleted games stay deleted ---------------------------------------------------------


def test_a_merge_of_the_pre_delete_backup_does_not_bring_them_back(tmp_path):
    db_path = _bo3_db(tmp_path)
    _fill_every_table(db_path)
    status, body = _post(
        db_path, game_delete.GAMES_DELETE_PATH, {"game_ids": ["g2"], "confirm": True}
    )
    assert status == 200, body
    snapshot = tmp_path / "snapshot.sqlite3"
    import zipfile

    with zipfile.ZipFile(body["backup"]["path"]) as archive:
        snapshot.write_bytes(archive.read(backup.DATABASE_NAME))
    with sqlite3.connect(db_path) as conn:
        counts = backup.merge_snapshot_into(conn, snapshot)
        assert counts.get("games", 0) == 0
        assert [row[0] for row in conn.execute("SELECT id FROM games ORDER BY id")] == [
            "o1",
            "x1",
        ]
        assert conn.execute("SELECT COUNT(*) FROM matches WHERE id = 'm-bo3'").fetchone()[0] == 0
        assert all(count == 0 for count in _game_rows(conn, "g2").values())


def test_a_merge_brings_the_backups_tombstones_without_deleting_games_here(tmp_path):
    here = _bo3_db(tmp_path)
    other_dir = tmp_path / "other"
    other_dir.mkdir()
    other = _bo3_db(other_dir)
    with sqlite3.connect(other) as conn:
        game_delete.delete_games(conn, ["x1"], now=NOW)
        conn.execute(
            "INSERT INTO deleted_games (game_id, match_id, session_id, outcome, deleted_at) "
            "VALUES ('elsewhere', 'm-e', 's2', 'win', 't')"
        )
    with sqlite3.connect(here) as conn:
        counts = backup.merge_snapshot_into(conn, other)
        assert counts["deleted_games"] == 1
        # x1 is still here: a merge never deletes a local game.
        assert conn.execute("SELECT COUNT(*) FROM games WHERE id = 'x1'").fetchone()[0] == 1
        assert conn.execute("SELECT game_id FROM deleted_games").fetchall() == [("elsewhere",)]


def test_the_audit_never_rebuilds_a_deleted_game(tmp_path, monkeypatch):
    monkeypatch.setattr(AnalyticsStore, "CONSOLE_LOG_RETENTION_DAYS", 100_000)
    db_path = tmp_path / "analytics.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('session-1', '2026-07-22T12:00:00')"
        )
        conn.execute(
            "INSERT INTO game_events (session_id, match_id, game_id, event_time, turn_number, "
            "actor_role, seat_id, text) VALUES ('session-1', 'match-1', 'game-1', "
            "'2026-07-22T12:00:10', 1, 'player', 2, 'Turn 1 - YOUR TURN')"
        )
        conn.executemany(
            "INSERT INTO console_logs (session_id, created_at, match_started_at, text, "
            "turn_number) VALUES ('session-1', ?, '2026-07-22T12:00:00', ?, 1)",
            (
                ("2026-07-22T12:00:10", "Turn 1 - YOUR TURN"),
                ("2026-07-22T12:03:00", "GAME ENDED - YOU WON"),
            ),
        )
    findings = audit_database(db_path)
    assert [f.row_id for f in findings if f.code == "MISSING_COMPLETED_GAME_RECORD"] == ["game-1"]
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO deleted_games (game_id, match_id, session_id, outcome, deleted_at) "
            "VALUES ('game-1', 'match-1', 'session-1', 'win', 't')"
        )
    findings = audit_database(db_path)
    assert not [f for f in findings if f.code == "MISSING_COMPLETED_GAME_RECORD"]


def test_a_running_tracker_takes_deleted_games_out_of_its_session_totals(tmp_path):
    from tests.test_tracker_combat_winner import make_tracker

    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    assert tracker._analytics_connect() is not None
    tracker.session_games_played, tracker.session_wins, tracker.session_losses = 5, 3, 2
    assert tracker._analytics_connect() is not None
    with sqlite3.connect(tracker._console_db_path) as conn:
        conn.executemany(
            "INSERT INTO deleted_games (game_id, match_id, session_id, outcome, deleted_at) "
            "VALUES (?, 'm', ?, ?, 't')",
            (
                ("a", tracker.session_id, "win"),
                ("b", tracker.session_id, "loss"),
                ("c", "another-session", "win"),
            ),
        )
    assert tracker._analytics_connect() is not None
    # The counters that number the next game are untouched.
    assert (tracker.session_games_played, tracker.session_wins) == (5, 3)
    assert tracker.session_id == "test-session"
    with sqlite3.connect(tracker._console_db_path) as conn:
        row = conn.execute(
            "SELECT games_played, wins, losses FROM tracker_sessions WHERE id = ?",
            (tracker.session_id,),
        ).fetchone()
    assert row == (3, 2, 1)
