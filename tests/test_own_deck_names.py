"""A deck renamed in Arena keeps its id: the games played before the rename
take the deck's newest name (own_deck_names), at game save and once over the
history, unless the slot now holds a different deck."""

import sqlite3
import threading
from datetime import datetime

import pytest

from mtga_tracker import dashboard, game_derived, own_deck_names
from mtga_tracker.analytics import AnalyticsStore
from tests.test_tracker_combat_winner import make_tracker

DECK = "3fc1f77e-4183-57b4-bed2-81be89ffcc34"
OTHER = "9d0b8a77-0000-4000-8000-000000000002"

#: A 60-card list, and the same list with ``n`` cards swapped.
BASE = [("Shock", 4), ("Lightning Strike", 4), ("Monstrous Rage", 4), ("Emberheart", 4)]
BASE += [(f"Red Card {i}", 4) for i in range(5)]
BASE += [("Mountain", 24)]


def swapped(n):
    cards = dict(BASE)
    cards["Mountain"] -= n
    cards["New Card"] = n
    return list(cards.items())


DIFFERENT = [("Plains", 24)] + [(f"White Card {i}", 4) for i in range(9)]


def _store(tmp_path):
    store = AnalyticsStore(tmp_path / "analytics.sqlite3")
    conn = store.connect()
    conn.execute("INSERT INTO tracker_sessions (id, started_at) VALUES ('S', '2026-11-01T09:00')")
    conn.commit()
    return store, conn


def _game(conn, game_id, started_at, name, deck_id=DECK, cards=None, game_number=1):
    conn.execute("INSERT OR IGNORE INTO matches (id, session_id) VALUES (?, 'S')", (game_id,))
    conn.execute(
        "INSERT INTO games (id, session_id, match_id, started_at, game_number) "
        "VALUES (?, 'S', ?, ?, ?)",
        (game_id, game_id, started_at, game_number),
    )
    pid = f"{game_id}:player"
    conn.execute(
        "INSERT INTO participants (id, game_id, seat_id, role, deck_name, deck_id) "
        "VALUES (?, ?, 1, 'player', ?, ?)",
        (pid, game_id, name, deck_id),
    )
    for arena_id, (card, quantity) in enumerate(cards or [], start=1):
        conn.execute(
            "INSERT INTO game_deck_cards (game_id, participant_id, arena_id, display_name, "
            "deck_zone, quantity) VALUES (?, ?, ?, ?, 'deck', ?)",
            (game_id, pid, arena_id, card, quantity),
        )
    conn.commit()
    return pid


def _names(conn, deck_id=DECK):
    return [
        row[0]
        for row in conn.execute(
            "SELECT p.deck_name FROM participants p JOIN games g ON g.id = p.game_id "
            "WHERE p.role = 'player' AND p.deck_id = ? ORDER BY g.started_at",
            (deck_id,),
        )
    ]


def _plan(conn, deck, opponent, updated_at, deck_id=None, line="Shock"):
    cur = conn.execute(
        "INSERT INTO sideboard_plans (own_deck, opponent, own_deck_id, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (deck, opponent, deck_id, updated_at, updated_at),
    )
    conn.execute(
        "INSERT INTO sideboard_plan_cards (plan_id, direction, position, display_name, quantity) "
        "VALUES (?, 'in', 0, ?, 1)",
        (cur.lastrowid, line),
    )
    conn.commit()
    return cur.lastrowid


def test_registered_list_rule_matches_the_dashboards():
    assert own_deck_names.REGISTERED_LIST_SQL == dashboard._REGISTERED_LIST_SQL


def test_the_history_pass_gives_older_games_the_newest_name(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Video Title (HGG)", cards=BASE)
    _game(conn, "g2", "2026-11-02T10:00:00", "Video Title (HGG)", cards=swapped(2))
    _game(conn, "g3", "2026-11-03T10:00:00", "Boros Heroes (HGG)", cards=swapped(3))
    # Another deck is never touched.
    _game(conn, "g4", "2026-11-01T11:00:00", "Something Else", deck_id=OTHER, cards=DIFFERENT)

    followed = own_deck_names.follow_history(conn)

    assert followed.renamed == [("Video Title (HGG)", "Boros Heroes (HGG)", 2)]
    assert _names(conn) == ["Boros Heroes (HGG)"] * 3
    assert _names(conn, OTHER) == ["Something Else"]
    assert not game_derived.WRITE_LOCK.locked()


def test_a_name_without_a_decklist_merges(tmp_path):
    # Games recorded before the tracker kept decklists: the id is all there is.
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-06-01T10:00:00", "Old Title")
    _game(conn, "g2", "2026-11-03T10:00:00", "Mono Red (Malone)", cards=BASE)

    own_deck_names.follow_history(conn)

    assert _names(conn) == ["Mono Red (Malone)"] * 2


def test_the_guard_keeps_a_reused_arena_slot_apart(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Mono Red", cards=BASE)
    _game(conn, "g2", "2026-11-03T10:00:00", "Mono White", cards=DIFFERENT)

    followed = own_deck_names.follow_history(conn)

    assert followed.renamed == []
    assert [(old, new) for old, new, _share in followed.held] == [("Mono Red", "Mono White")]
    assert followed.held[0][2] < own_deck_names.MIN_SHARED
    assert _names(conn) == ["Mono Red", "Mono White"]


def test_the_guard_reads_each_names_newest_registered_list(tmp_path):
    _store_, conn = _store(tmp_path)
    # The old name's newest registered list (game 1) matches; its post-board
    # game 2 (sideboard swaps, not deck changes) is not what is compared.
    _game(conn, "g1", "2026-11-01T10:00:00", "Old", cards=BASE)
    _game(conn, "g1b", "2026-11-01T10:20:00", "Old", cards=DIFFERENT, game_number=2)
    _game(conn, "g2", "2026-11-03T10:00:00", "New", cards=swapped(6))

    own_deck_names.follow_history(conn)

    assert _names(conn) == ["New"] * 3


def test_the_threshold_edges():
    assert own_deck_names.shared_share(dict(BASE), dict(swapped(12))) == pytest.approx(0.8)
    assert own_deck_names.shared_share(dict(BASE), dict(DIFFERENT)) == 0.0
    assert own_deck_names.shared_share({}, {}) == 0.0
    # A card's "(Type)" suffix does not make it another card.
    assert own_deck_names._card_key("Shock (Instant)") == own_deck_names._card_key("Shock")


def test_a_name_shared_with_another_deck_id_is_left_on_that_deck(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Mono Red", cards=BASE)
    _game(conn, "g2", "2026-11-03T10:00:00", "Mono Red (TAP)", cards=BASE)
    # A second Arena deck that also went by "Mono Red".
    _game(conn, "g3", "2026-11-02T10:00:00", "Mono Red", deck_id=OTHER, cards=BASE)
    kept = _plan(conn, "Mono Red", "Lifegain", "2026-11-02T00:00:00")

    own_deck_names.follow_history(conn)

    assert _names(conn) == ["Mono Red (TAP)"] * 2
    assert _names(conn, OTHER) == ["Mono Red"]
    # A game still carries "Mono Red": its plan stays where it is.
    assert conn.execute(
        "SELECT own_deck FROM sideboard_plans WHERE id = ?", (kept,)
    ).fetchone() == ("Mono Red",)


def test_sideboard_plans_move_and_a_clash_keeps_the_newer(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Old", cards=BASE)
    _game(conn, "g2", "2026-11-03T10:00:00", "New", cards=BASE)
    moved = _plan(conn, "Old", "Lifegain", "2026-11-01T00:00:00")
    # Both names have a plan against Elves: the one saved later wins.
    newer_old = _plan(conn, "Old", "Elves", "2026-11-05T00:00:00", line="Newer")
    older_new = _plan(conn, "New", "Elves", "2026-11-04T00:00:00", line="Older")
    # Against Dragons the plan under the new name is newer.
    older_old = _plan(conn, "Old", "Dragons", "2026-11-01T00:00:00")
    newer_new = _plan(conn, "New", "Dragons", "2026-11-06T00:00:00")
    # A plan saved for another deck id under the old name is not ours.
    foreign = _plan(conn, "Old", "Burn", "2026-11-01T00:00:00", deck_id=OTHER)

    own_deck_names.follow_history(conn)

    plans = dict(
        ((row[0], row[1]), row[2])
        for row in conn.execute("SELECT id, opponent, own_deck FROM sideboard_plans")
    )
    assert plans == {
        (moved, "Lifegain"): "New",
        (newer_old, "Elves"): "New",
        (newer_new, "Dragons"): "New",
        (foreign, "Burn"): "Old",
    }
    lines = {row[0] for row in conn.execute("SELECT plan_id FROM sideboard_plan_cards")}
    assert older_new not in lines and older_old not in lines
    assert lines == {moved, newer_old, newer_new, foreign}


def test_ai_answers_move_with_the_name(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Old", cards=BASE)
    _game(conn, "g2", "2026-11-03T10:00:00", "New", cards=BASE)
    for own_deck_id in (None, DECK, OTHER):
        conn.execute(
            "INSERT INTO ai_reviews (kind, own_deck, own_deck_id, provider, model, "
            "prompt_version, status, reply_text, created_at) "
            "VALUES ('losses', 'Old', ?, 'openai', 'm', 1, 'ok', '', '2026-11-04')",
            (own_deck_id,),
        )
    conn.commit()

    own_deck_names.follow_history(conn)

    rows = conn.execute("SELECT own_deck_id, own_deck FROM ai_reviews ORDER BY id").fetchall()
    assert rows == [(None, "New"), (DECK, "New"), (OTHER, "Old")]


def test_the_watermark_resumes_and_a_merge_clearing_it_reruns(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "a1", "2026-11-01T10:00:00", "A old", cards=BASE)
    _game(conn, "a2", "2026-11-02T10:00:00", "A new", cards=BASE)
    _game(conn, "b1", "2026-11-01T11:00:00", "B old", deck_id=OTHER, cards=DIFFERENT)
    _game(conn, "b2", "2026-11-02T11:00:00", "B new", deck_id=OTHER, cards=DIFFERENT)

    # Stopped after the first batch of one deck id.
    stop = threading.Event()
    real = own_deck_names._follow_one

    def follow_then_stop(conn_, deck_id):
        stop.set()
        return real(conn_, deck_id)

    own_deck_names._follow_one = follow_then_stop
    try:
        first = own_deck_names.follow_history(conn, stop, batch=1)
    finally:
        own_deck_names._follow_one = real
    assert len(first.renamed) == 1
    state = AnalyticsStore.maintenance_watermark(
        conn, own_deck_names.STATE, own_deck_names.STATE_VERSION
    )
    assert (
        state is not None
        and int(state) < conn.execute("SELECT MAX(rowid) FROM participants").fetchone()[0]
    )

    second = own_deck_names.follow_history(conn)
    assert len(second.renamed) == 1
    assert _names(conn) == ["A new"] * 2 and _names(conn, OTHER) == ["B new"] * 2
    # Nothing past the watermark: nothing read.
    assert own_deck_names.follow_history(conn).renamed == []

    # A backup merge clears maintenance_state: the next launch reads all again.
    conn.execute("UPDATE participants SET deck_name = 'A old' WHERE id = 'a1:player'")
    conn.execute("DELETE FROM maintenance_state")
    conn.commit()
    assert own_deck_names.follow_history(conn).renamed == [("A old", "A new", 1)]


def test_a_backup_merge_clears_the_watermark():
    import inspect

    from mtga_tracker import backup

    assert "maintenance_state" in backup.MERGE_SKIP_TABLES
    assert "DELETE FROM maintenance_state" in inspect.getsource(backup.merge_snapshot_into)


def test_a_rename_moves_the_dashboard_fingerprint(tmp_path):
    store, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Old", cards=BASE)
    _game(conn, "g2", "2026-11-03T10:00:00", "New", cards=BASE)
    before = dashboard._analytics_fingerprint(store.path)
    generation = own_deck_names.generation()

    own_deck_names.follow_history(conn)

    after = dashboard._analytics_fingerprint(store.path)
    assert after is not None and after != before
    assert own_deck_names.generation() > generation
    # Nothing renamed: the counter, and the fingerprint, stay.
    own_deck_names.follow_history(conn)
    assert dashboard._analytics_fingerprint(store.path) == after


def _ready_tracker(tmp_path, name, deck_id=DECK):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 11, 20, 12, 0, 0)
    tracker.game_state.game_end_time = datetime(2026, 11, 20, 12, 3, 0)
    tracker.game_state.turns_taken_by_seat[1].add(1)
    tracker.game_state.player_deck_name = name
    tracker.game_state.player_deck_id = deck_id
    return tracker


def test_game_save_renames_the_decks_earlier_games(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Video Title (HGG)", cards=BASE)
    _game(conn, "g2", "2026-11-02T10:00:00", "Unrelated", deck_id=OTHER, cards=DIFFERENT)
    conn.close()
    generation = own_deck_names.generation()
    tracker = _ready_tracker(tmp_path, "Selesnya (HGG)")

    assert tracker._persist_game_analytics("win", "Opponent conceded") is True

    with sqlite3.connect(tracker._console_db_path) as check:
        assert _names(check) == ["Selesnya (HGG)", "Selesnya (HGG)"]
        assert _names(check, OTHER) == ["Unrelated"]
    assert own_deck_names.generation() == generation + 1
    assert not game_derived.WRITE_LOCK.locked()


def test_a_failed_rename_never_costs_the_game(tmp_path, monkeypatch, capsys):
    def broken(_conn, _pid):
        raise KeyError("a bug in the rename")

    monkeypatch.setattr(own_deck_names, "follow_at_save", broken)
    tracker = _ready_tracker(tmp_path, "Selesnya (HGG)")

    assert tracker._persist_game_analytics("loss", "Life reached 0") is True

    with sqlite3.connect(tracker._console_db_path) as conn:
        assert conn.execute("SELECT outcome FROM games").fetchone() == ("loss",)
    assert "could not save deck renames" in capsys.readouterr().out
    assert not game_derived.WRITE_LOCK.locked()


def test_a_game_without_a_deck_id_renames_nothing(tmp_path):
    _store_, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Old", deck_id="", cards=BASE)
    conn.close()
    tracker = _ready_tracker(tmp_path, "New", deck_id=None)

    assert tracker._persist_game_analytics("win", "Opponent conceded") is True

    with sqlite3.connect(tracker._console_db_path) as check:
        assert check.execute(
            "SELECT deck_name FROM participants WHERE id = 'g1:player'"
        ).fetchone() == ("Old",)


def test_the_launch_pass_runs_on_its_own_thread(tmp_path):
    store, conn = _store(tmp_path)
    _game(conn, "g1", "2026-11-01T10:00:00", "Old", cards=BASE)
    _game(conn, "g2", "2026-11-03T10:00:00", "New", cards=BASE)
    conn.close()

    assert own_deck_names.start_history(store.path) is True
    own_deck_names._worker.join(10)
    own_deck_names.stop_history()

    with sqlite3.connect(store.path) as check:
        assert _names(check) == ["New", "New"]
    assert own_deck_names.start_history(None) is False
