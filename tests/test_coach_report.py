"""The deck report's data (coach_report.py, GET /api/coach-report) over small
hand-built histories."""

import json
import sqlite3
from datetime import datetime, timedelta

import pytest

from mtga_tracker import coach_report, dashboard, deck_manager_api
from tests.test_matchup_sideboard import BO3, _build, _game

DECK = "Golgari Midrange"
PLAYER = "Brightmoor"
OPPONENT = "Quillfeather"


def _history(tmp_path):
    """Twelve Bo1 games and two Bo3 matches with one deck, a few with notes."""
    bo1 = []
    for day in range(12):
        outcome = "win" if day % 3 else "loss"
        opp = "Azorius Lifegain" if day % 2 else "Mono-Red Aggro"
        bo1.append(
            (
                f"b{day}",
                "Ladder",
                1,
                f"2026-06-{day + 1:02d}",
                [_game(1, outcome, day % 2, opp=opp)],
            )
        )
    matches = bo1 + [
        ("m1", BO3, 3, "2026-06-20", [_game(1, "win"), _game(2, "loss", 0), _game(3, "win")]),
        ("m2", BO3, 3, "2026-06-21", [_game(1, "loss", 0), _game(2, "loss", 1)]),
    ]
    db_path = _build(tmp_path, matches, deck=DECK)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE participants SET display_name = CASE role WHEN 'player' THEN ? ELSE ? END",
            (PLAYER, OPPONENT),
        )
        conn.execute("UPDATE games SET total_turns = 9, outcome_reason = 'You conceded'")
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) VALUES "
            "('b0-1', ?, ?, '2026-06-01T10:00:00')",
            (
                f"{OPPONENT} drew [Quillfeather's Charm] three times; {PLAYER}'s hand was slow.",
                f"Shuffler,{OPPONENT} again",
            ),
        )
    return db_path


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


def test_totals_and_the_deck_page_agree(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK)
    detail = dashboard.deck_detail(db_path, DECK)
    summary = detail["summary"]
    assert (report["games"], report["wins"], report["losses"], report["win_rate"]) == (
        summary["games"],
        summary["wins"],
        summary["losses"],
        summary["win_rate"],
    )
    assert report["avg_turns"] == detail["profile"]["avg_turns"]
    assert report["flood_games"] == detail["land_profile"]["flood_games"]
    assert report["screw_games"] == detail["land_profile"]["screw_games"]
    assert len(report["loss_games"]) == summary["losses"]
    # Newest first.
    starts = [row["started_at"] for row in report["loss_games"]]
    assert starts == sorted(starts, reverse=True)
    # The Matchups rows, most faced first.
    assert [row["games"] for row in report["matchups"]] == sorted(
        (row["games"] for row in report["matchups"]), reverse=True
    )
    assert sum(row["games"] for row in report["matchups"]) + report["matchups_rest"][
        "games"
    ] == sum(row["games"] for row in detail["matchups"])
    assert report["reviews"] == []


def test_play_and_draw_follow_went_first(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK)
    with sqlite3.connect(db_path) as conn:
        counts = dict(
            conn.execute(
                "SELECT p.went_first || g.outcome, COUNT(*) FROM games g "
                "JOIN participants p ON p.game_id = g.id AND p.role = 'player' GROUP BY 1"
            ).fetchall()
        )
    assert report["play"]["wins"] == counts.get("1win", 0)
    assert report["play"]["losses"] == counts.get("1loss", 0)
    assert report["draw"]["wins"] == counts.get("0win", 0)
    assert report["draw"]["losses"] == counts.get("0loss", 0)
    assert report["ranked"]["wins"] + report["unranked"]["wins"] == report["wins"]


def test_names_are_hidden_and_never_in_the_payload(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK, hide_names=True)
    noted = next(row for row in report["loss_games"] if row["note"])
    assert noted["note"] == (
        "Opponent drew [Quillfeather's Charm] three times; your hand was slow."
    )
    assert noted["tags"] == ["Shuffler", "Opponent again"]
    for value in _walk(report):
        if isinstance(value, str):
            assert PLAYER not in value
            # Only the card name in brackets keeps the word.
            assert OPPONENT not in value.replace("[Quillfeather's Charm]", "")

    shown = coach_report.coach_report(db_path, deck=DECK, hide_names=False)
    noted = next(row for row in shown["loss_games"] if row["note"])
    assert noted["note"].startswith(f"{OPPONENT} drew")
    # The player's own name never.
    assert PLAYER not in json.dumps(shown, ensure_ascii=False)


def test_last_days_are_calendar_days(tmp_path):
    db_path = _history(tmp_path)
    now = datetime.now()
    start = dashboard._day_window_start(7, now)
    inside = start + timedelta(minutes=5)
    outside = start - timedelta(minutes=5)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE games SET started_at = ? WHERE id = 'b0-1'",
            (inside.isoformat(timespec="seconds"),),
        )
        conn.execute(
            "UPDATE games SET started_at = ? WHERE id = 'b3-1'",
            (outside.isoformat(timespec="seconds"),),
        )
    report = coach_report.coach_report(db_path, deck=DECK, days=7)
    assert report["games"] == 1
    assert [row["game_id"] for row in report["loss_games"]] == ["b0-1"]
    assert report["period"]["days"] == 7


def test_standouts_are_computed_and_at_most_three(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK)
    kinds = [item["kind"] for item in report["standouts"]]
    assert 0 < len(kinds) <= 3
    assert len(set(kinds)) == len(kinds)
    assert all(item["title"] and item["text"] for item in report["standouts"])

    play = {"wins": 9, "losses": 9, "win_rate": 50.0}
    draw = {"wins": 18, "losses": 10, "win_rate": 64.3}
    rows = [
        {
            "opponent_deck": "Azorius Lifegain",
            "games": 7,
            "wins": 7,
            "losses": 0,
            "win_rate": 100.0,
        },
        {"opponent_deck": "Mono-Red Aggro", "games": 4, "wins": 2, "losses": 2, "win_rate": 50.0},
        {"opponent_deck": "Dimir Doomsday", "games": 2, "wins": 0, "losses": 2, "win_rate": 0.0},
        {"opponent_deck": "Temur Kona", "games": 2, "wins": 0, "losses": 2, "win_rate": 0.0},
        {"opponent_deck": None, "games": 9, "wins": 0, "losses": 9, "win_rate": 0.0},
    ]
    out = coach_report._standouts(play, draw, rows, 19, 1, 0)
    assert [item["kind"] for item in out] == ["play_draw", "best_matchup", "worst_matchup"]
    assert out[0]["title"] == "Better on the draw."
    assert out[0]["text"] == "64.3% on the draw against 50% on the play, over 28 and 18 games."
    assert out[1]["title"] == "7–0 against Azorius Lifegain,"
    assert out[1]["text"] == "the most-faced deck."
    assert out[2]["title"] == "0–2 against Dimir Doomsday and Temur Kona."
    assert out[2]["text"] == "Small samples."
    # Too few games on a side: no play / draw line, and the mana line takes its place.
    out = coach_report._standouts({"wins": 0, "losses": 9, "win_rate": 0.0}, draw, rows, 19, 1, 0)
    assert [item["kind"] for item in out] == ["best_matchup", "worst_matchup", "mana"]
    assert out[2]["title"] == "Mana in 1 of 19 losses:"


def test_a_standout_title_stops_before_a_full_sentence():
    assert coach_report._title_end("the most-faced deck.") == ","
    assert coach_report._title_end("Your best matchup over 5 games.") == "."
    assert coach_report._title_end("A small sample.") == "."


def test_a_period_with_no_games_gives_zeros(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK, since="2030-01-01")
    assert report["games"] == 0
    assert report["loss_games"] == [] and report["matchups"] == []
    assert report["standouts"] == []


def test_every_deck_and_one_format_label(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path)
    assert report["deck"] is None and report["deck_lands"] is None
    assert report["games"] == 17
    assert report["format_label"] is None
    bo1 = coach_report.coach_report(db_path, fmt="Ladder")
    assert bo1["games"] == 12
    assert bo1["format_label"] == "Standard Best-of-1 (Ranked)"


def test_http_route(tmp_path):
    from tests.test_sideboard_plans import _request

    db_path = _history(tmp_path)
    status, body = _request(db_path, "GET", f"/api/coach-report?deck={DECK.replace(' ', '%20')}")
    assert status == 200
    assert body["games"] == 17 and body["loss_games"][0]["note"] == ""
    noted = next(row for row in body["loss_games"] if row["note"])
    assert noted["note"].startswith("Opponent drew")
    status, body = _request(
        db_path, "GET", f"/api/coach-report?deck={DECK.replace(' ', '%20')}&hide_names=0"
    )
    noted = next(row for row in body["loss_games"] if row["note"])
    assert noted["note"].startswith(OPPONENT)


def _save_review(db_path, game_id, **extra):
    from mtga_tracker import ai_reviews

    reply = {
        "verdict": f"{OPPONENT} raced you; turn 6 decided it.",
        "answer": None,
        "moments": [
            {
                "turn": 6,
                "title": "The race",
                "card": None,
                "what_happened": f"{OPPONENT} attacked for 5.",
                "assessment": "unlucky",
                "advice": None,
            }
        ],
        "takeaways": ["Block earlier."],
        "confidence": "low",
        "limits": None,
    }
    values = dict(
        kind="game",
        provider="openai",
        model="gpt-6-luna",
        prompt_version=1,
        status="structured",
        reply_text="{}",
        reply_json=reply,
        input_chars=10_000,
        cut_level=0,
        usage_id=None,
        game_id=game_id,
        question=f"Was {OPPONENT} lucky?",
    )
    values.update(extra)
    return ai_reviews.save_review(db_path, **values)


def test_saved_reviews_need_the_feature_and_the_ask(tmp_path):
    from mtga_tracker import ai_settings, deck_llm

    db_path = _history(tmp_path)
    loss = coach_report.coach_report(db_path, deck=DECK)["loss_games"][0]["game_id"]
    _save_review(db_path, loss)
    _save_review(db_path, "not-a-loss-in-view")
    # Asked for, with the feature on: the newest review of each loss.
    report = coach_report.coach_report(db_path, deck=DECK, reviews=True)
    assert report["reviews_available"] == 1
    [review] = report["reviews"]
    assert review["game_id"] == loss and review["model"] == "gpt-6-luna"
    assert review["provider_label"] == "OpenAI"
    assert review["moments"][0]["turn"] == 6
    # Not asked for: only the count, for the dialog's checkbox.
    plain = coach_report.coach_report(db_path, deck=DECK)
    assert plain["reviews"] == [] and plain["reviews_available"] == 1
    # The feature off: nothing, not even the count.
    ai_settings.save({"game_review": False}, deck_llm.settings_path())
    off = coach_report.coach_report(db_path, deck=DECK, reviews=True)
    assert off["reviews"] == [] and "reviews_available" not in off


def test_saved_reviews_lose_the_names(tmp_path):
    db_path = _history(tmp_path)
    loss = coach_report.coach_report(db_path, deck=DECK)["loss_games"][0]["game_id"]
    _save_review(db_path, loss)
    [review] = coach_report.coach_report(db_path, deck=DECK, reviews=True)["reviews"]
    assert review["verdict"] == "Opponent raced you; turn 6 decided it."
    assert review["moments"][0]["what_happened"] == "Opponent attacked for 5."
    assert review["question"] == "Was Opponent lucky?"
    shown = coach_report.coach_report(db_path, deck=DECK, reviews=True, hide_names=False)
    assert shown["reviews"][0]["verdict"].startswith(OPPONENT)
    assert PLAYER not in json.dumps(shown, ensure_ascii=False)


def test_a_plain_saved_review_keeps_its_text(tmp_path):
    db_path = _history(tmp_path)
    loss = coach_report.coach_report(db_path, deck=DECK)["loss_games"][0]["game_id"]
    _save_review(db_path, loss, status="plain", reply_json=None, reply_text=f"{PLAYER} lost.")
    [review] = coach_report.coach_report(db_path, deck=DECK, reviews=True)["reviews"]
    assert review["status"] == "plain" and review["text"] == "You lost."
    assert review["verdict"] is None and review["moments"] == []


def _save_losses_review(db_path, game_ids, opponent=None, **extra):
    from mtga_tracker import ai_reviews

    reply = {
        "summary": f"{OPPONENT} raced you in most of these.",
        "patterns": [
            {
                "title": "Behind early",
                "games": ["A", "B"],
                "explanation": f"{PLAYER}'s hands were slow.",
                "kind": "play",
                "advice": "Mulligan slow hands.",
            }
        ],
        "luck_note": "Lands were normal.",
        "next_steps": ["Watch game A."],
        "confidence": "medium",
    }
    values = dict(
        kind="losses",
        provider="openai",
        model="gpt-6-luna",
        prompt_version=1,
        status="structured",
        reply_text="{}",
        reply_json=reply,
        input_chars=7_000,
        cut_level=0,
        usage_id=None,
        own_deck=DECK,
        opponent=opponent,
        scope={"game_ids": game_ids, "losses_total": 6, "n": 5},
    )
    values.update(extra)
    return ai_reviews.save_review(db_path, **values)


def test_the_decks_losses_review_needs_the_feature_and_the_ask(tmp_path):
    from mtga_tracker import ai_settings, deck_llm

    db_path = _history(tmp_path)
    before = coach_report.coach_report(db_path, deck=DECK, reviews=True)
    assert "losses_review" not in before and "losses_review_available" not in before
    losses = [row["game_id"] for row in before["loss_games"]][:2]
    _save_losses_review(db_path, losses)
    # One for one opponent deck only is not the deck's.
    _save_losses_review(db_path, losses, opponent="Lifegain")
    report = coach_report.coach_report(db_path, deck=DECK, reviews=True)
    assert report["losses_review_available"] == 1
    review = report["losses_review"]
    assert review["model"] == "gpt-6-luna" and review["losses_sent"] == 2
    assert [game["letter"] for game in review["games"]] == ["A", "B"]
    assert [game["game_id"] for game in review["games"]] == losses
    assert review["games"][0]["total_turns"] == 9
    assert review["patterns"][0]["games"] == ["A", "B"]
    # Names out, as in the notes.
    assert review["summary"] == "Opponent raced you in most of these."
    assert review["patterns"][0]["explanation"] == "Your hands were slow."
    assert PLAYER not in json.dumps(review) and OPPONENT not in json.dumps(review)
    # Not asked for: only that there is one. Every deck: none.
    plain = coach_report.coach_report(db_path, deck=DECK)
    assert "losses_review" not in plain and plain["losses_review_available"] == 1
    assert "losses_review_available" not in coach_report.coach_report(db_path, reviews=True)
    # The feature off: nothing.
    ai_settings.save({"losses_review": False}, deck_llm.settings_path())
    off = coach_report.coach_report(db_path, deck=DECK, reviews=True)
    assert "losses_review" not in off and "losses_review_available" not in off


#: The payload's keys before wins could be asked for: without ``results`` it has
#: exactly these (no saved answers in the history), plus the deck's list (one
#: deck with a registered list; the history has no Combat & Resources rows).
_LOSSES_KEYS = {
    "deck",
    "deck_colors",
    "format",
    "format_label",
    "period",
    "games",
    "wins",
    "losses",
    "draws",
    "win_rate",
    "ranked",
    "unranked",
    "play",
    "draw",
    "flood_games",
    "screw_games",
    "normal_games",
    "classified_games",
    "flood_losses",
    "screw_losses",
    "deck_lands",
    "deck_size",
    "avg_turns",
    "standouts",
    "matchups",
    "matchups_rest",
    "loss_games",
    "reviews",
    "deck_list",
}


def _with_win_note(db_path):
    """A note, tags and a picked win reason on one win, all naming both players."""
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_annotations (game_id, note, tags, updated_at) VALUES "
            "('b2-1', ?, ?, '2026-06-03T10:00:00')",
            (f"{OPPONENT} kept a slow hand and {PLAYER} curved out.", f"Fast,{OPPONENT} again"),
        )
        conn.execute(
            "INSERT INTO game_reasons (game_id, reason, created_at) VALUES "
            "('b2-1', 'Played well', '2026-06-03T10:00:00')"
        )


def test_without_results_the_payload_is_the_losses_one(tmp_path):
    from tests.test_sideboard_plans import _request

    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK)
    assert set(report) == _LOSSES_KEYS
    assert report == coach_report.coach_report(db_path, deck=DECK, results="losses")
    url = f"/api/coach-report?deck={DECK.replace(' ', '%20')}"
    _, plain = _request(db_path, "GET", url)
    _, losses = _request(db_path, "GET", f"{url}&results=losses")
    _, unknown = _request(db_path, "GET", f"{url}&results=draws")
    assert plain == losses == unknown
    assert set(plain) == _LOSSES_KEYS


def test_wins_are_read_as_the_losses_are(tmp_path):
    db_path = _history(tmp_path)
    _with_win_note(db_path)
    report = coach_report.coach_report(db_path, deck=DECK, results="wins")
    assert set(report) == _LOSSES_KEYS | {"results", "win_games", "win_reviews"}
    assert report["results"] == "wins"
    wins = report["win_games"]
    assert len(wins) == report["wins"]
    starts = [row["started_at"] for row in wins]
    assert starts == sorted(starts, reverse=True)
    # Every row has the losses' fields: the lands against expected, colours, the end.
    assert set(wins[0]) == set(report["loss_games"][0])
    # The losses are as they were.
    assert report["loss_games"] == coach_report.coach_report(db_path, deck=DECK)["loss_games"]
    noted = next(row for row in wins if row["note"])
    assert noted["game_id"] == "b2-1"
    assert noted["note"] == "Opponent kept a slow hand and you curved out."
    # The tags, then the picked win reason.
    assert noted["tags"] == ["Fast", "Opponent again", "Played well"]
    for value in _walk(report):
        if isinstance(value, str):
            assert PLAYER not in value
            assert OPPONENT not in value.replace("[Quillfeather's Charm]", "")
    shown = coach_report.coach_report(db_path, deck=DECK, results="wins", hide_names=False)
    noted = next(row for row in shown["win_games"] if row["note"])
    assert noted["note"].startswith(OPPONENT)
    assert PLAYER not in json.dumps(shown, ensure_ascii=False)

    both = coach_report.coach_report(db_path, deck=DECK, results="both")
    assert both["results"] == "both"
    assert both["win_games"] == wins and both["loss_games"] == report["loss_games"]


def test_saved_reviews_of_wins_come_with_the_wins(tmp_path):
    from mtga_tracker import ai_settings, deck_llm

    db_path = _history(tmp_path)
    _save_review(db_path, "b2-1")
    # The losses alone: no word of a win's review.
    losses = coach_report.coach_report(db_path, deck=DECK, reviews=True)
    assert "win_reviews" not in losses and "reviews_available" not in losses
    report = coach_report.coach_report(db_path, deck=DECK, results="both", reviews=True)
    assert report["win_reviews_available"] == 1 and report["reviews"] == []
    [review] = report["win_reviews"]
    assert review["game_id"] == "b2-1"
    assert review["verdict"] == "Opponent raced you; turn 6 decided it."
    # Not asked for: only the count.
    plain = coach_report.coach_report(db_path, deck=DECK, results="wins")
    assert plain["win_reviews"] == [] and plain["win_reviews_available"] == 1
    ai_settings.save({"game_review": False}, deck_llm.settings_path())
    off = coach_report.coach_report(db_path, deck=DECK, results="wins", reviews=True)
    assert off["win_reviews"] == [] and "win_reviews_available" not in off


def test_http_route_with_wins(tmp_path):
    from tests.test_sideboard_plans import _request

    db_path = _history(tmp_path)
    _with_win_note(db_path)
    url = f"/api/coach-report?deck={DECK.replace(' ', '%20')}"
    status, body = _request(db_path, "GET", f"{url}&results=both")
    assert status == 200 and body["results"] == "both"
    assert len(body["win_games"]) == body["wins"]
    noted = next(row for row in body["win_games"] if row["note"])
    assert noted["note"].startswith("Opponent kept")
    _, wins = _request(db_path, "GET", f"{url}&results=wins&hide_names=0")
    assert wins["results"] == "wins"
    noted = next(row for row in wins["win_games"] if row["note"])
    assert noted["note"].startswith(OPPONENT)


_MATCH_KEYS = set(coach_report.MATCH_FIELDS)


def _match_fields(row):
    return {key: row[key] for key in sorted(_MATCH_KEYS)}


def test_each_listed_game_carries_its_whole_match(tmp_path):
    db_path = _history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK, results="both")
    rows = {row["game_id"]: row for row in report["loss_games"] + report["win_games"]}
    # m1 is W L W: won 2–1 by the game score, every game listed or not counted.
    assert _match_fields(rows["m1-2"]) == {
        "match_games": 3,
        "match_id": "m1",
        "match_losses": 1,
        "match_result": "win",
        "match_wins": 2,
    }
    assert _match_fields(rows["m1-1"]) == _match_fields(rows["m1-2"])
    # m2 is L L: lost 0–2.
    assert _match_fields(rows["m2-2"])["match_result"] == "loss"
    assert (rows["m2-1"]["match_wins"], rows["m2-1"]["match_losses"]) == (0, 2)
    # A Bo1 game is a match of one game with no Best-of-3 result.
    assert _match_fields(rows["b0-1"]) == {
        "match_games": 1,
        "match_id": "b0",
        "match_losses": 1,
        "match_result": None,
        "match_wins": 0,
    }
    # The losses alone carry the same fields.
    losses = coach_report.coach_report(db_path, deck=DECK)
    assert all(_MATCH_KEYS <= set(row) for row in losses["loss_games"])


def test_a_match_that_ended_early_and_one_not_finished(tmp_path):
    from mtga_tracker import match_results

    db_path = _build(
        tmp_path,
        [
            # Won game 1, then left at the sideboard screen: Arena says lost.
            ("early", BO3, 3, "2026-06-20", [_game(1, "win")]),
            # One game played and nothing stored: not finished.
            ("open", BO3, 3, "2026-06-21", [_game(1, "loss", 0)]),
        ],
        deck=DECK,
    )
    with sqlite3.connect(db_path) as conn:
        match_results.add_columns(conn)
        conn.execute(
            "UPDATE matches SET match_result = 'loss', match_result_source = 'arena' "
            "WHERE id = 'early'"
        )
    report = coach_report.coach_report(db_path, deck=DECK, results="both")
    [early] = report["win_games"]
    assert (early["match_wins"], early["match_losses"], early["match_result"]) == (1, 0, "loss")
    [open_game] = report["loss_games"]
    assert (open_game["match_wins"], open_game["match_losses"]) == (0, 1)
    assert open_game["match_result"] is None

    # A database without the result columns still answers, by the game score alone.
    with sqlite3.connect(db_path) as conn:
        for name, _kind in match_results.COLUMNS:
            conn.execute(f"ALTER TABLE matches DROP COLUMN {name}")
        assert not match_results.columns_ready(conn)
    old = coach_report.coach_report(db_path, deck=DECK, results="both")
    [early] = old["win_games"]
    assert (early["match_wins"], early["match_losses"], early["match_result"]) == (1, 0, None)


def test_the_match_read_is_one_statement_per_slice(tmp_path, monkeypatch):
    db_path = _history(tmp_path)
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 2)
    seen = []
    real = coach_report._match_tallies

    def counted(conn, match_ids):
        ids = list(match_ids)
        seen.append(len(set(ids)))
        return real(conn, ids)

    monkeypatch.setattr(coach_report, "_match_tallies", counted)
    report = coach_report.coach_report(db_path, deck=DECK)
    # One call for the losses, over every listed game's match at once.
    assert seen == [len({row["match_id"] for row in report["loss_games"]})]
    assert all(row["match_games"] >= 1 for row in report["loss_games"])


def test_the_review_page_and_the_losses_review_rows_have_no_match_fields(tmp_path):
    from mtga_tracker import review

    db_path = _history(tmp_path)
    payload = review.review_payload(db_path)
    assert payload["loss_games"]
    for row in payload["loss_games"]:
        assert not _MATCH_KEYS & set(row)
    wins = review.review_payload(db_path, result="win")
    for row in wins["loss_games"]:
        assert not _MATCH_KEYS & set(row)
    with sqlite3.connect(db_path) as conn:
        where, params = dashboard._games_filter(DECK, None, None, None, None, db_path=db_path)
        rows = coach_report._loss_rows(conn, where, params, True)
    assert rows and not any(_MATCH_KEYS & set(row) for row in rows)


def test_no_display_name_with_the_match_fields(tmp_path):
    db_path = _history(tmp_path)
    for hide in (True, False):
        report = coach_report.coach_report(db_path, deck=DECK, results="both", hide_names=hide)
        for row in report["loss_games"] + report["win_games"]:
            for key in _MATCH_KEYS:
                assert PLAYER not in str(row[key]) and OPPONENT not in str(row[key])
        assert PLAYER not in json.dumps(report, ensure_ascii=False)


def _without_period(report):
    return {key: value for key, value in report.items() if key != "period"}


def test_newest_games_are_the_report_whatever_their_result(tmp_path):
    db_path = _history(tmp_path)
    # The ten newest of 17: m2 (2 games), m1 (3) and the Bo1 games of 8 to 12 June.
    newest = coach_report.coach_report(db_path, deck=DECK, newest=10, results="both")
    since = coach_report.coach_report(db_path, deck=DECK, since="2026-06-08", results="both")
    assert newest["games"] == since["games"] == 10
    assert _without_period(newest) == _without_period(since)
    assert newest["period"] == {
        "since": None,
        "until": None,
        "days": None,
        "first": since["period"]["first"],
        "last": since["period"]["last"],
        "newest": 10,
        "of": 17,
    }
    assert newest["wins"] + newest["losses"] + newest["draws"] == 10
    # A period beside it is ignored: the newest are of all time.
    assert coach_report.coach_report(
        db_path, deck=DECK, newest=10, days=1
    ) == coach_report.coach_report(db_path, deck=DECK, newest=10)
    # Fewer games than asked for: every game, and ``of`` says nothing was left out.
    every = coach_report.coach_report(db_path, deck=DECK, newest=25)
    assert every["period"]["newest"] == 25 and every["period"]["of"] == 17
    assert _without_period(every) == _without_period(coach_report.coach_report(db_path, deck=DECK))
    # Every deck, one format.
    ladder = coach_report.coach_report(db_path, fmt="Ladder", newest=10)
    assert ladder["games"] == 10 and ladder["period"]["of"] == 12
    assert ladder["format_label"] == "Standard Best-of-1 (Ranked)"
    with pytest.raises(ValueError):
        coach_report.coach_report(db_path, newest=7)


def test_http_route_with_newest(tmp_path):
    from tests.test_sideboard_plans import _request

    db_path = _history(tmp_path)
    url = f"/api/coach-report?deck={DECK.replace(' ', '%20')}"
    status, body = _request(db_path, "GET", f"{url}&newest=10&days=7")
    assert status == 200 and body["games"] == 10
    assert body["period"]["newest"] == 10 and body["period"]["of"] == 17
    assert body["period"]["days"] is None
    # Anything but 10, 25, 50 or 100 is no cut: the payload it always was.
    _, plain = _request(db_path, "GET", url)
    _, odd = _request(db_path, "GET", f"{url}&newest=7")
    assert plain == odd and "newest" not in plain["period"]


def _with_costs(db_path):
    """Mana costs in the card table, as the tracker's backfill leaves them."""
    with sqlite3.connect(db_path) as conn:
        for name, cost, value in (
            ("Llanowar Elves", "{G}", 1),
            ("Cut Down", "{B}", 1),
            ("Requiting Hex", "{B}", 1),
            ("Duress", "{B}", 1),
        ):
            conn.execute(
                "INSERT INTO cards (name, first_seen_at, mana_cost, mana_value) "
                "VALUES (?, '2026-06-01', ?, ?)",
                (name, cost, value),
            )


def test_the_deck_list_is_the_deck_pages_list(tmp_path):
    db_path = _history(tmp_path)
    _with_costs(db_path)
    report = coach_report.coach_report(db_path, deck=DECK)
    export = dashboard.deck_detail(db_path, DECK)["deck_export"]
    listed = report["deck_list"]
    assert listed["source_game_id"] == export["source_game_id"]
    for zone, section in (("deck", "main_deck"), ("sideboard", "sideboard")):
        assert [
            (card["display_name"], card["quantity"], card["type_category"])
            for card in listed["cards"]
            if card["deck_zone"] == zone
        ] == [
            (card["display_name"], card["quantity"], card["type_category"])
            for card in export[section]
        ]
    by_name = {card["display_name"]: card for card in listed["cards"]}
    assert by_name["Llanowar Elves"]["mana_cost"] == "{G}"
    assert by_name["Llanowar Elves"]["mana_value"] == 1
    # A land has no cost in the card table: null, never a guess.
    assert by_name["Forest"]["mana_cost"] is None and by_name["Forest"]["mana_value"] is None
    assert {card["deck_zone"] for card in listed["cards"]} == {"deck", "sideboard"}
    # Card names only.
    assert not {PLAYER, OPPONENT} & {str(value) for value in _walk(listed)}


def test_a_card_stored_as_other_takes_arenas_type_in_the_deck_list(tmp_path, monkeypatch):
    db_path = _history(tmp_path)
    with sqlite3.connect(db_path) as conn:
        changed = conn.execute(
            "UPDATE game_deck_cards SET type_category = 'Other' "
            "WHERE display_name LIKE 'Llanowar Elves%'"
        ).rowcount
    assert changed
    monkeypatch.setattr(
        deck_manager_api, "list_types", lambda: ({}, {"Llanowar Elves": "Creature"})
    )
    cards = coach_report.coach_report(db_path, deck=DECK)["deck_list"]["cards"]
    assert {c["type_category"] for c in cards if c["display_name"] == "Llanowar Elves"} == {
        "Creature"
    }
    monkeypatch.setattr(deck_manager_api, "list_types", lambda: ({}, {}))
    cards = coach_report.coach_report(db_path, deck=DECK)["deck_list"]["cards"]
    assert {c["type_category"] for c in cards if c["display_name"] == "Llanowar Elves"} == {"Other"}


def test_every_deck_has_no_deck_list(tmp_path):
    db_path = _history(tmp_path)
    assert "deck_list" not in coach_report.coach_report(db_path)
    # A deck without a registered list in view: left out too.
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM game_deck_cards")
    assert "deck_list" not in coach_report.coach_report(db_path, deck=DECK)


def test_a_brawl_deck_list_adds_its_commander_first(tmp_path):
    db_path = _history(tmp_path)
    _with_costs(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO cards (name, primary_type, first_seen_at, mana_cost, mana_value) "
            "VALUES ('Tatyova, Benthic Druid', 'Creature', '2026-06-01', '{3}{G}{U}', 5)"
        )
        conn.execute(
            "INSERT INTO participant_commanders (participant_id, card_name) "
            "SELECT id, 'Tatyova, Benthic Druid' FROM participants WHERE role = 'player'"
        )
    cards = coach_report.coach_report(db_path, deck=DECK)["deck_list"]["cards"]
    assert cards[0] == {
        "display_name": "Tatyova, Benthic Druid",
        "quantity": 1,
        "type_category": "Creature",
        "deck_zone": "commander",
        "mana_cost": "{3}{G}{U}",
        "mana_value": 5,
    }
    assert [card["deck_zone"] for card in cards].count("commander") == 1


def test_the_newest_games_pick_the_deck_list_from_themselves(tmp_path):
    db_path = _history(tmp_path)
    # The ten newest games saved no list: only older games did.
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "DELETE FROM game_deck_cards WHERE game_id IN ("
            "SELECT id FROM games ORDER BY started_at DESC, id DESC LIMIT 10)"
        )
    assert "deck_list" in coach_report.coach_report(db_path, deck=DECK)
    assert "deck_list" not in coach_report.coach_report(db_path, deck=DECK, newest=10)
    every = coach_report.coach_report(db_path, deck=DECK, newest=25)
    assert every["deck_list"] == coach_report.coach_report(db_path, deck=DECK)["deck_list"]


def _with_stats(db_path):
    """Combat & Resources rows for both seats of every game, counted the new way."""
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute("SELECT id, game_id, role FROM participants").fetchall()
        for index, (participant_id, game_id, role) in enumerate(rows):
            conn.execute(
                "INSERT INTO game_participant_stats (game_id, participant_id, attack_steps, "
                "attacking_creatures, damage_dealt, damage_taken, life_lost, removal_played, "
                "damage_to_permanents, life_paid, scries, scry_top, scry_bottom) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, 0)",
                (
                    game_id,
                    participant_id,
                    3 + index % 3,
                    5,
                    12 if role == "player" else 9,
                    9 if role == "player" else 12,
                    9,
                    1,
                    2,
                ),
            )


def test_combat_and_resources_are_the_deck_pages(tmp_path):
    db_path = _history(tmp_path)
    assert "interaction" not in coach_report.coach_report(db_path, deck=DECK)
    _with_stats(db_path)
    report = coach_report.coach_report(db_path, deck=DECK)
    detail = dashboard.deck_detail(db_path, DECK)
    assert report["interaction"] == detail["interaction_profile"]
    assert report["interaction"]["damage_basis"] == "new"
    assert report["interaction"]["games"] == report["games"]
    # Every deck: the same reader over every game in view.
    every = coach_report.coach_report(db_path)
    assert every["interaction"]["games"] == every["games"]
    # The newest N: over those games only.
    assert coach_report.coach_report(db_path, deck=DECK, newest=10)["interaction"]["games"] == 10
