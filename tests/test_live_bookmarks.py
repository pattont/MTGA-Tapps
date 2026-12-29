"""Live marks span two phases: recorded events first, the saved game later."""

import json
import sqlite3
from datetime import datetime, timedelta

import pytest

from mtga_tracker import (
    backup,
    dashboard,
    live_api,
    replay_bookmarks as marks,
    review,
    review_store,
)
from mtga_tracker.analytics import AnalyticsStore
from tests.test_replay_bookmarks import ROWS, _events, _list, _post
from tests.test_review import _db, _g, _pinned_clock, _week  # noqa: F401
from tests.test_sideboard_plans import _request


def _live(db, game="live", eligible=1, seconds_ago=0):
    status = dict(
        session_id="s",
        game_id=game,
        turn_number=2,
        in_game=1,
        bookmarkable=eligible,
        updated_at=(datetime.now() - timedelta(seconds=seconds_ago)).isoformat(),
        overlay_json=json.dumps({"game_active": True}),
    )
    store = AnalyticsStore(db)
    try:
        store.write_live_status(status)
    finally:
        store.close()
    return status


def _mark(db, game="live"):
    return _post(db, marks.LIVE_PATH, {"game_id": game})


def test_mark_latest_silent_event_before_game_save_and_undo_after_it(tmp_path):
    db = _week(tmp_path)
    status = _live(db)
    assert _mark(db)[0] == 409
    assert live_api.build_overlay_payload(db)["live_bookmark"] == {"game_id": "live", "turn": 2}
    ids = _events(db, "live", ROWS[:4])
    with sqlite3.connect(db) as conn:
        conn.execute(
            "UPDATE game_events SET visible = 0, session_id = '', event_subtype = 'phase' WHERE id = ?",
            [ids[-1]],
        )
    _events(db, "different", ROWS)
    assert live_api.build_live_payload(db)["now"]["live_bookmark"]
    code, result = _mark(db)
    assert code == 200 and result["created"]
    mark = result["bookmark"]
    assert mark["row_id"] == ids[-1] and mark["turn"] == 2 and mark["t"] == 3
    assert mark["pending"]
    assert _mark(db) == (200, {"created": False, "bookmark": mark})
    assert _list(db, "live")["bookmarks"] == [mark]
    assert "bookmarks" not in live_api.build_live_payload(db, include_events=False)["now"]
    assert live_api.build_live_payload(db)["now"]["bookmarks"] == [mark]
    assert _post(db, marks.REVIEW_PATH, {"id": mark["id"]})[0] == 409

    # Two different actions on one turn are two different bookmarks.
    _events(db, "live", ROWS[4:5])
    second = _mark(db)[1]["bookmark"]
    assert second["id"] != mark["id"]
    assert _post(db, marks.REMOVE_PATH, {"id": second["id"]})[0] == 200
    restored = _post(db, marks.ADD_PATH, second)[1]["bookmark"]
    assert restored["pending"] and restored["id"] != second["id"]
    # A delayed Undo can never remove a newer mark.
    assert _post(db, marks.REMOVE_PATH, {"id": second["id"]})[0] == 404
    with sqlite3.connect(db) as conn:
        assert conn.execute("SELECT 1 FROM games WHERE id = 'live'").fetchone() is None
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, outcome) VALUES ('live','s','m-a1','win')"
        )
        conn.execute(
            "UPDATE live_status SET in_game=0, game_id=NULL, last_game_json=?", [json.dumps(status)]
        )
    assert _mark(db)[0] == 409
    assert "live_bookmark" not in live_api.build_overlay_payload(db)
    now = live_api.build_live_payload(db)["now"]
    assert not now["live_bookmark"] and now["last_game_frozen"]
    assert len(now["bookmarks"]) == 2
    assert _post(db, marks.REMOVE_PATH, {"id": mark["id"]})[0] == 200
    assert live_api.build_live_payload(db)["now"]["bookmarks"] == [restored]


@pytest.mark.parametrize("eligible,age", [(0, 0), (None, 0), (1, 300)])
def test_live_requires_an_eligible_online_game(tmp_path, eligible, age):
    db = _week(tmp_path)
    _live(db, eligible=eligible, seconds_ago=age)
    _events(db, "live", ROWS)
    assert _mark(db)[0] == 409
    assert "live_bookmark" not in live_api.build_overlay_payload(db)
    assert not live_api.build_live_payload(db)["now"]["live_bookmark"]


def test_live_refuses_wrong_game_bad_origin_and_invalid_input(tmp_path):
    db = _week(tmp_path)
    _events(db, "live", ROWS)
    _live(db, game="next")
    assert _mark(db)[0] == 409
    assert _post(db, marks.LIVE_PATH, {})[0] == 400
    assert _post(db, marks.REVIEW_PATH, {"id": True})[0] == 400
    assert _post(db, marks.ADD_PATH, {"game_id": "a1", "pending": "yes"})[0] == 400
    for path in (marks.LIVE_PATH, marks.REVIEW_PATH):
        assert _request(db, "POST", path, {}, {"Origin": "https://outside.test"})[0] == 403
    _events(db, "next", ROWS)
    code, added = _request(db, "POST", marks.LIVE_PATH, {"game_id": "next"})
    assert code == 200 and added["bookmark"]["pending"]
    assert _request(db, "POST", marks.REMOVE_PATH, {"id": added["bookmark"]["id"]})[0] == 200


@pytest.mark.parametrize("outcome", ["loss", "win"])
def test_pending_alone_does_not_review_a_quick_game(tmp_path, outcome):
    db = _db(tmp_path, [_g("early", "2026-12-02T18:00:00", outcome, turns=1)])
    event = _events(db, "early", ROWS[:1])[0]
    mark = marks.add_bookmark(db, {"game_id": "early", "row_id": event, "pending": True})[
        "bookmark"
    ]

    def read():
        return review.review_payload(db, days=7, result=outcome)

    before = read()
    row = before["loss_games"][0]
    assert row["pending_bookmarks"] == row["bookmarks"] == 1
    assert row["quick"] and not row["reviewed"] and row["state"] == "to_review"
    assert before["quick_to_review"] == 0 and before["reviewed_this_week"] == 0
    if outcome == "win":
        assert before["worth_a_look_count"] == 1
    with sqlite3.connect(db) as conn:
        assert not review_store._game_state(conn, "early")["reviewed"]
    fingerprint = dashboard._analytics_fingerprint(db)
    reviewed = marks.mark_reviewed(db, {"id": mark["id"]})["bookmark"]
    assert not reviewed.get("pending") and reviewed["row_id"] == event
    assert dashboard._analytics_fingerprint(db) != fingerprint
    assert read()["reviewed"] == read()["reviewed_this_week"] == 1
    marks.remove_bookmark(db, reviewed)
    assert read()["reviewed"] == 0


def test_migration_keeps_existing_marks_and_merge_keeps_pending(tmp_path):
    db = _week(tmp_path)
    old = marks.add_bookmark(db, {"game_id": "a1", "turn": 1})["bookmark"]
    with sqlite3.connect(db) as conn:
        conn.execute("ALTER TABLE replay_bookmarks DROP COLUMN pending")
        conn.execute("ALTER TABLE replay_bookmarks DROP COLUMN reviewed_at")
        conn.execute("ALTER TABLE live_status DROP COLUMN bookmarkable")
        conn.execute("DELETE FROM schema_migrations WHERE version=53")
    assert _list(db)["bookmarks"] == [old]
    assert review.review_payload(db, days=7)["reviewed"] == 1
    store = AnalyticsStore(db)
    store.connect()
    store.close()
    assert _list(db)["bookmarks"] == [old]
    other = _db(tmp_path, [_g("a2", "2026-12-02T18:15:00")], name="second.sqlite3")
    marks.add_bookmark(other, {"game_id": "a2", "turn": 3, "pending": True})
    with sqlite3.connect(db) as conn:
        assert backup.merge_snapshot_into(conn, other)["replay_bookmarks"] == 1
    assert _list(db, "a2")["bookmarks"][0]["pending"]
    assert review.review_payload(db, days=7)["reviewed"] == 1


def test_tracker_advertises_bookmarks_only_for_saved_games(tmp_path):
    from tests.test_tracker_combat_winner import make_tracker

    tracker = make_tracker()
    tracker._live_card_db_path = lambda: None
    tracker._live_tracker_version = lambda: "test"
    tracker._console_db_path = tmp_path / "tracker.sqlite3"
    game = tracker.game_state
    game.game_start_time = datetime.now()
    game.in_match = True
    game.format_str = "Ladder"
    game.turn_number = 2
    assert tracker._live_status_snapshot()["bookmarkable"] == 1
    game.mid_game_attach = True
    assert tracker._live_status_snapshot()["bookmarkable"] == 0
    game.mid_game_attach = False
    game.opponent_display_name = "Sparky"
    assert tracker._live_status_snapshot()["bookmarkable"] == 0
    game.opponent_display_name = None
    game.match_complete = True
    assert tracker._live_status_snapshot()["bookmarkable"] == 0
