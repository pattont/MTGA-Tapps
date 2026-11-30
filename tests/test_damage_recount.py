"""Migration 42: recorded games' damage recounted from their replay rows."""

import json
import sqlite3

from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.damage_recount import recount_games

YOU, OPP = 1, 2


def _db(tmp_path):
    path = tmp_path / "recount.sqlite3"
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
    return conn


def _game(conn, game_id, *, recorded=True, old=(16, 16, 8, 2)):
    conn.execute(
        "INSERT INTO games (id, session_id, match_id, started_at, outcome, total_turns, "
        "replay_version) VALUES (?, 's', 'm', '2026-10-10T20:01:00', 'win', 8, ?)",
        (game_id, 2 if recorded else None),
    )
    for role, seat in (("player", YOU), ("opponent", OPP)):
        pid = f"{game_id}:{role}"
        conn.execute(
            "INSERT INTO participants (id, game_id, seat_id, role) VALUES (?, ?, ?, ?)",
            (pid, game_id, seat, role),
        )
        dealt, taken, lost, self_damage = old
        conn.execute(
            "INSERT INTO game_participant_stats (game_id, participant_id, damage_dealt, "
            "damage_taken, life_lost, self_damage) VALUES (?, ?, ?, ?, ?, ?)",
            (game_id, pid, dealt, taken, lost, self_damage),
        )


def _row(
    conn,
    game_id,
    time,
    subtype,
    *,
    kind=None,
    seat=None,
    controller=None,
    amount=0,
    payload=None,
    object_id=None,
    visible=0,
):
    conn.execute(
        "INSERT INTO game_events (session_id, game_id, event_time, event_type, event_subtype, "
        "seat_id, controller_seat, amount, payload_json, object_id, text, visible) "
        "VALUES ('s', ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)",
        (
            game_id,
            time,
            kind or ("life_loss" if subtype == "life" else None),
            subtype,
            seat,
            controller,
            amount,
            json.dumps(payload) if payload is not None else None,
            object_id,
            visible,
        ),
    )


def _stats(conn, game_id):
    rows = conn.execute(
        "SELECT p.role, s.damage_dealt, s.damage_taken, s.self_damage, s.damage_to_permanents, "
        "s.life_paid, s.life_lost FROM game_participant_stats s "
        "JOIN participants p ON p.id = s.participant_id WHERE s.game_id = ?",
        (game_id,),
    ).fetchall()
    return {row[0]: row[1:] for row in rows}


def test_a_recorded_game_is_recounted_from_its_rows(tmp_path):
    conn = _db(tmp_path)
    _game(conn, "g1")
    # A combat hit of 5 (stored twice the old way), with its life line.
    _row(
        conn,
        "g1",
        "t1",
        "damage",
        controller=YOU,
        amount=5,
        payload={"combat": True, "target_seat": OPP},
    )
    _row(conn, "g1", "t1", "life", seat=OPP, amount=-5, visible=1)
    # 3 to a creature, printed.
    _row(conn, "g1", "t2", "damage", controller=YOU, amount=3, payload={"combat": True}, visible=1)
    # The opponent's burn spell, 2 to your face.
    _row(
        conn,
        "g1",
        "t3",
        "damage",
        controller=OPP,
        amount=2,
        payload={"combat": False, "target_seat": YOU},
    )
    _row(conn, "g1", "t3", "life", seat=YOU, amount=-2, visible=1)
    # Your painland: 1 damage to yourself.
    _row(
        conn,
        "g1",
        "t4",
        "damage",
        controller=YOU,
        amount=1,
        payload={"combat": False, "target_seat": YOU},
    )
    _row(conn, "g1", "t4", "life", seat=YOU, amount=-1, visible=1)

    figures, skipped = recount_games(conn)
    assert skipped == {}
    assert figures["g1:player"] == {
        "damage_dealt": 5,
        "damage_taken": 2,
        "self_damage": 1,
        "damage_to_permanents": 3,
        "life_paid": 0,
        "game_id": "g1",
    }
    assert figures["g1:opponent"] == {
        "damage_dealt": 2,
        "damage_taken": 5,
        "self_damage": 0,
        "damage_to_permanents": 0,
        "life_paid": 0,
        "game_id": "g1",
    }


def test_life_paid_needs_the_loss_source(tmp_path):
    conn = _db(tmp_path)
    _game(conn, "g2")
    # Your land (object 40, controlled by you) costs 2 life, and the line names it.
    _row(conn, "g2", "t1", "move", kind="land", controller=YOU, object_id=40, visible=1)
    _row(conn, "g2", "t1", "life", seat=YOU, amount=-2, payload={"source_object_id": 40}, visible=1)
    # A drain the line names: the opponent's enchantment (object 50).
    _row(conn, "g2", "t2", "move", kind="zone", controller=OPP, object_id=50, visible=1)
    _row(conn, "g2", "t2", "life", seat=YOU, amount=-1, payload={"source_object_id": 50}, visible=1)
    _game(conn, "g3")
    # A loss without damage whose source nothing names.
    _row(conn, "g3", "t1", "life", seat=OPP, amount=-3, visible=1)

    figures, _skipped = recount_games(conn)
    assert figures["g2:player"]["life_paid"] == 2
    assert figures["g2:opponent"]["life_paid"] == 0
    # The damage figures are still exact; who paid is not known.
    assert figures["g3:opponent"]["life_paid"] is None
    assert figures["g3:opponent"]["damage_taken"] == 0
    assert figures["g3:player"]["life_paid"] == 0


def test_a_shock_land_payment_is_life_paid_by_the_row_after_it(tmp_path):
    """The tracker prints a shock land's payment just before the land play of
    the same message: the next row of the game, by the paying seat."""
    conn = _db(tmp_path)
    _game(conn, "g5")
    _row(conn, "g5", "t1", "life", seat=YOU, amount=-2, visible=1)
    _row(
        conn,
        "g5",
        "t1",
        "move",
        kind="land",
        seat=YOU,
        controller=YOU,
        visible=1,
        payload={"reason": "play_land", "name": "Watery Grave", "type": "Land"},
    )
    # The same second, the opponent's land comes in untapped for free; their own
    # earlier loss is not followed by their land play, so it stays unknown.
    _row(conn, "g5", "t2", "life", seat=OPP, amount=-1, visible=1)
    _row(
        conn,
        "g5",
        "t2",
        "move",
        kind="land",
        seat=YOU,
        controller=YOU,
        visible=1,
        payload={"reason": "play_land", "name": "Island", "type": "Land"},
    )
    figures, _skipped = recount_games(conn)
    assert figures["g5:player"]["life_paid"] == 2
    assert figures["g5:opponent"]["life_paid"] is None


def test_a_named_loss_takes_its_own_source_s_damage_first(tmp_path):
    """In one second the opponent's burn hits you for 3 and you pay 2 to your own
    card: the 2 is life paid whichever row comes first."""
    conn = _db(tmp_path)
    _game(conn, "g6")
    _row(conn, "g6", "t1", "move", kind="zone", controller=OPP, object_id=70, visible=1)
    _row(conn, "g6", "t1", "move", kind="zone", controller=YOU, object_id=40, visible=1)
    _row(conn, "g6", "t2", "life", seat=YOU, amount=-3, payload={"source_object_id": 70}, visible=1)
    _row(conn, "g6", "t2", "life", seat=YOU, amount=-2, payload={"source_object_id": 40}, visible=1)
    _row(
        conn,
        "g6",
        "t2",
        "damage",
        controller=OPP,
        amount=3,
        object_id=70,
        payload={"combat": False, "target_seat": YOU},
    )
    figures, _skipped = recount_games(conn)
    assert figures["g6:player"]["life_paid"] == 2
    assert figures["g6:player"]["damage_taken"] == 3
    assert figures["g6:opponent"]["damage_dealt"] == 3


def test_the_write_uses_the_game_and_participant_index(tmp_path):
    from mtga_tracker.damage_recount import UPDATE_SQL

    conn = _db(tmp_path)
    plan = " ".join(
        str(row[-1]) for row in conn.execute("EXPLAIN QUERY PLAN " + UPDATE_SQL, (0,) * 7)
    )
    assert "USING INDEX" in plan and "game_id=? AND participant_id=?" in plan


def test_a_damage_row_without_a_controller_leaves_the_game_as_it_was(tmp_path):
    conn = _db(tmp_path)
    _game(conn, "g4")
    _row(conn, "g4", "t1", "damage", controller=None, amount=3, payload={"target_seat": OPP})
    figures, skipped = recount_games(conn)
    assert "g4:player" not in figures
    assert skipped == {"g4": "a damage row without its source's controller"}


def test_the_migration_rewrites_recorded_games_and_leaves_older_ones(tmp_path):
    conn = _db(tmp_path)
    _game(conn, "new")
    _row(
        conn,
        "new",
        "t1",
        "damage",
        controller=YOU,
        amount=4,
        payload={"combat": True, "target_seat": OPP},
    )
    _row(conn, "new", "t1", "life", seat=OPP, amount=-4, visible=1)
    _game(conn, "old", recorded=False)
    conn.commit()

    AnalyticsStore._migrate_v42_damage_from_annotations(conn)

    assert _stats(conn, "new")["player"] == (4, 0, 0, 0, 0, 8)
    assert _stats(conn, "new")["opponent"] == (0, 4, 0, 0, 0, 8)
    # Counted the old way: the stored numbers stay, the new columns stay NULL.
    assert _stats(conn, "old")["player"] == (16, 16, 2, None, None, 8)


def test_the_migration_adds_its_columns_to_an_older_database(tmp_path):
    conn = sqlite3.connect(tmp_path / "older.sqlite3")
    conn.execute(
        "CREATE TABLE game_participant_stats (id INTEGER PRIMARY KEY, game_id TEXT, "
        "participant_id TEXT, damage_dealt INTEGER, damage_taken INTEGER, self_damage INTEGER)"
    )
    conn.execute("CREATE TABLE game_events (id INTEGER PRIMARY KEY, game_id TEXT)")
    conn.execute("CREATE TABLE games (id TEXT PRIMARY KEY)")
    AnalyticsStore._migrate_v42_damage_from_annotations(conn)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(game_participant_stats)")}
    assert {"damage_to_permanents", "life_paid"} <= columns
