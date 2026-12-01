"""The Sideboard guide's evidence (matchup_sideboard.py, /api/matchup/sideboard)
over small hand-built Best-of-3 matches."""

import sqlite3

import pytest

from mtga_tracker import dashboard
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.matchup_sideboard import (
    match_finished,
    match_result,
    matchup_sideboard,
    swaps_between,
)

MAIN = {"Llanowar Elves": 4, "Cut Down": 2, "Requiting Hex": 2, "Forest": 22}
SIDE = {"Duress": 3, "Pick Your Poison": 2}
BOARDED = {"Llanowar Elves": 4, "Duress": 2, "Forest": 22, "Opt (Instant)": 1, "Opt": 1}


def _game(number, outcome, went_first=1, main=MAIN, side=SIDE, reason=None, opp="Azorius Lifegain"):
    return {
        "number": number,
        "outcome": outcome,
        "went_first": went_first,
        "main": main,
        "side": side,
        "reason": reason,
        "opp": opp,
    }


def _build(tmp_path, matches, deck="Golgari Midrange"):
    """``matches``: (match_id, raw format, best_of, day, [games])."""
    db_path = tmp_path / "sideboard.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-01T00:00:00')"
        )
        for match_id, fmt, best_of, day, games in matches:
            conn.execute(
                "insert into matches (id, session_id, format, queue, event_name, best_of) "
                "values (?, 's', ?, ?, ?, ?)",
                (match_id, fmt, fmt, fmt, best_of),
            )
            for game in games:
                game_id = f"{match_id}-{game['number']}"
                conn.execute(
                    "insert into games (id, session_id, match_id, game_number, started_at, "
                    "outcome, outcome_reason) values (?, 's', ?, ?, ?, ?, ?)",
                    (
                        game_id,
                        match_id,
                        game["number"],
                        f"{day}T0{game['number']}:00:00",
                        game["outcome"],
                        game["reason"],
                    ),
                )
                conn.execute(
                    "insert into participants (id, game_id, seat_id, role, display_name, "
                    "deck_name, went_first, deck_id) values (?, ?, 1, 'player', 'Me', ?, ?, 'arena-1')",
                    (f"p-{game_id}", game_id, game.get("deck", deck), game["went_first"]),
                )
                conn.execute(
                    "insert into participants (id, game_id, seat_id, role, display_name, "
                    "deck_match, deck_match_source) values (?, ?, 2, 'opponent', 'Them', ?, 'list')",
                    (f"o-{game_id}", game_id, game["opp"]),
                )
                for zone, cards in (("deck", game["main"]), ("sideboard", game["side"])):
                    for arena_id, (name, quantity) in enumerate((cards or {}).items()):
                        conn.execute(
                            "insert into game_deck_cards (game_id, participant_id, arena_id, "
                            "display_name, type_category, deck_zone, quantity) "
                            "values (?, ?, ?, ?, ?, ?, ?)",
                            (
                                game_id,
                                f"p-{game_id}",
                                1000 + arena_id + (500 if zone == "sideboard" else 0),
                                name,
                                "Land" if name == "Forest" else "Instant",
                                zone,
                                quantity,
                            ),
                        )
    return db_path


BO3 = "Traditional_Ladder"


def _history(tmp_path):
    return _build(
        tmp_path,
        [
            # 2-0: game 2 boarded.
            ("m1", BO3, 3, "2026-06-01", [_game(1, "win"), _game(2, "win", 0, BOARDED)]),
            # 2-1: game 3 compared with game 1, not game 2.
            (
                "m2",
                BO3,
                3,
                "2026-06-02",
                [
                    _game(1, "loss", 0),
                    _game(2, "win", 1, BOARDED),
                    _game(3, "loss", 0, {**MAIN, "Duress": 1, "Cut Down": 1}),
                ],
            ),
            # 1-1, game 2 conceded: a concession does not end a Bo3, and nothing
            # stored says the match ended: unfinished, left out.
            (
                "m3",
                BO3,
                3,
                "2026-06-03",
                [_game(1, "win"), _game(2, "loss", 0, BOARDED, reason="You conceded")],
            ),
            # 1-1 and never finished: left out.
            ("m4", BO3, 3, "2026-06-04", [_game(1, "win"), _game(2, "loss", 0, BOARDED)]),
            # Game 1 never saved: the record only.
            ("m5", BO3, 3, "2026-06-05", [_game(2, "win", 1, BOARDED), _game(3, "win", 0)]),
            # A game 2 without a decklist.
            ("m6", BO3, 3, "2026-06-06", [_game(1, "loss"), _game(2, "loss", 1, {}, {})]),
            # Bo1 and another opponent group: not evidence.
            ("b1", "Ladder", 1, "2026-06-07", [_game(1, "win")]),
            (
                "m7",
                BO3,
                3,
                "2026-06-08",
                [_game(1, "win", opp="Mono-Red Aggro"), _game(2, "win", opp="Mono-Red Aggro")],
            ),
        ],
    )


def test_swaps_and_finished_rules():
    assert swaps_between({"A": 2, "B": 1}, {"A": 1, "C": 2}) == ({"C": 2}, {"A": 1, "B": 1})
    games = [
        {"number": 1, "outcome": "win", "outcome_reason": None, "started_at": "1"},
        {"number": 2, "outcome": "loss", "outcome_reason": "Opponent conceded", "started_at": "2"},
    ]
    # A conceded game ends the game, not the match.
    assert not match_finished(games)
    assert match_result(games) is None
    assert not match_finished([{**games[0], "outcome_reason": "Opponent conceded"}])
    games.append({"number": 3, "outcome": "loss", "outcome_reason": None, "started_at": "3"})
    assert match_finished(games)
    assert match_result(games) == "loss"


def test_evidence_over_built_matches(tmp_path):
    db_path = _history(tmp_path)
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")

    assert body["plan_group"] == "Lifegain"
    assert body["deck_id"] == "arena-1"
    # m3 (1-1, conceded) and m4 (1-1) are unfinished.
    assert body["left_out"] == 2
    assert body["bo3_matches"] == 4
    # m1 g2, m2 g2 and g3; m5 has no game 1, m6's game 2 no list.
    assert body["post_games"] == 3
    record = body["record"]
    assert record["matches"] == {"wins": 2, "losses": 2}
    assert record["game1"]["all"] == {"wins": 1, "losses": 2}
    assert record["game1"]["play"] == {"wins": 1, "losses": 1}
    assert record["game1"]["draw"] == {"wins": 0, "losses": 1}
    assert record["post"]["all"] == {"wins": 4, "losses": 2}
    assert record["game2"] == {"wins": 3, "losses": 1}
    assert record["game3"] == {"wins": 1, "losses": 1}

    swaps = {(swap["name"], swap["direction"]): swap for swap in body["swaps"]}
    # "Opt" and "Opt (Instant)" are one card, counted once a game.
    assert swaps[("Opt", "in")]["copies"] == 2
    assert swaps[("Opt", "in")]["games"] == 2
    assert swaps[("Duress", "in")] == {
        **swaps[("Duress", "in")],
        "copies": 2,
        "games": 3,
        "wins": 2,
        "losses": 1,
    }
    # Game 3 of m2 against game 1: one Cut Down out, not two.
    assert swaps[("Cut Down", "out")]["copies"] == 2
    assert swaps[("Cut Down", "out")]["games"] == 3
    m2 = next(match for match in body["matches"] if match["match_id"] == "m2")
    game3 = next(game for game in m2["games"] if game["number"] == 3)
    assert game3["in"] == [{"name": "Duress", "quantity": 1}]
    assert game3["out"] == [{"name": "Cut Down", "quantity": 1}]
    assert [match["match_id"] for match in body["matches"]] == ["m6", "m5", "m2", "m1"]

    # The newest game 1's list, not a boarded game 2's.
    assert body["decklist"]["main_count"] == 30
    assert {line["name"] for line in body["decklist"]["sideboard"]} == {
        "Duress",
        "Pick Your Poison",
    }
    assert body["decklist"]["digest"]


def test_the_group_reads_every_name_and_the_picker_lists_decks(tmp_path):
    db_path = _history(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update participants set deck_match = 'Orzhov Lifegain' where id = 'o-m2-1' "
            "or id = 'o-m2-2' or id = 'o-m2-3'"
        )
    by_name = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    by_group = matchup_sideboard(db_path, group="lifegain", deck="Golgari Midrange")
    detail = dashboard.matchup_detail(db_path, group="lifegain")
    assert by_group["group"] == detail["group"] == "Lifegain"
    assert sorted(by_group["names"]) == sorted(entry["name"] for entry in detail["names"])
    assert by_name["bo3_matches"] == 3
    assert by_group["bo3_matches"] == 4
    assert by_group["plan_group"] == "Lifegain"
    assert by_group["decks"] == [
        {
            "deck_name": "Golgari Midrange",
            "games": 14,
            "bo3_games": 13,
            "last_played": "2026-06-07T01:00:00",
        }
    ]


def test_no_deck_lists_only_the_picker(tmp_path):
    db_path = _history(tmp_path)
    body = matchup_sideboard(db_path, "Azorius Lifegain")
    assert body["deck"] is None
    assert body["matches"] == [] and body["swaps"] == []
    assert [deck["deck_name"] for deck in body["decks"]] == ["Golgari Midrange"]


def test_zero_and_one_post_board_game(tmp_path):
    db_path = _build(
        tmp_path, [("m1", BO3, 3, "2026-06-01", [_game(1, "win"), _game(2, "win", 0)])]
    )
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    # Game 2 with the same list: one post-board game, nothing swapped.
    assert body["post_games"] == 1 and body["swaps"] == []
    assert body["record"]["game2"] == {"wins": 1, "losses": 0}


def test_a_bo1_only_pairing_has_no_evidence(tmp_path):
    db_path = _build(tmp_path, [("b1", "Ladder", 1, "2026-06-01", [_game(1, "win")])])
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    assert body["bo3_matches"] == 0 and body["post_games"] == 0
    assert body["record"]["game1"]["all"] == {"wins": 0, "losses": 0}
    assert body["decks"][0]["bo3_games"] == 0


def test_filters_and_unknown_names(tmp_path):
    db_path = _history(tmp_path)
    body = matchup_sideboard(
        db_path, "Azorius Lifegain", deck="Golgari Midrange", since="2026-06-03"
    )
    assert {match["match_id"] for match in body["matches"]} == {"m5", "m6"}
    with pytest.raises(LookupError):
        matchup_sideboard(db_path, "Nobody's Deck", deck="Golgari Midrange")
    with pytest.raises(LookupError):
        matchup_sideboard(db_path, group="Nothing", deck="Golgari Midrange")


def test_more_names_than_one_sql_slice(tmp_path, monkeypatch):
    db_path = _history(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update participants set deck_match = 'Orzhov Lifegain' where id like 'o-m2-%'"
        )
    whole = matchup_sideboard(db_path, group="Lifegain", deck="Golgari Midrange")
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 1)
    sliced = matchup_sideboard(db_path, group="Lifegain", deck="Golgari Midrange")
    assert sliced == whole


def test_http_route(tmp_path):
    from tests.test_sideboard_plans import _request

    db_path = _history(tmp_path)
    status, body = _request(
        db_path, "GET", "/api/matchup/sideboard?group=Lifegain&deck=Golgari%20Midrange"
    )
    assert status == 200 and body["bo3_matches"] == 4
    assert _request(db_path, "GET", "/api/matchup/sideboard")[0] == 400
    assert _request(db_path, "GET", "/api/matchup/sideboard?group=Nothing")[0] == 404


def test_a_conceded_one_nil_match_is_unfinished(tmp_path):
    db_path = _build(
        tmp_path,
        [("c1", BO3, 3, "2026-06-01", [_game(1, "win", reason="Opponent conceded/disconnected")])],
    )
    body = matchup_sideboard(db_path, "Azorius Lifegain", deck="Golgari Midrange")
    assert body["bo3_matches"] == 0 and body["left_out"] == 1
    assert body["record"]["game1"]["all"] == {"wins": 0, "losses": 0}


def test_a_match_is_judged_on_all_of_its_games(tmp_path):
    """A filter that shows only games 2 and 3 of m2 still finds it finished
    (1-2) and still compares its later games with game 1."""
    db_path = _history(tmp_path)
    body = matchup_sideboard(
        db_path,
        "Azorius Lifegain",
        deck="Golgari Midrange",
        since="2026-06-02T02:00:00",
        until="2026-06-02T23:00:00",
    )
    assert [match["match_id"] for match in body["matches"]] == ["m2"]
    assert body["record"]["matches"] == {"wins": 0, "losses": 1}
    assert body["record"]["game1"]["all"] == {"wins": 0, "losses": 1}
    assert body["post_games"] == 2
    game3 = next(game for game in body["matches"][0]["games"] if game["number"] == 3)
    assert game3["out"] == [{"name": "Cut Down", "quantity": 1}]
