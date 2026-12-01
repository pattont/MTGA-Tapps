"""How a match ended (match_results.py, migration 44): Arena's signal stored on
the match row, the settling of matches whose signal was missed, and the
readers that use the one rule."""

import json
import sqlite3
from datetime import datetime, timedelta

import pytest

from mtga_tracker import dashboard, game_derived, live_api, match_results
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.matchup_sideboard import matchup_sideboard
from tests.test_matchup_sideboard import BO3, _build, _game
from tests.test_tracker_combat_winner import make_tracker

ARENA_ID = "00000000-0000-4000-8000-000000000001"
ME, THEM = "LOCALUSER", "OTHERUSER"


def _final(winning_team, reason="ResultReason_Concede", games=(1,), result="ResultType_WinLoss"):
    return {
        "matchId": ARENA_ID,
        "matchCompletedReason": "MatchCompletedReasonType_Success",
        "resultList": [
            {"scope": "MatchScope_Game", "result": result, "winningTeamId": team, "reason": reason}
            for team in games
        ]
        + [
            {
                "scope": "MatchScope_Match",
                "result": result,
                "winningTeamId": winning_team,
                "reason": reason,
            }
        ],
    }


def _reserved(my_seat=1):
    other = 2 if my_seat == 1 else 1
    return [
        {"userId": ME, "playerName": "Me", "systemSeatId": my_seat, "teamId": my_seat},
        {"userId": THEM, "playerName": "Them", "systemSeatId": other, "teamId": other},
    ]


def _room_line(final, reserved, recipient=ME):
    body = {
        "transactionId": "t",
        "matchGameRoomStateChangedEvent": {
            "gameRoomInfo": {
                "gameRoomConfig": {"reservedPlayers": reserved, "matchId": ARENA_ID},
                "stateType": "MatchGameRoomStateType_MatchCompleted",
                "finalMatchResult": final,
            }
        },
    }
    return (
        f"[UnityCrossThreadLogger]11/30/2026 9:10:13 PM: Match to {recipient}: "
        f"MatchGameRoomStateChangedEvent {json.dumps(body)}"
    )


# --- reading Arena's result ---------------------------------------------------


def test_the_local_team_comes_from_the_seat_and_the_room_must_agree():
    final = _final(1)
    assert match_results.local_match_result(final, _reserved(1), 1, ME) == (
        "win",
        "ResultReason_Concede",
    )
    assert match_results.local_match_result(final, _reserved(2), 2, ME)[0] == "loss"
    # Seats swapped between games: the room's seat for the player decides.
    assert match_results.local_match_result(_final(2), _reserved(2), 2, None)[0] == "win"
    # Seat unknown: the room's addressee names the player.
    assert match_results.local_match_result(final, _reserved(1), None, ME)[0] == "win"
    # The seat and the addressee disagree: nothing is stored.
    assert match_results.local_match_result(final, _reserved(2), 1, ME) is None
    # Neither known, no match scope, or an unknown team: nothing.
    assert match_results.local_match_result(final, _reserved(1), None, None) is None
    no_scope = {"resultList": final["resultList"][:-1]}
    assert match_results.local_match_result(no_scope, _reserved(1), 1, ME) is None
    assert match_results.local_match_result(_final(None), _reserved(1), 1, ME) is None
    draw = _final(0, "ResultReason_Draw", result="ResultType_Draw")
    assert match_results.local_match_result(draw, _reserved(1), 1, ME) == (
        "draw",
        "ResultReason_Draw",
    )


# --- the tracker stores it ------------------------------------------------------


def _tracker(tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "tracker.sqlite3"
    tracker._diagnostic_text_path = tmp_path / "diagnostics.log"
    tracker.game_state.player_seat_id = 1
    return tracker


def _match_row(db_path, match_id="test-session:match:1", raw=ARENA_ID, best_of=3):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert or ignore into tracker_sessions (id, started_at) values "
            "('test-session', '2026-11-30T20:00:00')"
        )
        conn.execute(
            "insert into matches (id, session_id, raw_match_id, format, best_of) "
            "values (?, 'test-session', ?, 'Traditional_Ladder', ?)",
            (match_id, raw, best_of),
        )


def _stored(db_path, match_id="test-session:match:1"):
    with sqlite3.connect(db_path) as conn:
        return conn.execute(
            "select match_result, match_result_reason, match_result_source from matches "
            "where id = ?",
            (match_id,),
        ).fetchone()


def test_a_signal_after_the_last_game_is_saved_updates_the_row(tmp_path):
    tracker = _tracker(tmp_path)
    tracker._analytics_connect()
    _match_row(tracker._console_db_path)
    # Arena's id was cleared when the last game was saved: the seat and the
    # room's addressee still agree.
    tracker.game_state.arena_match_id = None
    tracker._capture_match_result(_room_line(_final(1, games=(1, 1)), _reserved(1)))
    assert _stored(tracker._console_db_path) == ("win", "ResultReason_Concede", "arena")


def test_a_signal_with_no_game_in_progress_is_stored(tmp_path):
    """The opponent leaves during sideboarding after game 1: only the room
    event comes, no game is on, and the row exists from game 1."""
    tracker = _tracker(tmp_path)
    tracker._analytics_connect()
    _match_row(tracker._console_db_path)
    tracker.game_state.in_match = False
    tracker.game_state.arena_match_id = ARENA_ID
    tracker._process_line(_room_line(_final(2, games=(2,)), _reserved(1)))
    assert _stored(tracker._console_db_path) == ("loss", "ResultReason_Concede", "arena")


def test_a_signal_before_its_row_exists_waits_for_the_save(tmp_path):
    tracker = _tracker(tmp_path)
    conn = tracker._analytics_connect()
    tracker._capture_match_result(_room_line(_final(1), _reserved(1)))
    assert ARENA_ID in tracker._pending_match_results
    _match_row(tracker._console_db_path)
    with game_derived.WRITE_LOCK:
        tracker._after_game_saved_match_results(conn)
    assert _stored(tracker._console_db_path) == ("win", "ResultReason_Concede", "arena")
    assert tracker._pending_match_results == {}


def test_a_seat_swap_between_games_reads_the_room(tmp_path):
    tracker = _tracker(tmp_path)
    tracker._analytics_connect()
    _match_row(tracker._console_db_path)
    tracker.game_state.player_seat_id = 2
    tracker._capture_match_result(_room_line(_final(2, games=(1, 2, 2)), _reserved(2)))
    assert _stored(tracker._console_db_path)[0] == "win"


def test_a_room_that_disagrees_with_the_seat_stores_nothing(tmp_path):
    tracker = _tracker(tmp_path)
    tracker._analytics_connect()
    _match_row(tracker._console_db_path)
    tracker.game_state.player_seat_id = 1
    tracker._capture_match_result(_room_line(_final(1), _reserved(2)))
    assert _stored(tracker._console_db_path) == (None, None, None)
    assert "Match result not stored" in (tmp_path / "diagnostics.log").read_text()


def test_a_broken_line_never_stops_tracking(tmp_path):
    tracker = _tracker(tmp_path)
    tracker._capture_match_result('Match to X: {"finalMatchResult": "nope"')
    tracker._capture_match_result("no result here")


# --- settling matches whose signal was missed ---------------------------------

NOW = datetime(2026, 12, 1, 12, 0, 0)


def _settle_db(tmp_path, matches):
    db_path = _build(tmp_path, matches)
    with sqlite3.connect(db_path) as conn:
        settled = match_results.settle(conn, NOW)
        rows = {
            row[0]: row[1:]
            for row in conn.execute(
                "select id, match_result, match_result_source from matches order by id"
            )
        }
    return settled, rows


def test_settle_one_nil_both_ways_two_wins_and_a_level_stop(tmp_path):
    settled, rows = _settle_db(
        tmp_path,
        [
            # Opponent conceded game 1 and nothing followed: a win.
            ("won", BO3, 3, "2026-11-01", [_game(1, "win", reason="Opponent conceded")]),
            # The player conceded game 1 and nothing followed: a loss.
            ("lost", BO3, 3, "2026-11-02", [_game(1, "loss", reason="You conceded")]),
            ("two", BO3, 3, "2026-11-03", [_game(1, "loss"), _game(2, "loss", 0)]),
            ("level", BO3, 3, "2026-11-04", [_game(1, "win"), _game(2, "loss", 0)]),
            ("bo1", "Ladder", 1, "2026-11-05", [_game(1, "win")]),
        ],
    )
    assert rows["won"] == ("win", "inferred")
    assert rows["lost"] == ("loss", "inferred")
    assert rows["two"] == ("loss", "games")
    assert rows["level"] == (None, None)
    assert rows["bo1"] == (None, None)
    assert settled == {"games": 1, "inferred": 2, "cleared": 0}


def test_a_restart_between_games_does_not_settle_an_open_match(tmp_path):
    """Game 1 ended twenty minutes ago and nothing came after it: the tracker
    may have restarted between game 1 and game 2."""
    recent = (NOW - timedelta(minutes=20)).strftime("%Y-%m-%d")
    db_path = _build(tmp_path, [("open", BO3, 3, recent, [_game(1, "win")])])
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update games set started_at = ?, ended_at = ?",
            ((NOW - timedelta(minutes=40)).isoformat(), (NOW - timedelta(minutes=20)).isoformat()),
        )
        assert match_results.settle(conn, NOW) == {"games": 0, "inferred": 0, "cleared": 0}
        # A later game of another match ends it.
        conn.execute(
            "insert into matches (id, session_id, format, best_of) values "
            "('next', 's', 'Ladder', 1)"
        )
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
            "values ('next-1', 's', 'next', 1, ?, 'win')",
            ((NOW - timedelta(minutes=5)).isoformat(),),
        )
        assert match_results.settle(conn, NOW) == {"games": 0, "inferred": 1, "cleared": 0}


def test_settle_never_overwrites_arena(tmp_path):
    db_path = _build(tmp_path, [("m", BO3, 3, "2026-11-01", [_game(1, "win")])])
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update matches set match_result = 'loss', match_result_source = 'arena' "
            "where id = 'm'"
        )
        match_results.settle(conn, NOW)
        assert conn.execute("select match_result, match_result_source from matches").fetchone() == (
            "loss",
            "arena",
        )


# --- migration 44 ----------------------------------------------------------------


def test_migration_44_adds_the_columns_settles_history_and_runs_twice(tmp_path):
    db_path = _build(
        tmp_path,
        [
            ("won", BO3, 3, "2026-07-01", [_game(1, "win", reason="Opponent conceded")]),
            ("level", BO3, 3, "2026-07-02", [_game(1, "win"), _game(2, "loss", 0)]),
        ],
    )
    conn = sqlite3.connect(db_path)
    for name, _kind in match_results.COLUMNS:
        conn.execute(f"ALTER TABLE matches DROP COLUMN {name}")
    conn.execute("DELETE FROM schema_migrations WHERE version = 44")
    conn.commit()
    assert not match_results.columns_ready(conn)
    AnalyticsStore.apply_pending_migrations(conn)
    assert match_results.columns_ready(conn)
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 44").fetchone()
    rows = dict(conn.execute("select id, match_result from matches"))
    assert rows == {"won": "win", "level": None}
    AnalyticsStore._migrate_v44_match_results(conn)
    AnalyticsStore.ensure_schema(conn)
    conn.close()


# --- readers ----------------------------------------------------------------------


def _store_result(db_path, match_id, result, source="arena"):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update matches set match_result = ?, match_result_source = ? where id = ?",
            (result, source, match_id),
        )


def _drop_columns(db_path):
    with sqlite3.connect(db_path) as conn:
        for name, _kind in match_results.COLUMNS:
            conn.execute(f"ALTER TABLE matches DROP COLUMN {name}")


def _history(tmp_path):
    return _build(
        tmp_path,
        [
            ("c1", BO3, 3, "2026-06-01", [_game(1, "win", reason="Opponent conceded")]),
            ("c2", BO3, 3, "2026-06-02", [_game(1, "loss", reason="You conceded")]),
            ("full", BO3, 3, "2026-06-03", [_game(1, "win"), _game(2, "win", 0)]),
        ],
    )


def test_the_sideboard_evidence_counts_a_stored_result(tmp_path):
    db_path = _history(tmp_path)
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    assert (body["bo3_matches"], body["left_out"], body["inferred_matches"]) == (1, 2, 0)
    _store_result(db_path, "c1", "win")
    _store_result(db_path, "c2", "loss", "inferred")
    dashboard.clear_response_cache()
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    assert (body["bo3_matches"], body["left_out"], body["inferred_matches"]) == (3, 0, 1)
    assert body["record"]["matches"] == {"wins": 2, "losses": 1}


def test_the_matchup_record_uses_the_stored_result_and_reads_as_before_without(tmp_path):
    db_path = _history(tmp_path)
    before = dashboard.matchup_detail(db_path, "Azorius Lifegain")["bo3_matches"]
    # The one rule: 1-0 matches with no stored result are not decided.
    assert before == {"matches": 3, "wins": 1, "losses": 0}
    _store_result(db_path, "c1", "win")
    _store_result(db_path, "c2", "loss")
    assert dashboard.matchup_detail(db_path, "Azorius Lifegain")["bo3_matches"] == {
        "matches": 3,
        "wins": 2,
        "losses": 1,
    }
    _drop_columns(db_path)
    # Without the columns: decided by the games in view, as before.
    assert dashboard.matchup_detail(db_path, "Azorius Lifegain")["bo3_matches"] == {
        "matches": 3,
        "wins": 2,
        "losses": 1,
    }


def test_the_opponent_counters_take_a_stored_result_and_answer_as_before_without(tmp_path):
    db_path = _history(tmp_path)
    old = dashboard.opponents_list(db_path)["opponents"]
    assert (old[0]["wins"], old[0]["losses"]) == (2, 1)
    # Arena says the player won the match they led 0-1 (the opponent left
    # after winning game 1 by a timeout, say): the stored result wins.
    _store_result(db_path, "c2", "win")
    new = dashboard.opponents_list(db_path)["opponents"]
    assert (new[0]["wins"], new[0]["losses"]) == (3, 0)
    detail = dashboard.opponent_detail(db_path, "Them")
    assert (detail["summary"]["match_wins"], detail["summary"]["match_losses"]) == (3, 0)
    _drop_columns(db_path)
    assert dashboard.opponents_list(db_path)["opponents"] == old


def test_the_overlay_stops_the_plan_once_arena_ends_the_match(tmp_path):
    from tests.test_overlay_sideboard_plan import _plan, _status

    db_path = _build(
        tmp_path,
        [("cur", BO3, 3, "2026-06-10", [_game(1, "win", reason="Opponent conceded")])],
    )
    _plan(db_path)
    now = datetime(2026, 6, 10, 12, 0, 0)
    status = _status()
    assert live_api.build_overlay_payload(db_path, status=status, now=now)["sideboard_plan"]
    _store_result(db_path, "cur", "win")
    assert live_api.build_overlay_payload(db_path, status=status, now=now)["sideboard_plan"] is None


def test_the_overlay_memo_sees_a_stored_result(tmp_path):
    db_path = _build(tmp_path, [("cur", BO3, 3, "2026-06-10", [_game(1, "win")])])
    live_api.reset_poll_connections()
    uri = db_path.resolve().as_uri() + "?mode=ro"
    status = {
        "session_id": "s",
        "in_game": 0,
        "last_game_json": json.dumps({"session_id": "s", "match_id": "cur"}),
    }
    live_api._poll_live_status(uri)
    before = live_api._sideboard_inputs(uri, status)
    _store_result(db_path, "cur", "win")
    assert live_api._sideboard_inputs(uri, status) != before
    live_api.reset_poll_connections()


@pytest.mark.parametrize("has_columns", [True, False])
def test_outcome_sql_matches_the_python_rule(has_columns):
    conn = sqlite3.connect(":memory:")
    stored = "s" if has_columns else "NULL"
    sql = match_results.outcome_sql(stored, "w", "l")
    for s, w, l in [(None, 2, 0), (None, 1, 0), (None, 1, 2), ("win", 0, 1), (None, 1, 1)]:
        got = conn.execute(f"select {sql} from (select ? as s, ? as w, ? as l)", (s, w, l))
        expected = match_results.match_outcome(s if has_columns else None, w, l)
        assert got.fetchone()[0] == expected


def test_a_settled_result_follows_a_game_added_later(tmp_path):
    """An audit repair or a merge brings game 2 of a match settled at 1-0:
    the result is worked out again (here: level, so unknown)."""
    db_path = _build(tmp_path, [("m", BO3, 3, "2026-11-01", [_game(1, "win")])])
    with sqlite3.connect(db_path) as conn:
        match_results.settle(conn, NOW)
        assert conn.execute("select match_result from matches").fetchone() == ("win",)
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, ended_at, "
            "outcome) values ('m-2', 's', 'm', 2, '2026-11-01T02:00:00', "
            "'2026-11-01T02:20:00', 'loss')"
        )
        assert match_results.settle(conn, NOW)["cleared"] == 1
        assert conn.execute("select match_result, match_result_source from matches").fetchone() == (
            None,
            None,
        )


# --- quitting at the sideboard screen ---------------------------------------------
#
# Game 1 is over and saved, Arena shows the sideboard screen, and one player
# leaves: the client sends a match-scope ConcedeReq (when it is the player),
# then Arena's MatchCompleted room event and the room's state change come. No
# game 2 is played. The shapes are those of the real Bo3 replay (its game-1
# IntermissionReq, room event and state line); the quit itself is constructed,
# with and without a game-scope entry for the unplayed game.

QUIT_SHAPES = ["no_unplayed_entry", "unplayed_entry"]


def _after_game_one(tmp_path, game_one):
    """A tracker on the sideboard screen: game 1 (``game_one`` from the
    player's side) saved, the match open, no game on."""
    tracker = _tracker(tmp_path)
    tracker._analytics_connect()
    db_path = tracker._console_db_path
    _match_row(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, ended_at, "
            "outcome, outcome_reason) values ('test-session:match:1:game:1', 'test-session', "
            "'test-session:match:1', 1, '2026-11-30T20:54:00', '2026-11-30T21:03:00', ?, ?)",
            (game_one, "Opponent conceded" if game_one == "win" else "You reached 0 life"),
        )
    state = tracker.game_state
    state.in_match, state.match_complete = True, True
    state.player_seat_id, state.opponent_seat_id = 1, 2
    state.winner_seat = 1 if game_one == "win" else 2
    state.arena_match_id = ARENA_ID
    tracker._pending_game_summary = False
    return tracker


def _quit_lines(game_one, leaver, shape):
    game_team = 1 if game_one == "win" else 2
    match_team = 2 if leaver == "me" else 1
    games = (game_team,) if shape == "no_unplayed_entry" else (game_team, match_team)
    lines = []
    if leaver == "me":
        concede = {
            "requestId": 999,
            "clientToMatchServiceMessageType": "ClientToMatchServiceMessageType_ClientToGREMessage",
            "transactionId": "t",
            "payload": {
                "type": "ClientMessageType_ConcedeReq",
                "concedeReq": {"scope": "MatchScope_Match"},
            },
        }
        lines.append(
            "[UnityCrossThreadLogger]11/30/2026 9:04:29 PM: LOCALUSER to Match: "
            f"ClientToGremessage {json.dumps(concede)}"
        )
    lines.append(_room_line(_final(match_team, games=games), _reserved(1)))
    lines.append('[UnityCrossThreadLogger]STATE CHANGED {"old":"Playing","new":"MatchCompleted"}')
    return lines


def _games(db_path):
    with sqlite3.connect(db_path) as conn:
        return conn.execute(
            "select id, game_number, outcome from games order by game_number"
        ).fetchall()


@pytest.mark.parametrize("shape", QUIT_SHAPES)
@pytest.mark.parametrize(
    "game_one, leaver, expected",
    [
        ("loss", "me", "loss"),  # lose game 1, quit at the sideboard screen
        ("win", "me", "loss"),  # win game 1, quit: still a match loss
        ("win", "them", "win"),  # the opponent quits after losing game 1
        ("loss", "them", "win"),  # the opponent quits after winning game 1
    ],
)
def test_a_quit_at_the_sideboard_screen(tmp_path, game_one, leaver, expected, shape):
    tracker = _after_game_one(tmp_path, game_one)
    db_path = tracker._console_db_path
    before = _games(db_path)
    for line in _quit_lines(game_one, leaver, shape):
        tracker._process_line(line)
    # The match result, from Arena, written at once.
    assert _stored(db_path) == (expected, "ResultReason_Concede", "arena")
    # No game 2: no row, no game queued to be saved, game 1 untouched.
    assert _games(db_path) == before
    assert tracker._pending_game_summary is False
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("select games_played from matches").fetchone() == (0,)


@pytest.mark.parametrize("game_one", ["win", "loss"])
def test_a_sideboard_quit_ends_the_overlay_plan_and_adds_no_game(tmp_path, game_one):
    from tests.test_overlay_sideboard_plan import _plan, _status

    db_path = _build(
        tmp_path,
        [("cur", BO3, 3, "2026-06-10", [_game(1, game_one, reason="Opponent conceded")])],
    )
    _plan(db_path)
    now = datetime(2026, 6, 10, 12, 0, 0)
    assert live_api.build_overlay_payload(db_path, status=_status(), now=now)["sideboard_plan"]
    _store_result(db_path, "cur", "loss")
    assert (
        live_api.build_overlay_payload(db_path, status=_status(), now=now)["sideboard_plan"] is None
    )
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    # The match counts, with its one game: no game 2 in the record or swaps.
    assert body["bo3_matches"] == 1 and body["post_games"] == 0
    assert body["record"]["game2"] == {"wins": 0, "losses": 0}
    assert body["record"]["matches"] == {"wins": 0, "losses": 1}
    assert body["record"]["game1"]["all"] == {
        "wins": int(game_one == "win"),
        "losses": int(game_one == "loss"),
    }


# --- the per-game rows the browser rolls a Bo3 up from --------------------------


def _friend_history(tmp_path):
    return _build(
        tmp_path,
        [
            # Won game 1, then the match was lost at the sideboard screen.
            ("q", "DirectGame", 3, "2026-06-01", [_game(1, "win")]),
            ("full", "DirectGame", 3, "2026-06-02", [_game(1, "win"), _game(2, "win", 0)]),
        ],
    )


@pytest.mark.parametrize(
    "stored, expected",
    [
        ("loss", (1, 1)),  # disagrees with the games: the stored result
        ("win", (2, 0)),  # agrees
        (None, (2, 0)),  # none stored: more game wins, as before
    ],
)
def test_challenges_count_a_friend_match_by_its_stored_result(tmp_path, stored, expected):
    db_path = _friend_history(tmp_path)
    if stored:
        _store_result(db_path, "q", stored)
    friend = dashboard.challenges(db_path)["friends"][0]
    assert (friend["wins"], friend["losses"]) == expected
    assert friend["matches"] == 2 and friend["games"] == 3


def test_challenges_without_the_columns_read_as_before(tmp_path):
    db_path = _friend_history(tmp_path)
    _drop_columns(db_path)
    body = dashboard.challenges(db_path)
    assert (body["friends"][0]["wins"], body["friends"][0]["losses"]) == (2, 0)
    assert all("match_result" not in row for row in body["games"])


def test_game_rows_carry_the_stored_result_only_with_the_columns(tmp_path):
    db_path = _friend_history(tmp_path)
    _store_result(db_path, "q", "loss")
    rows = {row["game_id"]: row for row in dashboard.all_games(db_path)["games"]}
    assert rows["q-1"]["match_result"] == "loss"
    assert (rows["q-1"]["match_wins"], rows["q-1"]["match_losses"]) == (1, 0)
    assert rows["full-1"]["match_result"] is None
    opponent = dashboard.opponent_detail(db_path, "Them")["games"]
    assert {row["game_id"]: row["match_result"] for row in opponent}["q-1"] == "loss"
    recent = dashboard.dashboard_snapshot(db_path)["recent"]
    assert {row["game_id"]: row["match_result"] for row in recent}["q-1"] == "loss"
    _drop_columns(db_path)
    dashboard.clear_response_cache()
    for row in dashboard.all_games(db_path)["games"]:
        assert "match_result" not in row
    for row in dashboard.opponent_detail(db_path, "Them")["games"]:
        assert "match_result" not in row
    for row in dashboard.dashboard_snapshot(db_path)["recent"]:
        assert "match_result" not in row


def test_matchup_latest_games_carry_the_stored_result(tmp_path):
    db_path = _history(tmp_path)
    _store_result(db_path, "c1", "win")
    recent = dashboard.matchup_detail(db_path, "Azorius Lifegain")["recent"]
    assert {row["game_id"]: row["match_result"] for row in recent}["c1-1"] == "win"
    _drop_columns(db_path)
    assert all(
        "match_result" not in row
        for row in dashboard.matchup_detail(db_path, "Azorius Lifegain")["recent"]
    )
