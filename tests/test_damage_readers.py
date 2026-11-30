"""Dashboard reads of the damage figures: games counted the new way (migration
42) and the old way are never averaged together."""

import sqlite3

from mtga_tracker import dashboard
from mtga_tracker.analytics import AnalyticsStore


def _db(tmp_path):
    path = tmp_path / "readers.sqlite3"
    store = AnalyticsStore(path)
    store.connect()
    store.close()
    conn = sqlite3.connect(path)
    conn.execute(
        "INSERT INTO tracker_sessions (id, started_at) VALUES ('s', '2026-10-10T20:00:00')"
    )
    conn.execute(
        "INSERT INTO matches (id, session_id, format, best_of) VALUES ('m', 's', 'Play', 1)"
    )
    return path, conn


def _game(conn, n, deck, *, new, dealt, turns=8, outcome="win", attacks=4):
    game_id = f"{deck}-{n}"
    conn.execute(
        "INSERT INTO games (id, session_id, match_id, started_at, outcome, total_turns, "
        "player_turns) VALUES (?, 's', 'm', ?, ?, ?, ?)",
        (game_id, f"2026-10-{10 + n:02d}T20:00:00", outcome, turns * 2, turns),
    )
    for role, seat in (("player", 1), ("opponent", 2)):
        pid = f"{game_id}:{role}"
        conn.execute(
            "INSERT INTO participants (id, game_id, seat_id, role, deck_name) VALUES (?, ?, ?, ?, ?)",
            (pid, game_id, seat, role, deck if role == "player" else None),
        )
        conn.execute(
            "INSERT INTO game_participant_stats (game_id, participant_id, damage_dealt, "
            "damage_taken, self_damage, attack_steps, damage_to_permanents, life_paid) "
            "VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
            (
                game_id,
                pid,
                dealt if role == "player" else 3,
                3 if role == "player" else dealt,
                attacks,
                (2 if new else None),
                (1 if new else None),
            ),
        )


def _rows(conn):
    return {row["deck_name"]: row for row in dashboard._combat_deck_rows(conn, "1=1", [])}


def test_a_deck_keeps_its_old_numbers_while_old_games_outnumber_new_ones(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(5):
        _game(conn, n, "Old Deck", new=False, dealt=32)  # 4 a turn, old way: Aggro
    for n in range(5, 9):
        _game(conn, n, "Old Deck", new=True, dealt=4)  # 0.5 a turn, new way
    row = _rows(conn)["Old Deck"]
    assert row["damage_basis"] == "old"
    assert row["damage_games"] == 5
    assert row["avg_damage_dealt"] == 32
    assert row["avg_damage_to_permanents"] is None
    assert row["aggression_profile"] == "Aggro"


def test_as_many_new_games_as_old_ones_switch_the_deck(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(2):
        _game(conn, n, "Even Deck", new=False, dealt=32)
    for n in range(2, 6):
        _game(conn, n, "Even Deck", new=True, dealt=12)  # 1.5 a turn
    row = _rows(conn)["Even Deck"]
    assert row["damage_basis"] == "new"
    assert row["damage_games"] == 4
    assert row["games"] == 6
    assert row["avg_damage_dealt"] == 12


def test_five_new_games_switch_the_deck_to_new_numbers_and_cut_offs(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(3):
        _game(conn, n, "Switched", new=False, dealt=32)
    for n in range(3, 8):
        _game(conn, n, "Switched", new=True, dealt=12)  # 1.5 a turn
    row = _rows(conn)["Switched"]
    assert row["damage_basis"] == "new"
    assert row["damage_games"] == 5
    assert row["avg_damage_dealt"] == 12
    assert row["avg_damage_to_permanents"] == 2
    # 1.5 a turn is Aggro by the new cut-offs (it would be Control by the old).
    assert row["aggression_profile"] == "Aggro"


def test_a_deck_with_only_new_games_uses_them_however_few(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(2):
        _game(conn, n, "Fresh", new=True, dealt=6)  # 0.75 a turn
    row = _rows(conn)["Fresh"]
    assert row["damage_basis"] == "new"
    assert row["aggression_profile"] == "Control"


def test_wins_and_losses_use_the_basis_of_their_games_together(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(6):
        _game(conn, n, "Deck", new=True, dealt=10, outcome="win")
    for n in range(6, 9):
        _game(conn, n, "Deck", new=False, dealt=40, outcome="loss")
    split = {row["split"]: row for row in dashboard._combat_split_rows(conn, "1=1", [])}
    # 6 new games against 3 old ones: both rows count the new way, and the
    # losses, all counted the old way, show dashes rather than old numbers.
    assert split["Wins"]["damage_basis"] == split["Losses"]["damage_basis"] == "new"
    assert split["Wins"]["avg_damage_dealt"] == 10
    assert split["Losses"]["avg_damage_dealt"] is None
    assert split["Losses"]["damage_games"] == 0


def test_the_deck_page_profile_reads_one_basis_and_the_new_columns(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(5):
        _game(conn, n, "Deck", new=True, dealt=10)
    _game(conn, 5, "Deck", new=False, dealt=40)
    conn.execute("UPDATE game_participant_stats SET removal_played = 0")
    profile = dashboard._interaction_deck_profile(conn, "1=1", [])
    assert profile["damage_basis"] == "new"
    assert profile["damage_games"] == 5
    assert profile["player"]["damage_dealt"] == 10
    assert profile["player"]["damage_to_permanents"] == 2
    assert profile["player"]["life_paid"] == 1
    assert profile["opponent"]["damage_taken"] == 10
    # One new game where life paid is not known: no average of the rest.
    conn.execute(
        "UPDATE game_participant_stats SET life_paid = NULL WHERE participant_id = 'Deck-0:player'"
    )
    profile = dashboard._interaction_deck_profile(conn, "1=1", [])
    assert profile["player"]["life_paid"] is None
    assert profile["opponent"]["life_paid"] == 1


def test_the_game_page_carries_the_new_columns(tmp_path):
    path, conn = _db(tmp_path)
    _game(conn, 0, "Deck", new=True, dealt=10)
    _game(conn, 1, "Deck", new=False, dealt=20)
    conn.commit()
    new = dashboard.game_detail(path, "Deck-0")["participant_stats"]
    old = dashboard.game_detail(path, "Deck-1")["participant_stats"]
    assert new[0]["damage_to_permanents"] == 2 and new[0]["life_paid"] == 1
    assert old[0]["damage_to_permanents"] is None and old[0]["life_paid"] is None
