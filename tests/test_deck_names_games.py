"""Opponent deck names stored per game (deck_names_games, migration 40): the
evidence gathered from the database, the name written to every game of a
match, and the game-end call that must never cost the game."""

import sqlite3
import threading
import time
from datetime import datetime

import pytest

from mtga_tracker import (
    backup,
    deck_names,
    deck_names_colour_words,
    deck_names_file,
    deck_names_games,
)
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


# --- a name is never replaced by a weaker one --------------------------------

AURAS = ["Ethereal Armor", "Audacity", "Sheltered by Ghosts"]


def _set_row(conn, game_id, name, source, period=None):
    conn.execute(
        "UPDATE participants SET deck_match = ?, deck_match_source = ?, deck_match_period = ? "
        "WHERE id = ?",
        (name, source, period, f"{game_id}-o"),
    )


def test_a_later_game_that_finds_nothing_keeps_the_list_name(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Traditional_Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS + ["Island"])
    assert deck_names_games.name_game(conn, "g1", _deck_file()) == deck_names.Match(
        "Mono-White Auras", "list", 2
    )

    # Game 2 shows a blue card: no list holds both colours, and four cards are
    # too few for the makeup step, so the matcher alone finds nothing.
    _game(conn, "g2", "M1", "2026-11-20T12:20:00", ["Opt"])
    result = deck_names_games.name_game(conn, "g2", _deck_file())

    assert result == deck_names.Match("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g2") == ("Mono-White Auras", "list", 2)
    store.close()


def test_a_role_name_is_upgraded_by_a_later_list_name(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    # Named by an older file that had no lists.
    _set_row(conn, "g1", "Mono-White Aggro", "role")

    assert deck_names_games.name_match(conn, "M1", _deck_file()) == deck_names.Match(
        "Mono-White Auras", "list", 2
    )
    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    store.close()


def test_an_equal_rank_replaces_the_stored_name(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g1", "Old List Name", "list", 1)

    deck_names_games.name_match(conn, "M1", _deck_file())

    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    store.close()


# --- the history pass ---------------------------------------------------------


def _recording_name_match(monkeypatch):
    calls = []
    real = deck_names_games.name_match

    def record(conn, match_id, deck_file):
        calls.append(match_id)
        return real(conn, match_id, deck_file)

    monkeypatch.setattr(deck_names_games, "name_match", record)
    return calls


def test_fill_history_names_untried_matches_newest_first_and_stops_when_done(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    for match_id, started_at in (
        ("M-old", "2026-11-18T12:00:00"),
        ("M-new", "2026-11-20T12:00:00"),
        ("M-mid", "2026-11-19T12:00:00"),
    ):
        _match(conn, match_id, "Ladder")
        _game(conn, f"g-{match_id}", match_id, started_at, AURAS)
    # Brawl (a pool the file has), and a pool the file has no data for.
    _match(conn, "M-brawl", "Play_Brawl_Historic")
    _game(
        conn,
        "g-brawl",
        "M-brawl",
        "2026-11-17T12:00:00",
        ["Heartfire Hero", "Emberheart Challenger", "Manifold Mouse"],
    )
    _match(conn, "M-historic", "Historic_Ladder")
    _game(conn, "g-historic", "M-historic", "2026-11-21T12:00:00", AURAS)
    conn.commit()
    calls = _recording_name_match(monkeypatch)

    assert deck_names_games.pending(conn, 10) == [
        "M-historic",
        "M-new",
        "M-mid",
        "M-old",
        "M-brawl",
    ]
    assert deck_names_games.fill_history(conn, _deck_file(), batch=2) == 4

    assert calls == ["M-new", "M-mid", "M-old", "M-brawl"]
    for game_id in ("g-M-old", "g-M-mid", "g-M-new"):
        assert _opponent_row(conn, game_id) == ("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g-brawl") == ("Mono-Red Aggro", "role", None)
    # The file names no Historic deck: left untried for a file that does.
    assert _opponent_row(conn, "g-historic") == (None, None, None)

    # Done: a second run finds nothing to do.
    assert deck_names_games.fill_history(conn, _deck_file()) == 0
    assert len(calls) == 4
    store.close()


def test_fill_history_leaves_tried_rows_alone(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g1", None, "none")
    _match(conn, "M2", "Ladder")
    _game(conn, "g2", "M2", "2026-11-20T13:00:00", AURAS)
    _set_row(conn, "g2", "Energy", "rule")
    conn.commit()
    calls = _recording_name_match(monkeypatch)

    assert deck_names_games.pending(conn, 10) == []
    assert deck_names_games.fill_history(conn, _deck_file()) == 0

    assert calls == []
    assert _opponent_row(conn, "g1") == (None, "none", None)
    assert _opponent_row(conn, "g2") == ("Energy", "rule", None)
    store.close()


def test_fill_history_skips_matches_it_can_never_name(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    for match_id, raw_format in (
        ("M1", "PremierDraft_FDN_20261101"),
        ("M2", "Some_New_Queue"),
        ("M3", None),
    ):
        _match(conn, match_id, raw_format)
        _game(conn, f"g-{match_id}", match_id, "2026-11-20T12:00:00", AURAS)
    conn.commit()
    calls = _recording_name_match(monkeypatch)

    # Every launch: nothing pending, no match read.
    for _ in range(2):
        assert deck_names_games.pending(conn, 10) == []
        assert deck_names_games.fill_history(conn, _deck_file()) == 0
    assert calls == []
    for match_id in ("M1", "M2", "M3"):
        assert _opponent_row(conn, f"g-{match_id}") == (None, None, None)
    store.close()


def test_fill_history_stops_on_the_event(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    for index in range(3):
        _match(conn, f"M{index}", "Ladder")
        _game(conn, f"g{index}", f"M{index}", f"2026-11-2{index}T12:00:00", AURAS)
    conn.commit()
    stop = threading.Event()
    real = deck_names_games.name_match

    def name_then_stop(conn, match_id, deck_file):
        stop.set()
        return real(conn, match_id, deck_file)

    monkeypatch.setattr(deck_names_games, "name_match", name_then_stop)

    # The batch under way finishes and is committed; no further batch starts.
    assert deck_names_games.fill_history(conn, _deck_file(), stop, batch=1) == 1
    assert _opponent_row(conn, "g2") == ("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g1") == (None, None, None)
    assert deck_names_games.pending(conn, 10) == ["M1", "M0"]
    # Asked to stop before it starts, it does nothing.
    assert deck_names_games.fill_history(conn, _deck_file(), stop) == 0
    assert deck_names_games.pending(conn, 10) == ["M1", "M0"]
    store.close()


def test_fill_history_without_a_file_or_columns_does_nothing(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    conn.commit()
    assert deck_names_games.fill_history(conn, None) == 0
    assert _opponent_row(conn, "g1") == (None, None, None)
    store.close()

    conn = sqlite3.connect(tmp_path / "analytics.sqlite3")
    for column in COLUMNS:
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.commit()
    assert deck_names_games.pending(conn, 10) == []
    assert deck_names_games.fill_history(conn, _deck_file()) == 0
    conn.close()


# --- the re-match on a new file ----------------------------------------------


def test_rematch_upgrades_a_role_name_to_a_list_name_inside_the_open_period(tmp_path):
    store, conn = _store(tmp_path)
    # Period 2 (open) started 2026-11-10 16:00 UTC.
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g1", "Mono-White Aggro", "role")
    # Tried before with nothing found.
    _match(conn, "M2", "Traditional_Ladder")
    _game(conn, "g2", "M2", "2026-11-21T12:00:00", AURAS)
    _set_row(conn, "g2", None, "none")
    conn.commit()

    assert deck_names_games.rematch_current(conn, _deck_file()) == 2

    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g2") == ("Mono-White Auras", "list", 2)
    store.close()


def test_rematch_leaves_older_periods_and_list_names_alone(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    # Period 1: before the open period started.
    _match(conn, "M-old", "Ladder")
    _game(conn, "g-old", "M-old", "2026-11-01T12:00:00+00:00", AURAS)
    _set_row(conn, "g-old", "Mono-White Aggro", "role")
    # A Bo3 whose first game is in period 1 and second in period 2.
    _match(conn, "M-across", "Traditional_Ladder")
    _game(conn, "g-across1", "M-across", "2026-11-10T15:30:00+00:00", AURAS)
    _game(conn, "g-across2", "M-across", "2026-11-10T16:30:00+00:00", [])
    _set_row(conn, "g-across1", "Mono-White Aggro", "role")
    _set_row(conn, "g-across2", "Mono-White Aggro", "role")
    # Named from a list: never revisited, whatever the new file says.
    _match(conn, "M-list", "Ladder")
    _game(conn, "g-list", "M-list", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g-list", "Some Older List", "list", 2)
    # Limited has no pool.
    _match(conn, "M-draft", "PremierDraft_FDN_20261101")
    _game(conn, "g-draft", "M-draft", "2026-11-20T12:00:00", AURAS)
    conn.commit()
    calls = _recording_name_match(monkeypatch)

    assert deck_names_games.rematch_current(conn, _deck_file()) == 0

    assert calls == []
    assert _opponent_row(conn, "g-old") == ("Mono-White Aggro", "role", None)
    assert _opponent_row(conn, "g-across1") == ("Mono-White Aggro", "role", None)
    assert _opponent_row(conn, "g-list") == ("Some Older List", "list", 2)
    assert _opponent_row(conn, "g-draft") == (None, None, None)
    store.close()


def test_rematch_compares_a_local_start_with_the_period_start(tmp_path, local_zone):
    local_zone("America/New_York")
    store, conn = _store(tmp_path)
    # 10:30 in New York is 15:30 UTC, before period 2 (16:00 UTC); 11:30 is after.
    _match(conn, "M-before", "Ladder")
    _game(conn, "g-before", "M-before", "2026-11-10T10:30:00", AURAS)
    _set_row(conn, "g-before", "Mono-White Aggro", "role")
    _match(conn, "M-after", "Ladder")
    _game(conn, "g-after", "M-after", "2026-11-10T11:30:00", AURAS)
    _set_row(conn, "g-after", "Mono-White Aggro", "role")
    conn.commit()

    assert deck_names_games.rematch_current(conn, _deck_file()) == 1

    assert _opponent_row(conn, "g-before") == ("Mono-White Aggro", "role", None)
    assert _opponent_row(conn, "g-after") == ("Mono-White Auras", "list", 2)
    store.close()


def test_rematch_never_downgrades(tmp_path):
    store, conn = _store(tmp_path)
    # The new file finds nothing for these cards; the stored rule name stays.
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", ["Opt", "Audacity"])
    _set_row(conn, "g1", "Energy", "rule")
    conn.commit()

    assert deck_names_games.rematch_current(conn, _deck_file()) == 1

    assert _opponent_row(conn, "g1") == ("Energy", "rule", None)
    store.close()


# --- the background threads ---------------------------------------------------


@pytest.fixture
def deck_threads(monkeypatch):
    """The file in use is the sample; threads started are stopped afterwards."""
    deck_file = _deck_file()
    monkeypatch.setattr(deck_names_file, "current", lambda: deck_file)
    deck_names_games._reset_for_tests()
    yield deck_file
    deck_names_games._reset_for_tests()


def _blocking(monkeypatch, name):
    started, release, calls = threading.Event(), threading.Event(), []

    def work(conn, deck_file, *args, **kwargs):
        calls.append((conn.execute("SELECT 1").fetchone()[0], deck_file))
        started.set()
        release.wait(5)
        return 0

    monkeypatch.setattr(deck_names_games, name, work)
    return started, release, calls


def test_start_history_is_single_flight(tmp_path, monkeypatch, deck_threads):
    store, conn = _store(tmp_path)
    store.close()
    started, release, calls = _blocking(monkeypatch, "fill_history")
    db_path = tmp_path / "analytics.sqlite3"

    assert deck_names_games.start_history(db_path) is True
    assert started.wait(5)
    assert deck_names_games.start_history(db_path) is False
    # The other kind is not blocked by this one.
    rematch_started, rematch_release, _ = _blocking(monkeypatch, "rematch_current")
    assert deck_names_games.start_rematch(db_path) is True
    assert rematch_started.wait(5)
    assert deck_names_games.start_rematch(db_path) is False

    release.set()
    rematch_release.set()
    deck_names_games.stop_work()
    assert calls == [(1, deck_threads)]
    # Finished: a new call starts a new pass.
    started.clear()
    assert deck_names_games.start_history(db_path) is True
    assert started.wait(5)


def test_start_history_needs_a_file_and_the_columns(tmp_path, monkeypatch, deck_threads):
    store, conn = _store(tmp_path)
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    _blocking(monkeypatch, "fill_history")
    _blocking(monkeypatch, "rematch_current")

    monkeypatch.setattr(deck_names_file, "current", lambda: None)
    assert deck_names_games.start_history(db_path) is False
    assert deck_names_games.start_rematch(db_path) is False

    monkeypatch.setattr(deck_names_file, "current", lambda: deck_threads)
    conn = sqlite3.connect(db_path)
    for column in COLUMNS:
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.commit()
    conn.close()
    assert deck_names_games.start_history(db_path) is False
    assert deck_names_games.start_rematch(db_path) is False
    assert deck_names_games.start_history(None) is False


def test_start_history_names_the_history_on_its_thread(tmp_path, deck_threads):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    conn.commit()
    store.close()
    db_path = tmp_path / "analytics.sqlite3"

    assert deck_names_games.start_history(db_path) is True

    deadline = time.monotonic() + 5
    with sqlite3.connect(db_path) as conn:
        while _opponent_row(conn, "g1")[1] is None and time.monotonic() < deadline:
            time.sleep(0.01)
        assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)


def test_tracker_launch_starts_the_history_pass_and_the_rematch(tmp_path, monkeypatch):
    started = []
    monkeypatch.setattr(deck_names_games, "start_history", lambda path: started.append(path))

    def updates(on_new_file=None):
        started.append("updates")
        on_new_file()

    monkeypatch.setattr(
        deck_names_games, "start_rematch", lambda path: started.append(("re", path))
    )
    monkeypatch.setattr(deck_names_file, "start_updates", updates)
    tracker = _ready_tracker(tmp_path)
    path = tracker._analytics_store().path

    tracker._start_deck_name_work()

    assert started == [path, "updates", ("re", path)]

    def broken(_path):
        raise RuntimeError("a bug in the pass")

    monkeypatch.setattr(deck_names_games, "start_history", broken)
    tracker._start_deck_name_work()  # never raises


# --- a file with no data for the format leaves the game untried ---------------

EMPTY_FILE = {"schema": 1, "built": "2026-11-27", "sources": [], "formats": {}}


def test_game_end_with_a_file_holding_no_data_leaves_the_row_untried(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    empty = deck_names.parse_file(EMPTY_FILE)
    # A pool present with nothing in it is no data either.
    hollow = deck_names.parse_file({**EMPTY_FILE, "formats": {"standard": {}}})

    for deck_file in (empty, hollow):
        assert deck_names_games.name_game(conn, "g1", deck_file) is None
        assert _opponent_row(conn, "g1") == (None, None, None)
        assert deck_names_games.fill_history(conn, deck_file) == 0
        assert deck_names_games.pending(conn, 10) == ["M1"]
    conn.commit()

    # Once a file with that pool arrives, the history pass names it.
    assert deck_names_games.fill_history(conn, _deck_file()) == 1
    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    store.close()


def test_a_pool_with_data_and_no_match_still_stores_none(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", ["Opt", "Audacity", "Shared Card"])
    # Only a role list, which these cards do not meet.
    roles_only = deck_names.parse_file(
        {**EMPTY_FILE, "formats": {"standard": {"roles": {"Aggro": ["heartfire hero"]}}}}
    )

    assert deck_names_games.name_game(conn, "g1", roles_only) is None
    assert _opponent_row(conn, "g1") == (None, "none", None)
    store.close()


# --- the passes stop with the tracker ------------------------------------------


def test_the_run_loops_exit_stops_the_passes(monkeypatch):
    from types import SimpleNamespace

    from mtga_tracker import game_derived
    from mtga_tracker.tracker_runtime import TrackerRuntimeMixin

    stopped = []
    monkeypatch.setattr(deck_names_games, "stop_work", lambda *a, **k: stopped.append("names"))
    monkeypatch.setattr(game_derived, "stop_backfill", lambda *a, **k: stopped.append("derived"))

    class BareTracker(TrackerRuntimeMixin):
        waiting_for_next_game = False
        parser = SimpleNamespace(reset_position=lambda: None)
        analytics = SimpleNamespace(close=lambda: stopped.append("closed"))

        def _process_new_events(self):
            # The app's stop_tracker: request_stop, then the loop ends.
            self.request_stop()

        def __getattr__(self, name):  # every other startup helper is a no-op here
            if name.startswith("_"):
                return lambda *args, **kwargs: None
            raise AttributeError(name)

    BareTracker().start()
    assert stopped == ["derived", "names", "closed"]

    class InterruptedTracker(BareTracker):
        def _process_new_events(self):
            raise KeyboardInterrupt  # Ctrl+C in the console tracker

    stopped.clear()
    InterruptedTracker().start()
    assert stopped == ["derived", "names", "closed"]


def test_rematch_current_stops_on_its_event(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    for index in range(3):
        _match(conn, f"M{index}", "Ladder")
        _game(conn, f"g{index}", f"M{index}", f"2026-11-2{index}T12:00:00", AURAS)
        _set_row(conn, f"g{index}", "Mono-White Aggro", "role")
    conn.commit()
    monkeypatch.setattr(deck_names_games, "BATCH", 1)
    stop = threading.Event()
    real = deck_names_games.name_match

    def name_then_stop(conn, match_id, deck_file):
        stop.set()
        return real(conn, match_id, deck_file)

    monkeypatch.setattr(deck_names_games, "name_match", name_then_stop)

    assert deck_names_games.rematch_current(conn, _deck_file(), stop) == 1
    sources = [_opponent_row(conn, f"g{index}")[1] for index in range(3)]
    assert sorted(sources) == ["list", "role", "role"]
    store.close()


def test_a_rematch_after_a_stop_starts_nothing_and_keeps_the_stop(
    tmp_path, monkeypatch, deck_threads
):
    store, conn = _store(tmp_path)
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    at_start, at_end = [], []
    release = threading.Event()
    running = threading.Event()

    def slow_history(conn, deck_file, stop=None, batch=200):
        at_start.append(stop.is_set())
        running.set()
        release.wait(5)
        at_end.append(stop.is_set())
        return 0

    monkeypatch.setattr(deck_names_games, "fill_history", slow_history)
    rematch_started, rematch_release, rematch_calls = _blocking(monkeypatch, "rematch_current")
    rematch_release.set()

    assert deck_names_games.start_history(db_path) is True
    assert running.wait(5)
    # The tracker stops; the pass is still finishing its batch.
    deck_names_games.stop_work(timeout=0.05)
    # The download thread outlives the tracker and finds a new file.
    assert deck_names_games.start_rematch(db_path) is False
    release.set()
    deck_names_games.stop_work()
    # The refused re-match did not un-stop the pass under way.
    assert at_end == [True]
    assert rematch_calls == []
    assert deck_names_games.start_rematch(db_path) is False

    # The tracker's next launch starts again, and a re-match may follow.
    release.clear()
    running.clear()
    assert deck_names_games.start_history(db_path) is True
    assert running.wait(5)
    assert deck_names_games.start_rematch(db_path) is True
    assert rematch_started.wait(5)
    release.set()
    deck_names_games.stop_work()
    assert at_start == [False, False]


# --- which name is shown ------------------------------------------------------

#: (deck_match, deck_match_source, deck_archetype) -> (name, source)
SHOWN = [
    # A list or rule name comes before the AI name.
    (("Izzet Prowess", "list", "Blue-Red Tempo"), ("Izzet Prowess", "list")),
    (("Mono-Red Fling", "rule", "Red Aggro"), ("Mono-Red Fling", "rule")),
    # The AI name comes before a role or makeup name.
    (("Izzet Spells", "role", "Izzet Tempo"), ("Izzet Tempo", "ai")),
    (("Boros Aggro", "makeup", "Boros Heroic"), ("Boros Heroic", "ai")),
    # Which fill in when there is no AI name (an empty one counts as none).
    (("Izzet Spells", "role", None), ("Izzet Spells", "role")),
    (("Boros Aggro", "makeup", ""), ("Boros Aggro", "makeup")),
    # Tried and nothing found, never tried: the AI name or nothing.
    ((None, "none", "Dimir Midrange"), ("Dimir Midrange", "ai")),
    ((None, None, "Dimir Midrange"), ("Dimir Midrange", "ai")),
    ((None, "none", None), (None, None)),
    ((None, None, None), (None, None)),
    ((None, None, ""), (None, None)),
    # An empty name is no name, whatever its source says.
    (("", "list", None), (None, None)),
    (("", "list", "Dimir Midrange"), ("Dimir Midrange", "ai")),
    # A source this build does not know is not a name.
    (("Izzet Prowess", "guess", None), (None, None)),
    # A name the player set comes before every other; an empty one is none.
    (("Boros Mice", "user", "Boros Aggro"), ("Boros Mice", "user")),
    (("", "user", "Boros Aggro"), ("Boros Aggro", "ai")),
    ((" ", "user", None), (None, None)),
]


@pytest.mark.parametrize("stored, expected", SHOWN)
def test_shown_name_prefers_lists_and_rules_then_ai_then_roles(stored, expected):
    assert deck_names_games.shown_name(*stored) == expected


def test_shown_name_sql_gives_the_same_answers_in_sqlite():
    conn = sqlite3.connect(":memory:")
    conn.execute(
        "CREATE TABLE participants "
        "(id INTEGER, deck_match TEXT, deck_match_source TEXT, deck_archetype TEXT)"
    )
    conn.executemany(
        "INSERT INTO participants VALUES (?, ?, ?, ?)",
        [(index, *stored) for index, (stored, _expected) in enumerate(SHOWN)],
    )
    expression = deck_names_games.shown_name_sql("p", True)
    found = dict(
        conn.execute(f"SELECT p.id, {expression} FROM participants p ORDER BY p.id").fetchall()
    )
    assert [found[index] for index in range(len(SHOWN))] == [name for _s, (name, _src) in SHOWN]
    # It groups too: the Matchups table groups by it.
    grouped = conn.execute(
        f"SELECT {expression} AS shown, COUNT(*) FROM participants p GROUP BY shown"
    ).fetchall()
    assert dict(grouped)["Dimir Midrange"] == 3


def test_shown_name_sql_without_the_columns_is_the_ai_name():
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE participants (id INTEGER, deck_archetype TEXT)")
    conn.executemany(
        "INSERT INTO participants VALUES (?, ?)", [(1, "Dimir Midrange"), (2, ""), (3, None)]
    )
    expression = deck_names_games.shown_name_sql("p", False)
    assert "deck_match" not in expression
    rows = conn.execute(f"SELECT {expression} FROM participants p ORDER BY p.id").fetchall()
    assert rows == [("Dimir Midrange",), (None,), (None,)]


def test_shown_source_sql_agrees_with_shown_name():
    stored = [
        (match, source, archetype)
        for match in (None, "", " ", "X")
        for source in (None, "none", "list", "rule", "role", "makeup", "odd")
        for archetype in (None, "", " ", "AI")
    ]
    conn = sqlite3.connect(":memory:")
    conn.execute(
        "CREATE TABLE participants "
        "(id INTEGER, deck_match TEXT, deck_match_source TEXT, deck_archetype TEXT)"
    )
    conn.executemany(
        "INSERT INTO participants VALUES (?, ?, ?, ?)",
        [(index, *row) for index, row in enumerate(stored)],
    )
    for has_columns in (True, False):
        expression = deck_names_games.shown_source_sql("p", has_columns)
        if not has_columns:
            assert "deck_match" not in expression
        found = dict(
            conn.execute(f"SELECT p.id, {expression} FROM participants p ORDER BY p.id").fetchall()
        )
        expected = [
            deck_names_games.shown_name(*(row if has_columns else (None, None, row[2])))[1]
            for row in stored
        ]
        assert [found[index] for index in range(len(stored))] == expected, has_columns


def test_shown_name_and_its_sql_agree_with_user_names_and_rename_rules():
    """Every stored combination, with and without rules: the Python rule and
    both SQL expressions pick the same name and source."""
    rules = {"Izzet Prowess": "Izzet Tempo", "dimir midrange": "Dimir Control", "X": "Y"}
    stored = [
        (match, source, archetype)
        for match in (None, "", " ", "X", "x", "Izzet Prowess", "izzet prowess ")
        for source in (None, "none", "list", "rule", "role", "makeup", "user", "odd")
        for archetype in (None, "", " ", "AI", "Dimir Midrange")
    ]
    conn = sqlite3.connect(":memory:")
    conn.execute(
        "CREATE TABLE participants "
        "(id INTEGER, deck_match TEXT, deck_match_source TEXT, deck_archetype TEXT)"
    )
    conn.execute(
        "CREATE TABLE deck_name_renames "
        "(from_name TEXT NOT NULL COLLATE NOCASE UNIQUE, to_name TEXT NOT NULL, created_at TEXT)"
    )
    conn.executemany("INSERT INTO deck_name_renames VALUES (?, ?, 'x')", list(rules.items()))
    conn.executemany(
        "INSERT INTO participants VALUES (?, ?, ?, ?)",
        [(index, *row) for index, row in enumerate(stored)],
    )
    folded = deck_names_games.renames(conn)
    assert folded == {deck_names_games.fold(key): value for key, value in rules.items()}
    for has_columns in (True, False):
        for has_renames in (True, False):
            name_sql = deck_names_games.shown_name_sql("p", has_columns, has_renames)
            source_sql = deck_names_games.shown_source_sql("p", has_columns, has_renames)
            if not has_renames:
                assert "deck_name_renames" not in name_sql + source_sql
                assert name_sql == deck_names_games.shown_name_sql("p", has_columns)
            found = {
                row[0]: (row[1], row[2])
                for row in conn.execute(
                    f"SELECT p.id, {name_sql}, {source_sql} FROM participants p"
                )
            }
            for index, row in enumerate(stored):
                inputs = row if has_columns else (None, None, row[2])
                expected = deck_names_games.shown_name(*inputs, folded if has_renames else None)
                assert found[index] == expected, (row, has_columns, has_renames)
    # Spot checks: a user name is never renamed, a rule matches in any case.
    assert deck_names_games.shown_name("X", "user", None, folded) == ("X", "user")
    assert deck_names_games.shown_name("x", "list", None, folded) == ("Y", "renamed")
    assert deck_names_games.shown_name(None, "none", "Dimir Midrange", folded) == (
        "Dimir Control",
        "renamed",
    )
    # The automatic name is what "Renamed from" names.
    assert deck_names_games.automatic_name("Boros Mice", "user", "AI") == ("AI", "ai")


def test_renames_without_the_table_is_empty():
    conn = sqlite3.connect(":memory:")
    assert deck_names_games.renames(conn) == {}


# --- one bad match never stops the pass ---------------------------------------


def test_a_match_whose_naming_raises_does_not_stop_the_history_pass(tmp_path, monkeypatch, capsys):
    store, conn = _store(tmp_path)
    for match_id, started_at in (
        ("M-new", "2026-11-22T12:00:00"),
        ("M-bad", "2026-11-21T12:00:00"),
        ("M-old", "2026-11-20T12:00:00"),
    ):
        _match(conn, match_id, "Ladder")
        _game(conn, f"g-{match_id}", match_id, started_at, AURAS)
    conn.commit()
    real = deck_names_games.name_match
    calls = []

    def flaky(conn, match_id, deck_file):
        calls.append(match_id)
        if match_id == "M-bad":
            # A half-done write, then a bug: the write must not survive.
            conn.execute(
                "UPDATE participants SET deck_match = 'Half', deck_match_source = 'list' "
                "WHERE id = 'g-M-bad-o'"
            )
            raise KeyError("a bug in the naming")
        return real(conn, match_id, deck_file)

    monkeypatch.setattr(deck_names_games, "name_match", flaky)

    # All three in one batch.
    assert deck_names_games.fill_history(conn, _deck_file(), batch=50) == 3

    assert calls == ["M-new", "M-bad", "M-old"]
    assert _opponent_row(conn, "g-M-new") == ("Mono-White Auras", "list", 2)
    assert _opponent_row(conn, "g-M-old") == ("Mono-White Auras", "list", 2)
    # Marked tried, so it is not read again at every launch.
    assert _opponent_row(conn, "g-M-bad") == (None, "none", None)
    errors = capsys.readouterr().err.strip().splitlines()
    assert len(errors) == 1 and "M-bad" in errors[0] and "KeyError" in errors[0]

    # Committed: another connection sees the batch.
    with sqlite3.connect(tmp_path / "analytics.sqlite3") as other:
        assert _opponent_row(other, "g-M-new") == ("Mono-White Auras", "list", 2)

    # The next run has nothing to do.
    assert deck_names_games.fill_history(conn, _deck_file()) == 0
    assert calls == ["M-new", "M-bad", "M-old"]
    store.close()


def test_a_failing_rematch_never_weakens_the_stored_name(tmp_path, monkeypatch, capsys):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g1", "Mono-White Aggro", "role")
    conn.commit()

    def broken(conn, match_id, deck_file):
        raise RuntimeError("a bug in the naming")

    monkeypatch.setattr(deck_names_games, "name_match", broken)

    assert deck_names_games.rematch_current(conn, _deck_file()) == 1

    # Only untried rows are marked: a stored name stays as it was.
    assert _opponent_row(conn, "g1") == ("Mono-White Aggro", "role", None)
    assert "M1" in capsys.readouterr().err
    store.close()


# --- a newer file at launch names the open period again -----------------------


def _rematched(conn):
    return AnalyticsStore.maintenance_watermark(
        conn, deck_names_games.REMATCH_STATE, deck_names_games.REMATCH_STATE_VERSION
    )


def _file_built(built):
    return deck_names.parse_file({**SAMPLE_FILE, "built": built})


def test_launch_records_the_first_file_without_a_rematch(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    conn.commit()
    rematches = []
    monkeypatch.setattr(
        deck_names_games, "rematch_current", lambda *a, **k: rematches.append(a) or 0
    )

    deck_names_games.launch_work(conn, _file_built("2026-11-27"), threading.Event())

    # The history pass has just named every match with this file.
    assert rematches == []
    assert _rematched(conn) == "2026-11-27"
    store.close()


def test_launch_with_the_same_file_does_not_rematch(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    AnalyticsStore.set_maintenance_watermark(
        conn, deck_names_games.REMATCH_STATE, deck_names_games.REMATCH_STATE_VERSION, "2026-11-27"
    )
    conn.commit()
    rematches = []
    monkeypatch.setattr(
        deck_names_games, "rematch_current", lambda *a, **k: rematches.append(a) or 0
    )

    deck_names_games.launch_work(conn, _file_built("2026-11-27"), threading.Event())
    # An older bundled file (a newer download was already used) neither.
    deck_names_games.launch_work(conn, _file_built("2026-11-20"), threading.Event())

    assert rematches == []
    assert _rematched(conn) == "2026-11-27"
    store.close()


def test_launch_with_a_newer_file_rematches_and_records_it(tmp_path):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g1", "Mono-White Aggro", "role")
    AnalyticsStore.set_maintenance_watermark(
        conn, deck_names_games.REMATCH_STATE, deck_names_games.REMATCH_STATE_VERSION, "2026-11-20"
    )
    conn.commit()

    deck_names_games.launch_work(conn, _file_built("2026-11-27"), threading.Event())

    assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
    assert _rematched(conn) == "2026-11-27"
    store.close()


def test_a_stopped_rematch_does_not_record(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    for index in range(2):
        _match(conn, f"M{index}", "Ladder")
        _game(conn, f"g{index}", f"M{index}", f"2026-11-2{index}T12:00:00", AURAS)
        _set_row(conn, f"g{index}", "Mono-White Aggro", "role")
    AnalyticsStore.set_maintenance_watermark(
        conn, deck_names_games.REMATCH_STATE, deck_names_games.REMATCH_STATE_VERSION, "2026-11-20"
    )
    conn.commit()
    monkeypatch.setattr(deck_names_games, "BATCH", 1)
    stop = threading.Event()
    real = deck_names_games.name_match

    def name_then_stop(conn, match_id, deck_file):
        stop.set()
        return real(conn, match_id, deck_file)

    monkeypatch.setattr(deck_names_games, "name_match", name_then_stop)

    deck_names_games.launch_work(conn, _file_built("2026-11-27"), stop)

    assert _rematched(conn) == "2026-11-20"
    # A download-started re-match that is stopped does not record either.
    deck_names_games.rematch_and_record(conn, _file_built("2026-11-27"), stop)
    assert _rematched(conn) == "2026-11-20"
    store.close()


def test_a_download_rematch_records_its_file_and_never_moves_it_back(tmp_path):
    store, conn = _store(tmp_path)
    conn.commit()

    deck_names_games.rematch_and_record(conn, _file_built("2026-11-27"), threading.Event())
    assert _rematched(conn) == "2026-11-27"
    deck_names_games.rematch_and_record(conn, _file_built("2026-11-20"), threading.Event())
    assert _rematched(conn) == "2026-11-27"
    store.close()


def test_start_history_runs_the_launch_rematch_after_the_history_pass(tmp_path, deck_threads):
    store, conn = _store(tmp_path)
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", AURAS)
    _set_row(conn, "g1", "Mono-White Aggro", "role")
    AnalyticsStore.set_maintenance_watermark(
        conn, deck_names_games.REMATCH_STATE, deck_names_games.REMATCH_STATE_VERSION, "2026-11-01"
    )
    conn.commit()
    store.close()
    db_path = tmp_path / "analytics.sqlite3"

    assert deck_names_games.start_history(db_path) is True
    deck_names_games._threads["history"].join(5)

    with sqlite3.connect(db_path) as conn:
        assert _opponent_row(conn, "g1") == ("Mono-White Auras", "list", 2)
        assert _rematched(conn) == deck_threads.built


# --- end to end: the real game-end save ----------------------------------------


def test_a_real_game_end_stores_the_opponents_deck_name(tmp_path, monkeypatch):
    from mtga_tracker.state import CardEvent

    # The cards table the evidence reads (colours, types) is already filled.
    store, _conn = _store(tmp_path)
    store.close()
    deck_file = _deck_file()
    monkeypatch.setattr(deck_names_file, "current", lambda: deck_file)
    tracker = _ready_tracker(tmp_path)
    tracker.game_state.format_str = "Ladder"
    for name in AURAS:
        tracker.opponent_cards.append(CardEvent(name, "opponent", card_type_category="Enchantment"))

    assert tracker._persist_game_analytics("win", "Opponent conceded") is True

    with sqlite3.connect(tracker._console_db_path) as conn:
        assert conn.execute("SELECT format FROM matches").fetchall() == [("Ladder",)]
        rows = conn.execute(
            f"SELECT {', '.join(COLUMNS)} FROM participants WHERE role = 'opponent'"
        ).fetchall()
    assert rows == [("Mono-White Auras", "list", 2)]


# --- the batch against the tracker's own writes (WAL) ---------------------------


def _three_untried(tmp_path):
    store, conn = _store(tmp_path)
    assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    conn.execute("CREATE TABLE IF NOT EXISTS other_writer (n INTEGER)")
    for index in range(3):
        _match(conn, f"M{index}", "Ladder")
        _game(conn, f"g{index}", f"M{index}", f"2026-11-2{index}T12:00:00", AURAS)
    conn.commit()
    return store, conn


def test_a_batch_survives_another_connection_committing_mid_batch(tmp_path, monkeypatch, capsys):
    # The tracker writes live_status on every console line without WRITE_LOCK. A
    # commit that lands after the batch read its evidence and before its first
    # write must not fail the batch (a stale WAL snapshot cannot be upgraded).
    store, conn = _three_untried(tmp_path)
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    batch = sqlite3.connect(db_path, timeout=10.0)
    batch.execute("PRAGMA busy_timeout = 10000")
    real = deck_names_games.name_from_evidence
    committed = threading.Event()
    writers = []

    def other_write():
        other = sqlite3.connect(db_path, timeout=10.0)
        other.execute("INSERT INTO other_writer (n) VALUES (1)")
        other.commit()
        other.close()
        committed.set()

    def evidence_read_then_other_commit(*args, **kwargs):
        if not writers:
            # The batch has read; the other writer commits before the first write.
            # It cannot while the batch holds the write lock: then it waits on its
            # busy timeout and commits after the batch.
            writers.append(threading.Thread(target=other_write))
            writers[0].start()
            committed.wait(2)
        return real(*args, **kwargs)

    monkeypatch.setattr(deck_names_games, "name_from_evidence", evidence_read_then_other_commit)

    assert deck_names_games.fill_history(batch, _deck_file()) == 3

    writers[0].join(15)
    assert committed.is_set()
    for index in range(3):
        assert _opponent_row(batch, f"g{index}") == ("Mono-White Auras", "list", 2)
    assert batch.execute("SELECT COUNT(*) FROM other_writer").fetchone() == (1,)
    assert "could not name match" not in capsys.readouterr().err
    batch.close()


def _holding_the_write_lock(db_path):
    holder = sqlite3.connect(db_path, timeout=10.0)
    holder.execute("BEGIN IMMEDIATE")
    holder.execute("INSERT INTO other_writer (n) VALUES (1)")
    return holder


def test_a_batch_that_finds_the_database_busy_tries_again(tmp_path, monkeypatch):
    store, conn = _three_untried(tmp_path)
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    batch = sqlite3.connect(db_path, timeout=0)
    holder = _holding_the_write_lock(db_path)
    pauses = []

    def pause(seconds):
        pauses.append(seconds)
        if holder.in_transaction:
            holder.commit()  # the other writer finishes during the pause

    monkeypatch.setattr(deck_names_games.time, "sleep", pause)

    assert deck_names_games.fill_history(batch, _deck_file()) == 3

    for index in range(3):
        assert _opponent_row(batch, f"g{index}") == ("Mono-White Auras", "list", 2)
    assert len(pauses) == 2  # one after the busy answer, one after the batch
    holder.close()
    batch.close()


def test_a_database_busy_past_the_bound_ends_the_pass_without_recording(tmp_path, monkeypatch):
    store, conn = _three_untried(tmp_path)
    store.close()
    db_path = tmp_path / "analytics.sqlite3"
    batch = sqlite3.connect(db_path, timeout=0)
    holder = _holding_the_write_lock(db_path)
    pauses = []
    monkeypatch.setattr(deck_names_games.time, "sleep", pauses.append)

    with pytest.raises(sqlite3.OperationalError):
        deck_names_games.rematch_and_record(batch, _file_built("2026-11-27"))
    with pytest.raises(sqlite3.OperationalError):
        deck_names_games.fill_history(batch, _deck_file())

    holder.rollback()
    holder.close()
    assert len(pauses) == 2 * (deck_names_games.BUSY_TRIES - 1)
    for index in range(3):
        assert _opponent_row(batch, f"g{index}") == (None, None, None)
    assert _rematched(batch) is None
    batch.close()


# --- the one-time colour-word pass (design 8b part 1) ------------------------

WHITE = ["Ethereal Armor", "Audacity", "Sheltered by Ghosts"]


def _stored(conn, game_id, name, source, period=None):
    conn.execute(
        "UPDATE participants SET deck_match = ?, deck_match_source = ?, deck_match_period = ? "
        "WHERE id = ?",
        (name, source, period, f"{game_id}-o"),
    )


def _names(conn):
    return dict(
        conn.execute(
            "SELECT id, deck_match FROM participants WHERE role = 'opponent' ORDER BY id"
        ).fetchall()
    )


def _colour_word_history(conn):
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", WHITE)
    _game(conn, "g2", "M1", "2026-11-20T12:20:00", ["Opt"])
    _stored(conn, "g1", "Lifegain", "rule")
    _stored(conn, "g2", "Lifegain", "rule")
    _match(conn, "M2", "Ladder")
    _game(conn, "g3", "M2", "2026-11-20T13:00:00", WHITE)
    _stored(conn, "g3", "Lifegain", "user")
    _match(conn, "M3", "Ladder")
    _game(conn, "g4", "M3", "2026-11-20T14:00:00", WHITE)
    _stored(conn, "g4", "Azorius Auras", "list", 2)
    _match(conn, "M4", "Ladder")
    _game(conn, "g5", "M4", "2026-11-20T15:00:00", ["Heartfire Hero", "Manifold Mouse"])
    _stored(conn, "g5", "Aggro", "role")
    _match(conn, "M5", "Ladder")
    _game(conn, "g6", "M5", "2026-11-20T16:00:00", WHITE)
    _stored(conn, "g6", None, "none")
    _match(conn, "M6", "Ladder")
    _game(conn, "g7", "M6", "2026-11-20T17:00:00", ["Mystery Spell"])
    _stored(conn, "g7", "Walkers", "list", 2)
    conn.commit()


def test_colour_word_pass_fixes_bare_names_and_skips_user_names(tmp_path):
    store, conn = _store(tmp_path)
    _colour_word_history(conn)

    fixed = deck_names_colour_words.add_colour_words(conn, _deck_file())

    assert fixed == 2
    assert _names(conn) == {
        "g1-o": "Azorius Lifegain",  # both games' cards: W and U, on every row of the match
        "g2-o": "Azorius Lifegain",
        "g3-o": "Lifegain",  # the player's own name is never touched
        "g4-o": "Azorius Auras",  # already has a colour word
        "g5-o": "Mono-Red Aggro",
        "g6-o": None,
        "g7-o": "Walkers",  # no colour known: left as it is
    }
    sources = dict(conn.execute("SELECT id, deck_match_source FROM participants").fetchall())
    assert sources["g1-o"] == "rule" and sources["g3-o"] == "user"
    store.close()


def test_colour_word_pass_writes_nothing_on_a_second_run(tmp_path):
    store, conn = _store(tmp_path)
    _colour_word_history(conn)
    deck_names_colour_words.add_colour_words(conn, _deck_file())
    before = conn.total_changes

    assert deck_names_colour_words.add_colour_words(conn, _deck_file()) == 0
    assert conn.total_changes == before
    store.close()


def test_colour_word_pass_is_resumable(tmp_path, monkeypatch):
    store, conn = _store(tmp_path)
    _colour_word_history(conn)
    stop = threading.Event()
    # Stop after the first batch of one match.
    monkeypatch.setattr(deck_names_colour_words.time, "sleep", lambda seconds: stop.set())

    assert deck_names_colour_words.add_colour_words(conn, _deck_file(), stop, batch=1) == 1
    assert _names(conn)["g1-o"] == "Azorius Lifegain"
    assert _names(conn)["g5-o"] == "Aggro"

    # The next launch carries on from the watermark.
    assert deck_names_colour_words.add_colour_words(conn, _deck_file(), threading.Event()) == 1
    assert _names(conn)["g5-o"] == "Mono-Red Aggro"
    store.close()


def test_colour_word_pass_rewrites_a_named_four_colour_word_outside_the_lists(tmp_path):
    store, conn = _store(tmp_path)
    conn.executemany(
        "INSERT INTO cards (name, primary_type, color_identity, mana_value, first_seen_at) "
        "VALUES (?, ?, ?, ?, '2026-11-01T00:00:00')",
        [("Black Spell", "Instant", "B", 1.0), ("Shock", "Instant", "R", 1.0)],
    )
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", ["Opt", "Audacity", "Black Spell", "Shock"])
    _stored(conn, "g1", "Yore Midrange", "makeup")
    _match(conn, "M2", "Ladder")
    _game(conn, "g2", "M2", "2026-11-20T13:00:00", ["Opt", "Audacity", "Black Spell", "Shock"])
    _stored(conn, "g2", "Yore Midrange", "list", 2)
    conn.commit()

    assert deck_names_colour_words.add_colour_words(conn, _deck_file()) == 1
    assert _names(conn) == {"g1-o": "4c Midrange", "g2-o": "Yore Midrange"}
    store.close()


def test_colour_word_pass_keeps_a_rule_name_that_starts_with_a_four_colour_word(tmp_path):
    # "Dune" is WBRG's label. "Dune Energy" is what an earlier matcher wrote
    # for the coloured rule "Energy"; "Dune Chanter Ramp" is no rule of the
    # file plus a colour word, so it is a name that starts with that word.
    store, conn = _store(tmp_path)
    conn.executemany(
        "INSERT INTO cards (name, primary_type, color_identity, mana_value, first_seen_at) "
        "VALUES (?, ?, ?, ?, '2026-11-01T00:00:00')",
        [
            ("Plain Spell", "Instant", "W", 1.0),
            ("Black Spell", "Instant", "B", 1.0),
            ("Red Spell", "Instant", "R", 1.0),
            ("Green Spell", "Instant", "G", 1.0),
        ],
    )
    cards = ["Plain Spell", "Black Spell", "Red Spell", "Green Spell"]
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-11-20T12:00:00", cards)
    _stored(conn, "g1", "Dune Energy", "rule")
    _match(conn, "M2", "Ladder")
    _game(conn, "g2", "M2", "2026-11-20T13:00:00", cards)
    _stored(conn, "g2", "Dune Chanter Ramp", "rule")
    conn.commit()

    assert deck_names_colour_words.add_colour_words(conn, _deck_file()) == 2
    assert _names(conn) == {"g1-o": "4c Energy", "g2-o": "4c Dune Chanter Ramp"}
    store.close()


def test_colour_word_pass_needs_the_columns(tmp_path):
    conn = sqlite3.connect(tmp_path / "old.sqlite3")
    AnalyticsStore.ensure_schema(conn)
    for column in COLUMNS:
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.commit()
    assert deck_names_colour_words.add_colour_words(conn, None) == 0
    conn.close()


def test_launch_work_runs_the_colour_word_pass(tmp_path):
    store, conn = _store(tmp_path)
    _colour_word_history(conn)
    deck_names_games.launch_work(conn, _deck_file(), threading.Event())
    assert _names(conn)["g5-o"] == "Mono-Red Aggro"
    store.close()


# --- the type-alias pass (deck_names_aliases) ---------------------------------


def _ai(conn, game_id, name):
    conn.execute("UPDATE participants SET deck_archetype = ? WHERE id = ?", (name, f"{game_id}-o"))


def _lifedrain_history(conn):
    _match(conn, "M1", "Ladder")
    _game(conn, "g1", "M1", "2026-10-20T12:00:00", WHITE)
    _game(conn, "g2", "M1", "2026-10-20T12:20:00", WHITE)
    _stored(conn, "g1", "Orzhov Lifedrain", "list", 1)
    _stored(conn, "g2", "Orzhov Lifedrain", "list", 1)
    _match(conn, "M2", "Ladder")
    _game(conn, "g3", "M2", "2026-10-21T12:00:00", WHITE)
    _stored(conn, "g3", "Orzhov Lifedrain", "user")
    _ai(conn, "g3", "Orzhov Lifedrain")
    _match(conn, "M3", "Ladder")
    _game(conn, "g4", "M3", "2026-10-22T12:00:00", WHITE)
    _stored(conn, "g4", "Mono-White Lifedrain", "rule")
    _match(conn, "M4", "Ladder")
    _game(conn, "g5", "M4", "2026-10-23T12:00:00", WHITE)
    _stored(conn, "g5", None, "none")
    _ai(conn, "g5", "Abzan Lifedrain")
    _match(conn, "M5", "Ladder")
    _game(conn, "g6", "M5", "2026-10-24T12:00:00", WHITE)
    _stored(conn, "g6", "Orzhov Lifedrain Bats", "list", 1)
    conn.commit()


def _ai_names(conn):
    return dict(
        conn.execute(
            "SELECT id, deck_archetype FROM participants WHERE role = 'opponent' "
            "AND deck_archetype IS NOT NULL ORDER BY id"
        ).fetchall()
    )


def test_type_alias_pass_writes_stored_names_under_their_one_type(tmp_path):
    from mtga_tracker import deck_names_aliases

    store, conn = _store(tmp_path)
    _lifedrain_history(conn)

    assert deck_names_aliases.apply_type_aliases(conn) == 5
    assert _names(conn) == {
        "g1-o": "Orzhov Lifegain",  # an older period's list name, every game of the match
        "g2-o": "Orzhov Lifegain",
        "g3-o": "Orzhov Lifedrain",  # the player's own name is never touched
        "g4-o": "Mono-White Lifegain",
        "g5-o": None,
        "g6-o": "Orzhov Lifedrain Bats",  # only a whole type is aliased
    }
    assert _ai_names(conn) == {"g3-o": "Orzhov Lifegain", "g5-o": "Abzan Lifegain"}
    sources = dict(conn.execute("SELECT id, deck_match_source FROM participants").fetchall())
    assert sources["g1-o"] == "list" and sources["g3-o"] == "user"

    # A second run reads nothing past the watermark and writes nothing.
    before = conn.total_changes
    assert deck_names_aliases.apply_type_aliases(conn) == 0
    assert conn.total_changes == before
    store.close()


def test_type_alias_pass_runs_again_when_an_alias_is_added(tmp_path, monkeypatch):
    from mtga_tracker import deck_names_aliases

    store, conn = _store(tmp_path)
    _lifedrain_history(conn)
    deck_names_aliases.apply_type_aliases(conn)
    _stored(conn, "g6", "Orzhov Bats", "list", 1)
    conn.commit()

    aliases = dict(deck_names.TYPE_ALIASES, bats="Lifegain")
    monkeypatch.setattr(deck_names, "TYPE_ALIASES", aliases)
    assert deck_names_aliases.apply_type_aliases(conn) == 1
    assert _names(conn)["g6-o"] == "Orzhov Lifegain"
    store.close()


def test_type_alias_pass_moves_rename_rules_with_the_names(tmp_path):
    from mtga_tracker import deck_name_edits, deck_names_aliases

    store, conn = _store(tmp_path)
    _lifedrain_history(conn)
    conn.executemany(
        "INSERT INTO deck_name_renames (from_name, to_name, created_at) VALUES (?, ?, ?)",
        [
            ("Orzhov Lifedrain", "Orzhov Lifegain", "2026-11-01T00:00:00"),  # now its own name
            ("Abzan Lifedrain", "Abzan Tokens", "2026-11-02T00:00:00"),  # moves
            ("Mono-White Lifedrain", "Mono-White Auras", "2026-11-03T00:00:00"),
            ("Mono-White Lifegain", "Mono-White Heroic", "2026-11-04T00:00:00"),  # already wins
        ],
    )
    conn.commit()

    deck_names_aliases.apply_type_aliases(conn)

    assert sorted(deck_name_edits._rules(conn)) == [
        ("Abzan Lifegain", "Abzan Tokens"),
        ("Mono-White Lifegain", "Mono-White Heroic"),
    ]
    rules = deck_names_games.renames(conn)
    row = conn.execute(
        "SELECT deck_match, deck_match_source, deck_archetype FROM participants WHERE id = 'g4-o'"
    ).fetchone()
    assert deck_names_games.shown_name(*row, rules) == ("Mono-White Heroic", "renamed")
    store.close()


def test_type_alias_pass_needs_the_columns(tmp_path):
    from mtga_tracker import deck_names_aliases

    conn = sqlite3.connect(tmp_path / "old.sqlite3")
    AnalyticsStore.ensure_schema(conn)
    for column in COLUMNS:
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.commit()
    assert deck_names_aliases.apply_type_aliases(conn) == 0
    conn.close()


def test_launch_work_runs_the_type_alias_pass(tmp_path):
    store, conn = _store(tmp_path)
    _lifedrain_history(conn)
    deck_names_games.launch_work(conn, _deck_file(), threading.Event())
    assert _names(conn)["g1-o"] == "Orzhov Lifegain"
    store.close()
