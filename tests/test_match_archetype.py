import sqlite3

from mtga_tracker import dashboard, deck_names_games, match_archetype
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.matchup_sideboard import matchup_sideboard
from tests.test_matchup_sideboard import BO3, _build, _game


def _history(tmp_path):
    games = [_game(1, "win"), _game(2, "loss", 0), _game(3, "win")]
    path = _build(tmp_path, [("series", BO3, 3, "2026-06-02", games)])
    with sqlite3.connect(path) as conn:
        conn.execute("UPDATE participants SET deck_match=NULL, deck_match_source='none'")
        conn.executemany(
            "UPDATE games SET total_turns=? WHERE game_number=?", [(17, 1), (17, 2), (23, 3)]
        )
        conn.execute("UPDATE participants SET mulligans=1 WHERE id='p-series-2'")
        conn.execute("UPDATE participants SET mulligans=0 WHERE id='p-series-1'")
    return path


def _labels(conn):
    return conn.execute(
        "SELECT deck_archetype, deck_ai_original FROM participants "
        "WHERE role='opponent' ORDER BY game_id"
    ).fetchall()


def test_migration_agrees_with_sideboard_without_discarding_guesses(tmp_path):
    path = _history(tmp_path)
    with sqlite3.connect(path) as conn:
        conn.execute("ALTER TABLE participants DROP COLUMN deck_ai_original")
        conn.execute("DELETE FROM schema_migrations WHERE version=55")
        conn.executemany(
            "UPDATE participants SET deck_archetype=? WHERE id=?",
            [
                ("4c Control", "o-series-1"),
                ("5c Superfriends", "o-series-2"),
                ("5c Ramp", "o-series-3"),
            ],
        )
        AnalyticsStore.apply_pending_migrations(conn)
        match_archetype.reconcile(conn)
        assert _labels(conn) == [
            ("4c Control", None),
            ("4c Control", "5c Superfriends"),
            ("4c Control", "5c Ramp"),
        ]
    detail = dashboard.matchup_detail(path, group="4c Control", deck="Golgari Midrange")
    assert (detail["games"], detail["wins"], detail["losses"]) == (3, 2, 1)
    assert detail["insights"] == {
        "avg_turns": 19.0,
        "turn_games": 3,
        "mulliganed": 1,
        "mulligan_games": 2,
    }
    assert detail["plan_group"] == "4c Control"
    guide = matchup_sideboard(path, deck="Golgari Midrange", group="4c Control")
    assert guide["post_games"] == 2


def test_late_reply_uses_game_order_and_preserves_manual_correction(tmp_path):
    with sqlite3.connect(_history(tmp_path)) as conn:
        conn.execute("UPDATE participants SET deck_archetype='5c Ramp' WHERE id='o-series-3'")
        match_archetype.reconcile(conn, "series-3")
        assert _labels(conn)[0] == ("5c Ramp", "")
        conn.execute(
            "UPDATE participants SET deck_archetype='4c Control', deck_ai_original=NULL "
            "WHERE id='o-series-2'"
        )
        conn.execute(
            "UPDATE participants SET deck_match_source='user', deck_match='My choice' "
            "WHERE id='o-series-1'"
        )
        deck_names_games.name_game(conn, "series-2", None)
        assert _labels(conn) == [
            ("4c Control", ""),
            ("4c Control", None),
            ("4c Control", "5c Ramp"),
        ]
        assert (
            conn.execute("SELECT deck_match FROM participants WHERE id='o-series-2'").fetchone()[0]
            == "My choice"
        )
