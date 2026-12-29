import sqlite3
from datetime import date

from mtga_tracker.personal_meta import personal_meta
from tests.test_review import _db, _g


def test_field_share_and_equal_calendar_windows(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("new", "2026-12-02T18:00:00", "win", opp="Azorius Lifegain"),
            _g("edge", "2026-11-26T00:00:00", opp="Orzhov Lifegain"),
            _g("unknown", "2026-12-02T19:00:00", opp=None),
            _g("old", "2026-11-25T23:59:59", opp="Mono-Red Aggro"),
            _g("older", "2026-11-19T00:00:00", "win", opp="Selesnya Lifegain"),
            _g("outside", "2026-11-18T23:59:59"),
            _g("brawl", "2026-12-02T10:00:00", fmt="Play_Brawl_Historic"),
        ],
    )
    result = personal_meta(db, days=7, today=date(2026, 12, 2))
    assert result["current"] == {"games": 3, "wins": 1, "losses": 2}
    assert result["previous"]["games"] == 2
    rows = {row["group"]: row for row in result["rows"]}
    assert rows["Lifegain"]["share"] == 66.7
    assert rows["Lifegain"]["previous_share"] == 50
    assert rows["Lifegain"]["change"] == 16.7
    assert rows["Lifegain"]["decks"][0]["wins"] == 1
    assert rows["Lifegain"]["matchups"] == [
        {"name": "Azorius Lifegain", "format": "Ladder", "previous": False},
        {"name": "Orzhov Lifegain", "format": "Ladder", "previous": False},
        {"name": "Selesnya Lifegain", "format": "Ladder", "previous": True},
    ]
    assert rows[None]["current"]["games"] == 1
    assert rows["Mono-Red Aggro"]["change"] == -50


def test_filtered_and_empty_period(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("ranked", "2026-12-02T18:00:00", fmt="Ladder"),
            _g("casual", "2026-12-02T18:00:00", fmt="Play"),
            _g("bo3", "2026-12-02T18:00:00", fmt="Traditional_Ladder", best_of=3),
            _g("historic", "2026-12-02T18:00:00", fmt="Historic_Ladder"),
            _g("explorer", "2026-12-02T18:00:00", fmt="Explorer_Ladder"),
        ],
    )
    today = date(2026, 12, 2)
    standard = personal_meta(db, days=7, fmt="standard", today=today)
    assert standard["current"]["games"] == 3
    assert {option["id"] for option in standard["formats"]} == {"standard", "historic", "explorer"}
    assert (
        personal_meta(db, days=7, fmt="standard", queue="casual", today=today)["current"]["games"]
        == 1
    )
    assert personal_meta(db, days=7, fmt="explorer", today=today)["current"]["games"] == 1
    result = personal_meta(db, days=7, fmt="standard", queue="ranked", best_of=3, today=today)
    assert result["current"]["games"] == 1
    assert result["previous"]["games"] == 0
    assert result["rows"][0]["change"] is None


def test_meta_route_uses_selected_queue_and_period(tmp_path):
    from tests.test_sideboard_plans import _request

    today = date.today().isoformat()
    db = _db(tmp_path, [_g("ranked", today + "T10:00:00", fmt="Ladder")])
    path = "/api/personal-meta?days=7&format=standard&best_of=1"
    status, result = _request(db, "GET", path + "&queue=ranked")
    assert status == 200 and result["current"]["games"] == 1
    assert result["period"]["last"] == today
    status, result = _request(db, "GET", "/api/personal-meta/unnamed?days=7")
    assert status == 200 and result == {"games": []}
    status, result = _request(db, "GET", path + "&queue=casual")
    assert status == 200 and not result["rows"]


def test_rank_uses_only_earlier_constructed_snapshots_in_same_session(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("earlier", "2026-12-01T12:00:00"),
            _g("gold", "2026-12-02T12:00:00"),
            _g("casual", "2026-12-02T12:20:00", fmt="Play"),
            _g("platinum", "2026-12-02T13:00:00"),
        ],
    )
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO tracker_sessions(id, started_at) VALUES ('other','2026-11-01T00:00:00')"
        )
        conn.executemany(
            "INSERT INTO rank_snapshots (session_id, captured_at, rank_class, rank_format, "
            "season_ordinal, rank_level, rank_step, rank_steps) VALUES (?, ?, ?, ?, 1, 1, 3, 6)",
            [
                ("other", "2026-12-01T10:00:00", "Diamond", "constructed"),
                ("s", "2026-12-02T10:00:00", "Gold", "constructed"),
                ("s", "2026-12-02T11:00:00", "Bronze", "limited"),
                ("s", "2026-12-02T12:11:00", "Platinum", "constructed"),
            ],
        )
    for rank, expected in [("Gold", 1), ("Platinum", 1), ("Diamond", 0), ("unknown", 1)]:
        report = personal_meta(db, today=date(2026, 12, 2), rank=rank)
        assert report["current"]["games"] == expected


def test_calendar_range_deck_and_exact_queue(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("prior-edge", "2026-11-29T00:00:00", opp=None),
            _g("prior-last", "2026-11-30T23:59:59", opp=None),
            _g("current-edge", "2026-12-01T00:00:00", opp=None),
            _g("current-last", "2026-12-02T23:59:59", opp=None),
            _g("other-deck", "2026-12-02T12:00:00", deck="Other", opp=None),
            _g("other-queue", "2026-12-02T12:00:00", fmt="Play", opp=None),
            _g("outside", "2026-12-03T00:00:00", opp=None),
        ],
    )
    scope = dict(deck="Golgari Midrange", raw_format="Ladder", today=date(2026, 12, 2))
    expected_period = {
        "first": "2026-12-01",
        "last": "2026-12-02",
        "previous_first": "2026-11-29",
        "previous_last": "2026-11-30",
    }
    for dates in [
        dict(since="2026-12-01", until="2026-12-02"),
        dict(since="2026-12-01"),
        dict(days=2, until="2026-12-02"),
    ]:
        result = personal_meta(db, **scope, **dates)
        assert result["period"] == expected_period
        assert result["current"]["games"] == result["previous"]["games"] == 2


def test_unnamed_games_follow_filters_and_show_public_cards(tmp_path):
    from mtga_tracker.personal_meta import unnamed_games

    db = _db(
        tmp_path,
        [
            _g("prior", "2026-11-29T10:00:00", opp=None),
            _g("unnamed", "2026-12-02T10:00:00", "win", opp=None),
            _g("other-deck", "2026-12-02T12:00:00", deck="Other", opp=None),
            _g("other-queue", "2026-12-02T12:00:00", fmt="Play", opp=None),
            _g("named", "2026-12-02T12:00:00"),
            _g("brawl", "2026-12-02T12:00:00", fmt="Play_Brawl_Historic", opp=None),
        ],
    )
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO cards(id, name, first_seen_at, color_identity) "
            "VALUES (1, 'Shock', '2026-12-02', 'R')"
        )
        conn.executemany(
            "INSERT INTO game_card_summary "
            "(game_id, participant_id, card_id, display_name, type_category, played_count) "
            "VALUES ('unnamed', ?, ?, ?, ?, ?)",
            [
                ("o-unnamed", 1, "Shock (Instant)", "Instant", 3),
                ("o-unnamed", 1, "Shock", "Other", 1),
                ("o-unnamed", None, "Mountain", "Land", 7),
                ("o-unnamed", None, "Card #55", "Other", 5),
                ("o-unnamed", None, "Revealed", "Creature", 0),
                ("p-unnamed", None, "My spell", "Creature", 4),
                *[("o-unnamed", None, f"Spell {i}", "Creature", 1) for i in range(8)],
            ],
        )
    scope = dict(deck="Golgari Midrange", raw_format="Ladder", today=date(2026, 12, 2))
    with sqlite3.connect(db) as conn:
        conn.executemany(
            "INSERT INTO game_card_summary "
            "(game_id, participant_id, display_name, type_category, played_count, milled_count) "
            "VALUES ('prior', 'o-prior', ?, ?, ?, ?)",
            [
                ("Forest (Land)", "Other", 2, 0),
                ("Revealed", "Creature", 0, 1),
                ("Unseen", "Other", 0, 0),
            ],
        )
    all_time = unnamed_games(db, **scope)["games"]
    assert all_time[1]["cards"] == ["Revealed", "Forest"]
    assert all_time[1]["card_types"] == {"Revealed": "Creature", "Forest": "Land"}
    assert [game["game_id"] for game in all_time] == ["unnamed", "prior"]
    recent = unnamed_games(db, days=1, **scope)["games"]
    assert [game["game_id"] for game in recent] == ["unnamed"]
    assert recent[0]["colors"] == "R"
    assert recent[0]["cards"] == ["Shock", *[f"Spell {i}" for i in range(8)], "Mountain"]
    assert recent[0]["card_types"]["Shock"] == "Instant"
    assert recent[0]["card_types"]["Mountain"] == "Land"
    assert set(recent[0]["card_types"]) == set(recent[0]["cards"])
    assert recent[0]["editable"] is True
    assert recent[0]["outcome"] == "win"
    assert recent[0]["format"] == "Ladder"
    assert "Ranked" in recent[0]["format_label"]
    assert unnamed_games(db, queue="casual", **scope)["games"] == []
    assert [
        game["game_id"] for game in unnamed_games(db, until="2026-11-30", **scope)["games"]
    ] == ["prior"]


def test_meta_handlers_calendar_periods_and_cache_keys(tmp_path):
    import json

    from mtga_tracker.personal_meta import PATH, UNNAMED_PATH, handle_get

    db = _db(tmp_path, [_g("game", "2026-12-01T10:00:00", opp=None)])
    query = {"since": ["2026-12-01"], "until": ["2026-12-02"], "raw_format": ["Ladder"]}
    status, body = handle_get(PATH, query, db)
    assert status == 200 and json.loads(body)["current"]["games"] == 1
    status, body = handle_get(UNNAMED_PATH, query, db)
    assert status == 200 and json.loads(body)["games"][0]["game_id"] == "game"
    status, body = handle_get(PATH, {**query, "deck": ["Other"]}, db)
    assert status == 200 and json.loads(body)["current"]["games"] == 0
    status, _ = handle_get(PATH, {"since": ["2026-12-02"], "until": ["2026-12-01"]}, db)
    assert status == 400
    status, _ = handle_get(UNNAMED_PATH, {"since": ["not a date"]}, db)
    assert status == 400
    status, _ = handle_get(PATH, {"days": ["999999999"]}, db)
    assert status == 400
