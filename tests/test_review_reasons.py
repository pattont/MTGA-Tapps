"""Every review reason can be edited, and the old tags became reasons
(review_store.py's list edits, review_tags.py, migrations 51 and 54), over small
hand-built histories with made-up names."""

import json
import sqlite3

import pytest

from mtga_tracker import backup, dashboard, review, review_edits, review_store, review_tags
from mtga_tracker.analytics import AnalyticsStore
from tests.test_review import NOW, _db, _g, _pick, _post, _week, _wins  # noqa: F401
from tests.test_review import _before_migration_51, _pinned_clock  # noqa: F401

REASONS = "/api/review/reasons"


def _edit(db_path, body, status=200):
    answered, answer = _post(db_path, REASONS, body)
    assert answered == status, answer
    return answer


def _options(db_path, side="loss"):
    with sqlite3.connect(db_path) as conn:
        return {option["label"]: option for option in review_store.reason_options(conn, side)}


def _picked(db_path, *game_ids):
    with sqlite3.connect(db_path) as conn:
        return review_store.reasons_by_game(conn, game_ids)


def _listed(db_path, side="loss"):
    return {
        reason["label"]: reason
        for reason in review_edits.reasons_body(db_path)["reasons"]
        if side in reason["sides"]
    }


# --- the list ------------------------------------------------------------------------


def test_with_no_edits_the_list_is_the_built_in_reasons(tmp_path):
    db_path = _wins(tmp_path)
    body = review_edits.reasons_body(db_path)
    assert body["ready"] and body["editable"] and body["own"] == 0
    for side in review_store.SIDES:
        assert list(_listed(db_path, side)) == list(review_store.STARTERS[side])
    flood = _listed(db_path)["Flood"]
    assert flood == {
        "label": "Flood",
        "builtin": "Flood",
        "own": False,
        "sides": ["loss"],
        "hidden_loss": False,
        "hidden_win": False,
        "deleted": False,
        "origin": None,
        "bo3_only": False,
        "suggested": True,
        "losses": 0,
        "wins": 0,
    }
    assert _listed(db_path)["Sideboarding"]["sides"] == ["loss"]
    assert _listed(db_path, "win")["Sideboarding"]["sides"] == ["win"]
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM review_builtin_reasons").fetchone()[0] == 0


def test_the_list_counts_each_reasons_games_by_side(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Tempo"})
    _edit(db_path, {"label": "Tempo", "side": "win"})
    for game_id in ("a1", "a3", "w1"):
        _pick(db_path, game_id, "Tempo")
    _pick(db_path, "a1", "Flood")
    listed = _listed(db_path)
    assert (listed["Tempo"]["losses"], listed["Tempo"]["wins"]) == (2, 0)
    assert _listed(db_path, "win")["Tempo"]["wins"] == 1
    assert (listed["Flood"]["losses"], listed["Flood"]["wins"]) == (1, 0)
    # The delete confirmation: a1 also has Flood, a3 and w1 have Tempo alone.
    detail = review_edits.reasons_body(db_path, "tempo")["detail"]
    assert detail == {
        "label": "Tempo",
        "losses": 2,
        "wins": 0,
        "back_to_review": 1,
        "suggested": False,
    }
    assert review_edits.reasons_body(db_path, "Never added")["detail"] is None
    # A note keeps a game reviewed without the reason.
    dashboard.save_game_annotation(db_path, "a3", note="Kept a two-lander.", keep_tags=True)
    assert review_edits.reasons_body(db_path, "Tempo")["detail"]["back_to_review"] == 0
    assert review_edits.reasons_body(db_path, "Tempo", "win")["detail"]["back_to_review"] == 1


def test_a_built_in_reason_is_hidden_per_side(tmp_path):
    db_path = _wins(tmp_path)
    answer = _edit(db_path, {"label": "Play sequencing", "hidden": True, "side": "win"})
    assert answer["reason"]["hidden"] is True and answer["reason"]["own"] is False
    assert _options(db_path, "win")["Play sequencing"]["hidden"] is True
    assert _options(db_path, "loss")["Play sequencing"]["hidden"] is False
    # Hidden, it can still be picked off and on, and it is still counted.
    _pick(db_path, "w1", "Play sequencing")
    assert _listed(db_path, "win")["Play sequencing"]["wins"] == 1
    # Shown again, the built-in reason has no row left.
    _edit(db_path, {"label": "Play sequencing", "hidden": False, "side": "win"})
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM review_builtin_reasons").fetchone()[0] == 0


def test_list_true_adds_the_whole_list_to_an_answer(tmp_path):
    db_path = _wins(tmp_path)
    answer = _edit(db_path, {"label": "Tempo", "list": True})
    assert answer["list"]["own"] == 1
    assert "list" not in _edit(db_path, {"label": "Tempo"})


# --- rename --------------------------------------------------------------------------


def test_renaming_an_own_reason_moves_its_games(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Time Waster"})
    _pick(db_path, "a1", "Time Waster")
    assert _edit(db_path, {"label": "time waster", "rename_to": " Slow  play "}) == {
        "renamed": "Slow play",
        "merged": False,
        "reasons": _edit(db_path, {"label": "Slow play"})["reasons"],
    }
    assert _picked(db_path, "a1") == {"a1": ["Slow play"]}
    assert "Time Waster" not in _options(db_path) and "Slow play" in _options(db_path)
    # Only the spelling: the same reason, its games following.
    _edit(db_path, {"label": "Slow play", "rename_to": "SLOW-PLAY"})
    assert _picked(db_path, "a1") == {"a1": ["SLOW-PLAY"]}
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"timewaster": "SLOW-PLAY"}


def test_renaming_a_built_in_reason_keeps_the_trackers_suggestion(tmp_path):
    db_path = _wins(tmp_path)
    _pick(db_path, "a1", "Flood")
    _edit(db_path, {"label": "Flood", "rename_to": "Too many lands"})
    option = _options(db_path)["Too many lands"]
    assert option == {
        "label": "Too many lands",
        "own": False,
        "hidden": False,
        "bo3_only": False,
        "builtin": "Flood",
    }
    assert _picked(db_path, "a1") == {"a1": ["Too many lands"]}
    with sqlite3.connect(db_path) as conn:
        assert review_store.suggestions(conn) == {
            "flood": "Too many lands",
            "screw": "Mana screw",
        }
    fields = review_store.game_fields(db_path, "a3", {"is_flood": True}, "loss")
    assert [o["label"] for o in fields["reason_options"] if o["suggested"]] == ["Too many lands"]
    # Its old name still finds it (a page left open, an old tag).
    assert _pick(db_path, "a3", "Flood")["reasons"] == ["Too many lands"]
    # Nothing else may take the built-in name while it is renamed.
    answer = _edit(db_path, {"label": "Flood"})
    assert answer["created"] is False and answer["reason"]["label"] == "Too many lands"
    # Hidden on losses, it is no longer suggested.
    _edit(db_path, {"label": "Too many lands", "hidden": True})
    with sqlite3.connect(db_path) as conn:
        assert "flood" not in review_store.suggestions(conn)
    # Renamed back, shown again: the built-in reason as the code has it.
    _edit(db_path, {"label": "Too many lands", "hidden": False})
    _edit(db_path, {"label": "Too many lands", "rename_to": "Flood"})
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM review_builtin_reasons").fetchone()[0] == 0
        assert review_edits.renames(conn) == {"toomanylands": "Flood"}
    assert _picked(db_path, "a1", "a3") == {"a1": ["Flood"], "a3": ["Flood"]}


def test_renaming_onto_another_reason_asks_then_merges(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "SUPERFLOOD"})
    _pick(db_path, "a1", "SUPERFLOOD")
    _pick(db_path, "a3", "SUPERFLOOD")
    _pick(db_path, "a3", "Flood")
    status, answer = _post(db_path, REASONS, {"label": "SUPERFLOOD", "rename_to": "flood"})
    assert status == 409 and answer == {
        "error": "Flood already exists.",
        "error_code": "exists",
        "target": "Flood",
        "losses": 2,
        "wins": 0,
    }
    assert "SUPERFLOOD" in _options(db_path)
    answer = _edit(db_path, {"label": "SUPERFLOOD", "rename_to": "flood", "merge": True})
    assert (answer["renamed"], answer["merged"]) == ("Flood", True)
    assert "SUPERFLOOD" not in _options(db_path)
    assert _picked(db_path, "a1", "a3") == {"a1": ["Flood"], "a3": ["Flood"]}
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"superflood": "Flood"}
        assert conn.execute("SELECT COUNT(*) FROM review_reasons").fetchone()[0] == 0


def test_a_merge_cannot_put_a_loss_reason_on_wins(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Stumbled"})
    _edit(db_path, {"label": "Stumbled", "side": "win"})
    _pick(db_path, "w1", "Stumbled")
    status, answer = _post(
        db_path, REASONS, {"label": "Stumbled", "rename_to": "Flood", "merge": True}
    )
    assert status == 200 and answer["merged"]
    assert "Stumbled" not in _listed(db_path) and "Stumbled" in _listed(db_path, "win")
    assert _picked(db_path, "w1") == {"w1": ["Stumbled"]}
    # Merging a built-in reason into another marks it deleted.
    _pick(db_path, "a1", "Tilted")
    _edit(db_path, {"label": "Tilted", "rename_to": "Rushing", "merge": True})
    assert "Tilted" not in _options(db_path)
    assert _picked(db_path, "a1") == {"a1": ["Rushing"]}
    assert _listed(db_path)["Tilted"]["deleted"] is True


def test_rules_never_chain(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "A1"})
    _edit(db_path, {"label": "A1", "rename_to": "B1"})
    _edit(db_path, {"label": "B1", "rename_to": "C1"})
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"a1": "C1", "b1": "C1"}
    # A reason named like an old name: nothing leads away from it any more.
    _edit(db_path, {"label": "A1"})
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"b1": "C1"}
    _edit(db_path, {"label": "C1", "rename_to": "B1"})
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"c1": "B1"}


# --- delete and undo -----------------------------------------------------------------


def test_deleting_a_reason_takes_it_off_its_games_and_undo_puts_it_back(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Time Waster"})
    _edit(db_path, {"label": "Time Waster", "hidden": True, "side": "win"}, 404)
    _pick(db_path, "a1", "Time Waster")
    _pick(db_path, "a3", "Time Waster")
    _pick(db_path, "a3", "Misplay")
    before = review.review_payload(db_path, days=7)
    states = {entry["game_id"]: entry["state"] for entry in before["strip"]}
    assert (states["a1"], states["a3"]) == ("reason", "reason")
    answer = _edit(db_path, {"label": "time waster", "delete": True, "list": True})
    removed = answer["removed"]
    assert (removed["label"], removed["games"]) == ("Time Waster", 2)
    assert "Time Waster" not in {reason["label"] for reason in answer["list"]["reasons"]}
    assert _picked(db_path, "a1", "a3") == {"a3": ["Misplay"]}
    dashboard.clear_response_cache()
    states = {
        entry["game_id"]: entry["state"]
        for entry in review.review_payload(db_path, days=7)["strip"]
    }
    assert (states["a1"], states["a3"]) == ("to_review", "reason")
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"timewaster": None}
    # Undo: the reason, its switches, its games and the rules, as they were.
    restored = _edit(db_path, {"undo": removed["undo"]})["restored"]
    assert restored == {"label": "Time Waster", "games": 2}
    assert _picked(db_path, "a1", "a3") == {
        "a1": ["Time Waster"],
        "a3": ["Misplay", "Time Waster"],
    }
    listed = _listed(db_path)["Time Waster"]
    assert not listed["hidden_loss"] and listed["sides"] == ["loss"]
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {}
    # Once only.
    assert _post(db_path, REASONS, {"undo": removed["undo"]})[0] == 404


def test_undo_runs_out(tmp_path, monkeypatch):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Time Waster"})
    token = _edit(db_path, {"label": "Time Waster", "delete": True})["removed"]["undo"]
    clock = review_edits.time.monotonic()
    monkeypatch.setattr(
        review_edits.time, "monotonic", lambda: clock + review_edits.UNDO_SECONDS + 1
    )
    status, answer = _post(db_path, REASONS, {"undo": token})
    assert status == 404 and answer["error"] == "That delete can no longer be undone."


def test_a_deleted_built_in_reason_is_gone_until_added_back(tmp_path):
    db_path = _wins(tmp_path)
    _pick(db_path, "a1", "Flood")
    _edit(db_path, {"label": "Flood", "delete": True})
    assert "Flood" not in _options(db_path)
    assert _picked(db_path, "a1") == {}
    listed = _listed(db_path)["Flood"]
    assert listed["deleted"] is True and listed["losses"] == 0
    with sqlite3.connect(db_path) as conn:
        assert "flood" not in review_store.suggestions(conn)
    fields = review_store.game_fields(db_path, "a3", {"is_flood": True}, "loss")
    assert not any(option["suggested"] for option in fields["reason_options"])
    status, answer = _post(
        db_path, "/api/game/reasons", {"game_id": "a1", "reason": "Flood", "on": True}
    )
    assert status == 400 and "not one of your reasons" in answer["error"]
    # No other reason can take its name while it is deleted.
    _edit(db_path, {"label": "Tempo"})
    status, answer = _post(db_path, REASONS, {"label": "Tempo", "rename_to": "Flood"})
    assert status == 400 and "Add it back first" in answer["error"]
    # Adding it by name brings the built-in reason back, without its games.
    answer = _edit(db_path, {"label": "flood"})
    assert answer["reason"] == {"label": "Flood", "own": False, "hidden": False, "bo3_only": False}
    with sqlite3.connect(db_path) as conn:
        assert review_store.suggestions(conn)["flood"] == "Flood"
        assert review_edits.renames(conn) == {}
    assert _picked(db_path, "a1") == {}


# --- restore defaults ----------------------------------------------------------------


def test_restore_defaults_puts_the_built_in_reasons_back(tmp_path):
    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Tempo"})
    _edit(db_path, {"label": "Tempo", "hidden": True})
    _pick(db_path, "a1", "Flood")
    _edit(db_path, {"label": "Flood", "rename_to": "Too many lands"})
    _edit(db_path, {"label": "Tilted", "delete": True})
    _edit(db_path, {"label": "Misplay", "hidden": True})
    assert review_edits.restore_builtin_defaults(db_path) == {"restored": 3}
    assert [label for label in _options(db_path) if label != "Tempo"] == list(
        review_store.STARTER_REASONS
    )
    assert not any(
        option["hidden"] for label, option in _options(db_path).items() if label != "Tempo"
    )
    assert _picked(db_path, "a1") == {"a1": ["Flood"]}
    # The player's own reason and its switch are not touched.
    assert _options(db_path)["Tempo"]["hidden"] is True
    with sqlite3.connect(db_path) as conn:
        assert review_edits.renames(conn) == {"toomanylands": "Flood"}
    assert review_edits.restore_builtin_defaults(db_path) == {"restored": 0}
    # A database from before the edits has nothing to put back.
    _before_migration_51(db_path)
    assert review_edits.restore_builtin_defaults(db_path) == {"restored": 0}
    assert review_edits.restore_builtin_defaults(tmp_path / "missing.sqlite3") == {"restored": 0}


def test_settings_restore_defaults_has_a_review_reasons_step(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from mtga_tracker import overlay_launcher, paper_prices, settings_api

    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Flood", "rename_to": "Too many lands"})
    monkeypatch.setattr(settings_api, "_save_startup", lambda change: {})
    monkeypatch.setattr(settings_api, "_save_updates", lambda change: {})
    monkeypatch.setattr(paper_prices, "status", lambda path=None: {"enabled": True})
    monkeypatch.setattr(
        overlay_launcher,
        "get_manager",
        lambda: SimpleNamespace(available=False, enabled=False, panels="both", minimized="rail"),
    )
    status, body = settings_api.handle_post(
        "/api/settings/restore-defaults", {"confirm": True}, db_path
    )
    assert (status, body) == (200, {"restored": True, "errors": []})
    assert "Flood" in _options(db_path) and "Too many lands" not in _options(db_path)


# --- tags become reasons ---------------------------------------------------------------


def _tag(db_path, rows):
    """Tags as an older build stored them: not converted yet."""
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) "
            "VALUES (?, ?, ?, '2026-11-01 10:00:00')",
            [(game_id, note, tags) for game_id, tags, note in rows],
        )


def _convert(db_path):
    with sqlite3.connect(db_path) as conn:
        return review_tags.convert(conn)


def _notes(db_path):
    with sqlite3.connect(db_path) as conn:
        return {
            game_id: (note, tags, moved is not None)
            for game_id, note, tags, moved in conn.execute(
                "SELECT game_id, note, tags, tags_moved_at FROM game_annotations"
            )
        }


def test_what_repeats_counts_each_game_once_after_merging_a_converted_tag(tmp_path):
    db_path = _week(tmp_path)
    _tag(db_path, [(game, "Superflood", None) for game in ("a1", "b2", "c1", "a4")])
    _convert(db_path)
    for game in ("a1", "a2", "d1"):
        _pick(db_path, game, "Flood")

    def read_week():
        status, body = review.handle_get("/api/review", {"days": ["7"]}, db_path)
        assert status == 200
        return json.loads(body)

    original = read_week()
    assert {row["label"] for row in original["you_said"]} == {"Superflood", "Flood"}
    _edit(db_path, {"label": "Superflood", "rename_to": "Flood", "merge": True})

    merged = read_week()
    (row,) = merged["you_said"]
    assert (row["label"], row["count"], row["before"]) == ("Flood", 3, 2)
    assert review.review_payload(db_path, days=14)["you_said"][0]["by_week"] == [2, 3]
    assert merged["tracker_saw"] == original["tracker_saw"]
    assert review.review_payload(db_path, result="win")["you_said"][0]["label"] == "Superflood"

    _edit(db_path, {"label": "Flood", "rename_to": "Too many lands"})
    renamed = read_week()
    assert renamed["you_said"] == [{**row, "label": "Too many lands"}]
    assert {g["game_id"] for g in renamed["loss_games"] if g["reasons"] == ["Too many lands"]} == {
        "a1",
        "a2",
        "b2",
    }


def test_tags_become_reasons(tmp_path):
    db_path = _wins(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, game_number, started_at, ended_at, "
            "outcome, outcome_reason, total_turns) VALUES ('x1', 's', 'm-a1', 2, "
            "'2026-10-01T10:00:00', '2026-10-01T10:10:00', 'draw', 'Draw', 9)"
        )
    _edit(db_path, {"label": "Tempo"})
    _tag(
        db_path,
        [
            # Matching a reason of the side just matches, whatever the spelling.
            ("a1", "MANASCREW, flood,Tempo", "Kept a two-lander."),
            # A tag of its own: on three losses and one win.
            ("a3", "SBG,Stupid Game", ""),
            ("a5", "sbg", ""),
            ("b2", "SBG, roper", ""),
            ("w1", "SBG,great game,Flood", ""),
            # A best-of-three reason on a best-of-one game, a tag too long, no letters.
            ("e1", f"sideboarding,{'x' * 31},!!!", "A long one."),
            # A draw takes no reasons.
            ("x1", "GG", ""),
        ],
    )
    stats = _convert(db_path)
    assert stats == {
        "games": 7,
        "matched": 3,
        "reasons": 6,
        "shown": 1,
        "to_notes": 4,
        "left": 0,
    }
    assert _picked(db_path, "a1", "a3", "a5", "b2", "w1", "e1", "x1") == {
        "a1": ["Flood", "Mana screw", "Tempo"],
        "a3": ["SBG", "Stupid Game"],
        "a5": ["SBG"],
        "b2": ["roper", "SBG"],
        "w1": ["Flood", "great game", "SBG"],
    }
    listed = _listed(db_path)
    # Named by the spelling on the most games; shown on a side from three games of it.
    wins = _listed(db_path, "win")
    assert (listed["SBG"]["losses"], wins["SBG"]["wins"]) == (3, 1)
    assert not listed["SBG"]["hidden_loss"] and wins["SBG"]["hidden_win"]
    assert listed["SBG"]["origin"] == "tags" and listed["Tempo"]["origin"] is None
    assert "great game" not in listed and "roper" not in wins
    with sqlite3.connect(db_path) as conn:
        assert review_edits.tags_converted(conn) == {"shown": 1, "hidden": 2}
        assert review_edits.tags_converted(conn, "win") == {"shown": 0, "hidden": 3}
    # The tags column is as it was; what is no reason is the note's last line.
    assert _notes(db_path) == {
        "a1": ("Kept a two-lander.", "MANASCREW, flood,Tempo", True),
        "a3": ("", "SBG,Stupid Game", True),
        "a5": ("", "sbg", True),
        "b2": ("", "SBG, roper", True),
        "w1": ("", "SBG,great game,Flood", True),
        "e1": (
            f"A long one.\nTags: sideboarding, {'x' * 31}, !!!",
            f"sideboarding,{'x' * 31},!!!",
            True,
        ),
        "x1": ("Tags: GG", "GG", True),
    }
    # A reason keeps the day the tag was written, not the day of the update.
    with sqlite3.connect(db_path) as conn:
        assert conn.execute(
            "SELECT DISTINCT substr(created_at, 1, 10) FROM game_reasons"
        ).fetchall() == [("2026-11-01",)]
    # Twice changes nothing.
    assert _convert(db_path) == {key: 0 for key in stats}
    assert review_tags.unconverted(sqlite3.connect(db_path)) == (0, 7)


def test_converted_tags_are_no_longer_read_as_tags(tmp_path):
    db_path = _wins(tmp_path)
    _tag(db_path, [("a1", "roper,flood", ""), ("a3", "roper", "")])
    before = review.review_payload(db_path, days=7)
    rows = {row["game_id"]: row for row in before["loss_games"]}
    assert rows["a1"]["tags"] == ["roper", "flood"] and rows["a1"]["state"] == "note"
    assert "tags_converted" not in before
    assert dashboard.game_annotation(db_path, "a1")["tags"] == ["roper", "flood"]
    _convert(db_path)
    dashboard.clear_response_cache()
    after = review.review_payload(db_path, days=7)
    rows = {row["game_id"]: row for row in after["loss_games"]}
    assert rows["a1"]["tags"] == [] and rows["a1"]["reasons"] == ["Flood", "roper"]
    assert rows["a1"]["state"] == "reason" and after["older_tags"] == []
    assert after["tags_converted"] == {"shown": 0, "hidden": 1}
    assert dashboard.game_annotation(db_path, "a1")["tags"] == []
    # The deck report shows the reasons where the tags were.
    from mtga_tracker import coach_report

    with sqlite3.connect(db_path) as conn:
        where, params = dashboard._games_filter(None, None, None, db_path=db_path)
        report = {
            row["game_id"]: row["tags"]
            for row in coach_report._loss_rows(conn, where, params, True)
        }
    assert report["a1"] == ["Flood", "roper"]
    # Unpicked, the game is to review again: the moved tags no longer count as a note.
    _pick(db_path, "a3", "roper", on=False)
    dashboard.clear_response_cache()
    states = {
        entry["game_id"]: entry["state"]
        for entry in review.review_payload(db_path, days=7)["strip"]
    }
    assert states["a3"] == "to_review"
    # A note saved afterwards keeps the old tags where they are.
    dashboard.save_game_annotation(db_path, "a3", note="", keep_tags=True)
    assert _notes(db_path)["a3"] == ("", "roper", True)
    # Renamed, a reason is no longer "from your tags".
    _edit(db_path, {"label": "roper", "rename_to": "Roped"})
    with sqlite3.connect(db_path) as conn:
        assert review_edits.tags_converted(conn) == {"shown": 0, "hidden": 0}


def test_tags_past_the_cap_go_to_the_notes(tmp_path):
    db_path = _wins(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "INSERT INTO review_reasons (label, hidden, created_at, side) "
            "VALUES (?, 0, '2026-11-01T10:00:00', 'loss')",
            [(f"Own {index}",) for index in range(review_store.MAX_OWN_REASONS - 1)],
        )
    # One place left: the tag on the most games takes it.
    _tag(db_path, [("a1", "rare,common", ""), ("a3", "common", "")])
    stats = _convert(db_path)
    assert (stats["reasons"], stats["to_notes"]) == (1, 1)
    assert _picked(db_path, "a1", "a3") == {"a1": ["common"], "a3": ["common"]}
    assert _notes(db_path)["a1"] == ("Tags: rare", "rare,common", True)


def test_a_note_with_no_room_keeps_its_tags(tmp_path, capsys):
    db_path = _wins(tmp_path)
    full = "n" * dashboard.MAX_ANNOTATION_NOTE_LENGTH
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, game_number, started_at, ended_at, "
            "outcome, outcome_reason, total_turns) VALUES ('x1', 's', 'm-a1', 2, "
            "'2026-10-01T10:00:00', '2026-10-01T10:10:00', 'draw', 'Draw', 9)"
        )
    _tag(db_path, [("a1", "flood,roper", full), ("x1", "GG", full)])
    stats = _convert(db_path)
    assert (stats["left"], stats["to_notes"]) == (1, 0)
    # The loss had only reasons to give: converted. The draw's tag stays a tag.
    assert _picked(db_path, "a1") == {"a1": ["Flood", "roper"]}
    assert _notes(db_path) == {"a1": (full, "flood,roper", True), "x1": (full, "GG", False)}
    assert dashboard.game_annotation(db_path, "x1")["tags"] == ["GG"]
    assert "left as tags" in capsys.readouterr().err
    assert _convert(db_path)["left"] == 1


def test_upgrade_from_before_51_converts_and_splits_the_switches(tmp_path):
    db_path = _wins(tmp_path)
    _before_migration_51(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "INSERT INTO review_reasons (label, hidden, created_at, side) VALUES (?, ?, ?, ?)",
            [
                ("Loss only", 0, "2026-11-01T10:00:00", "loss"),
                ("Win only", 0, "2026-11-01T10:00:00", "win"),
                ("Both", 0, "2026-11-01T10:00:00", "both"),
                ("Hidden", 1, "2026-11-01T10:00:00", "both"),
            ],
        )
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) "
            "VALUES ('a1', '', 'flood,roper', '2026-11-01 10:00:00')"
        )
    AnalyticsStore(db_path).connect().close()
    with sqlite3.connect(db_path) as conn:
        assert set(conn.execute("SELECT label, side, hidden FROM review_reasons")) == {
            ("Loss only", "loss", 0),
            ("Win only", "win", 0),
            ("Both", "loss", 0),
            ("Both", "win", 0),
            ("Hidden", "loss", 1),
            ("Hidden", "win", 1),
            ("roper", "loss", 1),
        }
        assert 51 in {row[0] for row in conn.execute("SELECT version FROM schema_migrations")}
    assert _picked(db_path, "a1") == {"a1": ["Flood", "roper"]}
    assert _notes(db_path)["a1"] == ("", "flood,roper", True)


# --- backup merge ----------------------------------------------------------------------


def test_a_merge_reads_the_backups_reasons_through_the_rename_rules(tmp_path):
    local = _wins(tmp_path)
    older = _db(
        tmp_path,
        [
            _g("a1", "2026-12-02T18:00:00"),
            _g("a3", "2026-12-02T18:30:00"),
            _g("o1", "2026-10-02T18:00:00"),
        ],
        name="older.sqlite3",
    )
    for db_path in (local, older):
        _edit(db_path, {"label": "Time Waster"})
        _edit(db_path, {"label": "Roper"})
    _pick(older, "a1", "Time Waster")
    _pick(older, "a1", "Flood")
    _pick(older, "a3", "Roper")
    _pick(older, "o1", "Misplay")
    # Since that backup: one renamed, one deleted, a built-in one renamed.
    _edit(local, {"label": "Time Waster", "rename_to": "Slow play"})
    _edit(local, {"label": "Roper", "delete": True})
    _edit(local, {"label": "Flood", "rename_to": "Too many lands"})
    with sqlite3.connect(local) as conn:
        backup.merge_snapshot_into(conn, older)
    assert _picked(local, "a1", "a3", "o1") == {
        "a1": ["Too many lands", "Slow play"],
        "o1": ["Misplay"],
    }
    labels = set(_options(local))
    assert "Slow play" in labels and not labels & {"Time Waster", "Roper", "Flood"}


def test_a_merge_takes_the_backups_edits_to_built_in_reasons(tmp_path):
    local = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")])
    (tmp_path / "other").mkdir()
    other = _wins(tmp_path / "other")
    _pick(local, "a1", "Tilted")
    _pick(local, "a1", "Flood")
    _edit(local, {"label": "Misplay", "hidden": True})
    _edit(other, {"label": "Flood", "rename_to": "Too many lands"})
    _edit(other, {"label": "Tilted", "delete": True})
    _edit(other, {"label": "Unlucky", "delete": True})
    _edit(other, {"label": "Misplay", "rename_to": "Punt"})
    _edit(other, {"label": "Old tag"})
    _edit(other, {"label": "Old tag", "rename_to": "New name"})
    with sqlite3.connect(local) as conn:
        backup.merge_snapshot_into(conn, other)
    options = _options(local)
    # A rename comes over with this database's games; a local edit wins.
    assert "Too many lands" in options and "Flood" not in options
    assert options["Misplay"]["hidden"] is True and "Punt" not in options
    # A delete only where no game here has the reason.
    assert "Tilted" in options and "Unlucky" not in options
    assert _picked(local, "a1") == {"a1": ["Tilted", "Too many lands"]}
    with sqlite3.connect(local) as conn:
        assert review_edits.renames(conn) == {
            "flood": "Too many lands",
            "unlucky": None,
            "oldtag": "New name",
        }


def test_a_merge_turns_an_older_backups_tags_into_reasons(tmp_path):
    local = _db(tmp_path, [_g("a1", "2026-12-02T18:00:00")])
    older = _db(
        tmp_path,
        [_g("o1", "2026-10-02T18:00:00"), _g("o2", "2026-10-03T18:00:00")],
        name="older.sqlite3",
    )
    _before_migration_51(older)
    with sqlite3.connect(older) as conn:
        conn.executemany(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) "
            "VALUES (?, '', ?, '2026-10-05 10:00:00')",
            [("o1", "flood,roper"), ("o2", "roper")],
        )
    with sqlite3.connect(local) as conn:
        backup.merge_snapshot_into(conn, older)
    assert _picked(local, "o1", "o2") == {"o1": ["Flood", "roper"], "o2": ["roper"]}
    assert _notes(local) == {"o1": ("", "flood,roper", True), "o2": ("", "roper", True)}
    assert _listed(local)["roper"]["origin"] == "tags"


# --- lists every table must be in --------------------------------------------------------


def test_the_new_tables_are_kept_by_a_reset_and_merged_by_hand():
    for table in review_store.EDIT_TABLES:
        assert table in dashboard.RESET_KEPT_TABLES and table not in dashboard.RESET_TABLES
        assert table in backup.MERGE_SKIP_TABLES


def test_the_route_answers_the_list(tmp_path):
    from tests.test_sideboard_plans import _request

    db_path = _wins(tmp_path)
    _edit(db_path, {"label": "Tempo"})
    status, body = _request(db_path, "GET", "/api/review/reasons")
    assert status == 200 and body["own"] == 1 and "detail" not in body
    status, body = _request(db_path, "GET", "/api/review/reasons?label=Tempo&side=loss")
    assert status == 200 and body["detail"]["label"] == "Tempo"
    status, body = _request(
        db_path, "POST", "/api/review/reasons", {"label": "Tempo", "rename_to": "Flood"}
    )
    assert status == 409 and body["error_code"] == "exists"
    status, body = _request(
        db_path, "POST", "/api/review/reasons/from-tags", {"label": "Roper", "tags": ["roper"]}
    )
    assert status == 404
