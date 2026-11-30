"""Names the player sets for opponent decks (deck_name_edits, migration 41):
Change for one match, Rename everywhere, and the readers that show them."""

import http.client
import json
import sqlite3
import threading
from http.server import ThreadingHTTPServer
from urllib.parse import quote

import pytest

from mtga_tracker import (
    backup,
    dashboard,
    deck_name_edits,
    deck_names,
    deck_names_colour_words,
    deck_names_file,
    deck_names_games,
)
from mtga_tracker.analytics import AnalyticsStore
from tests.test_backup import FakeTracker, _settings
from tests.test_dashboard import _dashboard_handler_for, _matchup_db
from tests.test_deck_names_games import AURAS, _deck_file, _game, _match, _opponent_row, _store

# --- helpers -------------------------------------------------------------------


def _request(db_path, method, path, body=None, headers=None):
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    try:
        conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
        try:
            sent = {"Content-Type": "application/json"}
            sent.update(headers or {})
            data = json.dumps(body).encode("utf-8") if body is not None else None
            conn.request(method, path, body=data, headers=sent if data is not None else {})
            response = conn.getresponse()
            raw = response.read()
            try:
                payload = json.loads(raw)
            except ValueError:
                payload = raw.decode("utf-8", "replace")
            return response.status, payload
        finally:
            conn.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _post(db_path, path, body, **headers):
    return _request(db_path, "POST", path, body, headers)


def _get(db_path, path):
    return _request(db_path, "GET", path)


def _opponents(db_path):
    with sqlite3.connect(db_path) as conn:
        return dict(
            (row[0], tuple(row[1:]))
            for row in conn.execute(
                "SELECT id, deck_match, deck_match_source, deck_match_period FROM participants "
                "WHERE role = 'opponent' ORDER BY id"
            )
        )


def _players(db_path):
    with sqlite3.connect(db_path) as conn:
        return conn.execute(
            "SELECT id, deck_name, deck_match, deck_match_source FROM participants "
            "WHERE role = 'player' ORDER BY id"
        ).fetchall()


def _without_renames_table(db_path):
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE deck_name_renames")


def _without_columns(db_path):
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE deck_name_renames")
        for column in deck_names_games.COLUMNS:
            conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")


@pytest.fixture(autouse=True)
def _fresh_caches():
    dashboard.clear_response_cache()
    deck_name_edits.note_renames_changed()
    yield
    dashboard.clear_response_cache()


# --- migration 41 ------------------------------------------------------------------


def test_migration_41_adds_the_table_and_runs_twice_safely(tmp_path):
    store, conn = _store(tmp_path)
    assert deck_name_edits.table_ready(conn)
    store.close()

    conn = sqlite3.connect(tmp_path / "old.sqlite3")
    AnalyticsStore.ensure_schema(conn)
    conn.execute("DROP TABLE deck_name_renames")
    conn.execute("DELETE FROM schema_migrations WHERE version = 41")
    conn.commit()
    assert not deck_name_edits.table_ready(conn)

    AnalyticsStore.apply_pending_migrations(conn)

    assert deck_name_edits.table_ready(conn)
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 41").fetchone()
    AnalyticsStore._migrate_v41_deck_name_renames(conn)
    # from_name is one name without regard to case.
    conn.execute("INSERT INTO deck_name_renames VALUES ('Mono-Red Aggro', 'Red Deck', 'x')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO deck_name_renames VALUES ('mono-red aggro', 'Other', 'x')")
    conn.close()


def test_reset_lists_sort_the_rules_table_and_a_reset_empties_it(tmp_path):
    assert "deck_name_renames" in dashboard.RESET_TABLES
    db_path = _matchup_db(tmp_path)
    assert (
        _post(
            db_path,
            "/api/deck-renames",
            {"from": "Dimir Midrange", "colors": "UB", "type": "Control"},
        )[0]
        == 200
    )
    dashboard.reset_database(db_path, arena_probe=lambda: False)
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM deck_name_renames").fetchone()[0] == 0


# --- Change (one match) ----------------------------------------------------------------


def test_a_change_writes_every_opponent_row_of_the_bo3_match_and_nothing_else(tmp_path):
    db_path = _matchup_db(tmp_path)
    before, players = _opponents(db_path), _players(db_path)

    status, body = _post(
        db_path, "/api/game/deck-name", {"game_id": "m5-b", "colors": "RW", "type": "Mice"}
    )

    assert status == 200
    assert body == {"game_id": "m5-b", "name": "Boros Mice", "source": "user"}
    after = _opponents(db_path)
    for game_id in ("o-m5-a", "o-m5-b", "o-m5-c"):
        assert after[game_id] == ("Boros Mice", "user", None)
    assert {key: value for key, value in after.items() if not key.startswith("o-m5")} == {
        key: value for key, value in before.items() if not key.startswith("o-m5")
    }
    assert _players(db_path) == players


def test_the_game_payload_names_the_source_and_says_whether_it_can_be_edited(tmp_path):
    db_path = _matchup_db(tmp_path)
    opponent = dashboard.game_detail(db_path, "a1")["opponent"]
    assert opponent["deck_label"] == "Mono-Red Aggro"
    assert opponent["deck_label_source"] == "list"
    assert opponent["deck_label_renamed_from"] is None
    assert opponent["deck_label_type"] == "Aggro"
    assert opponent["deck_name_editable"] is True
    for game_id in ("br", "dr"):  # Brawl, Limited
        assert dashboard.game_detail(db_path, game_id)["opponent"]["deck_name_editable"] is False

    _post(db_path, "/api/game/deck-name", {"game_id": "a1", "colors": "R", "type": "Burn"})
    opponent = dashboard.game_detail(db_path, "a1")["opponent"]
    assert (opponent["deck_label"], opponent["deck_label_source"]) == ("Mono-Red Burn", "user")
    assert opponent["deck_label_type"] == "Burn"

    _post(db_path, "/api/deck-renames", {"from": "Dimir Midrange", "colors": "UB", "type": "Ctrl"})
    opponent = dashboard.game_detail(db_path, "a2")["opponent"]
    assert (opponent["deck_label"], opponent["deck_label_source"]) == ("Dimir Ctrl", "renamed")
    assert opponent["deck_label_renamed_from"] == "Dimir Midrange"


@pytest.mark.parametrize(
    "body, status",
    [
        ({"game_id": "a1", "colors": "RX", "type": "Burn"}, 400),
        ({"game_id": "a1", "colors": "C", "type": "Burn"}, 400),
        ({"game_id": "a1", "colors": 5, "type": "Burn"}, 400),
        ({"game_id": "a1", "colors": "R", "type": ""}, 400),
        ({"game_id": "a1", "colors": "R", "type": "     "}, 400),
        ({"game_id": "a1", "colors": "R", "type": "x" * 31}, 400),
        ({"game_id": "a1", "colors": "R", "type": None}, 400),
        ({"game_id": "a1", "colors": "R", "type": "Bad\x00Type"}, 400),
        ({"colors": "R", "type": "Burn"}, 400),
        ({"game_id": "nope", "colors": "R", "type": "Burn"}, 404),
        ({"game_id": "br", "colors": "R", "type": "Burn"}, 400),  # Brawl
        ({"game_id": "dr", "colors": "R", "type": "Burn"}, 400),  # Limited
        ({"game_id": "br", "reset": True}, 400),
    ],
)
def test_a_change_is_validated(tmp_path, body, status):
    db_path = _matchup_db(tmp_path)
    before = _opponents(db_path)
    found, payload = _post(db_path, "/api/game/deck-name", body)
    assert found == status
    assert payload["error"]
    assert _opponents(db_path) == before


def test_awkward_type_text_is_trimmed_and_never_breaks_a_url(tmp_path):
    db_path = _matchup_db(tmp_path)
    awkward = '  R&D "Burn" #1  '
    status, body = _post(
        db_path, "/api/game/deck-name", {"game_id": "a3", "colors": "ur", "type": awkward}
    )
    assert status == 200
    assert body["name"] == 'Izzet R&D "Burn" #1'
    # 30 characters exactly is fine.
    assert (
        _post(db_path, "/api/game/deck-name", {"game_id": "a2", "colors": "", "type": "y" * 30})[1][
            "name"
        ]
        == "Colorless " + "y" * 30
    )

    status, detail = _get(db_path, "/api/matchup?opponent_deck=" + quote(body["name"], safe=""))
    assert status == 200
    assert detail["games"] == 1 and detail["source"] == "user"


def test_a_change_takes_an_existing_spelling(tmp_path):
    db_path = _matchup_db(tmp_path)
    status, body = _post(
        db_path, "/api/game/deck-name", {"game_id": "a3", "colors": "R", "type": "aggro"}
    )
    assert status == 200
    # "Mono-Red aggro" and "Mono-Red Aggro" are one name.
    assert body["name"] == "Mono-Red Aggro"


def test_wrong_origin_or_content_type_is_refused(tmp_path):
    db_path = _matchup_db(tmp_path)
    before = _opponents(db_path)
    body = {"game_id": "a1", "colors": "R", "type": "Burn"}
    for path in deck_name_edits.POST_PATHS:
        assert _post(db_path, path, body, Origin="https://evil.example")[0] == 403
        assert _post(db_path, path, body, **{"Content-Type": "text/plain"})[0] == 403
    assert _post(db_path, "/api/game/deck-name", body, Origin="http://127.0.0.1:8765")[0] == 200
    assert _opponents(db_path) != before


def test_reset_clears_the_name_and_names_the_match_again(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Traditional_Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _game(conn, "g2", "M1", "2026-11-20T12:20:00", AURAS)
    deck_names_games.name_match(conn, "M1", _deck_file())
    conn.commit()
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    assert _opponent_row(sqlite3.connect(db_path), "g1") == ("Mono-White Auras", "list", 2)

    monkeypatch.setattr(deck_names_file, "current", _deck_file)
    assert (
        _post(db_path, "/api/game/deck-name", {"game_id": "g2", "colors": "W", "type": "Lifegain"})[
            0
        ]
        == 200
    )
    with sqlite3.connect(db_path) as check:
        assert _opponent_row(check, "g1") == ("Mono-White Lifegain", "user", None)

    status, body = _post(db_path, "/api/game/deck-name", {"game_id": "g1", "reset": True})

    assert status == 200
    assert body == {"game_id": "g1", "name": "Mono-White Auras", "source": "list"}
    with sqlite3.connect(db_path) as check:
        assert _opponent_row(check, "g2") == ("Mono-White Auras", "list", 2)

    # Without a file the match is left untried, and the next pass names it.
    _post(db_path, "/api/game/deck-name", {"game_id": "g2", "colors": "W", "type": "Lifegain"})
    monkeypatch.setattr(deck_names_file, "current", lambda: None)
    status, body = _post(db_path, "/api/game/deck-name", {"game_id": "g2", "reset": True})
    assert (status, body["source"]) == (200, None)
    with sqlite3.connect(db_path) as check:
        assert _opponent_row(check, "g1") == (None, None, None)
        assert deck_names_games.fill_history(check, _deck_file()) == 1
        check.commit()
        assert _opponent_row(check, "g1") == ("Mono-White Auras", "list", 2)


def test_a_user_name_survives_every_pass(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Traditional_Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    deck_names_games.name_match(conn, "M1", _deck_file())
    conn.commit()
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    _post(db_path, "/api/game/deck-name", {"game_id": "g1", "colors": "W", "type": "Lifegain"})
    # A rule on its automatic name changes nothing shown for it.
    _post(db_path, "/api/deck-renames", {"from": "Mono-White Auras", "colors": "W", "type": "X"})
    mine = ("Mono-White Lifegain", "user", None)

    with sqlite3.connect(db_path) as conn:
        # Game end: a later game of the match finds the list name.
        _game(conn, "g2", "M1", "2026-11-20T12:20:00", AURAS)
        deck_names_games.name_game(conn, "g2", _deck_file())
        assert _opponent_row(conn, "g1") == mine
        assert _opponent_row(conn, "g2") == mine
        # The history pass, the re-match after a new file, the colour-word pass.
        assert deck_names_games.fill_history(conn, _deck_file()) == 0
        assert deck_names_games.rematch_current(conn, _deck_file()) == 0
        conn.execute("UPDATE participants SET deck_match = 'Lifegain' WHERE id = 'g2-o'")
        conn.commit()
        deck_names_colour_words.add_colour_words(conn, _deck_file())
        assert _opponent_row(conn, "g1") == mine
        assert _opponent_row(conn, "g2") == ("Lifegain", "user", None)
    detail = dashboard.game_detail(db_path, "g1")["opponent"]
    assert (detail["deck_label"], detail["deck_label_source"]) == mine[:2]


# --- Rename (a name, everywhere) ---------------------------------------------------------


def _rules(db_path):
    with sqlite3.connect(db_path) as conn:
        return sorted(conn.execute("SELECT from_name, to_name FROM deck_name_renames"))


def test_the_rename_lifecycle(tmp_path):
    db_path = _matchup_db(tmp_path)
    assert _get(db_path, "/api/deck-renames") == (
        200,
        {"renames": [], "used_types": [], "ready": True},
    )
    # How many games carry the name now (the dialog's count).
    assert _get(db_path, "/api/deck-renames?name=dimir%20midrange")[1]["games"] == 2

    status, body = _post(
        db_path, "/api/deck-renames", {"from": "Dimir Midrange", "colors": "UB", "type": "Ninjas"}
    )
    assert status == 200
    assert body["rename"] == {"from": "Dimir Midrange", "to": "Dimir Ninjas"}
    assert body["renames"] == [{"from": "Dimir Midrange", "to": "Dimir Ninjas", "games": 2}]
    assert body["used_types"] == ["Ninjas"]

    # B→C repoints A→B: A→C and B→C.
    status, body = _post(
        db_path, "/api/deck-renames", {"from": "Dimir Ninjas", "colors": "UB", "type": "Tempo"}
    )
    assert status == 200
    assert _rules(db_path) == [("Dimir Midrange", "Dimir Tempo"), ("Dimir Ninjas", "Dimir Tempo")]
    assert _get(db_path, "/api/deck-renames?name=Dimir%20Tempo")[1]["games"] == 2

    # A rule onto itself, in any case, is refused.
    for type_text in ("Midrange", "midrange"):
        status, body = _post(
            db_path,
            "/api/deck-renames",
            {"from": "Dimir Midrange", "colors": "UB", "type": type_text},
        )
        assert status == 400 and body["error"]
    # A name differing only in case is the same rule.
    _post(db_path, "/api/deck-renames", {"from": "dimir midrange", "colors": "UB", "type": "Flash"})
    assert _rules(db_path) == [("Dimir Midrange", "Dimir Flash"), ("Dimir Ninjas", "Dimir Tempo")]

    assert _post(db_path, "/api/deck-renames/remove", {"from": "DIMIR MIDRANGE"})[0] == 200
    assert _rules(db_path) == [("Dimir Ninjas", "Dimir Tempo")]
    assert _post(db_path, "/api/deck-renames/remove", {"from": "Dimir Midrange"})[0] == 404
    for body in ({}, {"from": "  "}, {"from": 3}):
        assert _post(db_path, "/api/deck-renames/remove", body)[0] == 400


def test_renaming_back_and_forth_leaves_one_rule(tmp_path):
    db_path = _matchup_db(tmp_path)
    _post(db_path, "/api/deck-renames", {"from": "Izzet Prowess", "colors": "UR", "type": "Spells"})
    # Izzet Spells → Izzet Prowess while Izzet Prowess → Izzet Spells exists.
    _post(db_path, "/api/deck-renames", {"from": "Izzet Spells", "colors": "UR", "type": "Prowess"})
    assert _rules(db_path) == [("Izzet Spells", "Izzet Prowess")]


def test_a_rename_onto_an_existing_name_merges_the_two(tmp_path):
    db_path = _matchup_db(tmp_path)
    status, body = _post(
        db_path, "/api/deck-renames", {"from": "Izzet Prowess", "colors": "R", "type": "aggro"}
    )
    assert status == 200
    assert body["rename"]["to"] == "Mono-Red Aggro"  # the existing spelling
    snapshot = dashboard.dashboard_snapshot(db_path)
    boros = [row for row in snapshot["matchups"] if row["deck_name"] == "Boros Mouse"]
    merged = next(row for row in boros if row["opponent_deck"] == "Mono-Red Aggro")
    assert (merged["games"], merged["wins"], merged["losses"]) == (5, 4, 1)
    assert "Izzet Prowess" not in {row["opponent_deck"] for row in snapshot["matchups"]}
    info = {entry["opponent_deck"]: entry for entry in snapshot["matchup_decks"]}
    # Four list games outweigh one renamed game.
    assert info["Mono-Red Aggro"]["source"] == "list"


def test_matchup_payloads_report_user_and_renamed_sources(tmp_path):
    db_path = _matchup_db(tmp_path)
    _post(db_path, "/api/game/deck-name", {"game_id": "a3", "colors": "UR", "type": "Mice"})
    _post(
        db_path, "/api/deck-renames", {"from": "Dimir Midrange", "colors": "WB", "type": "Lifegain"}
    )
    snapshot = dashboard.dashboard_snapshot(db_path)
    info = {entry["opponent_deck"]: entry for entry in snapshot["matchup_decks"]}
    assert info["Izzet Mice"]["source"] == "user"
    assert info["Orzhov Lifegain"]["source"] == "renamed"
    # A renamed name groups under its new name.
    assert info["Orzhov Lifegain"]["type"] == "Lifegain"
    assert info["Orzhov Lifegain"]["group"] == "Lifegain"
    assert "Dimir Midrange" not in info

    detail = dashboard.matchup_detail(db_path, ["Orzhov Lifegain", "Izzet Mice"])
    assert [{"name": entry["name"], "games": entry["games"]} for entry in detail["names"]] == [
        {"name": "Orzhov Lifegain", "games": 2},
        {"name": "Izzet Mice", "games": 1},
    ]
    assert detail["source"] == "renamed"
    # Each name carries what its Rename button needs.
    assert [(entry["source"], entry["type"]) for entry in detail["names"]] == [
        ("renamed", "Lifegain"),
        ("user", "Mice"),
    ]
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, "Dimir Midrange")


def test_payloads_are_identical_with_an_empty_table_and_without_one(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    first = _matchup_db(tmp_path / "a")
    second = _matchup_db(tmp_path / "b")
    _without_renames_table(second)

    def payloads(db_path):
        dashboard.clear_response_cache()
        return (
            dashboard.dashboard_snapshot(db_path),
            dashboard.matchup_detail(db_path, ["Mono-Red Aggro", "Dimir Midrange"]),
            [dashboard.game_detail(db_path, game_id) for game_id in ("a1", "a2", "br")],
        )

    assert payloads(first) == payloads(second)
    # And a rule made then removed leaves the payloads as they were.
    before = payloads(first)
    _post(first, "/api/deck-renames", {"from": "Mono-Red Aggro", "colors": "R", "type": "Burn"})
    assert payloads(first) != before
    _post(first, "/api/deck-renames/remove", {"from": "Mono-Red Aggro"})
    assert payloads(first) == before


def test_the_fingerprint_moves_with_each_rule(tmp_path):
    db_path = _matchup_db(tmp_path)
    seen = [dashboard._analytics_fingerprint(db_path)]
    _post(db_path, "/api/deck-renames", {"from": "Mono-Red Aggro", "colors": "R", "type": "Burn"})
    seen.append(dashboard._analytics_fingerprint(db_path))
    _post(db_path, "/api/deck-renames", {"from": "Mono-Red Aggro", "colors": "R", "type": "Sligh"})
    seen.append(dashboard._analytics_fingerprint(db_path))
    _post(db_path, "/api/deck-renames/remove", {"from": "Mono-Red Aggro"})
    seen.append(dashboard._analytics_fingerprint(db_path))
    assert len(set(seen[:3])) == 3
    assert seen[3] == seen[0]

    # A cached page is rebuilt after a rename.
    status, before = _get(db_path, "/api/matchup?opponent_deck=Mono-Red%20Aggro")
    _post(db_path, "/api/deck-renames", {"from": "Mono-Red Aggro", "colors": "R", "type": "Burn"})
    assert _get(db_path, "/api/matchup?opponent_deck=Mono-Red%20Aggro")[0] == 404
    assert (
        _get(db_path, "/api/matchup?opponent_deck=Mono-Red%20Burn")[1]["games"] == before["games"]
    )


# --- a database the tracker has not opened since the update ------------------------------


def test_an_older_database_renders_and_refuses_writes_with_409(tmp_path):
    db_path = _matchup_db(tmp_path)
    _without_columns(db_path)

    assert dashboard.dashboard_snapshot(db_path)["matchups"]
    opponent = dashboard.game_detail(db_path, "a1")["opponent"]
    assert opponent["deck_name_editable"] is False
    assert opponent["deck_label"] == "Red Burn"

    status, body = _post(
        db_path, "/api/game/deck-name", {"game_id": "a1", "colors": "R", "type": "Burn"}
    )
    assert status == 409 and "Open the tracker" in body["error"]
    assert _post(db_path, "/api/game/deck-name", {"game_id": "a1", "reset": True})[0] == 409
    assert (
        _post(db_path, "/api/deck-renames", {"from": "Red Burn", "colors": "R", "type": "Sligh"})[0]
        == 409
    )
    assert _post(db_path, "/api/deck-renames/remove", {"from": "Red Burn"})[0] == 409
    assert _get(db_path, "/api/deck-renames") == (
        200,
        {"renames": [], "used_types": [], "ready": False},
    )


def test_a_database_with_the_columns_but_no_rules_table(tmp_path):
    db_path = _matchup_db(tmp_path)
    _without_renames_table(db_path)
    assert (
        _post(db_path, "/api/deck-renames", {"from": "Red Burn", "colors": "R", "type": "Sligh"})[0]
        == 409
    )
    # Change needs only the columns.
    assert (
        _post(db_path, "/api/game/deck-name", {"game_id": "a1", "colors": "R", "type": "Burn"})[0]
        == 200
    )
    assert _get(db_path, "/api/deck-renames")[1] == {
        "renames": [],
        "used_types": ["Burn"],
        "ready": False,
    }


# --- backups -------------------------------------------------------------------------------


def test_backup_carries_the_rules_merge_keeps_the_local_rule_and_no_chains(tmp_path):
    (tmp_path / "desktop").mkdir()
    (tmp_path / "laptop").mkdir()
    desktop = _matchup_db(tmp_path / "desktop")
    for body in (
        {"from": "Dimir Midrange", "colors": "UB", "type": "Ninjas"},
        {"from": "Izzet Prowess", "colors": "UR", "type": "Spells"},
        {"from": "Red Burn", "colors": "R", "type": "Sligh"},
        {"from": "Boros Aggro", "colors": "RW", "type": "Heroic"},
    ):
        assert _post(desktop, "/api/deck-renames", body)[0] == 200
    settings = _settings(tmp_path / "settings.json")
    made = backup.export_backup(
        desktop,
        tmp_path / "cloud",
        settings_path=settings,
        machine="Desktop",
        overlay_path=tmp_path / "none",
        deckfinder_path=tmp_path / "none",
    )
    carried = [
        ("Boros Aggro", "Boros Heroic"),
        ("Dimir Midrange", "Dimir Ninjas"),
        ("Izzet Prowess", "Izzet Spells"),
        ("Red Burn", "Mono-Red Sligh"),
    ]
    (tmp_path / "restored").mkdir()
    restored = _matchup_db(tmp_path / "restored")
    backup.restore_backup(
        made["path"],
        restored,
        tracker_control=FakeTracker(running=False),
        settings_path=settings,
        overlay_path=tmp_path / "none",
        deckfinder_path=tmp_path / "none",
    )
    assert _rules(restored) == carried

    laptop = _matchup_db(tmp_path / "laptop")
    with sqlite3.connect(laptop) as conn:
        conn.execute("DELETE FROM games")  # its games are the desktop's ids
        conn.execute("DELETE FROM participants")
    for body in (
        {"from": "dimir midrange", "colors": "UB", "type": "Control"},  # same name: local wins
        {"from": "Izzet Spells", "colors": "UR", "type": "Tempo"},  # incoming Prowess→Spells
        {"from": "Mono-Red Sligh", "colors": "R", "type": "Burn"},  # incoming Red Burn→Sligh
        {"from": "Boros Heroic", "colors": "RW", "type": "Aggro"},  # incoming loops back
    ):
        assert _post(laptop, "/api/deck-renames", body)[0] == 200
    backup.merge_backup(
        made["path"],
        laptop,
        tracker_control=FakeTracker(running=False),
        settings_path=settings,
        overlay_path=tmp_path / "none",
        deckfinder_path=tmp_path / "none",
    )
    assert _rules(laptop) == [
        ("Boros Heroic", "Boros Aggro"),
        ("Izzet Prowess", "Izzet Tempo"),
        ("Izzet Spells", "Izzet Tempo"),
        ("Mono-Red Sligh", "Mono-Red Burn"),
        ("Red Burn", "Mono-Red Burn"),
        ("dimir midrange", "Dimir Control"),
    ]
    rules = deck_names_games.renames(sqlite3.connect(laptop))
    assert not set(rules) & {deck_names_games.fold(target) for target in rules.values()}


# --- names in other places -------------------------------------------------------------


def test_the_replay_header_follows_a_rule(tmp_path):
    from mtga_tracker.replay_builder import load_replay_rows
    from mtga_tracker.replay_stream import stream_header

    db_path = _matchup_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        rows = load_replay_rows(conn, "a2")
        assert "deck_name_renames" not in rows
        assert stream_header(rows, "recorded")["seats"]["2"]["deck_name"] == "Dimir Midrange"
    _post(
        db_path, "/api/deck-renames", {"from": "Dimir Midrange", "colors": "UB", "type": "Ninjas"}
    )
    with sqlite3.connect(db_path) as conn:
        rows = load_replay_rows(conn, "a2")
    assert stream_header(rows, "recorded")["seats"]["2"]["deck_name"] == "Dimir Ninjas"


def test_compose_and_clean_agree_with_the_backend_colour_words():
    assert deck_name_edits.clean_colors("gw") == "WG"
    assert deck_name_edits.clean_colors(["U", "r"]) == "UR"
    assert deck_name_edits.clean_type("  Big   Red  ") == "Big Red"
    assert deck_names.compose_name("WUBRG", "Legends") == "5c Legends"


def test_the_game_payload_names_the_matchup_page_that_counts_it(tmp_path):
    """``matchup_name`` is the name ``matchup_detail`` finds the game under:
    a constructed game with a shown name. Brawl, limited and a colour label
    have none, and every named one opens the matchup with that game in it."""
    db_path = _matchup_db(tmp_path)

    def matchup_name(game_id):
        return dashboard.game_detail(db_path, game_id)["opponent"]["matchup_name"]

    assert matchup_name("a1") == "Mono-Red Aggro"  # a list name
    assert matchup_name("a2") == "Dimir Midrange"  # Deck AI's name
    assert matchup_name("a3") == "Izzet Prowess"  # a role name
    assert matchup_name("a4") is None  # only a colour label
    for game_id in ("br", "dr"):  # Brawl, limited: the matchup page leaves them out
        assert matchup_name(game_id) is None
    for game_id in ("a1", "a2", "a3", "m5-a", "i1"):
        name = matchup_name(game_id)
        detail = dashboard.matchup_detail(db_path, name)
        assert game_id in {row["game_id"] for row in detail["recent"]}

    # A rename moves it with the matchup; a name the player sets is the name.
    _post(db_path, "/api/deck-renames", {"from": "Mono-Red Aggro", "colors": "R", "type": "Burn"})
    assert matchup_name("a1") == "Mono-Red Burn"
    _post(db_path, "/api/game/deck-name", {"game_id": "a3", "colors": "UR", "type": "Mice"})
    assert matchup_name("a3") == "Izzet Mice"
    assert "a3" in {
        row["game_id"] for row in dashboard.matchup_detail(db_path, "Izzet Mice")["recent"]
    }


def test_the_game_payload_names_the_matchup_without_the_deck_name_columns(tmp_path):
    db_path = _matchup_db(tmp_path)
    _without_columns(db_path)
    # Deck AI's name is the shown name there, and the matchup page finds it.
    opponent = dashboard.game_detail(db_path, "a1")["opponent"]
    assert opponent["matchup_name"] == "Red Burn"
    assert "a1" in {
        row["game_id"] for row in dashboard.matchup_detail(db_path, "Red Burn")["recent"]
    }
