import sqlite3
from datetime import datetime

import pytest

from mtga_tracker import deck_names, ladder_meta, personal_meta
from tests.test_review import _db, _g
from tests.test_sideboard_plans import _request


def _sample(size=1):
    return dict(
        best_of=size,
        start=datetime(2026, 12, 1, 10).astimezone().isoformat(),
        through=datetime(2026, 12, 3, 16).astimezone().isoformat(),
        counts={
            "Orzhov Lifegain": [1, 0, 5, 0],
            "Azorius Lifegain": [0, 0, 3, 0],
            "Boros Auras": [0, 0, 10, 0],
            "": [0, 0, 2, 0],
        },
    )


def _file(samples):
    return deck_names.parse_file(
        dict(schema=1, built="2026-12-03", formats={"standard": dict(ladder=samples)})
    )


def test_reader():
    assert not _file([]).formats["standard"].ladder
    for bad in (
        [_sample(), _sample()],
        [dict(_sample(), counts={"x": [1, True, 2, 3]})],
        [dict(_sample(), counts={"x": [1, -2, 3, 4]})],
        [_sample(2)],
    ):
        with pytest.raises(deck_names.DeckFileError):
            _file(bad)
    assert ladder_meta._bundled().formats["standard"].ladder


@pytest.fixture
def ranked(tmp_path, monkeypatch):
    monkeypatch.setattr(ladder_meta, "_bundled", lambda: _file([_sample(), _sample(3)]))
    monkeypatch.setattr(ladder_meta.deck_names_file, "current", lambda: None)
    trad = dict(match="trad", fmt="Traditional_Ladder", best_of=3)
    db = _db(
        tmp_path,
        [
            _g("old", "2026-12-01T09:59:59"),
            _g("a", "2026-12-01T10:00:00", "win"),
            _g("b", "2026-12-01T12:00:00", opp=None),
            _g("c", "2026-12-01T13:00:00", opp="Mono-Red Burn"),
            _g("casual", "2026-12-01T13:00:00", fmt="Play"),
            _g("t1", "2026-12-01T14:00:00", "win", **trad),
            _g("t2", "2026-12-01T14:10:00", "win", number=2, **trad),
            _g("p", "2026-12-02T11:00:00"),
            _g("new", "2026-12-03T16:00:01"),
        ],
    )
    with sqlite3.connect(db) as conn:
        conn.executemany(
            "INSERT INTO rank_snapshots (session_id, captured_at, rank_class, rank_format, "
            "season_ordinal, rank_level, rank_step, rank_steps) VALUES ('s', ?, ?, 'constructed', 1, 1, 3, 6)",
            [
                ("2026-12-01T08:00:00", "Gold"),
                ("2026-12-02T10:00:00", "Diamond"),
                ("2026-12-03T10:00:00", "Gold"),
            ],
        )
    return db


def test_ranked_only_counts_all_encounters_and_distinguishes_no_data(ranked):
    path = personal_meta.PATH + "?comparison=ladder&queue=ranked&rank=Gold"
    status, result = _request(ranked, "GET", path)
    assert status == 200
    assert result["current"] == dict(games=3, wins=1, losses=2)
    assert result["unnamed"] == 1
    assert result["ladder_total"] == 20 and result["other"] == 2
    rows = {row["group"]: row for row in result["rows"]}
    assert rows["Lifegain"]["difference"] == -6.7
    assert rows["Lifegain"]["ladder_share"] == 40
    assert rows["Burn"]["ladder_share"] is None
    assert rows["Auras"]["share"] == 0
    _, result = _request(ranked, "GET", path + "&deck=missing")
    assert all(row["difference"] is None and row["share"] is None for row in result["rows"])
    _, result = _request(ranked, "GET", path.replace("meta?", "meta/unnamed?"))
    assert [game["game_id"] for game in result["games"]] == ["b"]


def test_match_result_and_incompatible_scopes(ranked):
    path = personal_meta.PATH + "?comparison=ladder&raw_format="
    _, result = _request(ranked, "GET", path + "Traditional_Ladder")
    assert result["current"] == dict(games=1, wins=1, losses=0)
    with sqlite3.connect(ranked) as conn:
        conn.execute("UPDATE matches SET match_result='loss' WHERE id='trad'")
    _, result = _request(ranked, "GET", path + "Traditional_Ladder&queue=ranked")
    assert result["current"] == dict(games=1, wins=0, losses=1)
    for value in ["Play", "Ladder&since=2026-12-04", "Historic_Ladder"]:
        assert "message" in _request(ranked, "GET", path + value)[1]
