"""scripts/deck_names_report.py: what the deck matcher names in a tracker
database, counted per game, read without writing a byte."""

import importlib.util
import json
from pathlib import Path

from mtga_tracker import deck_names
from tests.deck_names_fixtures import SAMPLE_FILE
from tests.test_deck_names_games import _game, _match, _store

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def _load_script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


deck_names_report = _load_script("deck_names_report")

#: Made-up red creatures the cards table knows, for a game only the makeup names.
GOBLINS = [f"Made-Up Goblin {n}" for n in range(1, 9)]


def _deck_file():
    return deck_names.parse_file(SAMPLE_FILE)


def _sources(list_=0, rule=0, role=0, makeup=0, none=0):
    return {"list": list_, "rule": rule, "role": role, "makeup": makeup, "none": none}


def _history(tmp_path):
    """A small made-up history; returns the database path (closed)."""
    store, conn = _store(tmp_path)
    conn.executemany(
        "INSERT INTO cards (name, primary_type, color_identity, mana_value, first_seen_at) "
        "VALUES (?, 'Creature', 'R', 1.0, '2026-11-01T00:00:00')",
        [(name,) for name in GOBLINS],
    )
    # Standard, ranked Bo1: a list name from three nonland cards.
    _match(conn, "M1", "Ladder")
    _game(
        conn,
        "g1",
        "M1",
        "2026-11-20T12:00:00",
        ["Ethereal Armor", "Audacity", "Sheltered by Ghosts", "Island"],
    )
    # Standard, ranked Bo3: two games, one name from the cards of both (five).
    _match(conn, "M2", "Traditional_Ladder")
    _game(conn, "g2", "M2", "2026-11-21T12:00:00", ["Ethereal Armor", "Audacity"])
    _game(
        conn,
        "g3",
        "M2",
        "2026-11-21T12:20:00",
        ["Sheltered by Ghosts", "Kayla's Reconstruction", "Shared Card"],
    )
    # Standard, unranked: a rule, a role and nothing.
    _match(conn, "M3", "Play")
    _game(
        conn,
        "g4",
        "M3",
        "2026-11-22T12:00:00",
        ["Guide of Souls", "Amped Raiders", "Galvanic Discharge", "Ocelot Pride"],
    )
    _match(conn, "M4", "Play")
    _game(
        conn,
        "g5",
        "M4",
        "2026-11-22T13:00:00",
        ["Heartfire Hero", "Emberheart Challenger", "Manifold Mouse"],
    )
    _match(conn, "M6", "Play")
    _game(conn, "g7", "M6", "2026-11-22T14:00:00", ["Opt", "Audacity"])
    # Standard, ranked: eight creatures no list, rule or role knows.
    _match(conn, "M5", "Ladder")
    _game(conn, "g6", "M5", "2026-11-23T12:00:00", GOBLINS)
    # Brawl: the role, coloured by the commander.
    _match(conn, "M7", "Brawl_Ladder")
    _game(
        conn,
        "g8",
        "M7",
        "2026-11-23T13:00:00",
        ["Heartfire Hero", "Emberheart Challenger", "Manifold Mouse"],
        commanders=["Zada, Hedron Grinder"],
    )
    # Limited: no pool.
    _match(conn, "M8", "PremierDraft_FDN_20261101")
    _game(conn, "g9", "M8", "2026-11-24T12:00:00", ["Ethereal Armor", "Audacity", "Opt"])
    # Standard before the list periods: left out by --since 2026-10-01.
    _match(conn, "M9", "Ladder")
    _game(
        conn,
        "g10",
        "M9",
        "2026-09-01T12:00:00",
        ["Ethereal Armor", "Audacity", "Sheltered by Ghosts"],
    )
    conn.commit()
    store.close()
    return tmp_path / "analytics.sqlite3"


def test_counts_per_pool_queue_cards_seen_and_names(tmp_path):
    db = _history(tmp_path)

    report = deck_names_report.build_report(db, _deck_file(), since="2026-10-01")

    assert report["games"] == 9
    assert report["no_pool"] == 1
    assert set(report["pools"]) == {"standard", "brawl"}
    standard = report["pools"]["standard"]
    # The Bo3 match's list name counts for both of its games.
    assert standard == {
        "games": 7,
        "has_data": True,
        "sources": _sources(list_=3, rule=1, role=1, makeup=1, none=1),
    }
    assert report["pools"]["brawl"] == {
        "games": 1,
        "has_data": True,
        "sources": _sources(role=1),
    }
    assert report["top_pool"] == "standard"
    assert report["queues"] == [
        {
            "format": "Play",
            "label": "Standard Best-of-1 (Unranked)",
            "games": 3,
            "sources": _sources(rule=1, role=1, none=1),
        },
        {
            "format": "Ladder",
            "label": "Standard Best-of-1 (Ranked)",
            "games": 2,
            "sources": _sources(list_=1, makeup=1),
        },
        {
            "format": "Traditional_Ladder",
            "label": "Standard Best-of-3 (Ranked)",
            "games": 2,
            "sources": _sources(list_=2),
        },
    ]
    # Cards seen are the match's (the Bo3's five), lands left out (g1's Island).
    assert report["cards_seen"] == {
        "0-2": {"games": 1, "sources": _sources(none=1)},
        "3-4": {"games": 3, "sources": _sources(list_=1, rule=1, role=1)},
        "5-7": {"games": 2, "sources": _sources(list_=2)},
        "8+": {"games": 1, "sources": _sources(makeup=1)},
    }
    assert report["names"] == [
        ("Mono-White Auras", 3),
        ("Mono-Red Aggro", 2),
        ("Boros Aggro", 1),
        ("Mardu Energy", 1),
    ]


def test_without_since_every_game_counts(tmp_path):
    db = _history(tmp_path)

    report = deck_names_report.build_report(db, _deck_file())

    assert report["games"] == 10
    # The September game falls before every period: nothing names it.
    assert report["pools"]["standard"]["games"] == 8
    assert report["pools"]["standard"]["sources"]["none"] == 2
    ladder = next(row for row in report["queues"] if row["format"] == "Ladder")
    assert ladder["games"] == 3


def test_since_counts_only_the_games_of_that_day_on(tmp_path):
    db = _history(tmp_path)

    report = deck_names_report.build_report(db, _deck_file(), since="2026-11-21")

    # g1 (the 20th) is out; the Bo3 is still named from its own games.
    assert report["pools"]["standard"]["games"] == 6
    assert report["pools"]["standard"]["sources"]["list"] == 2
    report = deck_names_report.build_report(db, _deck_file(), since="2026-11-24")
    assert report["games"] == 1
    assert report["no_pool"] == 1
    assert report["pools"] == {}
    assert report["top_pool"] is None
    assert report["queues"] == []
    assert report["names"] == []


def test_a_pool_the_file_has_no_data_for_is_flagged(tmp_path):
    db = _history(tmp_path)
    data = json.loads(json.dumps(SAMPLE_FILE))
    del data["formats"]["brawl"]

    report = deck_names_report.build_report(db, deck_names.parse_file(data), since="2026-10-01")

    assert report["pools"]["brawl"] == {
        "games": 1,
        "has_data": False,
        "sources": _sources(none=1),
    }


def test_reads_a_database_without_the_deck_match_columns_and_changes_nothing(tmp_path, capsys):
    import sqlite3

    db = _history(tmp_path)
    conn = sqlite3.connect(db)
    conn.execute("PRAGMA journal_mode = DELETE")
    for column in ("deck_match", "deck_match_source", "deck_match_period"):
        conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")
    conn.commit()
    conn.close()
    deck_path = tmp_path / "deck_names.json"
    deck_path.write_text(json.dumps(SAMPLE_FILE), encoding="utf-8")
    before = db.read_bytes()

    status = deck_names_report.main(
        ["--db", str(db), "--file", str(deck_path), "--since", "2026-10-01"]
    )

    assert status == 0
    assert db.read_bytes() == before
    out = capsys.readouterr().out
    assert "standard: 7 games" in out
    assert "no pool: 1 game" in out
    assert "Mono-White Auras" in out
    assert "Play (Standard Best-of-1 (Unranked))" in out


def test_the_file_in_use_when_none_is_given(tmp_path, monkeypatch, capsys):
    db = _history(tmp_path)
    monkeypatch.setattr(deck_names_report.deck_names_file, "current", _deck_file)

    assert deck_names_report.main(["--db", str(db)]) == 0
    assert "standard: 8 games" in capsys.readouterr().out

    monkeypatch.setattr(deck_names_report.deck_names_file, "current", lambda: None)
    assert deck_names_report.main(["--db", str(db)]) == 2


def test_a_bad_since_or_a_missing_database_is_refused(tmp_path, capsys):
    db = _history(tmp_path)
    deck_path = tmp_path / "deck_names.json"
    deck_path.write_text(json.dumps(SAMPLE_FILE), encoding="utf-8")

    assert deck_names_report.main(["--db", str(db), "--file", str(deck_path), "--since", "x"]) == 2
    missing = tmp_path / "missing.sqlite3"
    assert deck_names_report.main(["--db", str(missing), "--file", str(deck_path)]) == 2
    assert not missing.exists()


def test_since_in_another_iso_form_counts_from_that_date(tmp_path, capsys):
    """A --since Python reads as a date but in another form ("20261121") is
    compared in the stored form, so it counts the same games as 2026-11-21."""
    from datetime import date

    db = _history(tmp_path)
    deck_path = tmp_path / "deck_names.json"
    deck_path.write_text(json.dumps(SAMPLE_FILE), encoding="utf-8")
    args = ["--db", str(db), "--file", str(deck_path), "--since"]
    capsys.readouterr()  # the store's setup lines
    try:
        date.fromisoformat("20261121")
    except ValueError:  # Python before 3.11 reads only YYYY-MM-DD
        assert deck_names_report.main(args + ["20261121"]) == 2
        return

    assert deck_names_report.main(args + ["2026-11-21"]) == 0
    dashed = capsys.readouterr().out
    assert deck_names_report.main(args + ["20261121"]) == 0
    compact = capsys.readouterr().out
    assert compact == dashed
    assert "Games started on 2026-11-21 or later" in compact
    assert "standard: 6 games" in compact
