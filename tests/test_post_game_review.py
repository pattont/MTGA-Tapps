import sqlite3
from datetime import datetime, timedelta

import pytest

from mtga_tracker import (
    dashboard,
    deck_name_edits,
    deck_names_games,
    post_game_review,
    review_edits,
    review_store,
    settings,
)
from mtga_tracker.state import GameStarted
from tests.test_review import _db, _g
from tests.test_sideboard_plans import _request
from tests.test_tracker_combat_winner import make_tracker

TIME = "2026-12-01T18:00:00"


@pytest.mark.parametrize("outcome", ["win", "loss", "draw", "unknown"])
def test_prompt_only_after_a_decided_game_commits(tmp_path, monkeypatch, outcome):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "game.sqlite3"
    game = tracker.game_state
    game.game_start_time = datetime.fromisoformat(TIME)
    game.game_end_time = game.game_start_time + timedelta(minutes=2)
    game.player_seat_id, game.opponent_seat_id = 1, 2
    game.turns_taken_by_seat = {1: {1}, 2: {2}}
    monkeypatch.setattr(tracker, "_resolve_game_outcome", lambda: (outcome, "Finished"))
    calls = []
    tracker.review_callback = calls.append
    tracker._print_game_summary()
    if outcome in ("win", "loss"):
        assert len(calls) == 1
        assert post_game_review.load(tracker._console_db_path, calls[0]).outcome == outcome
    else:
        assert calls == []
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=True)
    assert calls[-1] == GameStarted()


def test_unsaved_result_has_no_prompt(tmp_path, monkeypatch):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "skip.sqlite3"
    monkeypatch.setattr(tracker, "_resolve_game_outcome", lambda: ("win", "Finished"))
    monkeypatch.setattr(tracker, "_persist_game_analytics", lambda *args: False)
    calls = []
    tracker.review_callback = calls.append
    tracker._print_game_summary()
    assert not calls


@pytest.mark.parametrize("target", ["Home", "EventLanding", "Decks"])
def test_return_to_menu_dismisses_even_before_deferred_summary(tmp_path, monkeypatch, target):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "game.sqlite3"
    tracker.game_state.match_complete = True
    tracker.game_state.game_start_time = datetime.fromisoformat(TIME)
    tracker.game_state.game_end_time = tracker.game_state.game_start_time + timedelta(minutes=2)
    tracker.game_state.player_seat_id, tracker.game_state.opponent_seat_id = 1, 2
    tracker.game_state.turns_taken_by_seat = {1: {1}, 2: {2}}
    calls = []
    tracker.review_callback = calls.append
    line = 'Client.SceneChange {"fromSceneName":"None","toSceneName":"' + target + '"}'
    tracker._parse_match_metadata(line, from_backfill=True)
    assert calls == []
    tracker._parse_match_metadata(line)
    assert calls == [None]
    monkeypatch.setattr(tracker, "_resolve_game_outcome", lambda: ("win", "Finished"))
    tracker._print_game_summary()
    assert calls == [None]
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=True)
    assert not tracker._left_review_screen


def test_opponent_early_concede_is_an_optional_win_reason(tmp_path):
    db = _db(tmp_path, [_g("a", TIME), _g("b", TIME, "win")])
    label = "Opponent Early Concede"
    win = post_game_review.load(db, "b")
    assert label in win.options and label not in win.picked
    assert label not in post_game_review.load(db, "a").options
    post_game_review.save(db, win, frozenset([label]), "")
    assert review_store.game_fields(db, "b", None, "win")["reasons"] == [label]


def test_prompt_uses_review_options_and_saves_to_the_right_game(tmp_path):
    db = _db(
        tmp_path, [_g("a", TIME), _g("b", TIME, "win", best_of=3, number=2), _g("c", TIME, "draw")]
    )
    review_edits.save_own_reason(db, {"side": "win", "label": "Good read"})
    review_edits.save_own_reason(db, {"side": "win", "label": "Got lucky", "hidden": True})
    assert post_game_review.load(db, "c") is None
    assert post_game_review.load(db, "missing") is None
    loss = post_game_review.load(db, "a")
    assert "Sideboarding" not in loss.options and "Good read" not in loss.options
    assert "Bad keep" in loss.options
    win = post_game_review.load(db, "b")
    assert win.game_number == 2
    assert "Got lucky" not in win.options and "Bad keep" not in win.options
    assert "Good read" in win.options and "Sideboarding" in win.options
    review_store.set_game_review(db, {"game_id": "b", "nothing_to_learn": True})
    post_game_review.save(
        db, win, frozenset(["Sideboarding", "Good read"]), "  Took out removal.  "
    )
    fields = review_store.game_fields(db, "b", None, "win")
    assert set(fields["reasons"]) == {"Sideboarding", "Good read"}
    assert not fields["nothing_to_learn"]
    assert dashboard.game_annotation(db, "b")["note"] == "Took out removal."
    assert post_game_review.load(db, "a") == loss


def test_conflicting_note_rolls_back_reasons_and_keeps_dashboard_edits(tmp_path):
    db = _db(tmp_path, [_g("a", TIME)])
    game = post_game_review.load(db, "a")
    dashboard.save_game_annotation(db, "a", "Edited elsewhere", ["Legacy"])
    with pytest.raises(ValueError, match="changed elsewhere"):
        post_game_review.save(db, game, frozenset(["Flood"]), "Draft", ("WU", "Flash"))
    updated = post_game_review.load(db, "a")
    assert updated.opponent == game.opponent
    assert not updated.picked and updated.note == "Edited elsewhere"
    review_store.set_game_review(db, {"game_id": "a", "reason": "Bad keep", "on": True})
    post_game_review.save(db, updated, frozenset(["Flood"]), "New note")
    assert post_game_review.load(db, "a").picked == {"Flood", "Bad keep"}
    assert dashboard.game_annotation(db, "a")["tags"] == ["Legacy"]


def test_deck_only_correction_uses_shown_name_and_changes_one_match(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("a", TIME, match="m", best_of=3),
            _g("b", TIME, "win", match="m", best_of=3, number=2),
            _g("c", TIME),
        ],
    )
    deck_name_edits.create_rename(db, "Azorius Lifegain", "WU", "Control")
    game = post_game_review.load(db, "b")
    assert game.opponent.label == "Azorius Control"
    assert (game.opponent.colors, game.opponent.type_text) == ("WU", "Control")
    post_game_review.save(db, game, game.picked, game.note, ("UR", "  My   Spells "))
    for game_id in ("a", "b"):
        result = post_game_review.load(db, game_id)
        assert result.opponent.user_name == "Izzet My Spells"
        assert not result.note and not result.picked
    assert post_game_review.load(db, "c").opponent == game.opponent
    assert "My Spells" in post_game_review.type_suggestions(db, "standard")


def test_color_only_edit_round_trips_between_post_game_and_game_detail(tmp_path, monkeypatch):
    db = _db(tmp_path, [_g("a", TIME, opp="Azorius Auras")])
    monkeypatch.setattr(dashboard, "_opponent_color_letters", lambda *args: "WU")
    game = post_game_review.load(db, "a")
    assert game.opponent.colors == "WU"
    post_game_review.save(db, game, game.picked, game.note, ("W", "Auras"))
    opponent = dashboard.game_detail(db, "a")["opponent"]
    assert opponent["deck_label"] == "Mono-White Auras"
    assert (opponent["colors"], opponent["color_label"]) == ("W", "Mono-White")
    assert post_game_review.load(db, "a").opponent.colors == "W"

    deck_name_edits.set_game_name(db, "a", "", "Auras")
    opponent = dashboard.game_detail(db, "a")["opponent"]
    assert (opponent["colors"], opponent["color_label"]) == ("C", "Colorless")
    assert post_game_review.load(db, "a").opponent.colors == "C"
    deck_name_edits.reset_game_name(db, "a")
    assert dashboard.game_detail(db, "a")["opponent"]["colors"] == "WU"


def test_deck_edit_protects_a_newer_manual_correction_but_allows_a_note(tmp_path):
    db = _db(tmp_path, [_g("a", TIME)])
    game = post_game_review.load(db, "a")
    deck_name_edits.set_game_name(db, "a", "U", "Tempo")
    with pytest.raises(ValueError, match="deck changed elsewhere"):
        post_game_review.save(db, game, game.picked, "Draft", ("WU", "Flash"))
    assert not post_game_review.load(db, "a").note
    post_game_review.save(db, game, game.picked, "Keep this note")
    saved = post_game_review.load(db, "a")
    assert saved.opponent.user_name == "Mono-Blue Tempo"
    assert saved.note == "Keep this note"


def test_manual_name_reaches_next_game_even_without_a_deck_file(tmp_path):
    db = _db(tmp_path, [_g("a", TIME, match="m", best_of=3)])
    game = post_game_review.load(db, "a")
    post_game_review.save(db, game, game.picked, "", ("BG", "Roots"))
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, game_number, started_at) "
            "VALUES ('b', 's', 'm', 2, ?)",
            (TIME,),
        )
        conn.execute(
            "INSERT INTO participants (id, game_id, seat_id, role) VALUES ('o-b', 'b', 2, 'opponent')"
        )
        deck_names_games.name_game(conn, "b", None)
        assert conn.execute(
            "SELECT deck_match, deck_match_source FROM participants WHERE id = 'o-b'"
        ).fetchone() == ("Golgari Roots", "user")


def test_unnamed_opponent_can_be_named_and_invalid_type_rolls_back(tmp_path):
    db = _db(tmp_path, [_g("a", TIME, opp=None)])
    game = post_game_review.load(db, "a")
    assert game.opponent.type_text == ""
    with pytest.raises(deck_name_edits.EditRefused, match="Type a deck type"):
        post_game_review.save(db, game, game.picked, "Draft", ("G", " "))
    assert post_game_review.load(db, "a") == game
    post_game_review.save(db, game, frozenset({"Bad keep"}), "Mulligan", ("G", "Ramp"))
    result = post_game_review.load(db, "a")
    assert result.opponent.user_name == "Mono-Green Ramp"
    assert result.note == "Mulligan" and result.picked == {"Bad keep"}


@pytest.mark.parametrize("fmt", ["Play_Brawl_Historic", "PremierDraft_DSK", "Unknown"])
def test_prompt_keeps_review_without_editor_outside_constructed(tmp_path, fmt):
    db = _db(tmp_path, [_g("a", TIME, fmt=fmt)])
    game = post_game_review.load(db, "a")
    assert game.opponent.pool is None
    with pytest.raises(ValueError, match="cannot be edited"):
        post_game_review.save(db, game, game.picked, "", ("WU", "Flash"))
    post_game_review.save(db, game, game.picked, "Draft")
    assert post_game_review.load(db, "a").note == "Draft"


def test_switch_is_local_persistent_and_independent_of_overlay(tmp_path):
    db = _db(tmp_path, [])
    url = "/api/settings/post-game-review"
    settings.merge_settings_section("overlay", {"enabled": False})
    assert settings.post_game_review_enabled()
    assert _request(db, "POST", url, {"enabled": 1})[0] == 400
    assert (
        _request(db, "POST", url, {"enabled": False}, {"Origin": "https://example.org"})[0] == 403
    )
    assert _request(db, "POST", url, {"enabled": False}) == (200, {"post_game_review": False})
    assert not settings.post_game_review_enabled()
    assert _request(db, "GET", "/api/settings")[1]["post_game_review"] is False
    assert _request(db, "POST", url, {"enabled": True})[0] == 200
    assert settings.read_settings_section("overlay") == {"enabled": False}


def test_scoreboard_reopens_only_the_current_finished_game_and_refreshes_its_name(
    tmp_path, monkeypatch
):
    import json
    from types import SimpleNamespace

    from mtga_tracker import live_api
    from mtga_tracker.analytics import AnalyticsStore

    db = _db(tmp_path, [_g("a", TIME, "win", opp="Azorius Enchantments")])
    snapshot = {"session_id": "s", "game_id": "a", "format": "Ladder", "opponent_colors": "WU"}
    with sqlite3.connect(db) as conn:
        AnalyticsStore(db)._upsert_live_status(
            conn,
            {
                "session_id": "s",
                "updated_at": datetime.now().isoformat(),
                "in_game": 0,
                "last_game_json": json.dumps(snapshot),
            },
        )
    path = "/api/live/review"
    assert _request(db, "POST", path, {"game_id": "a"})[0] == 409
    assert "review_game_id" not in _request(db, "GET", "/api/live")[1]
    calls = []
    control = SimpleNamespace(reopen_review_callback=calls.append)
    monkeypatch.setattr(dashboard.DashboardHandler, "tracker_control", control, raising=False)
    body = _request(db, "GET", "/api/live")[1]
    assert body["review_game_id"] == "a"
    assert body["now"]["opponent_deck"] == "Azorius Enchantments"
    assert "review_game_id" not in _request(db, "GET", "/api/live?events=0")[1]
    assert _request(db, "POST", path, {})[0] == 400
    assert _request(db, "POST", path, {"game_id": "a"}, {"Origin": "https://example.org"})[0] == 403
    assert _request(db, "POST", path, {"game_id": "other"})[0] == 409
    assert not calls
    assert _request(db, "POST", path, {"game_id": "a"})[0] == 202
    assert calls == ["a"]
    game = post_game_review.load(db, "a")
    post_game_review.save(db, game, game.picked, "", ("W", "Auras"))
    now = _request(db, "GET", "/api/live")[1]["now"]
    assert now["opponent_deck"] == "Mono-White Auras" and now["opponent_colors"] == "W"
    assert now["color_record"] is None or now["color_record"]["label"] == "Mono-White"
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE live_status SET in_game=1, game_id='new'")
    assert _request(db, "POST", path, {"game_id": "a"})[0] == 409
    assert calls == ["a"]
    live_api.reset_poll_connections()


def test_series_requires_same_bo3_match_opponent_and_decided_games(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("a", TIME, match="series", best_of=3),
            _g("b", TIME, match="series", number=2, outcome="win"),
            _g("c", TIME, match="series", number=3),
            _g("d", TIME, match="other", best_of=3),
            _g("e", TIME, match="single"),
            _g("f", TIME, match="single", number=2),
        ],
    )

    def ids(key):
        return [g.game_id for g in post_game_review.series(db, post_game_review.load(db, key))]

    assert ids("c") == ["a", "b", "c"]
    assert ids("d") == ["d"]
    assert ids("f") == ["f"]
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE participants SET display_name='Other' WHERE id='o-a'")
        conn.execute("UPDATE games SET outcome='draw' WHERE id='b'")
    assert ids("c") == ["c"]


def test_series_save_rolls_back_all_tabs_on_conflicting_note(tmp_path):
    db = _db(
        tmp_path,
        [
            _g("a", TIME, match="series", best_of=3),
            _g("b", TIME, match="series", number=2, outcome="win"),
        ],
    )
    a, b = post_game_review.series(db, post_game_review.load(db, "b"))
    post_game_review.save(db, b, b.picked, "Dashboard edit")
    with pytest.raises(ValueError, match="Game 2.*changed elsewhere"):
        post_game_review.save_all(
            db,
            (
                post_game_review.Edit(a, frozenset({"Bad keep"}), "First"),
                post_game_review.Edit(b, b.picked, "Second"),
            ),
        )
    assert post_game_review.load(db, "a") == a
    assert post_game_review.load(db, "b").note == "Dashboard edit"


def test_game_starts_release_sideboard_space_without_a_menu_dismissal():
    tracker = make_tracker()
    events = []
    tracker.review_callback = events.append
    tracker.game_state.arena_match_id = "series"
    tracker.game_state.match_type = "best_of_3"
    tracker.game_state.game_number = 1
    tracker._prepare_next_match_game()
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=True)
    assert events == [GameStarted()]
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=True)
    assert events == [GameStarted(), GameStarted()]


def test_review_sleeves_are_local_and_independent_of_prompt(tmp_path):
    db = _db(tmp_path, [])
    url = "/api/settings/post-game-review"
    settings.save_post_game_review(False)
    assert settings.review_label_colors() == ("#91b6ff", "#ff8da2")
    data = {"sleeves": ["forest", "gold"]}
    assert _request(db, "POST", url, data, {"Origin": "https://example.org"})[0] == 403
    assert _request(db, "POST", url, data)[0] == 200
    for invalid in (["red", "navy"], ["gold"], [{}, "forest"], None):
        assert _request(db, "POST", url, {"sleeves": invalid})[0] == 400
    assert settings.review_label_colors() == ("#86d59e", "#edc662")
    assert not settings.post_game_review_enabled()
    settings.merge_settings_section("review", {"sleeves": "bad"})
    assert settings.review_label_colors() == ("#91b6ff", "#ff8da2")


def test_retired_sideboard_switch_cannot_change_post_game_review(tmp_path):
    db = _db(tmp_path, [])
    key = "minimize_sideboarding"
    settings.merge_settings_section("review", {key: True})
    assert key not in _request(db, "GET", "/api/settings")[1]
    route = "/api/settings/post-game-review"
    assert _request(db, "POST", route, {key: True})[0] == 400
    assert _request(db, "POST", route, {key: True, "enabled": False})[0] == 400
    assert settings.post_game_review_enabled()


def test_custom_reasons_and_flags_share_the_save_all_transaction(tmp_path):
    db = _db(tmp_path, [_g("a", TIME), _g("b", TIME, "win")])
    loss, win = (post_game_review.load(db, key) for key in "ab")
    added = frozenset({"Close race"})
    edits = (
        post_game_review.Edit(loss, added, "", added=added),
        post_game_review.Edit(win, win.picked, "Late", nothing_to_learn=True),
    )
    post_game_review.save(db, win, win.picked, "Newer")
    with pytest.raises(ValueError, match="changed elsewhere"):
        post_game_review.save_all(db, edits)
    assert "Close race" not in post_game_review.load(db, "a").options
    assert not post_game_review.load(db, "b").nothing_to_learn
    post_game_review.save_all(
        db, (edits[0], post_game_review.Edit(win, win.picked, "", nothing_to_learn=True))
    )
    assert post_game_review.load(db, "a").picked == added
    saved = post_game_review.load(db, "b")
    assert saved.nothing_to_learn and saved.note == "Newer" and "Close race" not in saved.options


@pytest.mark.parametrize("status,label", [("flood", "Flood"), ("screw", "Mana screw")])
def test_tracker_finding_follows_loss_reason_but_survives_hiding_and_wins(
    tmp_path, monkeypatch, status, label
):
    from mtga_tracker.game_derived import DrawSummary

    db = _db(tmp_path, [_g("a", TIME), _g("b", TIME, "win")])
    summary = DrawSummary(15, 8, 54, 8, 6, status == "flood", status == "screw", False)
    monkeypatch.setattr(
        dashboard, "_draw_summary_batch", lambda conn, rows: ({rows[0][0]: summary}, {})
    )
    review_edits.save_own_reason(db, {"label": label, "rename_to": "My mana trouble"})
    loss = post_game_review.load(db, "a")
    assert loss.suggested == "My mana trouble" and not loss.picked
    review_edits.save_own_reason(db, {"label": "My mana trouble", "hidden": True})
    for key in "ab":
        game = post_game_review.load(db, key)
        assert game.draw_status == status and game.suggested is None and not game.picked
        assert "My mana trouble" not in game.options
