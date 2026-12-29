"""GET /api/deck/share: the deck picture's list (``deck_share.py``)."""

import json
import sqlite3
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.parse import quote

import pytest

from mtga_tracker import card_art, dashboard, deck_manager_api, deck_share
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.dashboard import DashboardHandler, _response_cache

CARDS = [
    (1, 9001, "Opt", "{U}", 1.0, "U", "Instant"),
    (2, 9002, "Island", "", 0.0, "", "Land"),
    (3, 9003, "Lightning Strike", "{1}{R}", 2.0, "R", "Instant"),
    (4, 9004, "Shock", "{R}", 1.0, "R", "Instant"),
    (5, 9005, "Mountain", "", 0.0, "", "Land"),
    (6, 9006, "Negate", "{1}{U}", 2.0, "U", "Instant"),
    (7, 9007, "Llanowar Elves", "{G}", 1.0, "G", "Creature"),
    (8, 9008, "Forest", "", 0.0, "", "Land"),
    (9, 9009, "Kenrith, the Returned King", "{4}{W}", 5.0, "WUBRG", "Creature"),
]
NAMES = {card_id: name for card_id, _, name, *_ in CARDS}
KINDS = {card_id: kind for card_id, *_, kind in CARDS}


def _game(conn, game_id, match_id, started, *, number=1, deck="Izzet Tempo", went_first=1):
    conn.execute(
        "insert into games (id, session_id, match_id, game_number, started_at, outcome, "
        "duration_seconds, total_turns) values (?, 's', ?, ?, ?, 'win', 300, 9)",
        (game_id, match_id, number, started),
    )
    conn.execute(
        "insert into participants (id, game_id, seat_id, role, display_name, deck_name, went_first) "
        "values (?, ?, 1, 'player', 'Alder', ?, ?)",
        (f"{game_id}-p", game_id, deck, went_first),
    )
    conn.execute(
        "insert into participants (id, game_id, seat_id, role, display_name) "
        "values (?, ?, 2, 'opponent', 'Brindle')",
        (f"{game_id}-o", game_id),
    )


def _list(conn, game_id, cards, zone="deck"):
    for card_id, quantity in cards:
        conn.execute(
            "insert into game_deck_cards (game_id, participant_id, card_id, arena_id, "
            "display_name, type_category, deck_zone, quantity) values (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                game_id,
                f"{game_id}-p",
                card_id,
                9000 + card_id,
                f"{NAMES[card_id]} ({KINDS[card_id]})",
                KINDS[card_id],
                zone,
                quantity,
            ),
        )


@pytest.fixture
def db_path(tmp_path):
    path = tmp_path / "deck-share.sqlite3"
    with sqlite3.connect(path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-01T00:00:00')"
        )
        for card_id, arena_id, name, cost, value, identity, _ in CARDS:
            conn.execute(
                "insert into cards (id, arena_id, name, first_seen_at, mana_cost, mana_value, "
                "color_identity) values (?, ?, ?, '2026-06-01', ?, ?, ?)",
                (card_id, arena_id, name, cost, value, identity),
            )
        conn.execute(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values ('m1', 's', 'Ladder', 'Ladder', 'Ladder', 1)"
        )
        conn.execute(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values ('m2', 's', 'Traditional_Ladder', 'Traditional_Ladder', "
            "'Traditional_Ladder', 3)"
        )
        # An older Bo1 list, then a Bo3 match whose game 2 was boarded (newest game).
        _game(conn, "g1", "m1", "2026-06-02T10:00:00", went_first=0)
        _list(conn, "g1", [(1, 4), (2, 20), (4, 4)])
        _game(conn, "g2", "m2", "2026-06-05T10:00:00")
        _list(conn, "g2", [(1, 4), (2, 20), (3, 4)])
        _list(conn, "g2", [(6, 3)], zone="sideboard")
        _game(conn, "g3", "m2", "2026-06-05T10:20:00", number=2, went_first=0)
        _list(conn, "g3", [(1, 4), (2, 20), (6, 3)])
        # A deck that never saved a list.
        _game(conn, "g4", "m1", "2026-06-03T10:00:00", deck="Mono Red")
        # A Brawl deck: the commander is not in Arena's submitted main deck.
        conn.execute(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values ('m3', 's', 'Play_Brawl_Historic', 'Play_Brawl_Historic', "
            "'Play_Brawl_Historic', 1)"
        )
        _game(conn, "g5", "m3", "2026-06-04T10:00:00", deck="Elf Brawl")
        _list(conn, "g5", [(7, 1), (8, 98)])
        conn.execute(
            "insert into participant_commanders (participant_id, card_id, card_name) "
            "values ('g5-p', 9, 'Kenrith, the Returned King')"
        )
    return path


@pytest.fixture
def fake_images(monkeypatch):
    def images(arena_id=None, name=None):
        if name == "Island":
            return {"image_url": None, "art_url": None, "print": None}
        return {
            "image_url": f"https://cards.scryfall.io/normal/front/a/b/{arena_id}.jpg",
            "art_url": None,
            "print": None,
        }

    monkeypatch.setattr(card_art, "card_images", images)


def _cards(payload):
    return [
        (card["deck_zone"], card["display_name"], card["quantity"])
        for card in payload["deck_cards"]
    ]


def test_newest_registered_list_never_a_post_board_one(db_path, fake_images):
    payload = deck_share.deck_share(db_path, "Izzet Tempo")
    # g3 is newer but holds game 2's swaps: g2's list stands for the deck.
    assert payload["source_game_id"] == "g2"
    assert payload["list_date"] == "2026-06-05"
    assert _cards(payload) == [
        ("deck", "Island", 20),
        ("deck", "Lightning Strike", 4),
        ("deck", "Opt", 4),
        ("sideboard", "Negate", 3),
    ]
    # The same list Copy Arena Deck copies.
    detail = dashboard.deck_detail(db_path, "Izzet Tempo")
    assert detail["deck_export"]["source_game_id"] == payload["source_game_id"]
    # Local pictures only for the cards the id cache knows; costs from Arena's card DB.
    assert "Island" not in payload["deck_card_images"]
    assert payload["deck_card_images"]["Opt"].startswith("https://cards.scryfall.io/")
    assert payload["card_mana"]["Lightning Strike"]["mana_cost"] == "{1}{R}"
    # Card names only: no player's display name anywhere.
    text = json.dumps(payload)
    assert "Alder" not in text and "Brindle" not in text


def test_the_page_filters_pick_the_list(db_path, fake_images):
    early = deck_share.deck_share(db_path, "Izzet Tempo", since="2026-06-01", until="2026-06-03")
    assert early["source_game_id"] == "g1"
    assert ("deck", "Shock", 4) in _cards(early)
    bo1 = deck_share.deck_share(db_path, "Izzet Tempo", fmt="Ladder")
    assert bo1["source_game_id"] == "g1"


def test_no_list_is_an_empty_list_not_an_error(db_path, fake_images):
    for deck in ("Mono Red", "A Deck Never Played"):
        payload = deck_share.deck_share(db_path, deck)
        assert payload["deck_cards"] == []
        assert payload["source_game_id"] is None
        assert payload["deck_card_images"] == {} and payload["card_mana"] == {}


def test_brawl_commander_comes_first(db_path, fake_images):
    payload = deck_share.deck_share(db_path, "Elf Brawl")
    assert _cards(payload)[0] == ("commander", "Kenrith, the Returned King", 1)
    assert ("deck", "Forest", 98) in _cards(payload)
    assert "Kenrith, the Returned King" in payload["card_mana"]


def test_deck_page_carries_play_and_draw(db_path):
    detail = dashboard.deck_detail(db_path, "Izzet Tempo")
    assert detail["play_draw"] == {
        "play": {"games": 1, "wins": 1, "losses": 0},
        "draw": {"games": 2, "wins": 2, "losses": 0},
    }


def test_endpoint_statuses(db_path, fake_images):
    _response_cache.clear()

    class Handler(DashboardHandler):
        pass

    Handler.db_path = db_path
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    results = []
    conn = HTTPConnection("127.0.0.1", server.server_address[1])
    try:
        for path in (
            "/api/deck/share",
            "/api/deck/share?deck=Mono%20Red",
            f"/api/deck/share?deck={quote('Izzet Tempo')}&days=0",
        ):
            conn.request("GET", path)
            response = conn.getresponse()
            results.append((response.status, response.read()))
    finally:
        conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    assert [status for status, _ in results] == [400, 200, 200]
    assert json.loads(results[1][1])["deck_cards"] == []
    assert json.loads(results[2][1])["source_game_id"] == "g2"


def _store_as_other(db_path, game_id, card_ids):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update game_deck_cards set type_category = 'Other' where game_id = ? "
            f"and card_id in ({', '.join('?' for _ in card_ids)})",
            (game_id, *card_ids),
        )


def _types(payload):
    return {card["display_name"]: card["type_category"] for card in payload["deck_cards"]}


def test_a_card_stored_as_other_takes_arenas_type(db_path, fake_images, monkeypatch):
    # The tracker stores a type only for a card with one card type: an artifact
    # creature or a Kindred Artifact is "Other" in the list as saved.
    _store_as_other(db_path, "g2", [1, 3, 6])
    monkeypatch.setattr(
        deck_manager_api,
        "list_types",
        lambda: ({9001: "Creature"}, {"Lightning Strike": "Artifact"}),
    )
    types = _types(deck_share.deck_share(db_path, "Izzet Tempo"))
    assert types["Opt"] == "Creature"  # by Arena id
    assert types["Lightning Strike"] == "Artifact"  # by name
    assert types["Negate"] == "Other"  # Arena's card DB does not know it
    assert types["Island"] == "Land"  # a stored type is never replaced


def test_other_stays_other_without_arenas_card_db(db_path, fake_images, monkeypatch):
    _store_as_other(db_path, "g2", [1])
    monkeypatch.setattr(deck_manager_api, "list_types", lambda: ({}, {}))
    assert _types(deck_share.deck_share(db_path, "Izzet Tempo"))["Opt"] == "Other"
