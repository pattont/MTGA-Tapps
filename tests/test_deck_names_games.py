"""Opponent deck names stored per game (deck_names_games, migration 40): the
evidence gathered from the database, the name written to every game of a
match, and the game-end call that must never cost the game."""

import sqlite3
import time
from datetime import datetime

import pytest

from mtga_tracker import backup, deck_names, deck_names_file, deck_names_games
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.deck_names import CardInfo
from tests.deck_names_fixtures import SAMPLE_FILE
from tests.test_backup import FakeTracker, _db, _settings
from tests.test_tracker_combat_winner import make_tracker

COLUMNS = ("deck_match", "deck_match_source", "deck_match_period")

#: name, primary type, colour identity, mana value
CARDS = [
    ("Ethereal Armor", "Enchantment", "W", 1.0),
    ("Audacity", "Instant", "W", 1.0),
    ("Sheltered by Ghosts", "Enchantment", "W", 2.0),
    ("Kayla's Reconstruction", "Sorcery", "W", 3.0),
    ("Shared Card", "Artifact", "", 2.0),
    ("Opt", "Instant", "U", 1.0),
    ("Fire // Ice", "Instant", "UR", 2.0),
    ("Island", "Land", "U", 0.0),
    ("Sacred Foundry", "Land", "RW", 0.0),
    ("Heartfire Hero", "Creature", "R", 1.0),
    ("Emberheart Challenger", "Creature", "R", 2.0),
    ("Manifold Mouse", "Creature", "R", 2.0),
    ("Zada, Hedron Grinder", "Creature", "WR", 4.0),
]


def _deck_file():
    return deck_names.parse_file(SAMPLE_FILE)


def _store(tmp_path, name="analytics.sqlite3"):
    store = AnalyticsStore(tmp_path / name)
    conn = store.connect()
    conn.execute(
        "INSERT INTO tracker_sessions (id, started_at) VALUES ('S', '2026-11-20T09:00:00')"
    )
    conn.executemany(
        "INSERT INTO cards (name, primary_type, color_identity, mana_value, first_seen_at) "
        "VALUES (?, ?, ?, ?, '2026-11-01T00:00:00')",
        CARDS,
    )
    conn.commit()
    return store, conn


def _match(conn, match_id, raw_format):
    conn.execute(
        "INSERT INTO matches (id, session_id, format) VALUES (?, 'S', ?)", (match_id, raw_format)
    )


def _game(conn, game_id, match_id, started_at, seen=(), commanders=()):
    conn.execute(
        "INSERT INTO games (id, session_id, match_id, started_at) VALUES (?, 'S', ?, ?)",
        (game_id, match_id, started_at),
    )
    conn.executemany(
        "INSERT INTO participants (id, game_id, seat_id, role) VALUES (?, ?, ?, ?)",
        [(f"{game_id}-p", game_id, 1, "player"), (f"{game_id}-o", game_id, 2, "opponent")],
    )
    _seen(conn, game_id, seen)
    conn.executemany(
        "INSERT INTO participant_commanders (participant_id, card_name) VALUES (?, ?)",
        [(f"{game_id}-o", name) for name in commanders],
    )


def _seen(conn, game_id, names, type_category=None):
    conn.executemany(
        "INSERT INTO game_card_summary "
        "(game_id, participant_id, display_name, type_category, played_count) "
        "VALUES (?, ?, ?, ?, 1)",
        [(game_id, f"{game_id}-o", name, type_category) for name in names],
    )


def _opponent_row(conn, game_id):
    return conn.execute(
        f"SELECT {', '.join(COLUMNS)} FROM participants WHERE id = ?", (f"{game_id}-o",)
    ).fetchone()


def _participant_columns(conn):
    return {row[1] for row in conn.execute("PRAGMA table_info(participants)")}


def test_migration_40_adds_the_columns_and_runs_twice_safely(tmp_path):
    store, conn = _store(tmp_path)
    # A new database has them from the schema baseline.
    assert set(COLUMNS) <= _participant_columns(conn)
    assert deck_names_games.columns_ready(conn)
    store.close()

    conn = sqlite3.connect(tmp_path / "old.sqlite3")
    AnalyticsStore.ensure_schema(conn)
    for column in COLUMNS:
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.execute("DELETE FROM schema_migrations WHERE version = 40")
    conn.commit()
    assert not deck_names_games.columns_ready(conn)

    AnalyticsStore.apply_pending_migrations(conn)

    assert set(COLUMNS) <= _participant_columns(conn)
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 40").fetchone()
    types = {row[1]: row[2] for row in conn.execute("PRAGMA table_info(participants)")}
    assert (types["deck_match"], types["deck_match_source"], types["deck_match_period"]) == (
        "TEXT",
        "TEXT",
        "INTEGER",
    )
    # A second run (a database that recorded 40 under another build) is harmless.
    AnalyticsStore._migrate_v40_deck_match(conn)
    assert deck_names_games.columns_ready(conn)
    conn.close()


def test_evidence_drops_lands_unknown_cards_and_type_suffixes(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(
        conn,
        "g1",
        "M1",
        "2026-11-20T12:00:00",
        ["Opt (Instant)", "Island", "Card #77", "Fire // Ice", "Sacred Foundry (Land)"],
    )
    # A land known only from the summary's type, and one known only from cards.
    _seen(conn, "g1", ["Unknown Dual"], type_category="Land")
    conn.execute("UPDATE game_card_summary SET type_category = NULL WHERE display_name = 'Island'")

    names, colours, info = deck_names_games.evidence(conn, ["g1-o"])

    assert names == {"opt", "fire"}
    assert colours == "UR"  # Opt U, Fire // Ice UR; the lands add nothing
    assert info == {"opt": CardInfo("Instant", 1.0), "fire": CardInfo("Instant", 2.0)}
    store.close()


def test_evidence_finds_cards_by_normalized_name(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    # "Fire" alone (one face) and a name in another case still find their card;
    # a card the cards table does not hold adds no colour and has no CardInfo.
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", ["Fire", "AUDACITY", "Mystery Spell"])

    names, colours, info = deck_names_games.evidence(conn, ["g1-o"])

    assert names == {"fire", "audacity", "mystery spell"}
    assert colours == "WUR"
    assert set(info) == {"fire", "audacity"}
    assert deck_names_games.evidence(conn, []) == (set(), "", {})
    store.close()


def test_name_game_writes_the_opponent_row(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(
        conn,
        "g1",
        "M1",
        "2026-11-20T12:00:00",
        ["Ethereal Armor", "Audacity", "Sheltered by Ghosts", "Island"],
    )
    conn.commit()

    result = deck_names_games.name_game(conn, "g1", _deck_file())
    conn.commit()

    assert result == deck_names.Match("Mono-White Auras", "list", 2)
    row = _opponent_row(conn, "g1")
    assert row == ("Mono-White Auras", "list", 2)
    # The player's own row is never touched.
    assert conn.execute(
        "SELECT deck_match, deck_match_source FROM participants WHERE id = 'g1-p'"
    ).fetchone() == (None, None)
    store.close()


def test_nothing_found_is_recorded_as_none(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", ["Opt", "Audacity"])

    assert deck_names_games.name_game(conn, "g1", _deck_file()) is None

    assert _opponent_row(conn, "g1") == (None, "none", None)
    store.close()


def test_bo3_shares_one_name_across_its_games(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Traditional_Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", ["Ethereal Armor", "Audacity", "Island"])
    # Game 1 shows 2 cards: too few alone, so tried and nothing found.
    assert deck_names_games.name_game(conn, "g1", _deck_file()) is None
    assert _opponent_row(conn, "g1") == (None, "none", None)

    # Game 2 shows 3 more (and one game 1 showed, counted once).
    _game(
        conn,
        "g2",
        "M1",
        "2026-11-20T12:20:00",
        ["Sheltered by Ghosts", "Kayla's Reconstruction", "Shared Card", "Audacity"],
    )
    deck_names_games.name_game(conn, "g2", _deck_file())

    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g2") == ("Mono-White Auras", "list", 2)
    store.close()


def test_the_match_period_comes_from_its_first_game(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Traditional_Ladder")
    # The first game ("g9") started in period 1, the second ("g1") in period 2:
    # the order is by start time, not by id.
    _game(conn, "g1", "M1", "2026-11-10T16:30:00+00:00", ["Audacity", "Sheltered by Ghosts"])
    _game(conn, "g9", "M1", "2026-11-10T15:30:00+00:00", ["Ethereal Armor"])

    deck_names_games.name_game(conn, "g1", _deck_file())

    assert _opponent_row(conn, "g9") == ("Mono-White Auras", "list", 1)
    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 1)
    store.close()


@pytest.fixture
def local_zone(monkeypatch):
    """Pin the process time zone; restored (and re-read) afterwards."""
    if not hasattr(time, "tzset"):
        pytest.skip("time.tzset is not available on this platform")

    def pin(zone):
        monkeypatch.setenv("TZ", zone)
        time.tzset()

    yield pin
    monkeypatch.undo()
    time.tzset()


def test_game_start_reads_a_stored_time_without_a_zone_as_local(local_zone):
    fmt = _deck_file().formats["standard"]
    # Period 2 starts 2026-11-10 16:00 UTC: 11:00 in New York, 01:00 the next
    # day in Tokyo.
    local_zone("America/New_York")
    start = deck_names_games.game_start("2026-11-10T12:00:00")
    assert start == "2026-11-10T12:00:00-05:00"
    assert deck_names.period_for(fmt, start).id == 2
    # Read as UTC it would have fallen in period 1.
    assert deck_names.period_for(fmt, "2026-11-10T12:00:00").id == 1

    local_zone("Asia/Tokyo")
    start = deck_names_games.game_start("2026-11-11T00:30:00")
    assert start == "2026-11-11T00:30:00+09:00"
    assert deck_names.period_for(fmt, start).id == 1
    assert deck_names.period_for(fmt, "2026-11-11T00:30:00").id == 2


def test_game_start_keeps_a_zone_and_refuses_garbage(local_zone):
    local_zone("Asia/Tokyo")
    assert deck_names_games.game_start("2026-11-10T15:30:00+00:00") == "2026-11-10T15:30:00+00:00"
    assert deck_names_games.game_start("2026-11-10T15:30:00Z") == "2026-11-10T15:30:00+00:00"
    assert deck_names_games.game_start(" 2026-11-10T15:30:00.123456-05:00 ") == (
        "2026-11-10T15:30:00.123456-05:00"
    )
    for value in (None, "", "   ", "not a time", "2026-13-45T99:00:00", 12345):
        assert deck_names_games.game_start(value) is None


def test_a_game_stored_as_local_time_gets_its_own_periods_name(tmp_path, local_zone):
    local_zone("America/New_York")
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    # 11:30 in New York is 16:30 UTC: just after period 2 started.
    _game(
        conn,
        "g1",
        "M1",
        "2026-11-10T11:30:00",
        ["Ethereal Armor", "Audacity", "Sheltered by Ghosts"],
    )

    assert deck_names_games.name_match(conn, "M1", _deck_file()) == deck_names.Match(
        "Mono-White Auras", "list", 2
    )
    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    store.close()


def test_brawl_takes_colours_from_the_commander(tmp_path):
    store, conn = _store(tmp_path)
    seen = ["Heartfire Hero", "Emberheart Challenger", "Manifold Mouse"]
    _match(conn, "M1", "Play_Brawl_Historic")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", seen, commanders=["Zada, Hedron Grinder"])
    # Without a recorded commander, the colours of the cards seen.
    _match(conn, "M2", "Brawl_Ladder")
    _game(conn, "g2", "M2", "2026-11-20T13:00:00", seen)

    assert deck_names_games.name_game(conn, "g1", _deck_file()) == deck_names.Match(
        "Boros Aggro", "role", None
    )
    deck_names_games.name_game(conn, "g2", _deck_file())

    assert _opponent_row(conn, "g1") == ("Boros Aggro", "role", None)
    assert _opponent_row(conn, "g2") == ("Mono-Red Aggro", "role", None)
    store.close()


def test_limited_and_unknown_formats_are_left_untried(tmp_path):
    store, conn = _store(tmp_path)
    seen = ["Ethereal Armor", "Audacity", "Sheltered by Ghosts"]
    for match_id, raw_format in (
        ("M1", "PremierDraft_FDN_20261101"),
        ("M2", "Some_New_Queue"),
        ("M3", None),
    ):
        _match(conn, match_id, raw_format)
        _game(conn, f"g-{match_id}", match_id, "2026-11-20T12:00:00", seen)

        assert deck_names_games.name_game(conn, f"g-{match_id}", _deck_file()) is None
        assert _opponent_row(conn, f"g-{match_id}") == (None, None, None)
    # A game the database does not hold.
    assert deck_names_games.name_game(conn, "no-such-game", _deck_file()) is None
    store.close()


def test_missing_columns_or_file_do_nothing(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    seen = ["Ethereal Armor", "Audacity", "Sheltered by Ghosts"]
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", seen)

    assert deck_names_games.name_game(conn, "g1", None) is None
    assert deck_names_games.name_match(conn, "M1", None) is None
    assert _opponent_row(conn, "g1") == (None, None, None)
    conn.commit()
    store.close()

    # A database an older build made, opened before the tracker migrated it.
    conn = sqlite3.connect(tmp_path / "analytics.sqlite3")
    for column in COLUMNS:
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.commit()
    assert not deck_names_games.columns_ready(conn)
    assert deck_names_games.name_game(conn, "g1", _deck_file()) is None
    assert deck_names_games.name_match(conn, "M1", _deck_file()) is None
    conn.close()


def _ready_tracker(tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 11, 20, 12, 0, 0)
    tracker.game_state.game_end_time = datetime(2026, 11, 20, 12, 3, 0)
    tracker.game_state.turns_taken_by_seat[1].add(1)
    return tracker


def test_game_end_names_the_game_with_the_file_in_use(tmp_path, monkeypatch):
    deck_file = _deck_file()
    calls = []

    def record(conn, game_id, file):
        saved = conn.execute("SELECT COUNT(*) FROM games WHERE id = ?", (game_id,)).fetchone()
        calls.append((game_id, file, saved[0]))

    monkeypatch.setattr(deck_names_file, "current", lambda: deck_file)
    monkeypatch.setattr(deck_names_games, "name_game", record)
    tracker = _ready_tracker(tmp_path)

    assert tracker._persist_game_analytics("win", "Opponent conceded") is True

    with sqlite3.connect(tracker._console_db_path) as conn:
        game_id = conn.execute("SELECT id FROM games").fetchone()[0]
    assert calls == [(game_id, deck_file, 1)]


def test_game_end_failure_never_costs_the_game(tmp_path, monkeypatch, capsys):
    def broken(_conn, _game_id, _file):
        raise KeyError("a bug in the deck naming")

    monkeypatch.setattr(deck_names_games, "name_game", broken)
    tracker = _ready_tracker(tmp_path)

    assert tracker._persist_game_analytics("loss", "Life reached 0") is True

    with sqlite3.connect(tracker._console_db_path) as conn:
        assert conn.execute("SELECT outcome FROM games").fetchone() == ("loss",)
    assert "could not save deck name" in capsys.readouterr().out


def test_backup_merge_and_restore_carry_the_columns(tmp_path):
    def with_names(path, game_ids):
        _db(path, game_ids)
        conn = sqlite3.connect(path)
        with conn:
            conn.executemany(
                "INSERT INTO participants (id, game_id, role, deck_match, deck_match_source, "
                "deck_match_period) VALUES (?, ?, 'opponent', ?, 'list', 2)",
                [(f"{game_id}-o", game_id, f"Deck {game_id}") for game_id in game_ids],
            )
        conn.close()
        return path

    def names(path):
        conn = sqlite3.connect(path)
        try:
            return sorted(
                conn.execute(
                    f"SELECT id, {', '.join(COLUMNS)} FROM participants WHERE role = 'opponent'"
                )
            )
        finally:
            conn.close()

    desktop = with_names(tmp_path / "desktop.sqlite3", ["d1", "d2"])
    settings = _settings(tmp_path / "settings.json")
    made = backup.export_backup(
        desktop,
        tmp_path / "cloud",
        settings_path=settings,
        machine="Desktop",
        overlay_path=tmp_path / "none",
        deckfinder_path=tmp_path / "none",
    )
    expected = [
        ("d1-o", "Deck d1", "list", 2),
        ("d2-o", "Deck d2", "list", 2),
    ]

    laptop = with_names(tmp_path / "laptop.sqlite3", ["l1"])
    backup.merge_backup(
        made["path"],
        laptop,
        tracker_control=FakeTracker(running=False),
        settings_path=settings,
        overlay_path=tmp_path / "none",
        deckfinder_path=tmp_path / "none",
    )
    assert names(laptop) == expected + [("l1-o", "Deck l1", "list", 2)]

    restored = _db(tmp_path / "restored" / "tracker.sqlite3", ["d1"])
    backup.restore_backup(
        made["path"],
        restored,
        tracker_control=FakeTracker(running=False),
        settings_path=settings,
        overlay_path=tmp_path / "none",
        deckfinder_path=tmp_path / "none",
    )
    assert names(restored) == expected
