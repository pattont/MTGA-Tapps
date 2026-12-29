from collections import Counter
import sqlite3
from contextlib import closing

import pytest

from mtga_tracker import tracker
from mtga_tracker.log_parser import MTGALogParser
from scripts.check_packaged_tracker import SAVED_GAME_SQL
from scripts.parser_validation.fixture import game
from scripts.parser_validation.simulation import bursts, running_reader, simulate
from scripts.simulate_gameplay import evaluate
from test_parser_startup import gre, start


def test_capture_and_replay_during_rotation(tmp_path):
    source = tmp_path / "archived.log"
    data = b"".join(game())
    source.write_bytes(data)
    assert b"".join(bursts(source)) == data
    seen = set()
    result = simulate(source, tmp_path, seen_games=seen)
    assert source.read_bytes() == data
    assert not evaluate(result, 1, 0, True)
    assert result["rotations"] == result["http_games"] == result["games"] == 1
    assert result["compared_game_opening_hand_cards"] == 7
    assert result["feed_reads"] and result["overlay_reads"]
    assert result["visible"] == 2
    assert seen == {("offline-match", 1)}
    copy = tmp_path / "copy"
    copy.mkdir()
    repeated = simulate(source, copy, seen_games=seen)
    assert evaluate(repeated, 1, 0, True) == {"error_duplicate_game": 1}


def test_package_check_waits_for_the_opening_hand_transaction(tmp_path, monkeypatch):
    path = tmp_path / "Player.log"
    path.touch()
    db = tmp_path / "mtga_tracker.sqlite3"
    monkeypatch.setattr(tracker, "DATA_DIR", tmp_path)
    snapshots = []

    def observe():
        with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
            snapshots.append(
                (
                    conn.execute(
                        "SELECT outcome FROM games WHERE replay_version>=1 AND EXISTS "
                        "(SELECT 1 FROM live_status WHERE in_game=0 AND last_game_json IS NOT NULL)"
                    ).fetchone(),
                    conn.execute(SAVED_GAME_SQL).fetchone(),
                    conn.execute("SELECT count(*) FROM game_opening_hand_cards").fetchone()[0],
                )
            )

    with running_reader(path, db, False) as (reader, wait):
        persist = reader._persist_game_detail_analytics

        def before_commit(*args):
            persist(*args)
            observe()  # A separate reader still sees only the core transaction.

        monkeypatch.setattr(reader, "_persist_game_detail_analytics", before_commit)
        path.write_bytes(b"".join(game()))
        wait(path.stat().st_size)
    observe()
    assert snapshots == [(("win",), None, 0), (("win",), (1,), 7)]


def test_release_check_rejects_empty_partial_or_broken_runs():
    counts = Counter(
        games=101, checked_sideboards=8, delayed_writes=1, rotations=1, in_game_reads=1
    )
    assert not evaluate(counts, 101, 8, True)
    for key in counts:
        assert evaluate(counts - Counter({key: 1}), 101, 8, True)
    counts["error_missing"] = 1
    assert evaluate(counts, 101, 8, True) == {"error_missing": 1}


@pytest.mark.parametrize(
    "match,number,seats,expected",
    [
        ("match", 2, [2], 2),
        ("match", 2, [1], None),
        ("match", 2, [1, 2], None),
        ("match", 2, [], None),
        ("match", 3, [2], None),
        ("other", 2, [2], None),
    ],
)
def test_continuation_needs_matching_new_seat(
    tmp_path, monkeypatch, match, number, seats, expected
):
    path = tmp_path / "Player.log"
    path.touch()
    monkeypatch.setattr(tracker, "DATA_DIR", tmp_path)
    reader = tracker.CardTracker(log_parser=MTGALogParser(str(path)))
    state = reader.game_state
    state.in_match = state.match_complete = True
    state.player_seat_id = 2
    state.game_number = 1
    state.arena_match_id = "match"
    msg = start(number, match)
    msg["systemSeatIds"] = seats
    line = gre(msg).decode()
    assert reader._confirmed_continuation_seat(line) == expected
    if match == "match" and number == 2:
        reader._check_game_start(line)
        assert reader.game_state.player_seat_id == expected
    reader.analytics.close()


def test_restart_with_interrupted_opening_write(tmp_path, monkeypatch):
    path = tmp_path / "Player.log"
    path.touch()
    db = tmp_path / "mtga_tracker.sqlite3"
    monkeypatch.setattr(tracker, "DATA_DIR", tmp_path)
    opening, draw, end = game()
    # A file writer stalls during the first turn. Restart only the scratch reader.
    with running_reader(path, db, False) as (_, wait):
        path.write_bytes(opening + draw[:-15])
        wait(path.stat().st_size)
    with running_reader(path, db, False) as (_, wait):
        with path.open("ab") as handle:
            handle.write(draw[-15:] + end)
        wait(path.stat().st_size)
    with closing(sqlite3.connect(db)) as conn:
        assert conn.execute("SELECT outcome FROM games").fetchall() == [("win",)]
        assert conn.execute(
            "SELECT COUNT(*) FROM game_events WHERE event_type='draw'"
        ).fetchone() == (1,)
