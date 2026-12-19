"""Only simulated collections and memory. No running Arena client needed."""

import csv
import json
import sqlite3
import struct
from http.client import HTTPConnection
from threading import Thread

import pytest

from mtga_tracker import collection_api as api, collection_export, collection_snapshot, crafting
from mtga_tracker import dashboard, settings_api


@pytest.fixture
def history(tmp_path, monkeypatch):
    db = tmp_path / "history.sqlite3"
    with sqlite3.connect(db) as conn:
        conn.executescript(
            """
            CREATE TABLE games (ended_at TEXT);
            INSERT INTO games VALUES (NULL);
            CREATE TABLE live_status (id INTEGER, in_game INTEGER);
            INSERT INTO live_status VALUES (1, 0);
        """
        )
    monkeypatch.setattr(api, "_JOBS", {})
    monkeypatch.setattr(api, "_SCAN_CACHE", {"collection": None, "at": 0.0})
    monkeypatch.setattr(api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(api, "_arena_card_db_path", lambda: None)
    monkeypatch.setattr(collection_export, "token_arena_ids", lambda _p: {6})
    monkeypatch.setattr(api, "_scan", lambda *_: {1: 2, 2: 2, 3: 1, 4: 1, 5: 1, 6: 4})
    cards = {
        1: ("Opt", "ONE", "1"),
        2: ("A-Opt", "ONE", "2"),
        3: ("Opt", "TWO", "3"),
        4: ("Left", "SET", "4"),
        6: ("Token", "ONE", "6"),
    }
    monkeypatch.setattr(api, "_load_metadata", lambda _: (cards, {2: 1}, True))
    return db


def run(db, fmt="scan"):
    api._run_export("job", db, fmt, refresh=fmt == "scan", progress=lambda _: None)


def test_scan_survives_restart_without_export_and_sends_only_open_cards(history, monkeypatch):
    run(history)
    assert not (history.parent / "exports").exists()
    monkeypatch.setattr(api, "_SCAN_CACHE", {})
    monkeypatch.setattr(api, "_scan", lambda *_: pytest.fail("unexpected scan"))
    names = ["A-Opt", "Left // Right", "Token", "New"]
    snapshot = crafting.inputs(history, iter(names))["collection"]
    assert snapshot["owned"] == dict(zip(names, [3, 1, 0, 0]))
    assert snapshot["unmapped"] == 1
    assert crafting.inputs(history.parent / "other", names)["collection"] is None


def test_fresh_export_updates_snapshot_but_cached_export_keeps_scan_time(history, monkeypatch):
    run(history, "txt")
    assert list((history.parent / "exports").glob("*.txt"))
    first = collection_snapshot.for_deck(history, ["Opt"])
    assert first["owned"] == {"Opt": 3}
    monkeypatch.setattr(api, "_scan", lambda *_: {1: 1})
    run(history, "csv")
    assert collection_snapshot.for_deck(history, ["Opt"]) == first
    run(history)
    assert collection_snapshot.for_deck(history, ["Opt"])["owned"] == {"Opt": 1}


def test_failed_scan_keeps_previous_counts(history, monkeypatch):
    run(history)
    first = collection_snapshot.for_deck(history, ["Opt"])
    with monkeypatch.context() as patch:
        patch.setattr(api, "_load_metadata", lambda _: ({1: ("Opt", "", "")}, {}, False))
        with pytest.raises(api._ExportError, match="unavailable"):
            run(history)

    def fail(*args):
        raise OSError("disk full")

    monkeypatch.setattr(collection_snapshot.os, "replace", fail)
    with pytest.raises(api._ExportError, match="disk full"):
        run(history)
    assert collection_snapshot.for_deck(history, ["Opt"]) == first
    collection_snapshot._path(history).write_text('{"owned":{}}')
    assert collection_snapshot.for_deck(history, ["Opt"]) is None


def test_scan_rejects_game_and_duplicate_job(history, monkeypatch):
    with sqlite3.connect(history) as conn:
        conn.execute("UPDATE live_status SET in_game=1")
    monkeypatch.setattr(api, "_scan", lambda *_: pytest.fail("unexpected scan"))
    with pytest.raises(api._ExportError, match="Finish your game"):
        run(history)
    monkeypatch.setattr(settings_api, "_platform_info", lambda: {"collection_export": True})
    api._JOBS["x"] = {"state": "running", "created": api.time.time()}
    assert api.handle_post("/api/collection/scan", {"confirm": True}, history)[0] == 409


def test_scan_requires_local_json_and_explicit_confirmation(history, monkeypatch):
    monkeypatch.setattr(api, "_scan", lambda *_: pytest.fail("unexpected scan"))
    server = dashboard.create_dashboard_server(port=0, db_path=history)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        for origin, kind, body, expected in [
            ("https://example.com", "application/json", '{"confirm":true}', 403),
            ("null", "application/json", '{"confirm":true}', 403),
            ("http://localhost", "text/plain", '{"confirm":true}', 403),
            ("http://localhost", "application/json", "{}", 400),
        ]:
            conn = HTTPConnection(*server.server_address)
            conn.request(
                "POST", "/api/collection/scan", body, {"Origin": origin, "Content-Type": kind}
            )
            response = conn.getresponse()
            response.read()
            conn.close()
            assert response.status == expected
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


def test_scan_reports_duration_without_an_export(history):
    api._JOBS["job"] = {"started_at": api.time.monotonic() - 10}
    run(history)
    assert api._JOBS["job"]["state"] == "done"
    assert api._JOBS["job"]["duration_seconds"] >= 10


def test_export_reports_skipped_cards_but_counts_linked_ids(history, monkeypatch):
    api._JOBS["job"] = {}
    monkeypatch.setattr(api, "_load_metadata", lambda _: ({1: ("Opt", "ONE", "1")}, {2: 1}, True))
    run(history, "csv")
    # 2 folded into 1 without a separate name, 6 a token, only 3–5 missing.
    assert "skipped 3 collection entries" in api._JOBS["job"]["warning"]
    assert collection_snapshot.for_deck(history, ["Opt"])["unmapped"] == 3


@pytest.mark.parametrize("fmt", ["csv", "archidekt", "json", "txt"])
def test_fresh_scan_and_export_agree_despite_larger_decoy_tables(history, monkeypatch, fmt):
    ce = collection_export
    owned = {aid: 1 + aid % 4 for aid in range(90000, 91000)}
    tokens = set(range(91000, 91100))
    tables = [
        dict(list(owned.items())[:60]),  # a deck with the player's cards
        dict.fromkeys(range(90000, 91200), 39),  # unrelated counters
        dict.fromkeys(range(90000, 91100), 3),  # includes tokens
        owned,
    ]

    class Memory:
        def readable_regions(self):
            for index, table in enumerate(tables):
                yield index, 8 * len(table)

        def read_bytes(self, index, size):
            return b"".join(struct.pack("<II", k, v) for k, v in tables[index].items())

    anchors = [ce.Anchor(key, 4) for key in range(90000, 90004)]
    monkeypatch.setattr(ce, "derive_anchors", lambda _: anchors)
    monkeypatch.setattr(ce, "known_arena_ids", lambda _: set(owned))
    monkeypatch.setattr(ce, "token_arena_ids", lambda _: tokens)
    metadata = {k: (f"Card {k}", "SET", str(k)) for k in range(90000, 91200)}
    monkeypatch.setattr(api, "_load_metadata", lambda _: (metadata, {}, True))
    monkeypatch.setattr(
        ce, "resolve_scryfall_ids", lambda *args, **kwargs: {f"set|{k}": f"id-{k}" for k in owned}
    )

    def scan(db, progress):
        result = ce.scan_collection(None, memory=Memory(), progress=progress, token_ids=tokens)
        assert result == owned
        return result

    monkeypatch.setattr(api, "_scan", scan)
    run(history)
    expected = {f"Card {k}": v for k, v in owned.items()}
    assert collection_snapshot.for_deck(history, expected)["owned"] == expected
    api._JOBS["job"] = {}
    api._run_export("job", history, fmt, refresh=True, progress=lambda _: None)
    job = api._JOBS["job"]
    assert job["warning"] is None
    assert job["total"] == sum(owned.values())
    with (history.parent / "exports" / job["file"]).open(encoding="utf-8", newline="") as file:
        if fmt == "json":
            assert {r["name"]: r["count"] for r in json.load(file)["cards"]} == expected
        elif fmt == "txt":
            assert file.read().splitlines() == [f"{v} Card {k} (SET) {k}" for k, v in owned.items()]
        else:
            rows = list(csv.DictReader(file))
            column = "Count" if fmt == "csv" else "Quantity"
            assert {r["Name"]: int(r[column]) for r in rows} == expected
            if fmt == "archidekt":
                assert all(r["Scryfall ID"] == f"id-{r['Collector Number']}" for r in rows)
