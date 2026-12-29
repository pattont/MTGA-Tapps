"""Independent outcome catalogs, including upgrades and merges from older trackers."""

import sqlite3

import pytest

from mtga_tracker import backup, dashboard, review_edits, review_store
from mtga_tracker.analytics import AnalyticsStore
from tests.test_review import _before_migration_51, _pick, _wins
from tests.test_review_reasons import _edit, _listed, _options, _picked


def _shared(path):
    _before_migration_51(path)
    with sqlite3.connect(path) as conn:
        review_store.add_edit_tables(conn)
        conn.execute("INSERT INTO schema_migrations VALUES (51,datetime('now'))")
        conn.executemany(
            "INSERT INTO review_reasons(label,side,hidden_loss,hidden_win,created_at) VALUES (?,?,?,?,'old')",
            [
                ("Great Game", "loss", 0, 1),
                ("Wins only", "win", 1, 0),
                ("Unused", "both", 0, 0),
                ("Hidden win", "loss", 1, 1),
                ("Known win", "win", 1, 1),
                ("No history", "loss", 1, 1),
            ],
        )
        conn.execute(
            "INSERT INTO review_builtin_reasons VALUES ('Play sequencing','Timing',0,1,0,'old')"
        )
        conn.execute(
            "INSERT INTO review_reason_renames VALUES ('goodgame','Good game','Great Game','old')"
        )
        conn.executemany(
            "INSERT INTO game_reasons VALUES (?,?,'old')",
            [
                ("w1", "Great Game"),
                ("a1", "Great Game"),
                ("w2", "Hidden win"),
                ("a3", "Timing"),
                ("w2", "Timing"),
            ],
        )


def test_upgrade_preserves_usage_switches_and_rules(tmp_path):
    path = _wins(tmp_path)
    _shared(path)
    assert not review_edits.reasons_body(path)["editable"]
    _edit(path, {"label": "Great Game", "delete": True}, 409)
    for _ in range(2):
        AnalyticsStore(path).connect().close()
    losses, wins = _options(path), _options(path, "win")
    assert "Wins only" not in losses and "Wins only" in wins
    assert "Known win" not in losses and wins["Known win"]["hidden"]
    assert "Hidden win" not in losses and wins["Hidden win"]["hidden"]
    for side in (losses, wins):
        assert not side["Unused"]["hidden"] and side["No history"]["hidden"]
    for label in ("Great Game", "Timing"):
        assert wins[label]["hidden"] and not losses[label]["hidden"]
    _edit(path, {"label": "Great Game", "side": "win", "rename_to": "Great finish"})
    assert _picked(path, "w1", "a1") == {"w1": ["Great finish"], "a1": ["Great Game"]}
    with sqlite3.connect(path) as conn:
        assert review_edits.renames(conn, "win")["goodgame"] == "Great finish"
        assert review_edits.renames(conn, "loss")["goodgame"] == "Great Game"
        assert conn.execute("SELECT DISTINCT created_at FROM game_reasons").fetchall() == [("old",)]


@pytest.mark.parametrize("label", ["Great Game", "Play sequencing"])
def test_edit_delete_and_undo_only_affect_one_list(tmp_path, label):
    path = _wins(tmp_path)
    for side, game in [("win", "w1"), ("loss", "a1")]:
        _edit(path, {"label": label, "side": side})
        _pick(path, game, label)
    _edit(path, {"label": label, "side": "win", "rename_to": "Great win"}, 409)
    _edit(path, {"label": label, "side": "win", "rename_to": "Great win", "merge": True})
    assert _picked(path, "a1", "w1") == {"a1": [label], "w1": ["Great win"]}
    token = _edit(path, {"label": label, "delete": True})["removed"]["undo"]
    _edit(path, {"label": "Great win", "side": "win", "rename_to": "Close call"})
    _edit(path, {"undo": token})
    assert _picked(path, "a1", "w1") == {"a1": [label], "w1": ["Close call"]}
    with sqlite3.connect(path) as conn:
        assert review_edits.renames(conn, "win")[review_store.fold(label)] == "Close call"
        assert review_edits.renames(conn) == {}


def test_same_name_as_opposite_starter_and_separate_limits(tmp_path, monkeypatch):
    path = _wins(tmp_path)
    monkeypatch.setattr(review_edits, "MAX_OWN_REASONS", 1)
    for side, label in [("loss", "Played well"), ("win", "Tilted")]:
        assert _edit(path, {"label": label, "side": side})["reason"]["own"]
        assert not _edit(path, {"label": label.upper() + "!", "side": side})["created"]
        _edit(path, {"label": "extra", "side": side}, 400)
    _edit(path, {"label": "Tilted", "side": "win", "hidden": True})
    assert not _listed(path)["Tilted"]["hidden_loss"]
    assert _listed(path, "win")["Tilted"]["hidden_win"]
    _edit(path, {"label": "Flood", "side": "win", "delete": True}, 404)


@pytest.mark.parametrize("legacy", [False, True])
def test_backup_uses_each_games_list_and_local_rules(tmp_path, legacy):
    local = _wins(tmp_path)
    other = tmp_path / "other"
    other.mkdir()
    source = _wins(other)
    _shared(source)
    if not legacy:
        AnalyticsStore(source).connect().close()
    for side in ["win", "loss"]:
        _edit(local, {"label": "Great Game", "side": side})
    _edit(local, {"label": "Great Game", "side": "win", "delete": True})
    _edit(local, {"label": "Great Game", "rename_to": "Close loss"})
    _edit(local, {"label": "Play sequencing", "side": "win", "rename_to": "Sequence"})
    before = dashboard._analytics_fingerprint(local)
    with sqlite3.connect(local) as conn:
        backup.merge_snapshot_into(conn, source)
        assert backup.merge_snapshot_into(conn, source)["game_reasons"] == 0
    assert dashboard._analytics_fingerprint(local) != before
    assert _picked(local, "a1", "a3", "w1", "w2") == {
        "a1": ["Close loss"],
        "a3": ["Timing"],
        "w2": ["Sequence", "Hidden win"],
    }
    assert "Great Game" not in _options(local, "win")


def test_older_backup_restores_a_game_from_before_a_shared_rename(tmp_path):
    local = _wins(tmp_path)
    _shared(local)
    with sqlite3.connect(local) as conn:
        conn.execute("DELETE FROM game_reasons WHERE game_id='w1'")
    AnalyticsStore(local).connect().close()
    assert "Great Game" not in _options(local, "win")
    other = tmp_path / "other"
    other.mkdir()
    source = _wins(other)
    _edit(source, {"label": "Good game", "side": "win"})
    _pick(source, "w1", "Good game")
    with sqlite3.connect(local) as conn:
        backup.merge_snapshot_into(conn, source)
        assert backup.merge_snapshot_into(conn, source)["review_reasons"] == 0
    assert _options(local, "win")["Great Game"]["hidden"]
    assert not _options(local)["Great Game"]["hidden"]
    assert _picked(local, "w1") == {"w1": ["Great Game"]}
