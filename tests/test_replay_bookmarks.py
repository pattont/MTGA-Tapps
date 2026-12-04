"""Replay bookmarks (replay_bookmarks.py, migration 48): storage, the write
routes and their refusals, the merge into another database, the reset, the
reviewed rule and a database without the table. Made-up names only."""

import sqlite3

import pytest

from mtga_tracker import backup, dashboard, replay_bookmarks, review, review_store
from mtga_tracker.analytics import AnalyticsStore
from tests.test_review import _db, _g, _pinned_clock, _week  # noqa: F401
from tests.test_sideboard_plans import _request

ADD = replay_bookmarks.ADD_PATH
NOTE = replay_bookmarks.NOTE_PATH
REMOVE = replay_bookmarks.REMOVE_PATH


def _events(db_path, game_id, rows, session="s"):
    """Event rows for a game: (turn, event_type, text) each, in order; returns their ids."""
    ids = []
    with sqlite3.connect(db_path) as conn:
        for index, (turn, event_type, text) in enumerate(rows):
            cursor = conn.execute(
                "INSERT INTO game_events (session_id, game_id, event_time, elapsed_seconds, "
                "turn_number, event_type, event_subtype, text, visible) "
                "VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 1)",
                (session, game_id, f"2026-12-02T18:00:{index:02d}", index, turn, event_type, text),
            )
            ids.append(int(cursor.lastrowid))
    return ids


ROWS = [
    (1, "turn", "Turn 1 - YOUR TURN"),
    (1, "land", "You: played [Forest (Land)]"),
    (2, "turn", "Turn 2 - OPPONENT'S TURN"),
    (2, "cast", "Opponent: cast [Shock (Instant)]"),
    (2, "cast", "Opponent: cast [Shock (Instant)]"),
    (3, "turn", "Turn 3 - YOUR TURN"),
]


def _post(db_path, path, body):
    return replay_bookmarks.handle_post(path, body, db_path)


def _add(db_path, **body):
    status, answer = _post(db_path, ADD, {"game_id": "a1", **body})
    assert status == 200, answer
    return answer


def _list(db_path, game_id="a1"):
    status, body = replay_bookmarks.handle_get(
        replay_bookmarks.GET_PATH, {"game_id": [game_id]}, db_path
    )
    assert status == 200, body
    return body


# --- migration 48 and the baseline ---------------------------------------------------


def _schema(db_path):
    with sqlite3.connect(db_path) as conn:
        return sorted(
            conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE tbl_name = ?", (replay_bookmarks.TABLE,)
            )
        )


def test_fresh_and_upgraded_databases_agree(tmp_path):
    fresh = tmp_path / "fresh.sqlite3"
    AnalyticsStore(fresh).connect().close()
    upgraded = tmp_path / "old.sqlite3"
    AnalyticsStore(upgraded).connect().close()
    with sqlite3.connect(upgraded) as conn:
        conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
        conn.execute("DELETE FROM schema_migrations WHERE version = 48")
        assert not replay_bookmarks.table_ready(conn)
    AnalyticsStore(upgraded).connect().close()
    AnalyticsStore(upgraded).connect().close()
    assert _schema(fresh) == _schema(upgraded)
    assert len(_schema(fresh)) == 2  # the table and its game index
    with sqlite3.connect(upgraded) as conn:
        assert conn.execute(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 48"
        ).fetchone() == (1,)


def test_migration_48_rolls_back_alone_on_failure(tmp_path, monkeypatch):
    path = tmp_path / "old.sqlite3"
    AnalyticsStore(path).connect().close()
    conn = sqlite3.connect(path)
    conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
    conn.execute("DELETE FROM schema_migrations WHERE version = 48")
    conn.commit()

    def broken(conn):
        replay_bookmarks.create_tables(conn)
        raise RuntimeError("boom")

    steps = [
        (version, broken if version == 48 else step)
        for version, step in AnalyticsStore.migration_steps()
    ]
    monkeypatch.setattr(AnalyticsStore, "migration_steps", staticmethod(lambda: tuple(steps)))
    with pytest.raises(RuntimeError):
        AnalyticsStore.apply_pending_migrations(conn)
    assert not replay_bookmarks.table_ready(conn)
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 47").fetchone()
    conn.close()


# --- writes --------------------------------------------------------------------------


def test_add_list_change_and_remove(tmp_path):
    db_path = _week(tmp_path)
    ids = _events(db_path, "a1", ROWS)
    assert _list(db_path) == {"ready": True, "game_id": "a1", "bookmarks": [], "max": 50}

    later = _add(db_path, row_id=ids[4], step=1, turn=2, t=4.5, note="  Two  Shocks\nat once ")
    assert later["created"] is True
    mark = later["bookmark"]
    assert mark["note"] == "Two Shocks at once"
    assert (mark["row_id"], mark["step"], mark["turn"], mark["t"]) == (ids[4], 1, 2, 4.5)
    assert len(mark["created_at"]) == len("2026-12-02T20:00:00")
    first = _add(db_path, row_id=ids[1], turn=1, t=1)["bookmark"]
    assert first["note"] is None and first["step"] == 0

    # The same moment again is the same bookmark.
    again = _add(db_path, row_id=ids[4], step=1, turn=2, t=4.5)
    assert again["created"] is False and again["bookmark"]["id"] == mark["id"]

    # Listed in game order.
    listed = _list(db_path)["bookmarks"]
    assert [entry["id"] for entry in listed] == [first["id"], mark["id"]]

    status, body = _post(db_path, NOTE, {"id": first["id"], "note": "Kept a one-lander"})
    assert status == 200 and body["bookmark"]["note"] == "Kept a one-lander"
    status, body = _post(db_path, NOTE, {"id": first["id"], "note": "   "})
    assert status == 200 and body["bookmark"]["note"] is None

    status, body = _post(db_path, REMOVE, {"id": mark["id"]})
    assert status == 200 and body["removed"]["id"] == mark["id"]
    assert [entry["id"] for entry in _list(db_path)["bookmarks"]] == [first["id"]]
    # Undo is an add of what was removed.
    undone = _add(db_path, row_id=ids[4], step=1, turn=2, t=4.5, note=body["removed"]["note"])
    assert undone["created"] is True and undone["bookmark"]["note"] == "Two Shocks at once"


def test_a_moment_without_a_row_and_a_row_that_is_gone(tmp_path):
    db_path = _week(tmp_path)
    ids = _events(db_path, "a1", ROWS)
    loose = _add(db_path, turn=3)["bookmark"]
    assert loose["row_id"] is None and loose["turn"] == 3
    kept = _add(db_path, row_id=ids[2], turn=2)["bookmark"]
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM game_events WHERE id = ?", (ids[2],))
    # Still listed with its turn and note; the replay opens at the turn.
    listed = {entry["id"]: entry for entry in _list(db_path)["bookmarks"]}
    assert listed[kept["id"]]["row_id"] is None and listed[kept["id"]]["turn"] == 2


def test_at_most_fifty_a_game(tmp_path):
    db_path = _week(tmp_path)
    for turn in range(50):
        _add(db_path, turn=turn)
    status, body = _post(db_path, ADD, {"game_id": "a1", "turn": 60})
    assert status == 400 and "50" in body["error"]
    assert _post(db_path, ADD, {"game_id": "a2", "turn": 1})[0] == 200


@pytest.mark.parametrize(
    "path, body, status",
    [
        (ADD, {}, 400),
        (ADD, [], 400),
        (ADD, {"game_id": ""}, 400),
        (ADD, {"game_id": "x" * 201}, 400),
        (ADD, {"game_id": "zz"}, 404),
        (ADD, {"game_id": "a1", "row_id": "7"}, 400),
        (ADD, {"game_id": "a1", "row_id": True}, 400),
        (ADD, {"game_id": "a1", "row_id": 0}, 400),
        # A row of another game.
        (ADD, {"game_id": "a1", "row_id": "OTHER"}, 400),
        (ADD, {"game_id": "a1", "step": -1}, 400),
        (ADD, {"game_id": "a1", "step": 1.5}, 400),
        (ADD, {"game_id": "a1", "turn": 1000}, 400),
        (ADD, {"game_id": "a1", "t": -1}, 400),
        (ADD, {"game_id": "a1", "t": "late"}, 400),
        (ADD, {"game_id": "a1", "note": 5}, 400),
        (ADD, {"game_id": "a1", "note": "x" * 201}, 400),
        (ADD, {"game_id": "a1", "note": "bell\x07"}, 400),
        (NOTE, {"id": 1}, 400),
        (NOTE, {"id": "1", "note": "x"}, 400),
        (NOTE, {"id": 99, "note": "x"}, 404),
        (REMOVE, {}, 400),
        (REMOVE, {"id": 99}, 404),
    ],
)
def test_every_refusal(tmp_path, path, body, status):
    db_path = _week(tmp_path)
    other = _events(db_path, "a2", ROWS[:1])[0]
    if isinstance(body, dict) and body.get("row_id") == "OTHER":
        body = {**body, "row_id": other}
    assert _post(db_path, path, body)[0] == status


def test_a_note_of_exactly_two_hundred_characters_is_kept(tmp_path):
    db_path = _week(tmp_path)
    assert _add(db_path, note="y" * 200)["bookmark"]["note"] == "y" * 200


def test_without_the_table_writes_answer_409_and_reads_are_not_ready(tmp_path):
    db_path = _week(tmp_path)
    mark = _add(db_path, turn=1)["bookmark"]
    with sqlite3.connect(db_path) as conn:
        conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
    for path, body in (
        (ADD, {"game_id": "a1", "turn": 1}),
        (NOTE, {"id": mark["id"], "note": "x"}),
        (REMOVE, {"id": mark["id"]}),
    ):
        status, answer = _post(db_path, path, body)
        assert status == 409 and "Open the tracker once" in answer["error"]
    assert _list(db_path) == {"ready": False, "game_id": "a1", "bookmarks": [], "max": 50}
    status, body = replay_bookmarks.handle_get(
        replay_bookmarks.GET_PATH, {"game_id": ["zz"]}, db_path
    )
    assert status == 404


def test_a_busy_database_answers_503(tmp_path, monkeypatch):
    db_path = _week(tmp_path)
    monkeypatch.setattr(replay_bookmarks, "WRITE_WAIT_SECONDS", 0.05)
    holder = sqlite3.connect(db_path)
    holder.execute("BEGIN IMMEDIATE")
    try:
        status, _body = _post(db_path, ADD, {"game_id": "a1"})
    finally:
        holder.rollback()
        holder.close()
    assert status == 503


# --- reset and merge -----------------------------------------------------------------


def test_reset_deletes_bookmarks(tmp_path):
    assert replay_bookmarks.TABLE in dashboard.RESET_TABLES
    assert replay_bookmarks.TABLE not in dashboard.RESET_KEPT_TABLES
    assert replay_bookmarks.TABLE in backup.MERGE_SKIP_TABLES
    db_path = _week(tmp_path)
    _add(db_path, turn=1, note="Gone with the games")
    dashboard.reset_database(db_path, arena_probe=lambda: False)
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM replay_bookmarks").fetchone() == (0,)


def test_merge_finds_each_moment_again_in_another_database(tmp_path):
    # The backup holds a1 with its events and bookmarks.
    theirs = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")], name="theirs.sqlite3")
    their_ids = _events(theirs, "a1", ROWS)
    on_second_shock = _add(theirs, row_id=their_ids[4], step=1, turn=2, note="The second Shock")
    on_turn_three = _add(theirs, row_id=their_ids[5], turn=3)
    loose = _add(theirs, turn=2, note="Somewhere in turn 2")
    # This database has another game's events first, so every id differs.
    ours = _db(tmp_path, [_g("b9", "2026-12-01T10:00:00")], name="ours.sqlite3")
    _events(ours, "b9", ROWS * 3)
    with sqlite3.connect(ours) as conn:
        counts = backup.merge_snapshot_into(conn, theirs)
    assert counts["replay_bookmarks"] == 3
    with sqlite3.connect(ours) as conn:
        texts = dict(
            conn.execute(
                "SELECT b.note, e.text || '|' || e.id FROM replay_bookmarks b "
                "LEFT JOIN game_events e ON e.id = b.event_id"
            )
        )
        our_ids = [
            row[0]
            for row in conn.execute("SELECT id FROM game_events WHERE game_id = 'a1' ORDER BY id")
        ]
    assert our_ids != their_ids
    # The second of the two identical Shock rows, not the first.
    assert texts["The second Shock"] == f"Opponent: cast [Shock (Instant)]|{our_ids[4]}"
    assert texts["Somewhere in turn 2"] is None
    listed = {entry["note"]: entry for entry in _list(ours)["bookmarks"]}
    assert listed[None]["row_id"] == our_ids[5]
    assert listed["The second Shock"]["step"] == 1
    assert on_second_shock and on_turn_three and loose
    # Merging the same backup again adds nothing.
    with sqlite3.connect(ours) as conn:
        assert backup.merge_snapshot_into(conn, theirs)["replay_bookmarks"] == 0


def test_merge_skips_a_moment_already_here_and_keeps_the_cap(tmp_path, monkeypatch):
    ours = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")], name="ours.sqlite3")
    our_ids = _events(ours, "a1", ROWS)
    theirs = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")], name="theirs.sqlite3")
    their_ids = _events(theirs, "a1", ROWS)
    _add(ours, row_id=our_ids[3], note="Mine")
    _add(theirs, row_id=their_ids[3], note="Theirs, same moment")
    _add(theirs, row_id=their_ids[1], note="Theirs, new")
    _add(theirs, row_id=their_ids[2], note="One too many")
    monkeypatch.setattr(replay_bookmarks, "MAX_PER_GAME", 2)
    with sqlite3.connect(ours) as conn:
        assert backup.merge_snapshot_into(conn, theirs)["replay_bookmarks"] == 1
    notes = [entry["note"] for entry in _list(ours)["bookmarks"]]
    assert sorted(notes) == ["Mine", "Theirs, new"]


def test_merge_needs_the_table_on_both_sides(tmp_path):
    ours = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")], name="ours.sqlite3")
    theirs = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")], name="theirs.sqlite3")
    _add(theirs, turn=1)
    with sqlite3.connect(ours) as conn:
        conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
    with sqlite3.connect(ours) as conn:
        assert backup.merge_snapshot_into(conn, theirs)["replay_bookmarks"] == 0


# --- the Review page ------------------------------------------------------------------


def test_a_bookmark_reviews_a_loss_or_a_win_like_a_note(tmp_path):
    db_path = _week(tmp_path)
    _add(db_path, turn=4)
    _add(db_path, turn=5)
    _post(db_path, ADD, {"game_id": "a4", "turn": 2})  # a win
    payload = review.review_payload(db_path, days=7)
    rows = {row["game_id"]: row for row in payload["loss_games"]}
    assert rows["a1"]["state"] == "note" and rows["a1"]["reviewed"] is True
    assert rows["a1"]["bookmarks"] == 2 and rows["a2"]["bookmarks"] == 0
    assert (payload["reviewed"], payload["to_review"]) == (1, 6)
    assert payload["reviewed_this_week"] == 1
    assert {mark["game_id"]: mark["state"] for mark in payload["strip"]}["a1"] == "note"
    wins = review.review_payload(db_path, days=7, result="win")
    win = {row["game_id"]: row for row in wins["loss_games"]}["a4"]
    assert win["state"] == "note" and win["reviewed"] is True and win["bookmarks"] == 1
    # The review writes answer the same rule.
    with sqlite3.connect(db_path) as conn:
        assert review_store._game_state(conn, "a1")["reviewed"] is True
        assert review_store._game_state(conn, "a2")["reviewed"] is False


def test_without_the_table_the_review_rows_have_no_count(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
    payload = review.review_payload(db_path, days=7)
    assert all("bookmarks" not in row for row in payload["loss_games"])
    assert payload["to_review"] == 7


def test_the_counts_are_read_in_slices(tmp_path, monkeypatch):
    games = [_g(f"q{n}", f"2026-12-02T{n % 24:02d}:{n // 24:02d}:00") for n in range(30)]
    db_path = _db(tmp_path, games)
    for game in games[::2]:
        assert _post(db_path, ADD, {"game_id": game["id"], "turn": 1})[0] == 200
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 4)
    payload = review.review_payload(db_path)
    assert sum(row["bookmarks"] for row in payload["loss_games"]) == 15
    assert payload["reviewed"] == 15


def test_the_fingerprint_moves_on_add_and_remove_and_is_unchanged_without_the_table(tmp_path):
    db_path = _week(tmp_path)
    first = dashboard._analytics_fingerprint(db_path)
    mark = _add(db_path, turn=1)["bookmark"]
    added = dashboard._analytics_fingerprint(db_path)
    assert added != first
    _post(db_path, NOTE, {"id": mark["id"], "note": "Notes are not in it"})
    assert dashboard._analytics_fingerprint(db_path) == added
    _post(db_path, REMOVE, {"id": mark["id"]})
    removed = dashboard._analytics_fingerprint(db_path)
    assert removed == first
    # An id taken again by a bookmark of another game still moves it.
    _add(db_path, turn=1)
    _post(db_path, REMOVE, {"id": mark["id"]})
    _post(db_path, ADD, {"game_id": "a2", "turn": 1})
    assert dashboard._analytics_fingerprint(db_path) not in (first, added)
    with sqlite3.connect(db_path) as conn:
        conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
    without = dashboard._analytics_fingerprint(db_path)
    assert len(without) == len(first) - 1


# --- HTTP ----------------------------------------------------------------------------


def test_http_read_write_and_guards(tmp_path):
    db_path = _week(tmp_path)
    ids = _events(db_path, "a1", ROWS)
    assert _request(db_path, "GET", "/api/replay-bookmarks")[0] == 400
    assert _request(db_path, "GET", "/api/replay-bookmarks?game_id=zz")[0] == 404
    status, body = _request(db_path, "GET", "/api/review?days=7")
    assert body["reviewed"] == 0
    status, body = _request(
        db_path, "POST", ADD, {"game_id": "a1", "row_id": ids[1], "turn": 1, "note": "Here"}
    )
    assert status == 200 and body["created"] is True
    # The Review page's cached body shows it at once.
    status, body = _request(db_path, "GET", "/api/review?days=7")
    assert body["reviewed"] == 1
    status, body = _request(db_path, "GET", "/api/replay-bookmarks?game_id=a1")
    assert status == 200 and [entry["note"] for entry in body["bookmarks"]] == ["Here"]
    for headers in ({"Origin": "http://evil.test"}, {"Content-Type": "text/plain"}):
        assert _request(db_path, "POST", ADD, {"game_id": "a1"}, headers)[0] == 403
    assert _request(db_path, "POST", ADD, raw=b"{nope")[0] == 400
    assert _request(db_path, "POST", NOTE, raw=b"x" * 70_000)[0] == 400
    status, body = _request(db_path, "POST", ADD, {"game_id": "zz"})
    assert status == 404 and "zz" in body["error"]
    with sqlite3.connect(db_path) as conn:
        conn.execute(f"DROP TABLE {replay_bookmarks.TABLE}")
    assert _request(db_path, "POST", ADD, {"game_id": "a1"})[0] == 409
