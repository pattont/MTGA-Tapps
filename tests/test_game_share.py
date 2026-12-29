"""GET /api/game/share: the game report's extras (``game_share.py``)."""

import json
import sqlite3
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread

import pytest

from mtga_tracker import card_art, game_share
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.dashboard import DashboardHandler, _response_cache


def _db(tmp_path, *, reason="Opponent conceded/disconnected", total_turns=9):
    db_path = tmp_path / "share.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-04T00:00:00')"
        )
        conn.execute(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values ('m', 's', 'Play', 'Play', 'Play', 1)"
        )
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, outcome, "
            "outcome_reason, duration_seconds, total_turns) values "
            "('g', 's', 'm', 1, '2026-06-04T00:01:00', 'win', ?, 300, ?)",
            (reason, total_turns),
        )
        conn.execute(
            "insert into participants (id, game_id, seat_id, role, display_name, deck_name) "
            "values ('p', 'g', 2, 'player', 'Alder', 'Izzet Tempo')"
        )
        conn.execute(
            "insert into participants (id, game_id, seat_id, role, display_name) "
            "values ('o', 'g', 1, 'opponent', 'Brindle')"
        )
        cards = [
            (1, 9001, "Opt", "{U}", 1.0, "U"),
            (2, 9002, "Island", "", 0.0, ""),
            (3, 9003, "Lightning Strike", "{1}{R}", 2.0, "R"),
            (4, 9004, "Shock", "{R}", 1.0, "R"),
            (5, 9005, "Mountain", "", 0.0, ""),
        ]
        for card_id, arena_id, name, cost, value, identity in cards:
            conn.execute(
                "insert into cards (id, arena_id, name, first_seen_at, mana_cost, mana_value, "
                "color_identity) values (?, ?, ?, '2026-06-04', ?, ?, ?)",
                (card_id, arena_id, name, cost, value, identity),
            )
        for position, (card_id, name, kind) in enumerate(
            [(1, "Opt", "Instant"), (2, "Island", "Land"), (2, "Island", "Land")], start=1
        ):
            conn.execute(
                "insert into game_opening_hand_cards (game_id, participant_id, card_id, "
                "display_name, type_category, hand_position, copy_number) "
                "values ('g', 'p', ?, ?, ?, ?, 1)",
                (card_id, name, kind, position),
            )
        for participant, card_id, name, kind, played in [
            ("p", 1, "Opt (Instant)", "Instant", 2),
            ("p", 3, "Lightning Strike (Instant)", "Instant", 2),
            ("p", 2, "Island (Land)", "Land", 5),
            ("o", 4, "Shock (Instant)", "Instant", 1),
            ("o", 5, "Mountain (Land)", "Land", 4),
        ]:
            conn.execute(
                "insert into game_card_summary (game_id, participant_id, card_id, display_name, "
                "type_category, played_count) values ('g', ?, ?, ?, ?, ?)",
                (participant, card_id, name, kind, played),
            )
        for card_id, kind, quantity in [(1, "Instant", 4), (3, "Instant", 4), (2, "Land", 20)]:
            conn.execute(
                "insert into game_deck_cards (game_id, participant_id, card_id, arena_id, "
                "display_name, type_category, deck_zone, quantity) "
                "values ('g', 'p', ?, ?, 'x', ?, 'deck', ?)",
                (card_id, 9000 + card_id, kind, quantity),
            )
    return db_path


def _event(conn, event_id, turn, event_type, text, *, payload=None, visible=1):
    conn.execute(
        "insert into game_events (id, session_id, game_id, event_time, turn_number, event_type, "
        "text, payload_json, visible) values (?, 's', 'g', ?, ?, ?, ?, ?, ?)",
        (
            event_id,
            f"2026-06-04T00:0{turn}:00",
            turn,
            event_type,
            text,
            json.dumps(payload) if payload is not None else None,
            visible,
        ),
    )


@pytest.fixture
def fake_images(monkeypatch):
    calls = []

    def images(arena_id=None, name=None):
        calls.append((arena_id, name))
        if name == "Mountain":
            return {"image_url": None, "art_url": None, "print": None}
        return {
            "image_url": f"https://cards.scryfall.io/normal/front/a/b/{arena_id}.jpg",
            "art_url": f"https://cards.scryfall.io/art_crop/front/a/b/{arena_id}.jpg",
            "print": "set/1",
        }

    monkeypatch.setattr(card_art, "card_images", images)
    return calls


def test_reports_colors_reason_as_stored_hand_images_and_backdrop_cards(tmp_path, fake_images):
    db_path = _db(tmp_path)

    share = game_share.game_share(db_path, "g")

    assert share["game_id"] == "g"
    # The game payload says "Opponent conceded"; the report says what was stored.
    assert share["outcome_reason"] == "Opponent conceded/disconnected"
    assert share["player_deck_colors"] == "UR"
    # No events: the game's own turn count.
    assert share["ended_turn"] == 9
    # Opening hand once per name with the card's Arena id, then the backdrop cards.
    # Ties on plays go to the higher mana value (Lightning Strike over Opt).
    assert share["art"] == {"player": "Lightning Strike", "opponent": "Shock"}
    assert list(share["cards"]) == ["Opt", "Island", "Lightning Strike", "Shock"]
    assert fake_images == [
        (9001, "Opt"),
        (9002, "Island"),
        (9003, "Lightning Strike"),
        (9004, "Shock"),
    ]
    assert share["cards"]["Opt"]["image_url"].endswith("/9001.jpg")
    assert share["facts"] == {}


def test_a_commander_is_the_backdrop_card(tmp_path, fake_images):
    db_path = _db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into participant_commanders (participant_id, card_id, card_name) "
            "values ('o', NULL, 'Mountain')"
        )

    share = game_share.game_share(db_path, "g")

    assert share["art"] == {"player": "Lightning Strike", "opponent": "Mountain"}
    # Found by name; a card nothing local knows keeps an empty entry.
    assert (9005, "Mountain") in fake_images
    assert share["cards"]["Mountain"] == {"image_url": None, "art_url": None, "print": None}


def test_ended_turn_and_facts_read_printed_events_only(tmp_path, fake_images):
    db_path = _db(tmp_path, total_turns=3)
    with sqlite3.connect(db_path) as conn:
        _event(
            conn,
            1,
            1,
            "land",
            "You: played [Island (Land)]",
            payload={"reason": "play_land", "name": "Island"},
        )
        _event(
            conn,
            2,
            2,
            "cast",
            "Opponent: cast [Shock (Instant)] -> [you]",
            payload={"stack_id": "s1", "name": "Shock", "target_seats": [2]},
        )
        _event(
            conn,
            3,
            4,
            "zone",
            "You: [Opt] was discarded",
            payload={"reason": "discard", "name": "Opt"},
        )
        _event(conn, 4, 5, "turn", "Turn 5 - YOUR TURN", payload={"active_seat": 2})
        # A silent replay row is never part of the report.
        _event(conn, 5, 9, "zone", "", payload={"reason": "mill", "name": "Opt"}, visible=0)
        _event(conn, 6, 4, "life_loss", "Opponent: lost 2 life (now 18)")

    share = game_share.game_share(db_path, "g")

    assert share["ended_turn"] == 5
    assert share["facts"] == {
        "1": {"reason": "play_land", "name": "Island"},
        "2": {"name": "Shock", "target_roles": ["player"]},
        "3": {"reason": "discard", "name": "Opt"},
    }


def test_carries_the_match_result_as_stored(tmp_path, fake_images):
    db_path = _db(tmp_path)
    assert game_share.game_share(db_path, "g")["match_result"] is None
    with sqlite3.connect(db_path) as conn:
        conn.execute("update matches set match_result = 'loss' where id = 'm'")
    assert game_share.game_share(db_path, "g")["match_result"] == "loss"
    with sqlite3.connect(db_path) as conn:
        conn.execute("update matches set match_result = 'odd' where id = 'm'")
    assert game_share.game_share(db_path, "g")["match_result"] is None


def test_match_result_is_none_without_the_result_columns(tmp_path, fake_images):
    db_path = _db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for column in ("match_result", "match_result_reason", "match_result_source"):
            conn.execute(f"alter table matches drop column {column}")
    assert game_share.game_share(db_path, "g")["match_result"] is None


def test_unknown_game_raises_lookup_error(tmp_path):
    db_path = _db(tmp_path)
    with pytest.raises(LookupError):
        game_share.game_share(db_path, "nope")


def test_card_images_use_the_image_server_for_cached_printings(tmp_path, monkeypatch):
    import mtga_tracker.card_database as cdb
    from mtga_tracker import replay_builder as rb

    cache = tmp_path / "scryfall_id_cache.json"
    cache.write_text(json.dumps({"fin|30": "494e68e9-ecba-4482-82bc-207ad59144c1"}))
    monkeypatch.setattr(rb, "_scryfall_cache_path", lambda: cache)
    monkeypatch.setattr(card_art, "_index", None)
    monkeypatch.setattr(
        cdb.CardDatabase,
        "export_index_by_arena_id",
        lambda self: {95884: ("Restoration Magic", "FIN", "30"), 106487: ("Ajani", "FRA", "242")},
    )

    assert card_art.card_images(95884) == {
        "image_url": "https://cards.scryfall.io/normal/front/4/9/494e68e9-ecba-4482-82bc-207ad59144c1.jpg",
        "art_url": "https://cards.scryfall.io/art_crop/front/4/9/494e68e9-ecba-4482-82bc-207ad59144c1.jpg",
        "print": "fin/30",
    }
    assert card_art.card_images(106487) == {"image_url": None, "art_url": None, "print": "fra/242"}
    assert card_art.card_images(None, "Restoration Magic")["print"] == "fin/30"
    assert card_art.card_images(None, "No Such Card") == {
        "image_url": None,
        "art_url": None,
        "print": None,
    }


def test_endpoint_statuses(tmp_path, fake_images):
    db_path = _db(tmp_path)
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
        for path in ("/api/game/share", "/api/game/share?id=nope", "/api/game/share?id=g"):
            conn.request("GET", path)
            response = conn.getresponse()
            results.append((response.status, response.read()))
    finally:
        conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    assert [status for status, _ in results] == [400, 404, 200]
    body = json.loads(results[2][1])
    assert body["outcome_reason"] == "Opponent conceded/disconnected"
    assert body["art"]["player"] == "Lightning Strike"
