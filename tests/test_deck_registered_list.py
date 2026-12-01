"""A deck's list is the main deck it registered, not a game 2 or 3's.

In a Best-of-3 the player sideboards between games, so the main deck
submitted for game 2 or 3 holds that match's swaps. Those are not changes to
the deck: the deck page's versions, card list, export, colours and land ratio
read the registered lists (game 1, Bo1, no game number), and a post-board game
still counts in the record of its match's version.
"""

import sqlite3

from mtga_tracker import dashboard
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.dashboard import deck_detail

DECK = "Sample Deck"

#: card id -> (name, type, colour identity, mana cost)
CARDS = {
    1: ("Brightmoor Field", "Land", "W", None),
    2: ("Moss Courier", "Creature", "W", "{1}{W}"),
    3: ("Quiet Bolt", "Instant", "W", "{W}"),
    4: ("Lantern Ward", "Enchantment", "U", "{U}{U}"),
    5: ("Old Relic", "Artifact", "", "{2}"),
    6: ("Tidewater Grotto", "Land", "U", None),
}

#: The registered list: 24 lands, 60 cards; three Lantern Ward in the sideboard.
LIST_ONE = {"deck": {1: 24, 2: 16, 3: 20}, "sideboard": {4: 3, 5: 4}}
#: Game 2 after sideboarding: 3 Quiet Bolt out, 3 Lantern Ward and a land in.
BOARDED = {"deck": {1: 24, 6: 1, 2: 16, 3: 17, 4: 3}, "sideboard": {5: 4}}
#: A real change between matches: the 16 Moss Courier make way for Old Relic.
LIST_TWO = {"deck": {1: 24, 5: 16, 3: 20}, "sideboard": {4: 3, 2: 4}}


def _db(tmp_path):
    db_path = tmp_path / "analytics.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-01T00:00:00')"
        )
        conn.executemany(
            "insert into cards (id, arena_id, name, primary_type, color_identity, mana_cost, "
            "first_seen_at) values (?, ?, ?, ?, ?, ?, '2026-06-01')",
            [
                (card_id, 70000 + card_id, name, kind, colors, cost)
                for card_id, (name, kind, colors, cost) in CARDS.items()
            ],
        )
    return db_path


def _game(db_path, game_id, match_id, game_number, started_at, outcome, decklist, best_of=3):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert or ignore into matches (id, session_id, started_at, format, queue, "
            "event_name, best_of) values (?, 's', ?, 'Traditional_Ladder', "
            "'Traditional_Ladder', 'Traditional_Ladder', ?)",
            (match_id, started_at, best_of),
        )
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, outcome, "
            "total_turns) values (?, 's', ?, ?, ?, ?, 8)",
            (game_id, match_id, game_number, started_at, outcome),
        )
        conn.execute(
            "insert into participants (id, game_id, seat_id, role, display_name, deck_name) "
            "values (?, ?, 1, 'player', 'Sample Player', ?)",
            (f"p-{game_id}", game_id, DECK),
        )
        conn.execute(
            "insert into participants (id, game_id, seat_id, role, display_name) "
            "values (?, ?, 2, 'opponent', 'Sample Opponent')",
            (f"o-{game_id}", game_id),
        )
        if decklist is None:
            return
        for zone, cards in decklist.items():
            for card_id, quantity in cards.items():
                name, kind, _colors, _cost = CARDS[card_id]
                conn.execute(
                    "insert into game_deck_cards (game_id, participant_id, card_id, arena_id, "
                    "display_name, type_category, deck_zone, quantity) "
                    "values (?, ?, ?, ?, ?, ?, ?, ?)",
                    (game_id, f"p-{game_id}", card_id, 70000 + card_id, name, kind, zone, quantity),
                )


def _bo3_with_swaps(db_path, match_id="match-a", day="2026-06-02"):
    _game(db_path, f"{match_id}-1", match_id, 1, f"{day}T10:00:00", "win", LIST_ONE)
    _game(db_path, f"{match_id}-2", match_id, 2, f"{day}T10:10:00", "loss", BOARDED)
    _game(db_path, f"{match_id}-3", match_id, 3, f"{day}T10:20:00", "win", BOARDED)


def _composition(detail):
    return {row["display_name"]: row for row in detail["composition"]}


def test_sideboard_swaps_are_one_version_with_the_whole_match_in_its_record(tmp_path):
    db_path = _db(tmp_path)
    _bo3_with_swaps(db_path)

    detail = deck_detail(db_path, DECK)

    assert len(detail["versions"]) == 1
    version = detail["versions"][0]
    assert (version["games"], version["wins"], version["losses"]) == (3, 2, 1)
    assert version["added"] == [] and version["removed"] == []
    assert version["first_played"] == "2026-06-02T10:00:00"
    assert version["last_played"] == "2026-06-02T10:20:00"
    # The Sideboarding (Bo3) part still sees the swaps.
    sideboard = detail["sideboard"]
    assert sideboard["matches"] == 1
    assert {row["display_name"] for row in sideboard["swaps"]} == {
        "Quiet Bolt",
        "Lantern Ward",
        "Tidewater Grotto",
    }


def test_current_list_export_colours_and_land_ratio_come_from_game_one(tmp_path):
    db_path = _db(tmp_path)
    _bo3_with_swaps(db_path)

    detail = deck_detail(db_path, DECK)

    composition = _composition(detail)
    assert composition["Quiet Bolt"]["copies"] == 20
    # Seen/drawn stats still count every game the card was in the main deck.
    assert composition["Quiet Bolt"]["games_in_deck"] == 3
    assert composition["Lantern Ward"]["copies"] == 0
    assert composition["Lantern Ward"]["games_in_deck"] == 2
    export = detail["deck_export"]
    assert export["source_game_id"] == "match-a-1"
    assert sum(card["quantity"] for card in export["main_deck"]) == 60
    assert {card["display_name"]: card["quantity"] for card in export["sideboard"]} == {
        "Lantern Ward": 3,
        "Old Relic": 4,
    }
    # Game 2's three Lantern Ward ({U}{U}) and Tidewater Grotto would add blue.
    assert detail["deck_colors"] == "W"
    with sqlite3.connect(db_path) as conn:
        assert dashboard._deck_color_map(conn, [DECK]) == {DECK: "W"}
    land_profile = detail["land_profile"]
    assert (land_profile["deck_size"], land_profile["lands"]) == (60, 24)
    assert land_profile["expected_land_pct"] == 40.0


def test_a_card_only_boarded_in_is_not_cut_from_the_deck(tmp_path):
    db_path = _db(tmp_path)
    _bo3_with_swaps(db_path)

    composition = _composition(deck_detail(db_path, DECK))

    assert composition["Lantern Ward"]["post_board_only"] is True
    assert composition["Tidewater Grotto"]["post_board_only"] is True
    # Cards of the registered list keep their old shape.
    for name in ("Brightmoor Field", "Moss Courier", "Quiet Bolt"):
        assert "post_board_only" not in composition[name]


def test_a_real_change_between_matches_is_still_a_version(tmp_path):
    db_path = _db(tmp_path)
    _bo3_with_swaps(db_path, "match-a", "2026-06-02")
    _game(db_path, "match-b-1", "match-b", 1, "2026-06-03T10:00:00", "loss", LIST_TWO)
    _game(db_path, "match-c-1", "match-c", None, "2026-06-04T10:00:00", "win", LIST_TWO, 1)

    detail = deck_detail(db_path, DECK)

    versions = detail["versions"]
    assert len(versions) == 2
    assert (versions[0]["games"], versions[0]["wins"], versions[0]["losses"]) == (3, 2, 1)
    assert versions[1]["added"] == ["16x Old Relic"]
    assert versions[1]["removed"] == ["16x Moss Courier"]
    assert (versions[1]["games"], versions[1]["wins"], versions[1]["losses"]) == (2, 1, 1)
    composition = _composition(detail)
    assert composition["Moss Courier"]["copies"] == 0
    assert "post_board_only" not in composition["Moss Courier"]
    assert composition["Old Relic"]["copies"] == 16
    assert detail["deck_export"]["source_game_id"] == "match-c-1"


def test_a_post_board_game_counts_under_its_own_match_game_one(tmp_path):
    """Even when another match's new list came in between (as play order
    can read when timestamps interleave), game 2 belongs to game 1's list."""
    db_path = _db(tmp_path)
    _game(db_path, "match-a-1", "match-a", 1, "2026-06-02T10:00:00", "win", LIST_ONE)
    _game(db_path, "match-b-1", "match-b", 1, "2026-06-02T10:05:00", "loss", LIST_TWO)
    _game(db_path, "match-a-2", "match-a", 2, "2026-06-02T10:10:00", "loss", BOARDED)

    versions = deck_detail(db_path, DECK)["versions"]

    assert [(row["games"], row["wins"], row["losses"]) for row in versions] == [
        (2, 1, 1),
        (1, 0, 1),
    ]
    assert versions[0]["last_played"] == "2026-06-02T10:10:00"


def test_a_post_board_game_without_its_game_one_takes_the_newest_version(tmp_path):
    db_path = _db(tmp_path)
    # Before any registered list: no version to count it under.
    _game(db_path, "match-z-2", "match-z", 2, "2026-06-01T10:10:00", "win", BOARDED)
    _game(db_path, "match-a-1", "match-a", 1, "2026-06-02T10:00:00", "win", LIST_ONE)
    _game(db_path, "match-b-1", "match-b", 1, "2026-06-03T10:00:00", "loss", LIST_TWO)
    # Game 1 of match-c was not captured with a list.
    _game(db_path, "match-c-1", "match-c", 1, "2026-06-04T10:00:00", "win", None)
    _game(db_path, "match-c-2", "match-c", 2, "2026-06-04T10:10:00", "loss", BOARDED)

    detail = deck_detail(db_path, DECK)

    versions = detail["versions"]
    assert [(row["games"], row["wins"], row["losses"]) for row in versions] == [
        (1, 1, 0),
        (2, 0, 2),
    ]
    assert versions[1]["last_played"] == "2026-06-04T10:10:00"
    # The card list still counts every game with a list.
    assert _composition(detail)["Quiet Bolt"]["games_in_deck"] == 4
    # The newest match's only list is a post-board one, so the deck's list is
    # the newest registered list, from the match before.
    assert detail["deck_export"]["source_game_id"] == "match-b-1"
    assert detail["deck_colors"] == "W"
    land_profile = detail["land_profile"]
    assert (land_profile["deck_size"], land_profile["lands"]) == (60, 24)


def test_a_deck_with_only_post_board_lists_falls_back_to_them(tmp_path):
    db_path = _db(tmp_path)
    _game(db_path, "match-a-1", "match-a", 1, "2026-06-02T10:00:00", "win", None)
    _game(db_path, "match-a-2", "match-a", 2, "2026-06-02T10:10:00", "loss", BOARDED)

    detail = deck_detail(db_path, DECK)

    assert len(detail["versions"]) == 1
    assert detail["versions"][0]["games"] == 1
    composition = _composition(detail)
    assert composition["Lantern Ward"]["copies"] == 3
    assert not any(row.get("post_board_only") for row in detail["composition"])
    assert detail["deck_export"]["source_game_id"] == "match-a-2"
    assert detail["deck_colors"] == "WU"
    land_profile = detail["land_profile"]
    assert (land_profile["deck_size"], land_profile["lands"]) == (61, 25)


def test_registered_list_rule_in_python_and_sql_agree():
    with sqlite3.connect(":memory:") as conn:
        for number in (None, 0, 1, 2, 3):
            sql = conn.execute(
                f"SELECT {dashboard._REGISTERED_LIST_SQL} FROM (SELECT ? AS game_number) g",
                (number,),
            ).fetchone()[0]
            assert bool(sql) is dashboard._is_registered_list_game(number), number
