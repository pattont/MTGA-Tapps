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


def test_a_single_reliable_game_supplies_damage_and_pace_only(tmp_path):
    _path, conn = _db(tmp_path)
    for n in range(5):
        _game(conn, n, "Mixed", new=False, dealt=32, turns=2, attacks=1)
    _game(conn, 5, "Mixed", new=True, dealt=4)
    conn.execute("UPDATE game_participant_stats SET removal_played = 0")
    row = _rows(conn)["Mixed"]
    assert row["games"] == 6 and row["damage_games"] == 1
    assert row["avg_damage_dealt"] == 4
    assert row["damage_per_turn"] == 0.5
    assert row["aggression_profile"] == "Control"
    assert row["avg_attack_steps"] == 1.5
    profile = dashboard._interaction_deck_profile(conn, "1=1", [])
    assert profile["damage_games"] == 1
    assert profile["player"]["damage_dealt"] == profile["opponent"]["damage_taken"] == 4
    assert profile["player"]["attack_steps"] == 1.5


def test_unreliable_damage_is_missing_but_life_totals_survive(tmp_path):
    _path, conn = _db(tmp_path)
    _game(conn, 0, "Legacy", new=False, dealt=32)
    conn.execute("UPDATE game_participant_stats SET removal_played = 0, life_lost = 7")
    row = _rows(conn)["Legacy"]
    assert row["games"] == 1 and row["damage_games"] == 0
    assert row["aggression_profile"] is None and row["damage_per_turn"] is None
    assert row["avg_damage_dealt"] is None and row["avg_damage_taken"] is None
    profile = dashboard._interaction_deck_profile(conn, "1=1", [])
    assert profile["damage_games"] == 0
    for key in ("player", "opponent"):
        assert profile[key]["life_lost"] == 7
        for column in ("damage_dealt", "damage_taken", "self_damage"):
            assert profile[key][column] is None


def test_real_zero_damage_is_still_known(tmp_path):
    _path, conn = _db(tmp_path)
    _game(conn, 0, "Zero", new=True, dealt=0)
    conn.execute("UPDATE game_participant_stats SET damage_to_permanents = 0")
    row = _rows(conn)["Zero"]
    assert row["damage_games"] == 1 and row["avg_damage_dealt"] == 0
    assert row["damage_per_turn"] == 0 and row["aggression_profile"] == "Control"


def test_mixed_deck_keeps_total_games_and_averages_reliable_damage(tmp_path):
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


def test_reliable_damage_uses_event_based_cutoffs(tmp_path):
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


def test_losses_without_reliable_damage_stay_unknown(tmp_path):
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
    for seat in old:
        assert seat["damage_dealt"] is None
        assert seat["damage_taken"] is None
        assert seat["self_damage"] is None
        assert seat["attack_steps"] == 4
    assert new[0]["damage_dealt"] == new[1]["damage_taken"] == 10
    assert conn.execute(
        "SELECT damage_dealt FROM game_participant_stats WHERE participant_id = 'Deck-1:player'"
    ).fetchone() == (20,)


def test_missing_damage_columns_on_an_unmigrated_database(tmp_path, monkeypatch):
    path, conn = _db(tmp_path)
    _game(conn, 0, "Legacy", new=False, dealt=21)
    conn.execute("UPDATE game_participant_stats SET removal_played = 0")
    conn.commit()
    columns = dashboard._table_columns

    def before_recount(db, table):
        return columns(db, table) - {"damage_to_permanents", "life_paid"}

    monkeypatch.setattr(dashboard, "_table_columns", before_recount)
    assert _rows(conn)["Legacy"]["avg_damage_dealt"] is None
    assert dashboard._combat_split_rows(conn, "1=1", [])[0]["damage_games"] == 0
    assert dashboard._interaction_deck_profile(conn, "1=1", [])["player"]["self_damage"] is None
    assert dashboard.game_detail(path, "Legacy-0")["participant_stats"][1]["damage_taken"] is None
