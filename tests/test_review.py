"""The Review page (review.py, review_store.py, migration 46): storage, the
reset and merge lists, the payload's rules and the write routes, over small
hand-built histories with made-up names."""

import json
import sqlite3
from datetime import datetime, timedelta

import pytest

from mtga_tracker import backup, coach_report, dashboard, review, review_edits, review_store
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.game_derived import DrawSummary
from tests.test_sideboard_plans import _request

PLAYER = "Brightmoor"
OPPONENT = "Quillfeather"
DECK = "Golgari Midrange"
NOW = datetime(2026, 12, 2, 20, 0, 0)


@pytest.fixture(autouse=True)
def _pinned_clock(monkeypatch):
    class Pinned(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW if tz is None else NOW.astimezone(tz)

    monkeypatch.setattr(dashboard, "datetime", Pinned)
    dashboard.clear_response_cache()


def _g(game_id, start, outcome="loss", **extra):
    return {"id": game_id, "start": start, "outcome": outcome, **extra}


def _db(tmp_path, games, name="review.sqlite3"):
    """One match per game unless ``match`` is given; each game lasts 10 minutes."""
    db_path = tmp_path / name
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('s', '2026-11-01T00:00:00')"
        )
        for game in games:
            match_id = game.get("match", f"m-{game['id']}")
            conn.execute(
                "INSERT OR IGNORE INTO matches (id, session_id, format, queue, event_name, best_of) "
                "VALUES (?, 's', ?, ?, ?, ?)",
                (match_id, game.get("fmt", "Ladder"), "q", "e", game.get("best_of", 1)),
            )
            start = datetime.fromisoformat(game["start"])
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, game_number, started_at, ended_at, "
                "outcome, outcome_reason, total_turns) VALUES (?, 's', ?, ?, ?, ?, ?, ?, ?)",
                (
                    game["id"],
                    match_id,
                    game.get("number", 1),
                    game["start"],
                    (start + timedelta(minutes=10)).isoformat(),
                    game["outcome"],
                    game.get("reason", "You conceded"),
                    game.get("turns", 8),
                ),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, seat_id, role, display_name, deck_name, "
                "went_first, mulligans, deck_size) VALUES (?, ?, 1, 'player', ?, ?, ?, ?, 60)",
                (
                    f"p-{game['id']}",
                    game["id"],
                    PLAYER,
                    game.get("deck", DECK),
                    game.get("went_first", 1),
                    game.get("mulligans", 0),
                ),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, seat_id, role, display_name, deck_match, "
                "deck_match_source) VALUES (?, ?, 2, 'opponent', ?, ?, 'list')",
                (f"o-{game['id']}", game["id"], OPPONENT, game.get("opp", "Azorius Lifegain")),
            )
    return db_path


def _week(tmp_path):
    """The last 7 days (Nov 26 - Dec 2) and the 7 before them."""
    return _db(
        tmp_path,
        [
            # A sitting: three losses in a row, a win, a loss.
            _g("a1", "2026-12-02T18:00:00"),
            _g("a2", "2026-12-02T18:15:00", went_first=0),
            _g("a3", "2026-12-02T18:30:00", opp="Mono-Red Aggro"),
            _g("a4", "2026-12-02T18:45:00", "win"),
            _g("a5", "2026-12-02T19:00:00", opp="Mono-Red Aggro"),
            # Left on turn 1: a quick concession.
            _g("b1", "2026-12-01T10:00:00", turns=1),
            # Conceded on turn 5 after going to five cards.
            _g("b2", "2026-11-28T10:00:00", turns=5, mulligans=2, opp="Mono-Red Aggro"),
            # The first second of the window, and the last second before it.
            _g("e1", "2026-11-26T00:00:30", reason="You reached 0 life", opp="Mono-Red Aggro"),
            _g("d1", "2026-11-25T23:59:59", opp="Mono-Red Aggro"),
            _g("c1", "2026-11-25T10:00:00"),
            _g("c2", "2026-11-20T10:00:00", "win"),
        ],
    )


def _post(db_path, path, body):
    return review_store.handle_post(path, body, db_path)


def _pick(db_path, game_id, reason, on=True):
    status, body = _post(
        db_path, "/api/game/reasons", {"game_id": game_id, "reason": reason, "on": on}
    )
    assert status == 200, body
    return body


def _walk(value):
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _walk(item)
    elif isinstance(value, list):
        for item in value:
            yield from _walk(item)
    else:
        yield value


# --- migration 46 and the baseline ------------------------------------------------


def _schema(db_path):
    with sqlite3.connect(db_path) as conn:
        return sorted(
            (row[0], row[1])
            for row in conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE tbl_name IN (?, ?, ?)",
                review_store.TABLES,
            )
        )


def test_fresh_and_upgraded_databases_agree(tmp_path):
    fresh = tmp_path / "fresh.sqlite3"
    AnalyticsStore(fresh).connect().close()
    upgraded = tmp_path / "old.sqlite3"
    AnalyticsStore(upgraded).connect().close()
    with sqlite3.connect(upgraded) as conn:
        for table in review_store.TABLES:
            conn.execute(f"DROP TABLE {table}")
        conn.execute("DELETE FROM schema_migrations WHERE version = 46")
        assert not review_store.tables_ready(conn)
    AnalyticsStore(upgraded).connect().close()
    AnalyticsStore(upgraded).connect().close()
    assert _schema(fresh) == _schema(upgraded)
    assert len(_schema(fresh)) >= 4  # three tables and the reason index
    with sqlite3.connect(upgraded) as conn:
        assert review_store.tables_ready(conn)
        assert conn.execute(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 46"
        ).fetchone() == (1,)


def test_migration_46_rolls_back_alone_on_failure(tmp_path, monkeypatch):
    path = tmp_path / "old.sqlite3"
    AnalyticsStore(path).connect().close()
    conn = sqlite3.connect(path)
    for table in review_store.TABLES:
        conn.execute(f"DROP TABLE {table}")
    conn.execute("DELETE FROM schema_migrations WHERE version = 46")
    conn.commit()

    def broken(conn):
        review_store.create_tables(conn)
        raise RuntimeError("boom")

    steps = [
        (version, broken if version == 46 else step)
        for version, step in AnalyticsStore.migration_steps()
    ]
    monkeypatch.setattr(AnalyticsStore, "migration_steps", staticmethod(lambda: tuple(steps)))
    with pytest.raises(RuntimeError):
        AnalyticsStore.apply_pending_migrations(conn)
    assert not review_store.tables_ready(conn)
    assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version = 46").fetchone()
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 45").fetchone()
    conn.close()


# --- reset and merge -----------------------------------------------------------------


def test_reset_deletes_the_games_reasons_and_keeps_the_players_list(tmp_path):
    assert "game_reasons" in dashboard.RESET_TABLES
    assert "game_review_state" in dashboard.RESET_TABLES
    assert "review_reasons" in dashboard.RESET_KEPT_TABLES
    for table in review_store.TABLES:
        assert table in backup.MERGE_SKIP_TABLES
    db_path = _week(tmp_path)
    _post(db_path, "/api/review/reasons", {"label": "Shuffler"})
    _pick(db_path, "a1", "Shuffler")
    _post(db_path, "/api/game/reasons", {"game_id": "a2", "nothing_to_learn": True})
    dashboard.reset_database(db_path, arena_probe=lambda: False)
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM game_reasons").fetchone() == (0,)
        assert conn.execute("SELECT COUNT(*) FROM game_review_state").fetchone() == (0,)
        assert conn.execute("SELECT label FROM review_reasons").fetchall() == [("Shuffler",)]


def test_merge_unions_by_key_and_the_local_row_wins(tmp_path):
    local = _week(tmp_path)
    other = _db(
        tmp_path,
        [_g("a1", "2026-12-02T18:00:00"), _g("x9", "2026-12-02T08:00:00")],
        name="other.sqlite3",
    )
    for path in (local, other):
        _post(path, "/api/review/reasons", {"label": "Shuffler"})
    _post(local, "/api/review/reasons", {"label": "Shuffler", "hidden": True})
    _post(other, "/api/review/reasons", {"label": "Roper"})
    _pick(local, "a1", "Misplay")
    _pick(other, "a1", "Tilted")
    _pick(other, "a1", "Shuffler")
    _pick(other, "x9", "Roper")
    _post(other, "/api/game/reasons", {"game_id": "a2x", "nothing_to_learn": True})
    with sqlite3.connect(local) as conn:
        counts = backup.merge_snapshot_into(conn, other)
    assert counts["review_reasons"] == 1
    with sqlite3.connect(local) as conn:
        assert dict(conn.execute("SELECT label, hidden FROM review_reasons")) == {
            "Shuffler": 1,
            "Roper": 0,
        }
        assert review_store.reasons_by_game(conn, ["a1", "x9"]) == {
            "a1": ["Misplay", "Tilted", "Shuffler"],
            "x9": ["Roper"],
        }
    # Merging the same backup again adds nothing.
    with sqlite3.connect(local) as conn:
        again = backup.merge_snapshot_into(conn, other)
    assert again["game_reasons"] == 0 and again["review_reasons"] == 0


# --- writes -------------------------------------------------------------------------


def test_picking_unpicking_and_the_nothing_flag(tmp_path):
    db_path = _week(tmp_path)
    status, body = _post(db_path, "/api/game/reasons", {"game_id": "a1", "nothing_to_learn": True})
    assert (status, body["nothing_to_learn"], body["reviewed"]) == (200, True, True)
    body = _pick(db_path, "a1", "misplay")  # any case: the starter
    assert body["reasons"] == ["Misplay"] and body["nothing_to_learn"] is False
    body = _pick(db_path, "a1", "Bad keep")
    assert body["reasons"] == ["Bad keep", "Misplay"]  # in the offer list's order
    body = _pick(db_path, "a1", "Misplay", on=False)
    assert body["reasons"] == ["Bad keep"]
    body = _pick(db_path, "a1", "Bad keep", on=False)
    assert body == {"game_id": "a1", "reasons": [], "nothing_to_learn": False, "reviewed": False}
    # Setting the flag leaves the reasons alone.
    _pick(db_path, "a2", "Tilted")
    status, body = _post(db_path, "/api/game/reasons", {"game_id": "a2", "nothing_to_learn": True})
    assert body["reasons"] == ["Tilted"] and body["nothing_to_learn"] is True


@pytest.mark.parametrize(
    "path, body, status",
    [
        ("/api/game/reasons", [], 400),
        ("/api/game/reasons", {"game_id": "a1"}, 400),
        ("/api/game/reasons", {"game_id": "", "reason": "Misplay", "on": True}, 400),
        ("/api/game/reasons", {"game_id": "a1", "reason": "Misplay", "on": "yes"}, 400),
        ("/api/game/reasons", {"game_id": "a1", "reason": "Shuffler", "on": True}, 400),
        # A loss reason on a win, a win reason on a loss, any reason on a draw.
        ("/api/game/reasons", {"game_id": "a4", "reason": "Misplay", "on": True}, 400),
        ("/api/game/reasons", {"game_id": "a1", "reason": "Played well", "on": True}, 400),
        ("/api/game/reasons", {"game_id": "x1", "reason": "Misplay", "on": True}, 400),
        ("/api/game/reasons", {"game_id": "x1", "reason": "Played well", "on": True}, 400),
        ("/api/game/reasons", {"game_id": "a1", "reason": "Sideboarding", "on": True}, 400),
        ("/api/game/reasons", {"game_id": "nope", "reason": "Misplay", "on": True}, 404),
        ("/api/game/reasons", {"game_id": "nope", "nothing_to_learn": True}, 404),
        ("/api/game/reasons", {"game_id": "x1", "nothing_to_learn": True}, 400),
        ("/api/game/reasons", {"game_id": "a1", "nothing_to_learn": 1}, 400),
        ("/api/game/reasons", {"game_ids": [], "nothing_to_learn": True}, 400),
        ("/api/game/reasons", {"game_ids": ["a1"], "nothing_to_learn": False}, 400),
        ("/api/game/reasons", {"game_ids": ["a1", "nope"], "nothing_to_learn": True}, 404),
        ("/api/game/reasons", {"game_ids": ["a1", "x1"], "nothing_to_learn": True}, 400),
        ("/api/game/reasons", {"game_ids": ["a1"] * 501, "nothing_to_learn": True}, 400),
        ("/api/review/reasons", {"label": ""}, 400),
        ("/api/review/reasons", {"label": "   "}, 400),
        ("/api/review/reasons", {"label": "x" * 31}, 400),
        ("/api/review/reasons", {"label": "tab\x07bell"}, 400),
        ("/api/review/reasons", {"label": "!!!"}, 400),
        ("/api/review/reasons", {"label": 7}, 400),
        ("/api/review/reasons", {"label": "Never added", "hidden": True}, 404),
        ("/api/review/reasons", {"label": "Never added", "delete": True}, 404),
        ("/api/review/reasons", {"label": "Never added", "rename_to": "Other"}, 404),
        ("/api/review/reasons", {"label": "Flood", "rename_to": ""}, 400),
        ("/api/review/reasons", {"label": "Flood", "rename_to": "x" * 31}, 400),
        ("/api/review/reasons", {"undo": "no-such-token"}, 404),
        ("/api/review/reasons", {"undo": 7}, 404),
        ("/api/review/reasons", {"label": "Roper", "side": "draw"}, 400),
        # The other side's starter is not an own reason.
        ("/api/review/reasons", {"label": "Played well"}, 400),
        ("/api/review/reasons", {"label": "Tilted", "side": "win"}, 400),
    ],
)
def test_every_refusal(tmp_path, path, body, status):
    db_path = _week(tmp_path)
    _add_draw(db_path)
    assert _post(db_path, path, body)[0] == status


def _add_draw(db_path, game_id="x1"):
    """A drawn game, outside every period the tests read."""
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO matches (id, session_id, format, queue, event_name, best_of) "
            "VALUES ('m-draw', 's', 'Ladder', 'q', 'e', 1)"
        )
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, game_number, started_at, ended_at, "
            "outcome, outcome_reason, total_turns) VALUES (?, 's', 'm-draw', 1, "
            "'2026-10-01T10:00:00', '2026-10-01T10:10:00', 'draw', 'Draw', 9)",
            (game_id,),
        )


def test_without_the_tables_writes_answer_409_and_the_payload_is_not_ready(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE game_reasons")
    for path, body in (
        ("/api/game/reasons", {"game_id": "a1", "reason": "Misplay", "on": True}),
        ("/api/review/reasons", {"label": "Shuffler"}),
    ):
        status, answer = _post(db_path, path, body)
        assert status == 409 and "Open the tracker once" in answer["error"]
    payload = review.review_payload(db_path, days=7)
    assert payload["ready"] is False
    assert payload["losses"] == 7 and payload["to_review"] == 7
    assert payload["tracker_saw"]["after_two_losses"]["count"] == 1
    assert [option["label"] for option in payload["reasons"]] == list(review_store.STARTER_REASONS)
    assert payload["older_tags"] == [] and payload["reviewed_this_week"] == 0


def test_a_busy_database_answers_503(tmp_path, monkeypatch):
    db_path = _week(tmp_path)
    monkeypatch.setattr(review_store, "WRITE_WAIT_SECONDS", 0.05)
    holder = sqlite3.connect(db_path)
    holder.execute("BEGIN IMMEDIATE")
    try:
        status, _body = _post(db_path, "/api/review/reasons", {"label": "Shuffler"})
    finally:
        holder.rollback()
        holder.close()
    assert status == 503


def test_own_reasons_add_hide_and_show(tmp_path):
    db_path = _week(tmp_path)
    status, body = _post(db_path, "/api/review/reasons", {"label": "  Shuffler   hosed "})
    assert status == 200 and body["created"] is True
    assert body["reason"] == {
        "label": "Shuffler hosed",
        "own": True,
        "hidden": False,
        "bo3_only": False,
    }
    # Unique without regard to case, spaces or punctuation; a starter is the starter.
    assert _post(db_path, "/api/review/reasons", {"label": "SHUFFLER-HOSED"})[1]["created"] is False
    status, body = _post(db_path, "/api/review/reasons", {"label": "mana  screw"})
    assert body["created"] is False and body["reason"]["label"] == "Mana screw"
    assert body["reason"]["own"] is False
    _pick(db_path, "a1", "shuffler hosed")
    status, body = _post(
        db_path, "/api/review/reasons", {"label": "Shuffler hosed", "hidden": True}
    )
    assert status == 200 and body["reason"]["hidden"] is True
    labels = [option["label"] for option in body["reasons"]]
    assert labels == list(review_store.STARTER_REASONS) + ["Shuffler hosed"]
    # Hidden: kept on the game, still pickable off, counted in You said.
    payload = review.review_payload(db_path, days=7)
    said = {row["label"]: row for row in payload["you_said"]}
    assert said["Shuffler hosed"]["count"] == 1 and said["Shuffler hosed"]["hidden"] is True
    # Adding it again shows it again.
    status, body = _post(db_path, "/api/review/reasons", {"label": "shuffler hosed"})
    assert body["reason"]["hidden"] is False


def test_an_own_reason_a_starter_now_names_is_offered_once(tmp_path):
    # Added in the player's words before "Misclick" was a starter.
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO review_reasons (label, hidden, created_at, side) "
            "VALUES ('Mis-click', 0, '2026-11-01T10:00:00', 'both')"
        )
        conn.execute(
            "INSERT INTO game_reasons (game_id, reason, created_at) "
            "VALUES ('a1', 'Mis-click', '2026-11-01T10:00:00')"
        )
    with sqlite3.connect(db_path) as conn:
        losses = review_store.reason_options(conn, review_store.LOSS)
        wins = review_store.reason_options(conn, review_store.WIN)
        kept = review_store.reasons_by_game(conn, ["a1"])
    assert [o["label"] for o in losses] == list(review_store.STARTER_REASONS)
    # Misclick is no win starter: the wins still offer it as the player's own.
    assert [o["label"] for o in wins][-1] == "Mis-click"
    assert kept == {"a1": ["Mis-click"]}
    status, body = _post(db_path, "/api/review/reasons", {"label": "mis click"})
    assert body["reason"] == {"label": "Misclick", "own": False, "hidden": False, "bo3_only": False}


def test_sideboarding_needs_a_best_of_three_game(tmp_path):
    db_path = _db(
        tmp_path,
        [_g("g1", "2026-12-02T10:00:00", best_of=3, fmt="Traditional_Ladder", match="m")],
    )
    assert _pick(db_path, "g1", "Sideboarding")["reasons"] == ["Sideboarding"]
    options = review.review_payload(db_path)["reasons"]
    assert [option["label"] for option in options if option["bo3_only"]] == ["Sideboarding"]


def test_bulk_nothing_to_learn_is_chunked(tmp_path, monkeypatch):
    games = [_g(f"q{n}", f"2026-12-02T{n % 24:02d}:00:00", turns=1) for n in range(60)]
    db_path = _db(tmp_path, games)
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 7)
    status, body = _post(
        db_path,
        "/api/game/reasons",
        {"game_ids": [game["id"] for game in games], "nothing_to_learn": True},
    )
    assert status == 200 and body["updated"] == 60
    payload = review.review_payload(db_path)
    assert payload["nothing_to_learn"] == 60 and payload["to_review"] == 0
    assert {entry["state"] for entry in payload["strip"]} == {"nothing"}


# --- the payload ---------------------------------------------------------------------


def test_reviewed_and_to_review(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) VALUES "
            "('a3', 'Held the removal too long.', '', '2026-12-02 18:50:00'), "
            "('a5', '', 'Roper', '2026-12-02 19:20:00')"
        )
    _pick(db_path, "a1", "Misplay")
    _post(db_path, "/api/game/reasons", {"game_id": "a2", "nothing_to_learn": True})
    payload = review.review_payload(db_path, days=7)
    states = {entry["game_id"]: entry["state"] for entry in payload["strip"]}
    assert states == {
        "e1": "to_review",
        "b2": "to_review",
        "b1": "quick",
        "a1": "reason",
        "a2": "nothing",
        "a3": "note",
        "a5": "note",
    }
    # Oldest to newest.
    assert [entry["game_id"] for entry in payload["strip"]] == [
        "e1",
        "b2",
        "b1",
        "a1",
        "a2",
        "a3",
        "a5",
    ]
    assert (payload["losses"], payload["reviewed"], payload["to_review"]) == (7, 4, 3)
    assert payload["quick_to_review"] == 1
    assert payload["nothing_to_learn"] == 1 and payload["with_reason"] == 1
    assert payload["oldest_unreviewed"] == {"game_id": "e1", "started_at": "2026-11-26T00:00:30"}
    rows = {row["game_id"]: row for row in payload["loss_games"]}
    assert [row["game_id"] for row in payload["loss_games"]] == [
        "a5",
        "a3",
        "a2",
        "a1",
        "b1",
        "b2",
        "e1",
    ]
    assert rows["a1"]["reasons"] == ["Misplay"] and rows["a1"]["reviewed"] is True
    assert rows["a3"]["note"] == "Held the removal too long."
    assert rows["b1"]["quick"] is True and rows["b1"]["reviewed"] is False
    assert rows["a5"]["tags"] == ["Roper"]
    # Reviewed in the last 7 days: the reason, the flag and the two notes.
    assert payload["reviewed_this_week"] == 4
    assert payload["last_reviewed_at"] >= "2026-12-02T"
    for key in ("format_label", "best_of", "deck", "colors", "flags", "lands_seen", "game_id"):
        assert key in rows["a1"]


def test_the_period_and_the_period_before_are_calendar_days(tmp_path):
    db_path = _week(tmp_path)
    payload = review.review_payload(db_path, days=7)
    assert payload["period"]["first"] == "2026-11-26"
    assert payload["period"]["last"] == "2026-12-02"
    assert payload["period"]["before"] == {"first": "2026-11-19", "last": "2026-11-25"}
    ids = {row["game_id"] for row in payload["loss_games"]}
    assert "e1" in ids and "d1" not in ids
    saw = payload["tracker_saw"]
    # Before: d1 to Mono-Red Aggro, c1 to Azorius Lifegain.
    assert saw["lost_to_most"]["opponent_deck"] == "Mono-Red Aggro"
    assert saw["lost_to_most"]["colors"] == "R"
    assert (saw["lost_to_most"]["count"], saw["lost_to_most"]["before"]) == (4, 1)
    assert saw["play"] == {
        "games": 7,
        "losses": 6,
        "loss_rate": 85.7,
        "before": {"games": 3, "losses": 2, "loss_rate": 66.7},
    }
    assert saw["draw"]["losses"] == 1 and saw["draw"]["before"]["games"] == 0
    assert payload["weeks"] == [{"first": "2026-11-26", "last": "2026-12-02"}]
    # From - to: the same number of days just before.
    payload = review.review_payload(db_path, since="2026-11-28", until="2026-12-01")
    assert payload["period"]["before"] == {"first": "2026-11-24", "last": "2026-11-27"}
    assert [row["game_id"] for row in payload["loss_games"]] == ["b1", "b2"]
    # All time has no period before.
    payload = review.review_payload(db_path)
    assert payload["period"]["before"] is None and payload["period"]["label"] == "all time"
    assert payload["tracker_saw"]["flood"]["before"] is None
    assert payload["losses"] == 9
    assert payload["weeks"][0]["first"] == "2026-11-25"
    assert sum(payload["tracker_saw"]["lost_to_most"]["by_week"]) == 5


def test_weeks_count_back_from_the_last_day(tmp_path):
    db_path = _week(tmp_path)
    payload = review.review_payload(db_path, days=10)
    assert payload["weeks"] == [
        {"first": "2026-11-23", "last": "2026-11-25"},
        {"first": "2026-11-26", "last": "2026-12-02"},
    ]
    assert payload["tracker_saw"]["after_two_losses"]["by_week"] == [0, 1]
    assert payload["tracker_saw"]["lost_to_most"]["by_week"] == [1, 4]


def test_the_tracker_saw(tmp_path, monkeypatch):
    db_path = _week(tmp_path)
    statuses = {
        "p-a1": (True, False, True),
        "p-a2": (False, True, False),
        "p-a3": (False, False, True),
    }

    def summaries(conn, participants):
        out = {}
        for pid, _size in participants:
            flood, screw, streak = statuses.get(pid, (False, False, False))
            out[pid] = DrawSummary(10, 4, 40.0, 3, 1, flood, screw, streak)
        return out, {}

    def quality(conn, participants):
        return {
            pid: {"total_cards_seen": 10, **summary._asdict()}
            for pid, summary in summaries(conn, participants)[0].items()
        }

    def comparison_only(conn, participants):
        assert not any(pid in statuses for pid, _ in participants)
        return summaries(conn, participants)

    monkeypatch.setattr(dashboard, "_draw_quality_batch", quality)
    monkeypatch.setattr(dashboard, "_draw_summary_batch", comparison_only)
    payload = review.review_payload(db_path, days=7)
    saw = payload["tracker_saw"]
    assert saw["after_two_losses"]["count"] == 1
    assert saw["conceded_by_turn_6"]["count"] == 2  # b1 (turn 1) and b2 (turn 5)
    assert saw["after_mulligan"]["count"] == 1 and saw["after_mulligan"]["to_five_or_fewer"] == 1
    # The pages' Draw Status: a flood game with a land streak counts as Flood only.
    assert (saw["flood"]["count"], saw["mana_screw"]["count"], saw["land_streak"]["count"]) == (
        1,
        1,
        1,
    )
    rows = {row["game_id"]: row for row in payload["loss_games"]}
    assert rows["a1"]["suggested"] == ["Flood"]
    assert rows["a2"]["suggested"] == ["Mana screw"]
    assert rows["a3"]["suggested"] == []
    assert rows["a3"]["after_two_losses"] is True and rows["a1"]["after_two_losses"] is False


def test_a_sitting_breaks_at_sixty_minutes_and_ignores_the_deck_filter(tmp_path):
    db_path = _db(
        tmp_path,
        [
            _g("s1", "2026-12-02T08:00:00", deck="Boros Mouse"),
            _g("s2", "2026-12-02T08:20:00", deck="Boros Mouse"),
            _g("s3", "2026-12-02T08:40:00"),  # after two losses, with another deck
            # 08:50 to 09:50 is exactly 60 minutes: a new sitting.
            _g("t1", "2026-12-02T09:50:00"),
            _g("t2", "2026-12-02T10:00:00"),
            _g("t3", "2026-12-02T10:11:00", outcome="draw"),
            _g("t4", "2026-12-02T10:22:00"),  # a draw in between
            _g("t5", "2026-12-02T10:33:00"),
            _g("t6", "2026-12-02T10:44:00"),  # t4, t5 lost
            _g("u1", "2026-12-02T12:00:00", outcome=None),  # unknown results are not in the run
            _g("u2", "2026-12-02T12:01:00"),
        ],
    )
    payload = review.review_payload(db_path, deck=DECK)
    flagged = {row["game_id"] for row in payload["loss_games"] if row["after_two_losses"]}
    assert flagged == {"s3", "t6"}
    assert payload["tracker_saw"]["after_two_losses"]["count"] == 2
    # u2 follows t6 by more than an hour.
    assert "u2" not in flagged


def test_a_period_with_no_losses_answers_zeros(tmp_path):
    db_path = _week(tmp_path)
    payload = review.review_payload(db_path, since="2026-11-20", until="2026-11-20")
    assert payload["losses"] == 0 and payload["loss_games"] == [] and payload["strip"] == []
    assert payload["oldest_unreviewed"] is None
    assert payload["tracker_saw"]["lost_to_most"] is None
    assert payload["tracker_saw"]["flood"] == {"count": 0, "before": 0, "by_week": [0]}
    status, body = review.handle_get("/api/review", {"days": ["1"], "deck": ["Nobody"]}, db_path)
    assert status == 200 and json.loads(body)["losses"] == 0


def test_you_said_counts_now_before_and_by_week(tmp_path):
    db_path = _week(tmp_path)
    _post(db_path, "/api/review/reasons", {"label": "Shuffler"})
    for game_id in ("a1", "a2", "b2"):
        _pick(db_path, game_id, "Misplay")
    _pick(db_path, "a1", "Shuffler")
    _pick(db_path, "d1", "Misplay")
    _pick(db_path, "c1", "Tilted")
    said = review.review_payload(db_path, days=7)["you_said"]
    assert said == [
        {
            "label": "Misplay",
            "own": False,
            "hidden": False,
            "count": 3,
            "before": 1,
            "by_week": [3],
        },
        {
            "label": "Shuffler",
            "own": True,
            "hidden": False,
            "count": 1,
            "before": 0,
            "by_week": [1],
        },
        {"label": "Tilted", "own": False, "hidden": False, "count": 0, "before": 1, "by_week": [0]},
    ]
    said = review.review_payload(db_path)["you_said"]
    assert said[0]["before"] is None and said[0]["count"] == 4


def test_no_display_name_is_in_the_payload(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) VALUES "
            "('c1', 'They played fast.', 'tilt', '2026-11-25 11:00:00')"
        )
        conn.execute(
            "UPDATE participants SET deck_match = ? WHERE id = 'o-a1'", (f"{OPPONENT} Ramp",)
        )
    payload = review.review_payload(db_path)
    for value in _walk(payload):
        if isinstance(value, str):
            assert PLAYER not in value and OPPONENT not in value


def test_a_second_opinion_shows_only_while_game_review_is_on(tmp_path, monkeypatch):
    from mtga_tracker import ai_settings

    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO ai_reviews (kind, game_id, provider, model, prompt_version, status, "
            "reply_text, created_at) VALUES ('game', 'a1', 'openai', 'm', 1, 'plain', 'x', '2026-12-02')"
        )
    rows = {row["game_id"]: row for row in review.review_payload(db_path)["loss_games"]}
    assert rows["a1"]["has_second_opinion"] is True and rows["a2"]["has_second_opinion"] is False
    monkeypatch.setattr(ai_settings, "feature_enabled", lambda kind, path=None: False)
    rows = {row["game_id"]: row for row in review.review_payload(db_path)["loss_games"]}
    assert rows["a1"]["has_second_opinion"] is False


def test_each_loss_carries_its_replay_availability(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for game_id in ("a1", "a2"):
            conn.execute(
                "INSERT INTO game_events (session_id, game_id, event_time, event_type, text) "
                "VALUES ('s', ?, '2026-12-02T18:01:00', 'turn', 'Turn 1')",
                (game_id,),
            )
        conn.execute("UPDATE games SET replay_version = 1 WHERE id = 'a1'")
    rows = {row["game_id"]: row for row in review.review_payload(db_path)["loss_games"]}
    assert rows["a1"]["replay"] == {"state": "recorded", "reason": None}
    assert rows["a2"]["replay"] == {"state": "reconstructed", "reason": None}
    assert rows["a3"]["replay"] == {"state": "unavailable", "reason": "no events"}


def test_notes_without_a_reason(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for game_id in ("a1", "a2", "a3", "a5", "b2"):
            conn.execute(
                "INSERT INTO game_annotations (game_id, note, tags, updated_at) "
                "VALUES (?, ?, '', '2026-12-02 19:00:00')",
                (game_id, f"Note on {game_id}"),
            )
    _pick(db_path, "a5", "Misplay")
    notes = review.review_payload(db_path, days=7)["notes_without_reason"]
    assert [note["game_id"] for note in notes] == ["a3", "a2", "a1"]
    assert notes[0] == {
        "game_id": "a3",
        "started_at": "2026-12-02T18:30:00",
        "note": "Note on a3",
        "deck": DECK,
        "opponent_deck": "Mono-Red Aggro",
    }


# --- Game Detail, the deck report and the AI prompts ------------------------------------


def test_game_detail_gains_the_fields_only_with_the_tables(tmp_path):
    db_path = _week(tmp_path)
    _pick(db_path, "a1", "Misplay")
    detail = dashboard.game_detail(db_path, "a1")
    assert detail["reasons"] == ["Misplay"] and detail["nothing_to_learn"] is False
    options = detail["reason_options"]
    assert [option["label"] for option in options] == list(review_store.STARTER_REASONS)
    assert set(options[0]) == {"label", "own", "hidden", "bo3_only", "suggested"}
    keys = list(detail)
    with sqlite3.connect(db_path) as conn:
        for table in review_store.TABLES:
            conn.execute(f"DROP TABLE {table}")
    without = dashboard.game_detail(db_path, "a1")
    assert list(without) == [
        k for k in keys if k not in ("reasons", "reason_options", "nothing_to_learn")
    ]
    assert {k: v for k, v in detail.items() if k in without} == without


def test_suggested_follows_the_game_draw_status():
    assert review_store.suggested_reasons({"is_flood": True, "is_screw": True}) == ["Flood"]
    assert review_store.suggested_reasons({"is_screw": True, "is_land_streak": True}) == [
        "Mana screw"
    ]
    assert review_store.suggested_reasons({"is_land_streak": True}) == []


def test_reasons_join_the_tags_in_the_coach_report_without_duplicates(tmp_path):
    db_path = _week(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) VALUES "
            "('a1', '', 'misplay,vs Quillfeather', '2026-12-02 19:00:00')"
        )
    before = coach_report.coach_report(db_path)
    _post(db_path, "/api/review/reasons", {"label": f"{OPPONENT} again"})
    _pick(db_path, "a1", "Misplay")
    _pick(db_path, "a1", "Tilted")
    _pick(db_path, "a2", f"{OPPONENT} again")
    report = coach_report.coach_report(db_path)
    rows = {row["game_id"]: row for row in report["loss_games"]}
    assert rows["a1"]["tags"] == ["misplay", "vs Opponent", "Tilted"]
    assert rows["a2"]["tags"] == ["Opponent again"]
    # Nothing else moved.
    for row in report["loss_games"]:
        row.pop("tags")
    for row in before["loss_games"]:
        row.pop("tags")
    assert report == before


def test_reasons_join_the_tags_in_the_game_review_prompt(tmp_path, monkeypatch):
    from mtga_tracker import ai_prompts
    from tests.ai_game_fixtures import (
        fixture_cards,
        load_replay_fixture,
        use_card_db,
        write_card_db,
    )

    write_card_db(tmp_path / "Raw", fixture_cards("mulligan_counter_unknown"))
    use_card_db(monkeypatch, tmp_path / "Raw")
    db_path = tmp_path / "t.sqlite3"
    game_id = load_replay_fixture(db_path, "mulligan_counter_unknown")

    def prompt():
        return ai_prompts.build_game_prompt(
            db_path, game_id, None, budget_tokens=16000, chars_per_token=3.8, max_tokens=16000
        ).user

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) "
            "VALUES (?, 'Slow hand.', 'tilted', '2026-07-26T02:00:00')",
            (game_id,),
        )
    plain = prompt()
    assert "Tags: tilted" in plain
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "INSERT INTO game_reasons (game_id, reason, created_at) VALUES (?, ?, '2026-07-26')",
            [(game_id, "Tilted"), (game_id, "Misplay")],
        )
    assert "Tags: tilted; Misplay" in prompt()
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM game_reasons")
    assert prompt() == plain


def test_tags_with_reasons():
    assert review_store.tags_with_reasons(["a", "a"], []) == ["a", "a"]
    assert review_store.tags_with_reasons(["Mana-Screw"], ["Mana screw", "Flood", "flood"]) == [
        "Mana-Screw",
        "Flood",
    ]


# --- the cache and the route -------------------------------------------------------------


def test_the_fingerprint_moves_on_a_write_and_is_unchanged_without_the_tables(tmp_path):
    db_path = _week(tmp_path)
    first = dashboard._analytics_fingerprint(db_path)
    _pick(db_path, "a1", "Misplay")
    picked = dashboard._analytics_fingerprint(db_path)
    assert picked != first
    _post(db_path, "/api/game/reasons", {"game_id": "a2", "nothing_to_learn": True})
    flagged = dashboard._analytics_fingerprint(db_path)
    assert flagged != picked
    _post(db_path, "/api/review/reasons", {"label": "Shuffler"})
    added = dashboard._analytics_fingerprint(db_path)
    assert added != flagged
    _post(db_path, "/api/review/reasons", {"label": "Shuffler", "hidden": True})
    assert dashboard._analytics_fingerprint(db_path) != added
    with sqlite3.connect(db_path) as conn:
        for table in review_store.TABLES:
            conn.execute(f"DROP TABLE {table}")
    without = dashboard._analytics_fingerprint(db_path)
    assert len(without) == len(first) - 1
    assert without[:-2] == first[:-3] and without[-2:] == first[-2:]


def test_http_read_write_and_guards(tmp_path):
    db_path = _week(tmp_path)
    status, body = _request(db_path, "GET", "/api/review?days=7")
    assert status == 200 and body["losses"] == 7 and body["to_review"] == 7
    status, body = _request(
        db_path, "POST", "/api/game/reasons", {"game_id": "a1", "reason": "Misplay", "on": True}
    )
    assert status == 200 and body["reasons"] == ["Misplay"]
    # The write shows at once.
    status, body = _request(db_path, "GET", "/api/review?days=7")
    assert body["reviewed"] == 1
    assert _request(db_path, "POST", "/api/review/reasons", {"label": "Roper"})[0] == 200
    for headers in ({"Origin": "http://evil.test"}, {"Content-Type": "text/plain"}):
        assert (
            _request(db_path, "POST", "/api/review/reasons", {"label": "Tilt"}, headers)[0] == 403
        )
    assert _request(db_path, "POST", "/api/game/reasons", raw=b"{nope")[0] == 400
    assert _request(db_path, "POST", "/api/game/reasons", raw=b"x" * 70_000)[0] == 400
    status, body = _request(
        db_path, "POST", "/api/game/reasons", {"game_id": "zz", "reason": "Misplay", "on": True}
    )
    assert status == 404 and "zz" in body["error"]
    status, body = _request(db_path, "GET", "/api/game?id=a1")
    assert status == 200 and body["reasons"] == ["Misplay"]


def test_the_payload_carries_the_deck_and_format_pickers(tmp_path):
    db_path = _db(
        tmp_path,
        [
            _g("a1", "2026-12-02T18:00:00", deck="Golgari Midrange"),
            _g("a2", "2026-12-01T18:00:00", "win", deck="azorius tempo", fmt="Traditional_Ladder"),
        ],
    )
    payload = review.review_payload(db_path, days=7)
    # The Overview's own lists, whatever the period: every deck, every format.
    with sqlite3.connect(db_path) as conn:
        decks, formats = dashboard._filter_option_lists(conn)
    assert payload["filter_options"] == {"decks": decks, "formats": formats}
    assert payload["filter_options"]["decks"] == ["azorius tempo", "Golgari Midrange"]
    assert [option["raw_format"] for option in formats] == ["Ladder", "Traditional_Ladder"]


def test_a_note_saved_without_tags_keeps_the_stored_tags(tmp_path):
    db_path = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")])
    dashboard.save_game_annotation(db_path, "a1", note="first", tags=["Tilt", "Roper"])
    saved = dashboard.save_game_annotation(
        db_path, "a1", note="Held removal too long.", keep_tags=True
    )
    assert saved["tags"] == ["Tilt", "Roper"]
    stored = dashboard.game_annotation(db_path, "a1")
    assert (stored["note"], stored["tags"]) == ("Held removal too long.", ["Tilt", "Roper"])
    # Without a stored row, the note alone makes one; an empty note and no tags delete it.
    dashboard.save_game_annotation(db_path, "a1", note="", tags=[])
    dashboard.save_game_annotation(db_path, "a1", note="Only a note", keep_tags=True)
    assert dashboard.game_annotation(db_path, "a1")["tags"] == []
    dashboard.save_game_annotation(db_path, "a1", note="", keep_tags=True)
    assert dashboard.game_annotation(db_path, "a1")["note"] == ""
    # Over HTTP the note alone changes, whatever tags a page still sends.
    dashboard.save_game_annotation(db_path, "a1", note="old", tags=["Tilt"])
    status, _ = _request(
        db_path, "POST", "/api/game/annotation", {"game_id": "a1", "note": "A new note"}
    )
    assert status == 200
    assert dashboard.game_annotation(db_path, "a1")["tags"] == ["Tilt"]
    _request(db_path, "POST", "/api/game/annotation", {"game_id": "a1", "note": "x", "tags": []})
    stored = dashboard.game_annotation(db_path, "a1")
    assert (stored["note"], stored["tags"]) == ("x", ["Tilt"])


# --- wins -------------------------------------------------------------------------------


def _wins(tmp_path):
    """The week's games plus wins: at 3 life, after a mulligan, against the deck
    lost to most (Mono-Red Aggro, 4 losses), a quick win, a plain one, and the
    same kinds the week before."""
    db_path = _db(
        tmp_path,
        [
            _g("a1", "2026-12-02T18:00:00"),
            _g("a3", "2026-12-02T18:30:00", opp="Mono-Red Aggro"),
            _g("a5", "2026-12-02T19:00:00", opp="Mono-Red Aggro"),
            _g("b2", "2026-11-28T10:00:00", opp="Mono-Red Aggro"),
            _g("e1", "2026-11-26T00:00:30", opp="Mono-Red Aggro"),
            _g("w1", "2026-12-01T10:00:00", "win", reason="Opponent conceded", turns=5),
            _g("w2", "2026-12-01T11:00:00", "win", mulligans=1, went_first=0),
            _g("w3", "2026-11-30T11:00:00", "win", opp="Mono-Red Aggro"),
            _g("w4", "2026-11-29T11:00:00", "win", turns=1, mulligans=1),
            _g("w5", "2026-11-29T12:00:00", "win", reason="Opponent reached 0 life"),
            _g("v1", "2026-11-20T12:00:00", "win", mulligans=2),
        ],
    )
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE participants SET ending_life = 20 WHERE role = 'player'")
        conn.execute("UPDATE participants SET ending_life = 3 WHERE id = 'p-w1'")
    return db_path


def test_the_wins_payload(tmp_path):
    db_path = _wins(tmp_path)
    losses = review.review_payload(db_path, days=7)
    wins = review.review_payload(db_path, days=7, result="win")
    assert "result" not in losses and "worth_a_look" not in losses["loss_games"][0]
    assert wins["result"] == "win"
    rows = {row["game_id"]: row for row in wins["loss_games"]}
    assert list(rows) == ["w2", "w1", "w3", "w5", "w4"]  # newest first
    # The same row as a loss's, plus worth_a_look.
    assert set(rows["w1"]) == set(losses["loss_games"][0]) | {"worth_a_look"}
    assert rows["w1"]["worth_a_look"] == ["low_life"]
    assert rows["w2"]["worth_a_look"] == ["mulligan"]
    assert rows["w3"]["worth_a_look"] == ["toughest_matchup"]
    # A quick win (left by turn 1) is never worth a look; a plain win neither.
    assert rows["w4"]["worth_a_look"] == [] and rows["w4"]["quick"] is True
    assert rows["w5"]["worth_a_look"] == []
    assert wins["worth_a_look_count"] == 3
    assert wins["toughest_matchup"] == {
        "opponent_deck": "Mono-Red Aggro",
        "colors": "R",
        "losses": 4,
    }
    for row in rows.values():
        assert row["suggested"] == [] and row["after_two_losses"] is False
    assert [option["label"] for option in wins["reasons"]] == list(review_store.WIN_STARTER_REASONS)
    assert wins["older_tags"] == []
    saw = wins["tracker_saw"]
    assert saw["opponent_conceded_by_turn_6"]["count"] == 1
    assert saw["after_mulligan"]["count"] == 2 and saw["after_mulligan"]["before"] == 1
    assert saw["after_mulligan"]["to_five_or_fewer_before"] == 1
    assert saw["won_at_low_life"]["count"] == 1
    assert saw["beat_most"]["opponent_deck"] == "Azorius Lifegain"
    assert saw["play"]["wins"] == 4 and saw["play"]["games"] == 9
    assert saw["draw"] == {
        "games": 1,
        "wins": 1,
        "win_rate": 100.0,
        "before": {"games": 0, "wins": 0, "win_rate": None},
    }
    # A reviewed win is still flagged, and no longer counted as worth a look.
    _pick(db_path, "w1", "Played well")
    again = review.review_payload(db_path, days=7, result="win")
    assert again["worth_a_look_count"] == 2
    assert again["you_said"][0]["label"] == "Played well"
    assert next(r for r in again["loss_games"] if r["game_id"] == "w1")["worth_a_look"] == [
        "low_life"
    ]


def test_the_route_reads_result_and_keeps_the_losses_by_default(tmp_path):
    db_path = _wins(tmp_path)
    status, body = review.handle_get("/api/review", {"days": ["7"], "result": ["wins"]}, db_path)
    assert status == 200 and json.loads(body)["result"] == "win"
    status, body = review.handle_get("/api/review", {"days": ["7"]}, db_path)
    assert "result" not in json.loads(body)
    status, body = review.handle_get("/api/review", {"days": ["7"], "result": ["draw"]}, db_path)
    assert "result" not in json.loads(body)


def test_reasons_and_nothing_to_learn_on_a_win(tmp_path):
    db_path = _wins(tmp_path)
    status, body = _post(db_path, "/api/game/reasons", {"game_id": "w2", "nothing_to_learn": True})
    assert (status, body["nothing_to_learn"]) == (200, True)
    body = _pick(db_path, "w2", "Opponent misplayed")
    assert body["reasons"] == ["Opponent misplayed"] and body["nothing_to_learn"] is False
    status, body = _post(
        db_path, "/api/game/reasons", {"game_id": "w2", "reason": "Misplay", "on": True}
    )
    assert status == 400 and "for losses" in body["error"]
    status, body = _post(
        db_path, "/api/game/reasons", {"game_id": "a1", "reason": "Great win", "on": True}
    )
    assert status == 400 and "for wins" in body["error"]
    # Sideboarding is on both sides, best-of-three only.
    status, _body = _post(
        db_path, "/api/game/reasons", {"game_id": "w2", "reason": "Sideboarding", "on": True}
    )
    assert status == 400
    status, body = _post(
        db_path, "/api/game/reasons", {"game_ids": ["w4", "a1"], "nothing_to_learn": True}
    )
    assert status == 200 and body["updated"] == 2
    # Unpicking works on any game.
    assert _pick(db_path, "w2", "Opponent misplayed", on=False)["reasons"] == []


def test_own_reasons_have_a_switch_per_side(tmp_path):
    db_path = _wins(tmp_path)
    status, body = _post(db_path, "/api/review/reasons", {"label": "Clutch topdeck", "side": "win"})
    assert status == 200 and body["created"] is True
    assert body["reasons"][-1] == {
        "label": "Clutch topdeck",
        "own": True,
        "hidden": False,
        "bo3_only": False,
    }
    _post(db_path, "/api/review/reasons", {"label": "Shuffler"})

    def shown(side):
        with sqlite3.connect(db_path) as conn:
            return {o["label"] for o in review_store.reason_options(conn, side) if not o["hidden"]}

    def listed(side):
        with sqlite3.connect(db_path) as conn:
            return {o["label"] for o in review_store.reason_options(conn, side)}

    # Listed on both sides; shown on the side it was added from.
    assert {"Clutch topdeck", "Shuffler"} <= listed("loss") & listed("win")
    assert "Clutch topdeck" in shown("win") and "Clutch topdeck" not in shown("loss")
    assert "Shuffler" in shown("loss") and "Shuffler" not in shown("win")
    # A loss reason added from a win is shown on both.
    status, body = _post(db_path, "/api/review/reasons", {"label": "shuffler", "side": "win"})
    assert status == 200 and body["created"] is False and body["reason"]["label"] == "Shuffler"
    assert body["reason"]["hidden"] is False
    _pick(db_path, "w5", "Shuffler")
    _pick(db_path, "a1", "Shuffler")
    # The columns an older build reads follow.
    with sqlite3.connect(db_path) as conn:
        assert dict(conn.execute("SELECT label, side FROM review_reasons")) == {
            "Clutch topdeck": "win",
            "Shuffler": "both",
        }
    # Hiding is per side.
    _post(db_path, "/api/review/reasons", {"label": "Shuffler", "hidden": True, "side": "win"})
    assert "Shuffler" in shown("loss") and "Shuffler" not in shown("win")
    with sqlite3.connect(db_path) as conn:
        assert conn.execute(
            "SELECT side, hidden FROM review_reasons WHERE label = 'Shuffler'"
        ).fetchone() == ("loss", 0)
    _post(db_path, "/api/review/reasons", {"label": "Shuffler", "hidden": True})
    with sqlite3.connect(db_path) as conn:
        assert conn.execute(
            "SELECT side, hidden FROM review_reasons WHERE label = 'Shuffler'"
        ).fetchone() == ("loss", 1)
    # An own reason can be picked on either side, shown there or not.
    assert _pick(db_path, "a1", "Clutch topdeck")["reasons"] == ["Clutch topdeck", "Shuffler"]


def test_merge_shows_a_reason_where_either_database_shows_it(tmp_path):
    local = _wins(tmp_path)
    other = _db(tmp_path, [_g("w1", "2026-12-01T10:00:00", "win")], name="other.sqlite3")
    _post(local, "/api/review/reasons", {"label": "Clutch"})
    _post(other, "/api/review/reasons", {"label": "Clutch", "side": "win"})
    _post(other, "/api/review/reasons", {"label": "Lucky draw", "side": "win"})
    _pick(other, "w1", "Lucky draw")
    with sqlite3.connect(local) as conn:
        counts = backup.merge_snapshot_into(conn, other)
    assert counts["review_reasons"] == 1
    with sqlite3.connect(local) as conn:
        assert dict(conn.execute("SELECT label, side FROM review_reasons")) == {
            "Clutch": "both",
            "Lucky draw": "win",
        }
        assert review_store.reasons_by_game(conn, ["w1"]) == {"w1": ["Lucky draw"]}


def _before_migration_51(db_path, side_column=True):
    """The database as a build before migration 51 left it."""
    with sqlite3.connect(db_path) as conn:
        for column in ("hidden_loss", "hidden_win", "origin") + (() if side_column else ("side",)):
            conn.execute(f"ALTER TABLE review_reasons DROP COLUMN {column}")
        conn.execute("DROP TABLE review_builtin_reasons")
        conn.execute("DROP TABLE review_reason_renames")
        conn.execute("ALTER TABLE game_annotations DROP COLUMN tags_moved_at")
        conn.execute("DELETE FROM schema_migrations WHERE version = 51")
        assert not review_store.edits_ready(conn)


@pytest.mark.parametrize("side_column", [True, False])
def test_a_database_from_before_the_edits(tmp_path, side_column):
    db_path = _wins(tmp_path)
    _post(db_path, "/api/review/reasons", {"label": "Shuffler"})
    _pick(db_path, "a1", "Shuffler")
    before = review.review_payload(db_path, days=7)
    _before_migration_51(db_path, side_column)
    dashboard.clear_response_cache()
    # It reads as before: the loss reason is shown on losses, off on wins.
    assert review.review_payload(db_path, days=7) == before
    wins = review.review_payload(db_path, days=7, result="win")
    assert [o["label"] for o in wins["reasons"] if not o["hidden"]] == list(
        review_store.WIN_STARTER_REASONS
    )
    # Picking still works; a change to the list waits for the tracker.
    assert _pick(db_path, "w1", "Got lucky")["reasons"] == ["Got lucky"]
    for body in (
        {"label": "Clutch", "side": "win"},
        {"label": "Clutch"},
        {"label": "Shuffler", "hidden": True},
        {"label": "Shuffler", "rename_to": "Shuffled"},
        {"label": "Shuffler", "delete": True},
    ):
        status, answer = _post(db_path, "/api/review/reasons", body)
        assert status == 409 and "Restart the tracker" in answer["error"], body
    assert review_edits.reasons_body(db_path)["editable"] is False
    assert dashboard._analytics_fingerprint(db_path) is not None
    # Opening the database through the tracker brings the edits, the reason as it was.
    AnalyticsStore(db_path).connect().close()
    with sqlite3.connect(db_path) as conn:
        assert conn.execute(
            "SELECT label, side, hidden_loss, hidden_win FROM review_reasons"
        ).fetchall() == [("Shuffler", "loss", 0, 1)]
    assert _post(db_path, "/api/review/reasons", {"label": "Clutch", "side": "win"})[0] == 200


def test_game_detail_offers_a_win_its_own_reasons(tmp_path):
    db_path = _wins(tmp_path)
    fields = review_store.game_fields(db_path, "w1", {"is_flood": True}, "win")
    assert [o["label"] for o in fields["reason_options"]] == list(review_store.WIN_STARTER_REASONS)
    assert not any(o["suggested"] for o in fields["reason_options"])
    loss = review_store.game_fields(db_path, "a1", {"is_flood": True}, "loss")
    assert [o["label"] for o in loss["reason_options"]][:2] == list(
        review_store.STARTER_REASONS[:2]
    )
    assert [o["label"] for o in loss["reason_options"] if o["suggested"]] == ["Flood"]


def test_a_reason_on_both_sides_counts_with_each_side_alone(tmp_path):
    db_path = _wins(tmp_path)
    assert _pick(db_path, "w1", "attacks and blocks")["reasons"] == ["Attacks and blocks"]
    assert _pick(db_path, "a1", "Attacks and blocks")["reasons"] == ["Attacks and blocks"]
    # Misclick is a loss reason only.
    status, body = _post(
        db_path, "/api/game/reasons", {"game_id": "w1", "reason": "Misclick", "on": True}
    )
    assert status == 400 and "losses" in body["error"]
    wins = {
        row["label"]: row
        for row in review.review_payload(db_path, days=7, result="win")["you_said"]
    }
    losses = {row["label"]: row for row in review.review_payload(db_path, days=7)["you_said"]}
    assert wins["Attacks and blocks"]["count"] == 1
    assert losses["Attacks and blocks"]["count"] == 1
