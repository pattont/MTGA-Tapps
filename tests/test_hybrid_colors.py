"""Flexible mana alone does not reveal both colors of the opponent's deck."""

import json
import sqlite3
from types import SimpleNamespace

import pytest

from mtga_tracker import dashboard, deck_llm, deck_names_games, game_derived, live_api
from mtga_tracker.colors import deck_color_evidence, normalize_colors
from mtga_tracker.replay_stream import seat_colors
from mtga_tracker.state import CardEvent
from mtga_tracker.tracker_analytics import TrackerAnalyticsMixin
from tests.test_live_api import _label_history, _store
from tests.test_review import _db, _g


@pytest.mark.parametrize(
    "identity,cost,expected",
    [
        ("WU", "{W/U}{W/U}", None),
        ("WU", "{W/U}{U}", "U"),
        ("WU", "{W}{U}", "WU"),
        ("WR", "{2/W}{R}", "R"),
        ("WU", "{W/U}{W}{U}", "WU"),
        ("U", "{U/P}", "U"),
        ("WU", None, "WU"),
        ("", "{2}", ""),
        (None, "{2}", None),
    ],
)
def test_optional_colors(identity, cost, expected):
    assert deck_color_evidence(identity, cost) == expected


def test_live_hybrid_waits_for_independent_evidence():
    tracker = TrackerAnalyticsMixin()
    tracker.card_db = SimpleNamespace(
        mana_cost_index_by_name=lambda: {"Skyward Spider": ("{W/U}{W/U}", 2)},
        color_identity_index_by_name=lambda: {"Skyward Spider": "WU", "Cavern of Souls": ""},
    )
    tracker._analytics_store = lambda: SimpleNamespace(connect=lambda: None)
    spider = CardEvent("Skyward Spider (Creature 2/2)", "opponent")
    plains = CardEvent("Plains (Land)", "opponent", card_type_category="Land")
    island = CardEvent("Island (Land)", "opponent", card_type_category="Land")
    cavern = CardEvent("Cavern of Souls (Land)", "opponent", card_type_category="Land")
    assert tracker._live_colors_for([spider]) == ""
    assert tracker._live_colors_for([plains, plains, spider, cavern]) == "W"
    assert tracker._live_colors_for([island, spider]) == "U"
    assert tracker._live_colors_for([plains, spider, island]) == "WU"
    assert tracker._live_colors_with_commanders([], ["Skyward Spider"]) == "WU"
    colors = tracker._card_colors_by_name([plains, spider, cavern])
    assert deck_llm.fits_seen_colors("Mono-White Auras", colors)
    assert not deck_llm.fits_seen_colors("Azorius Enchantments", colors)
    assert "[hybrid]" in deck_llm._build_prompt(list(colors), colors)


def test_history_cannot_add_blue_to_a_white_deck(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    cards = ["Ethereal Armor", "Skyward Spider", "Optimistic Scavenger"]
    _label_history(conn, "Azorius Enchantments", cards)
    assert live_api._archetype_guess(conn, json.dumps(cards), "new", "W") is None
    guess = live_api._archetype_guess(conn, json.dumps(cards), "new", "WU")
    assert guess["archetype"] == "Azorius Enchantments"
    store.close()


def test_hybrid_evidence_across_history_live_and_commanders(tmp_path):
    path = _db(tmp_path, [_g("a", "2026-12-20T00:59:00", opp=None)])
    cards = [
        ("Skyward Spider", "Creature", "WU", "{W/U}{W/U}"),
        ("Plains", "Land", "W", None),
        ("Ethereal Armor", "Enchantment", "W", "{W}"),
        ("Cavern of Souls", "Land", "", None),
    ]
    with sqlite3.connect(path) as conn:
        conn.executemany(
            "INSERT INTO cards (name, primary_type, color_identity, mana_cost, first_seen_at) "
            "VALUES (?, ?, ?, ?, '2026-12-20')",
            cards,
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name, "
            "type_category, played_count) SELECT 'a', 'o-a', id, name, primary_type, 1 FROM cards"
        )
        found = deck_names_games.evidence(conn, ["o-a"])
        assert found == deck_names_games.evidence_from_names(conn, [row[0] for row in cards])
        assert found[1] == "W" and "skyward spider" in found[0]
        assert live_api._seat_colors(conn, "a")["opponent"] == "W"
        assert dashboard._opponent_color_letters(conn, "a", "o-a") == "W"
        assert normalize_colors(dashboard._opponent_letters(conn, ["a"])["a"][0]) == "W"
        assert game_derived.store(conn, ["p-a"]) == 1
        assert normalize_colors(game_derived.load_by_game(conn, ["a"])["a"].opp_revealed) == "W"
        assert deck_names_games.commander_colours_by_name(conn, ["Skyward Spider"]) == "WU"
        conn.execute(
            "INSERT INTO participant_commanders (participant_id, card_name) VALUES ('o-a', 'Skyward Spider')"
        )
        assert dashboard._opponent_color_letters(conn, "a", "o-a", "Play_Brawl") == "WU"
    assert dashboard.game_detail(path, "a")["opponent"]["colors"] == "W"
    assert dashboard.dashboard_snapshot(path)["recent"][0]["opp_colors"] == "W"
    entries = [dict(color_identity=row[2], mana_cost=row[3]) for row in cards]
    assert seat_colors(entries) == "W"
    assert seat_colors(entries, commander=True) == "WU"
