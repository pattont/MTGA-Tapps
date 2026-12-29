"""The overlay's between-games sideboard plan (live_api._overlay_sideboard_plan,
``sideboard_plan`` in /api/overlay)."""

import json
import sqlite3
from datetime import datetime

import pytest

from mtga_tracker import live_api, sideboard_plans
from tests.test_matchup_sideboard import BO3, BOARDED, MAIN, _build, _game

NOW = datetime(2026, 6, 10, 12, 0, 0)


@pytest.fixture(autouse=True)
def _fresh_poll():
    live_api.reset_poll_connections()
    yield
    live_api.reset_poll_connections()


def _db(tmp_path, current_games, earlier=True):
    matches = []
    if earlier:
        matches.append(
            (
                "m1",
                BO3,
                3,
                "2026-06-01",
                [_game(1, "win"), _game(2, "loss", 0, BOARDED)] + [_game(3, "win", 1, BOARDED)],
            )
        )
    matches.append(("cur", BO3, 3, "2026-06-10", current_games))
    matches.append(("bo1", "Ladder", 1, "2026-06-09", [_game(1, "win")]))
    return _build(tmp_path, matches)


def _status(match_id="cur", in_game=0, deck="Golgari Midrange", updated=NOW):
    return {
        "session_id": "s",
        "in_game": in_game,
        "updated_at": updated.isoformat(),
        "last_game_json": json.dumps(
            {"session_id": "s", "match_id": match_id, "game_id": f"{match_id}-1", "deck_name": deck}
        ),
    }


def _plan(db_path):
    return sideboard_plans.save_plan(
        db_path,
        {
            "deck": "Golgari Midrange",
            "opponent": "Lifegain",
            "note": "Duress for their removal.",
            "base_main_count": 32,
            "cards_in": [{"name": "Duress", "quantity": 2}],
            "cards_out": [{"name": "Cut Down", "quantity": 1}],
        },
    )


def _payload(db_path, status):
    return live_api.build_overlay_payload(db_path, status=status, now=NOW)["sideboard_plan"]


def test_after_game_1_the_saved_plan_shows(tmp_path):
    db_path = _db(tmp_path, [_game(1, "loss")])
    _plan(db_path)
    body = _payload(db_path, _status())
    assert body["source"] == "plan"
    assert body["deck"] == "Golgari Midrange"
    assert (body["opponent"], body["group"]) == ("Azorius Lifegain", "Lifegain")
    assert body["next_game"] == 2
    assert body["games"] == [{"number": 1, "outcome": "loss"}]
    # The loser of the last game chooses play or draw.
    assert body["chooser"] == "you"
    assert body["cards_in"] == [{"name": "Duress", "quantity": 2, "mana_cost": None}]
    assert body["cards_out"] == [{"name": "Cut Down", "quantity": 1, "mana_cost": None}]
    assert body["note"] == "Duress for their removal."
    assert body["total"] == 33


def test_after_game_2_without_a_plan_the_last_match_shows(tmp_path):
    db_path = _db(tmp_path, [_game(1, "win"), _game(2, "loss", 0, BOARDED)])
    body = _payload(db_path, _status())
    assert body["source"] == "last_match"
    assert body["next_game"] == 3
    assert body["chooser"] == "you"
    # m1's game 3 against its game 1, for the game about to be played.
    assert {line["name"] for line in body["cards_in"]} == {"Duress", "Opt"}
    assert body["match_date"] == "2026-06-01T01:00:00"
    assert body["match_record"] == {"wins": 1, "losses": 1}
    assert body["total"] is None


def test_nothing_without_a_plan_or_an_earlier_match(tmp_path):
    db_path = _db(tmp_path, [_game(1, "win")], earlier=False)
    assert _payload(db_path, _status()) is None


@pytest.mark.parametrize(
    "case",
    ["in_game", "bo1", "over", "offline", "other_deck", "no_table", "no_name"],
)
def test_no_plan_outside_the_games_of_an_open_bo3(tmp_path, case):
    games = [_game(1, "win")]
    if case == "over":
        games = [_game(1, "win"), _game(2, "win", 0, MAIN)]
    db_path = _db(tmp_path, games)
    _plan(db_path)
    status = _status()
    if case == "in_game":
        status["in_game"] = 1
    if case == "bo1":
        status = _status(match_id="bo1")
    if case == "offline":
        status = _status(updated=datetime(2026, 6, 10, 11, 0, 0))
    if case == "other_deck":
        status = _status(deck="Mono-Red")
    if case == "no_table":
        with sqlite3.connect(db_path) as conn:
            conn.execute("DROP TABLE sideboard_plan_cards")
            conn.execute("DROP TABLE sideboard_plans")
        # The last match still shows without the table; with neither, nothing.
        body = _payload(db_path, status)
        assert body["source"] == "last_match"
        return
    if case == "no_name":
        with sqlite3.connect(db_path) as conn:
            conn.execute("update participants set deck_match = NULL where game_id = 'cur-1'")
            conn.execute("update participants set deck_match_source = NULL where game_id = 'cur-1'")
    assert _payload(db_path, status) is None


def test_the_overlay_memo_sees_a_saved_plan(tmp_path):
    db_path = _db(tmp_path, [_game(1, "loss")], earlier=False)
    with sqlite3.connect(db_path) as conn:
        status = _status(updated=datetime.now())
        conn.execute(
            "insert or replace into live_status (id, session_id, updated_at, in_game, "
            "last_game_json) values (1, 's', ?, 0, ?)",
            (status["updated_at"], status["last_game_json"]),
        )
    body, etag = live_api.overlay_response(db_path)
    assert json.loads(body)["sideboard_plan"] is None
    _plan(db_path)
    body, new_etag = live_api.overlay_response(db_path)
    assert new_etag != etag
    assert json.loads(body)["sideboard_plan"]["source"] == "plan"


def test_a_conceded_game_does_not_end_the_match(tmp_path):
    """Arena plays game 2 after an opponent concedes game 1 (7 of the 8 real
    gaps between Bo3 games followed a concession): the plan shows."""
    db_path = _db(tmp_path, [_game(1, "win", reason="Opponent conceded/disconnected")])
    _plan(db_path)
    body = _payload(db_path, _status())
    assert body["source"] == "plan" and body["next_game"] == 2
    assert body["chooser"] == "them"


def test_a_deck_name_keeps_its_spacing(tmp_path):
    db_path = _db(tmp_path, [{**_game(1, "loss"), "deck": "Golgari  Midrange "}], earlier=False)
    sideboard_plans.save_plan(
        db_path,
        {
            "deck": "Golgari  Midrange ",
            "opponent": "Lifegain",
            "cards_in": [{"name": "Duress", "quantity": 1}],
        },
    )
    body = _payload(db_path, _status(deck="Golgari  Midrange "))
    assert body["source"] == "plan" and body["deck"] == "Golgari  Midrange "
    assert _payload(db_path, _status(deck="Golgari Midrange")) is None


def test_two_saves_in_one_second_change_the_overlay(tmp_path, monkeypatch):
    db_path = _db(tmp_path, [_game(1, "loss")], earlier=False)
    with sqlite3.connect(db_path) as conn:
        status = _status(updated=datetime.now())
        conn.execute(
            "insert or replace into live_status (id, session_id, updated_at, in_game, "
            "last_game_json) values (1, 's', ?, 0, ?)",
            (status["updated_at"], status["last_game_json"]),
        )
    monkeypatch.setattr(sideboard_plans, "_now", lambda: "2026-06-10T12:00:00+00:00")
    _plan(db_path)
    first, etag = live_api.overlay_response(db_path)
    sideboard_plans.save_plan(
        db_path,
        {"deck": "Golgari Midrange", "opponent": "Lifegain", "note": "Changed in the same second."},
    )
    second, new_etag = live_api.overlay_response(db_path)
    assert new_etag != etag
    assert json.loads(second)["sideboard_plan"]["note"] == "Changed in the same second."


def test_another_process_save_changes_the_key(tmp_path):
    """Saves from another process do not bump this process's counter: the
    newest save, to the microsecond, and the row count still move the key."""
    db_path = _db(tmp_path, [_game(1, "loss")], earlier=False)
    status = _status(updated=datetime.now())
    live_api._poll_live_status(db_path.resolve().as_uri() + "?mode=ro")
    uri = db_path.resolve().as_uri() + "?mode=ro"
    before = live_api._sideboard_inputs(uri, status)
    _plan(db_path)
    after = live_api._sideboard_inputs(uri, status)
    assert before[3] != after[3]
    with sqlite3.connect(db_path) as conn:
        stamp = conn.execute("select updated_at from sideboard_plans").fetchone()[0]
    assert len(stamp.split(".")[-1]) >= 6


def test_current_tracker_requires_editor_for_the_frozen_game(tmp_path):
    db = _db(tmp_path, [_game(1, "loss")])
    _plan(db)
    status = _status(updated=datetime.now())
    with sqlite3.connect(db) as conn:
        conn.execute(
            "insert or replace into live_status (id, session_id, updated_at, in_game, "
            "last_game_json) values (1, 's', ?, 0, ?)",
            (status["updated_at"], status["last_game_json"]),
        )
    previous = None
    for editor, expected in [(None, False), ("other", False), ("cur-1", True), (None, False)]:
        state = json.dumps({"game_over": True, "sideboarding": editor})
        with sqlite3.connect(db) as conn:
            conn.execute("update live_status set overlay_json=? where id=1", (state,))
        body, etag = live_api.overlay_response(db)
        assert etag != previous
        assert bool(json.loads(body)["sideboard_plan"]) == expected
        if expected:
            try:
                live_api.reserve_review_space("other", 675)
                assert live_api.overlay_response(db)[1] == etag
                live_api.reserve_review_space(editor, 675, 111)
                beside, updated = live_api.overlay_response(db)
                assert updated != etag and json.loads(beside)["state"]["review_right"] == 675
                assert json.loads(beside)["state"]["review_left"] == 111
            finally:
                live_api.reserve_review_space(editor, None)
                live_api.reserve_review_space("other", None)
            assert live_api.overlay_response(db)[1] == etag
        previous = etag


@pytest.mark.parametrize("exit_message", ["SubmitDeckResp", "ConcedeReq", "SubmitDeckConfirmation"])
def test_editor_uses_the_local_request_and_ends_on_submission_or_concession(exit_message):
    from mtga_tracker.state import Sideboarding
    from tests.test_tracker_combat_winner import make_tracker

    tracker = make_tracker()
    g = tracker.game_state
    g.match_type = "best_of_3"
    g.arena_match_id = "arena"
    g.game_number = 1
    events = []
    tracker.review_callback = events.append

    def editor():
        raw = tracker._overlay_state_json(in_game=False, format_label=None, on_play=None)
        return json.loads(raw)["sideboarding"]

    request = {"type": "GREMessageType_SubmitDeckReq"}
    tracker._capture_submitted_deck_message(request)
    assert not editor()
    g.match_complete = True
    tracker._capture_submitted_deck_message(
        {"type": "GREMessageType_IntermissionReq", "pendingMessage": request}
    )
    assert not editor() and not events
    tracker._capture_submitted_deck_message(request)
    tracker._capture_submitted_deck_message(request)
    assert editor() == tracker._current_game_id()
    assert events == [Sideboarding(editor())]
    tracker._live_status_dirty = False
    if exit_message == "SubmitDeckConfirmation":
        tracker._capture_submitted_deck_message({"type": f"GREMessageType_{exit_message}"})
    else:
        tracker._handle_client_gre_payload({"data": {"type": f"ClientMessageType_{exit_message}"}})
    assert not editor() and tracker._live_status_dirty
    g.arena_match_over = True
    tracker._capture_submitted_deck_message(request)
    assert not editor()
