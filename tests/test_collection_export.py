"""Tests for the collection exporter's pure core and format writers.

The memory readers themselves need a running MTGA process and can only be
smoke-tested on a real machine; everything reachable without process access —
block extraction, scoring/validation, anchor derivation, aggregation, and the
three writers — is covered here with synthetic inputs.
"""

import json
import sqlite3
import struct

import pytest

from mtga_tracker import collection_export as ce


def _pack_pairs(pairs):
    return b"".join(struct.pack("<II", k, v) for k, v in pairs)


def test_extract_blocks_finds_a_clean_stride2_block():
    pairs = [(2000 + i, (i % 4) + 1) for i in range(80)]
    data = b"\x00" * 40 + _pack_pairs(pairs) + b"\xff" * 400
    blocks = ce.extract_blocks(data)
    assert blocks
    biggest = max(blocks, key=lambda b: len(b[0]))
    block, dupes = biggest
    assert len(block) == 80
    assert dupes == 0
    assert block[2000] == 1


def test_extract_blocks_counts_duplicates_as_dirty_signal():
    # 55 distinct ids (clears MIN_BLOCK_SIZE) with 8 of them repeated once.
    pairs = [(3000 + i, 4) for i in range(55)] + [(3000 + i, 4) for i in range(8)]
    data = _pack_pairs(pairs)
    blocks = ce.extract_blocks(data)
    dirty = max(blocks, key=lambda b: b[1])
    assert len(dirty[0]) >= ce.MIN_BLOCK_SIZE
    assert dirty[1] == 8


def test_extract_blocks_ignores_out_of_range_pairs():
    # ids/quantities outside the plausible windows never form a block.
    pairs = [(10, 9999) for _ in range(200)]
    assert ce.extract_blocks(_pack_pairs(pairs)) == []


def test_score_and_validate_prefers_the_known_heavy_block():
    known = set(range(2000, 2400))
    clean = {i: 4 for i in range(2000, 2300)}  # 300 known ids
    junk = {i: 1 for i in range(500000, 500160)}  # 160 unknown ids
    anchors = [ce.Anchor(2000, 4), ce.Anchor(2001, 4)]
    result = ce.score_and_validate([(clean, 0), (junk, 0)], anchors, known)
    assert result == clean


def test_score_and_validate_rejects_low_known_ratio():
    known = set(range(2000, 2005))
    mostly_unknown = {i: 1 for i in range(400000, 400060)}
    assert ce.score_and_validate([(mostly_unknown, 0)], [], known) is None


def test_score_and_validate_rejects_high_duplicates():
    known = set(range(2000, 2400))
    block = {i: 4 for i in range(2000, 2300)}
    # duplicates far above the 5%/25 threshold
    assert ce.score_and_validate([(block, 999)], [], known) is None


def test_score_and_validate_accepts_low_known_ratio_when_anchors_cluster():
    # The real-collection shape: a big block that's mostly cards the tracker
    # has NEVER seen played (low known-ratio), but with several of the
    # player's own cards present. This is what timed out before.
    anchors = [ce.Anchor(2000, 4), ce.Anchor(2001, 4), ce.Anchor(2002, 4), ce.Anchor(2003, 4)]
    known = {2000, 2001, 2002, 2003}  # only the anchors are "known"
    block = {i: (i % 4) + 1 for i in range(2000, 2600)}  # 600 cards, 4 known
    # 4/600 ≈ 0.7% known — far below any ratio bar, but 4 anchors present.
    assert ce.score_and_validate([(block, 0)], anchors, known) == block


def test_score_and_validate_still_needs_evidence_without_anchors():
    known = {2000, 2001}
    block = {i: 1 for i in range(2000, 2600)}  # 2/600 known, no anchors
    assert ce.score_and_validate([(block, 0)], [], known) is None


def _tracker_db(tmp_path):
    path = tmp_path / "tracker.sqlite3"
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE participants (id TEXT PRIMARY KEY, game_id TEXT, role TEXT);
        CREATE TABLE game_deck_cards (
            game_id TEXT, participant_id TEXT, arena_id INTEGER,
            display_name TEXT, deck_zone TEXT, quantity INTEGER
        );
        CREATE TABLE cards (arena_id INTEGER, name TEXT);
        """
    )
    conn.executemany(
        "INSERT INTO participants VALUES (?, ?, ?)",
        [("p1", "g1", "player"), ("p2", "g1", "opponent"), ("p3", "g2", "player")],
    )
    conn.executemany(
        "INSERT INTO game_deck_cards VALUES (?, ?, ?, ?, ?, ?)",
        [
            # player playsets across two decks — 90573 appears in both
            ("g1", "p1", 90573, "Sheoldred", "deck", 4),
            ("g2", "p3", 90573, "Sheoldred", "deck", 4),
            ("g1", "p1", 91234, "Bloodtithe Harvester", "deck", 4),
            ("g1", "p1", 60001, "Swamp", "deck", 12),  # not a 4-of
            # opponent cards must be ignored by the anchor query
            ("g1", "p2", 88888, "Opponent Card", "deck", 4),
        ],
    )
    conn.commit()
    return conn


def test_derive_anchors_from_player_playsets(tmp_path):
    conn = _tracker_db(tmp_path)
    anchors = ce.derive_anchors(conn)
    ids = [a.arena_id for a in anchors]
    # Only the player's 4-ofs; the two-deck card ranks first; no opponent card.
    assert ids[0] == 90573
    assert 91234 in ids
    assert 60001 not in ids  # 12-of, not an anchor
    assert 88888 not in ids  # opponent's
    assert all(a.quantity == 4 for a in anchors)


def test_known_arena_ids_unions_tables(tmp_path):
    conn = _tracker_db(tmp_path)
    conn.execute("INSERT INTO cards VALUES (70000, 'Some Card')")
    conn.commit()
    ids = ce.known_arena_ids(conn)
    assert {90573, 91234, 60001, 88888, 70000} <= ids


class FakeMemory:
    """A single readable region holding a collection block at a known offset."""

    def __init__(self, pairs, *, base=0x1000):
        self.base = base
        self._data = b"\x11" * 256 + _pack_pairs(pairs) + b"\x22" * 256
        self.process_id = 4242

    def readable_regions(self):
        yield self.base, len(self._data)

    def read_bytes(self, address, length):
        offset = address - self.base
        if offset < 0:
            # ±window reads can start before the region; clamp like a real read.
            length += offset
            offset = 0
        if length <= 0:
            return b""
        return self._data[offset : offset + length]


def test_scan_collection_end_to_end_with_fake_memory(tmp_path):
    conn = _tracker_db(tmp_path)
    # A collection that includes the derived anchor id (90573) so the pattern
    # scan locates the block.
    collection = {90573: 4, 91234: 3, 60001: 20}
    collection.update({4000 + i: (i % 3) + 1 for i in range(300)})
    # The tracker has seen most of the collection (its `cards` table), which
    # is what the scan scores candidate blocks against.
    conn.executemany(
        "INSERT INTO cards VALUES (?, ?)", [(aid, f"card {aid}") for aid in collection]
    )
    conn.commit()
    mem = FakeMemory(list(collection.items()))

    result = ce.scan_collection(conn, memory=mem)
    assert result[90573] == 4
    assert result[91234] == 3
    assert len(result) == len(collection)


def test_scan_collection_raises_when_no_block(tmp_path):
    conn = _tracker_db(tmp_path)
    mem = FakeMemory([(999999, 1)])  # nothing resembling a collection
    with pytest.raises(ce.CollectionNotFound):
        ce.scan_collection(conn, memory=mem)


# --- Aggregation & writers --------------------------------------------------

METADATA = {
    90573: ("Sheoldred, the Apocalypse", "DMU", "107"),
    91234: ("Bloodtithe Harvester", "VOW", "232"),
    60001: ("Swamp", "SLD", "1"),
    70500: ("A-Vivi Ornitier", "FIN", "999"),
    70501: ("Vivi Ornitier", "FIN", "999"),
}


def test_aggregate_maps_names_and_collapses_alchemy_prefix():
    collection = {90573: 3, 91234: 4, 70500: 1, 70501: 2, 12345: 9}
    entries = ce.aggregate(collection, METADATA)
    by_name = {e.name: e for e in entries}
    assert by_name["Sheoldred, the Apocalypse"].count == 3
    # A-Vivi collapses onto Vivi Ornitier (base name known). Owning a card
    # gives you its rebalance too, so the pair counts once: max(1, 2) = 2.
    assert "A-Vivi Ornitier" not in by_name
    assert by_name["Vivi Ornitier"].count == 2
    # Unknown id 12345 is skipped (no name to import).
    assert 12345 not in {aid for e in entries for aid in e.arena_ids}


# Orcish Bowmasters after the 22 September 2026 revert: Arena's DB strips the
# A- version's name to the original's (a sprite tag, not "A-"), and the
# collection lists both ids with the same count.
REVERTED_METADATA = {
    84795: ("Orcish Bowmasters", "LTR", "103"),
    90246: ("Orcish Bowmasters", "LTR", "103"),
    107456: ("Orcish Bowmasters", "HOC", "19"),
    107490: ("Orcish Bowmasters", "HOC", "19"),
    82159: ("Sheoldred, the Apocalypse", "DMU", "107"),
    90000: ("Sheoldred, the Apocalypse", "DMU", "107"),
}
REVERTED_LINKS = {90246: 84795, 107490: 107456, 90000: 82159}


def test_aggregate_counts_a_card_and_its_rebalance_once():
    collection = {84795: 4, 90246: 4, 107456: 1, 107490: 1, 82159: 3, 90000: 3}
    entries = ce.aggregate(collection, REVERTED_METADATA, rebalanced=REVERTED_LINKS)
    by_key = {(e.name, e.set): e for e in entries}
    assert by_key[("Orcish Bowmasters", "LTR")].count == 4  # not 8
    assert by_key[("Orcish Bowmasters", "HOC")].count == 1
    assert by_key[("Sheoldred, the Apocalypse", "DMU")].count == 3  # not 6
    assert sorted(by_key[("Orcish Bowmasters", "LTR")].arena_ids) == [84795, 90246]
    assert sum(e.count for e in entries) == 8


def test_aggregate_rebalance_alone_counts_under_the_original():
    entries = ce.aggregate({70500: 2}, METADATA, rebalanced={70500: 70501})
    assert [(e.name, e.count, e.arena_ids) for e in entries] == [
        ("Vivi Ornitier", 2, [70501, 70500])
    ]


def test_aggregate_takes_the_larger_side_of_a_linked_pair():
    entries = ce.aggregate({70500: 4, 70501: 2}, METADATA, rebalanced={70500: 70501})
    assert [(e.name, e.count) for e in entries] == [("Vivi Ornitier", 4)]


def test_aggregate_still_sums_different_printings_in_one_set():
    metadata = {
        82159: ("Sheoldred, the Apocalypse", "DMU", "107"),
        82347: ("Sheoldred, the Apocalypse", "DMU", "369"),
    }
    entries = ce.aggregate({82159: 2, 82347: 1}, metadata, rebalanced={})
    assert [(e.name, e.count) for e in entries] == [("Sheoldred, the Apocalypse", 3)]


def test_aggregate_keeps_a_prefix_when_requested():
    entries = ce.aggregate({70500: 1}, METADATA, keep_a_prefix=True)
    assert entries[0].name == "A-Vivi Ornitier"


def test_writers_produce_importable_files(tmp_path):
    entries = ce.aggregate({90573: 3, 91234: 4}, METADATA)

    json_path = tmp_path / "c.json"
    ce.write_json(entries, json_path, database_size=5, now="2026-08-25T00:00:00")
    data = json.loads(json_path.read_text())
    assert data["total_unique"] == 2
    assert data["total_cards"] == 7
    assert {c["name"] for c in data["cards"]} == {
        "Sheoldred, the Apocalypse",
        "Bloodtithe Harvester",
    }

    csv_path = tmp_path / "c.csv"
    ce.write_csv(entries, csv_path)
    import csv as _csv

    with open(csv_path, newline="") as handle:
        rows = list(_csv.reader(handle))
    assert rows[0] == ["Count", "Name", "Edition", "Condition", "Language", "Foil", "Tag"]
    sheoldred = next(r for r in rows[1:] if r[1].startswith("Sheoldred"))
    assert sheoldred[0] == "3" and sheoldred[2] == "DMU"

    txt_path = tmp_path / "c.txt"
    ce.write_txt(entries, txt_path)
    txt = txt_path.read_text()
    assert "4 Bloodtithe Harvester (VOW) 232" in txt
    assert not txt.startswith("MTGA Collection")  # no header banner


def test_run_scan_cli_reports_arena_not_running(tmp_path, monkeypatch, capsys):
    db = tmp_path / "tracker.sqlite3"
    sqlite3.connect(db).close()
    out = tmp_path / "out.json"

    def boom(*_args, **_kwargs):
        raise ce.ProcessNotFound("MTGA")

    monkeypatch.setattr(ce, "scan_collection", boom)
    code = ce.run_scan_cli(["--scan-json", str(db), str(out)])
    assert code == 4
    assert "arena_not_running" in capsys.readouterr().err


def test_run_scan_cli_writes_result(tmp_path, monkeypatch):
    db = tmp_path / "tracker.sqlite3"
    sqlite3.connect(db).close()
    out = tmp_path / "out.json"
    monkeypatch.setattr(ce, "scan_collection", lambda *_a, **_k: {90573: 4, 91234: 3})
    code = ce.run_scan_cli(["--scan-json", str(db), str(out)])
    assert code == 0
    assert json.loads(out.read_text()) == {"90573": 4, "91234": 3}


def test_frozen_scan_helper_runs_through_the_tracker_binary(tmp_path, monkeypatch):
    """A frozen build's sys.executable is the tracker binary, which rejected
    ``-m mtga_tracker.collection_export`` as an unknown argument, so every
    macOS export from the packaged app failed after the password prompt. The
    frozen helper command must reach run_scan_cli through app.main."""
    from mtga_tracker import app, collection_api

    db = tmp_path / "tracker.sqlite3"
    sqlite3.connect(db).close()
    out = tmp_path / "out.json"
    monkeypatch.setattr(collection_api.sys, "frozen", True, raising=False)
    monkeypatch.setattr(collection_api.sys, "executable", "/Applications/MTGA Tracker")
    command = collection_api._scan_helper_command(str(db), str(out))
    assert command[0] == "/Applications/MTGA Tracker"
    assert "-m" not in command

    monkeypatch.setattr(ce, "scan_collection", lambda *_a, **_k: {90573: 4})
    assert app.main(command[1:]) == 0
    assert json.loads(out.read_text()) == {"90573": 4}


def test_source_scan_helper_uses_python_module(monkeypatch):
    from mtga_tracker import collection_api

    monkeypatch.delattr(collection_api.sys, "frozen", raising=False)
    command = collection_api._scan_helper_command("db", "out")
    assert command[1:] == ["-m", "mtga_tracker.collection_export", "--scan-json", "db", "out"]


def test_windows_readable_regions_survives_null_base_address():
    """ctypes reads a NULL c_void_p back as None; the first VirtualQueryEx at
    address 0 reports a NULL-based region, which crashed the whole Windows
    scan with "int() argument must be ... not 'NoneType'" before this fix."""
    import ctypes

    mem = ce.WindowsMemory.__new__(ce.WindowsMemory)
    mem._handle = 1
    regions = [
        # (BaseAddress as ctypes reads it back, RegionSize, State, Protect)
        (None, 0x1000, ce.WindowsMemory._MEM_COMMIT, 0x04),  # NULL base, readable
        (0x1000, 0x2000, 0, 0),  # free region, skipped
        (0x3000, 0x1000, ce.WindowsMemory._MEM_COMMIT, 0x02),  # readable
    ]
    calls = {"n": 0}

    class FakeK32:
        @staticmethod
        def VirtualQueryEx(_handle, _addr, info_ref, _size):
            if calls["n"] >= len(regions):
                return 0
            base, size, state, protect = regions[calls["n"]]
            info = info_ref._obj
            info.BaseAddress = base
            info.RegionSize = size
            info.State = state
            info.Protect = protect
            calls["n"] += 1
            return ctypes.sizeof(info)

    mem._k32 = FakeK32()
    got = list(mem.readable_regions())
    assert got == [(0, 0x1000), (0x3000, 0x1000)]


def test_deck_sized_block_is_never_the_collection():
    """The 34-cards-exported bug: Arena keeps deck objects in memory that are
    indistinguishable from a collection except by size — all owned cards,
    quantities 1-4, anchors included (anchors ARE deck 4-ofs). They must be
    rejected outright, even at a perfect known-ratio with anchors present."""
    anchors = [ce.Anchor(2000, 4), ce.Anchor(2001, 4), ce.Anchor(2002, 4), ce.Anchor(2003, 4)]
    deck = {i: (i % 4) + 1 for i in range(2000, 2060)}  # 60 uniques, a Bo1 deck
    known = set(deck)  # the tracker knows every card in it
    assert ce.score_and_validate([(deck, 0)], anchors, known) is None


def test_block_with_counts_above_four_is_not_the_collection():
    """A user's export read 39-47 and 73-81 for every card: another card-keyed
    table in Arena's memory, with the player's cards among its keys. Arena
    keeps at most four copies, so values mostly above four are rejected and
    the real collection, smaller here, wins."""
    anchors = [ce.Anchor(2000 + i, 4) for i in range(4)]
    values = (39, 41, 43, 45, 47, 77, 79, 81)
    table = {i: values[i % len(values)] for i in range(2000, 2700)}
    collection = {i: (i % 4) + 1 for i in range(2000, 2400)}
    known = set(range(2000, 2010))
    assert ce.score_and_validate([(table, 0)], anchors, known) is None
    assert ce.score_and_validate([(table, 0), (collection, 0)], anchors, known) == collection


def test_a_few_counts_above_four_still_pass():
    anchors = [ce.Anchor(2000 + i, 4) for i in range(4)]
    block = {i: (i % 4) + 1 for i in range(2000, 2400)}
    block.update({3000 + i: 20 for i in range(20)})  # 5% above four
    assert ce.score_and_validate([(block, 0)], anchors, set()) == block


def test_collection_beats_deck_block_when_both_present():
    """When a deck object AND the real collection are both in memory, the
    collection must win regardless of the deck's (deceptively perfect) score."""
    anchors = [ce.Anchor(2000, 4), ce.Anchor(2001, 4), ce.Anchor(2002, 4), ce.Anchor(2003, 4)]
    deck = {i: (i % 4) + 1 for i in range(2000, 2060)}
    collection = {i: (i % 4) + 1 for i in range(2000, 8000)}  # 6000 uniques
    known = set(deck)  # tracker only knows the played cards
    result = ce.score_and_validate([(deck, 0), (collection, 0)], anchors, known)
    assert result == collection


def test_scan_does_not_return_early_on_a_deck_block(tmp_path):
    """Region order must not decide the result: a deck-shaped region arriving
    before the collection region (the Windows report) must not end the scan."""
    conn = _tracker_db(tmp_path)
    # Two more player 4-ofs so the anchor set is >= 3 (the override's floor).
    conn.executemany(
        "INSERT INTO game_deck_cards VALUES (?, ?, ?, ?, ?, ?)",
        [
            ("g1", "p1", 70000, "Anchor Three", "deck", 4),
            ("g1", "p1", 70001, "Anchor Four", "deck", 4),
        ],
    )
    # The tracker knows the deck's cards (they've all been played).
    conn.executemany(
        "INSERT INTO cards VALUES (?, ?)",
        [(2000 + i, f"card {i}") for i in range(58)]
        + [(90573, "Sheoldred"), (91234, "Bloodtithe")],
    )
    conn.commit()

    # Both blocks contain the anchor cards (90573/91234) — a deck object
    # always does, which is exactly why anchors alone can't identify the
    # collection.
    deck_pairs = [(90573, 4), (91234, 4), (70000, 4), (70001, 4)] + [
        (2000 + i, (i % 4) + 1) for i in range(56)
    ]
    collection_pairs = [(90573, 4), (91234, 4), (70000, 4), (70001, 4)] + [
        (2000 + i, (i % 4) + 1) for i in range(5996)
    ]

    class FakeMemory:
        def readable_regions(self):
            yield 0x1000, len(deck_pairs) * 8
            yield 0x2000, len(collection_pairs) * 8

        def read_bytes(self, address, length):
            pairs = deck_pairs if address == 0x1000 else collection_pairs
            return _pack_pairs(pairs)

    result = ce.scan_collection(conn, memory=FakeMemory())
    assert len(result) == 6000
    assert result[90573] == 4
    conn.close()


def _fake_arena_db(tmp_path, *, loc_table: str):
    """A minimal Raw_CardDatabase with either localization-table shape."""
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    db = raw_dir / "Raw_CardDatabase_fake.mtga"
    conn = sqlite3.connect(db)
    conn.execute(
        'CREATE TABLE "Cards" (GrpId INTEGER, TitleId INTEGER, '
        "ExpansionCode TEXT, CollectorNumber TEXT)"
    )
    conn.execute('INSERT INTO "Cards" VALUES (90573, 1, "DMU", "107")')
    conn.execute('INSERT INTO "Cards" VALUES (91234, 2, "VOW", "232")')
    if loc_table == "Localizations_enUS":
        conn.execute('CREATE TABLE "Localizations_enUS" (LocId INTEGER, Loc TEXT)')
        conn.execute(
            'INSERT INTO "Localizations_enUS" VALUES (1, "<nobr>Sheoldred</nobr>, the Apocalypse")'
        )
        conn.execute('INSERT INTO "Localizations_enUS" VALUES (2, "Bloodtithe Harvester")')
    else:
        conn.execute('CREATE TABLE "Localizations" (LocId INTEGER, Loc TEXT, Format TEXT)')
        conn.execute(
            'INSERT INTO "Localizations" VALUES (1, "<nobr>Sheoldred</nobr>, the Apocalypse", "en-US")'
        )
        conn.execute('INSERT INTO "Localizations" VALUES (2, "Bloodtithe Harvester", "en-US")')
    conn.commit()
    conn.close()
    return raw_dir


def test_export_index_strips_markup_and_reads_set_codes(tmp_path):
    from mtga_tracker.card_database import CardDatabase

    raw_dir = _fake_arena_db(tmp_path, loc_table="Localizations_enUS")
    db = CardDatabase(cache_path=str(tmp_path / "cache.json"), mtga_data_dir=str(raw_dir))
    index = db.export_index_by_arena_id()
    # <nobr> markup is stripped — Moxfield can't import "<nobr>…</nobr>" names.
    assert index[90573] == ("Sheoldred, the Apocalypse", "DMU", "107")
    assert index[91234] == ("Bloodtithe Harvester", "VOW", "232")


def test_export_index_falls_back_to_single_localizations_table(tmp_path):
    from mtga_tracker.card_database import CardDatabase

    raw_dir = _fake_arena_db(tmp_path, loc_table="Localizations")
    db = CardDatabase(cache_path=str(tmp_path / "cache.json"), mtga_data_dir=str(raw_dir))
    index = db.export_index_by_arena_id()
    assert index[90573] == ("Sheoldred, the Apocalypse", "DMU", "107")


def _rebalance_db(tmp_path, *, defunct: bool):
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    conn = sqlite3.connect(raw_dir / "Raw_CardDatabase_fake.mtga")
    if defunct:
        conn.execute(
            'CREATE TABLE "Cards" (GrpId INTEGER, IsRebalanced INTEGER, '
            "RebalancedCardGrpId INTEGER, DefunctRebalancedCardGrpId INTEGER)"
        )
        # After a revert both sides point at each other through the Defunct column.
        conn.executemany(
            'INSERT INTO "Cards" VALUES (?, ?, ?, ?)',
            [(84795, 0, 0, 90246), (90246, 1, 0, 84795), (91234, 0, 0, 0)],
        )
    else:
        conn.execute(
            'CREATE TABLE "Cards" (GrpId INTEGER, IsRebalanced INTEGER, '
            "RebalancedCardGrpId INTEGER)"
        )
        # A live rebalance: only the original points at its A- version.
        conn.executemany(
            'INSERT INTO "Cards" VALUES (?, ?, ?)',
            [(70501, 0, 70500), (70500, 1, 0), (91234, 0, 0)],
        )
    conn.commit()
    conn.close()
    return raw_dir


def test_rebalance_links_read_reverted_pairs(tmp_path):
    from mtga_tracker.card_database import CardDatabase

    raw_dir = _rebalance_db(tmp_path, defunct=True)
    db = CardDatabase(cache_path=str(tmp_path / "cache.json"), mtga_data_dir=str(raw_dir))
    assert db.rebalance_links_by_arena_id() == {90246: 84795}


def test_rebalance_links_read_live_pairs(tmp_path):
    from mtga_tracker.card_database import CardDatabase

    raw_dir = _rebalance_db(tmp_path, defunct=False)
    db = CardDatabase(cache_path=str(tmp_path / "cache.json"), mtga_data_dir=str(raw_dir))
    assert db.rebalance_links_by_arena_id() == {70500: 70501}


def test_rebalance_links_empty_without_the_columns(tmp_path):
    from mtga_tracker.card_database import CardDatabase

    raw_dir = _fake_arena_db(tmp_path, loc_table="Localizations_enUS")
    db = CardDatabase(cache_path=str(tmp_path / "cache.json"), mtga_data_dir=str(raw_dir))
    assert db.rebalance_links_by_arena_id() == {}


def _entries(n):
    return [ce.CollectionEntry(4, f"Card {i}", "DMU", str(i + 1), [10_000 + i]) for i in range(n)]


def test_resolve_scryfall_ids_batches_and_caches(tmp_path):
    cache_file = tmp_path / "scryfall_ids.json"
    calls = []

    def fake_fetch(identifiers):
        calls.append(len(identifiers))
        return {
            "data": [
                {
                    "id": f"uuid-{ident['collector_number']}",
                    "set": ident["set"],
                    "collector_number": ident["collector_number"],
                    "name": f"Card {int(ident['collector_number']) - 1}",
                }
                for ident in identifiers
            ]
        }

    entries = _entries(100)
    ids = ce.resolve_scryfall_ids(entries, cache_path=cache_file, fetch=fake_fetch)
    # 100 cards → one batch of 75 and one of 25, never one request per card.
    assert calls == [75, 25]
    assert ids[ce._entry_cache_key(entries[0])] == "uuid-1"
    assert len(ids) == 100

    # Second run resolves entirely from the cache — zero requests.
    calls.clear()
    again = ce.resolve_scryfall_ids(entries, cache_path=cache_file, fetch=fake_fetch)
    assert calls == []
    assert again == ids


def test_resolve_scryfall_ids_survives_network_failure(tmp_path):
    def broken_fetch(identifiers):
        raise OSError("offline")

    ids = ce.resolve_scryfall_ids(_entries(3), cache_path=tmp_path / "c.json", fetch=broken_fetch)
    assert ids == {}  # degraded, not raised — the CSV still exports by name


def test_write_archidekt_csv_includes_scryfall_ids(tmp_path):
    entries = [
        ce.CollectionEntry(4, "Sheoldred, the Apocalypse", "DMU", "107", [90573]),
        ce.CollectionEntry(2, "Mystery Card", "ZZZ", "9", [11111]),  # unresolved
    ]
    ids = {ce._entry_cache_key(entries[0]): "8c1ffe10-fc26-4e43-b9ba-d4a53a6ac9f9"}
    out = tmp_path / "collection.csv"
    ce.write_archidekt_csv(entries, out, scryfall_ids=ids)
    lines = out.read_text().splitlines()
    assert (
        lines[0]
        == "Quantity,Name,Edition Code,Collector Number,Scryfall ID,Condition,Language,Foil"
    )
    assert (
        '4,"Sheoldred, the Apocalypse",dmu,107,8c1ffe10-fc26-4e43-b9ba-d4a53a6ac9f9,NM,English,'
        in lines[1]
    )
    # Unresolved rows keep name+set so they still import.
    assert lines[2].startswith("2,Mystery Card,zzz,9,,")


def test_resolve_scryfall_ids_falls_back_to_name_when_collector_mismatches(tmp_path):
    """Arena's collector numbers often disagree with Scryfall (Alchemy sets,
    special prints numbered "0", crossover numbering) — those must resolve by
    name instead of exporting blank (the 4,553-blank-rows report)."""
    calls = []

    def fake_fetch(identifiers):
        calls.append(list(identifiers))
        data = []
        for ident in identifiers:
            if "name" in ident:  # name passes always hit
                data.append(
                    {
                        "id": f"uuid-{ident['name']}",
                        "set": ident.get("set", "xxx"),
                        "collector_number": "1",
                        "name": ident["name"],
                    }
                )
            # set+collector identifiers all miss (the mismatch case)
        return {"data": data}

    entries = [
        ce.CollectionEntry(1, "Ant-Man, Scott Lang", "MSC", "513", [1]),
        ce.CollectionEntry(3, "Archmage Emeritus", "SPG", "0", [2]),  # skips pass 1
        ce.CollectionEntry(2, "Argivian Welcome", "Y23", "16", [3]),
    ]
    ids = ce.resolve_scryfall_ids(entries, cache_path=tmp_path / "c.json", fetch=fake_fetch)
    assert ids[ce._entry_cache_key(entries[0])] == "uuid-Ant-Man, Scott Lang"
    assert ids[ce._entry_cache_key(entries[1])] == "uuid-Archmage Emeritus"
    assert ids[ce._entry_cache_key(entries[2])] == "uuid-Argivian Welcome"
    # Pass 1 only carried sane set+collector identifiers ("0" skipped it).
    first_pass = calls[0]
    assert all("collector_number" in i for i in first_pass)
    assert len(first_pass) == 2


def test_resolve_scryfall_ids_one_failed_batch_does_not_strand_the_rest(tmp_path):
    calls = {"n": 0}

    def flaky_fetch(identifiers):
        calls["n"] += 1
        if calls["n"] == 1:
            raise OSError("blip")  # first batch fails
        return {
            "data": [
                {
                    "id": f"uuid-{i['collector_number']}",
                    "set": i["set"],
                    "collector_number": i["collector_number"],
                    "name": f"Card {int(i['collector_number']) - 1}",
                }
                for i in identifiers
                if "collector_number" in i
            ]
        }

    entries = _entries(100)  # two batches in pass 1
    ids = ce.resolve_scryfall_ids(entries, cache_path=tmp_path / "c.json", fetch=flaky_fetch)
    # Batch 2 of pass 1 resolved 25; the failed batch's 75 retried in pass 2+.
    assert len(ids) >= 25


def test_export_refuses_to_scan_before_any_game_is_recorded(tmp_path, monkeypatch):
    """With no recorded games the scan has no known cards to find the
    collection by, so it fails after the password prompt. Refuse up front."""
    from mtga_tracker import collection_api

    db = tmp_path / "tracker.sqlite3"
    with sqlite3.connect(db) as conn:
        conn.execute("CREATE TABLE games (id TEXT, started_at TEXT)")
    monkeypatch.setattr(collection_api, "_cached_collection", lambda: None)

    def no_scan(*_args, **_kwargs):
        raise AssertionError("the scan must not start without a recorded game")

    monkeypatch.setattr(collection_api, "_scan", no_scan)
    with pytest.raises(collection_api._ExportError) as raised:
        collection_api._run_export("job", db, "json", refresh=True, progress=lambda _m: None)
    assert raised.value.code == "no_games"
    assert collection_api.recorded_game_count(db) == 0
    assert collection_api.recorded_game_count(tmp_path / "missing.sqlite3") is None


def test_derive_anchors_finds_singleton_brawl_cards(tmp_path):
    # Issue #52: a Brawl-only player has no 4-ofs; their 1-ofs must still
    # locate the collection. Basics (run more than four times) never anchor.
    conn = _tracker_db(tmp_path)
    conn.execute("DELETE FROM game_deck_cards")
    conn.executemany(
        "INSERT INTO game_deck_cards VALUES (?, ?, ?, ?, ?, ?)",
        [
            ("g1", "p1", 80001, "Sol Ring", "deck", 1),
            ("g1", "p1", 80002, "Arcane Signet", "deck", 1),
            ("g1", "p1", 80003, "Command Tower", "deck", 1),
            ("g1", "p1", 60001, "Forest", "deck", 30),
        ],
    )
    conn.commit()
    ids = {a.arena_id for a in ce.derive_anchors(conn)}
    assert ids == {80001, 80002, 80003}


def test_derive_anchors_prefers_playsets_and_adds_the_deck_library(tmp_path):
    conn = _tracker_db(tmp_path)
    conn.executescript(
        """
        INSERT INTO game_deck_cards VALUES ('g1', 'p1', 80001, 'Opt', 'deck', 1);
        CREATE TABLE managed_decks (id TEXT, current_revision_id TEXT);
        CREATE TABLE managed_deck_cards (
            revision_id TEXT, arena_id INTEGER, name TEXT, quantity INTEGER
        );
        INSERT INTO managed_decks VALUES ('d1', 'r2');
        INSERT INTO managed_deck_cards VALUES ('r1', 85555, 'Old Revision Card', 4);
        INSERT INTO managed_deck_cards VALUES ('r2', 86666, 'Library Card', 2);
        """
    )
    anchors = ce.derive_anchors(conn)
    ids = [a.arena_id for a in anchors]
    assert ids[:2] == [90573, 91234]  # 4-ofs first, the two-deck card ahead
    assert 86666 in ids and 80001 in ids
    assert 85555 not in ids  # not the deck's current revision
    assert ids.index(86666) < ids.index(80001)  # 2 copies ahead of 1


def test_collection_not_found_reports_what_the_scan_saw(tmp_path):
    conn = _tracker_db(tmp_path)
    mem = FakeMemory([(999999, 1)])
    with pytest.raises(ce.CollectionNotFound) as caught:
        ce.scan_collection(conn, memory=mem)
    err = caught.value
    assert err.anchors == 2
    round_trip = ce.CollectionNotFound.from_details(err.details())
    assert (round_trip.anchors, round_trip.largest) == (err.anchors, err.largest)
    assert "2 of your deck cards" in err.summary()
    assert "none of your deck cards" in ce.CollectionNotFound().summary()


def test_block_holding_tokens_is_not_the_collection():
    """A user's export (December 2026) was 563 entries, 560 of them at
    quantity 3, with tokens among them (Officer, Treasure): another
    card-keyed table in Arena's memory, bigger than their real collection.
    Arena never keeps tokens in the collection, so a block holding them is
    rejected and the real collection, smaller here, wins."""
    anchors = [ce.Anchor(2000 + i, 4) for i in range(4)]
    tokens = set(range(9000, 9100))
    table = {i: 3 for i in range(2000, 2463)}
    table.update({t: 3 for t in tokens})  # 563 entries, 100 of them tokens
    collection = {i: (i % 4) + 1 for i in range(2000, 2400)}
    known = set(range(2000, 2010))
    assert ce.score_and_validate([(table, 0)], anchors, known, token_ids=tokens) is None
    assert (
        ce.score_and_validate([(table, 0), (collection, 0)], anchors, known, token_ids=tokens)
        == collection
    )
    # Without Arena's card DB there is no token list: behaviour as before.
    assert ce.score_and_validate([(table, 0), (collection, 0)], anchors, known) == table


def test_a_stray_token_id_does_not_reject_the_collection():
    anchors = [ce.Anchor(2000 + i, 4) for i in range(4)]
    collection = {i: (i % 4) + 1 for i in range(2000, 2400)}
    collection[9000] = 1  # one int that happens to be a token's id
    assert ce.score_and_validate([(collection, 0)], anchors, set(), token_ids={9000}) == collection


def test_token_arena_ids_reads_arena_card_db(tmp_path):
    db = tmp_path / "Raw_CardDatabase_fake.mtga"
    conn = sqlite3.connect(db)
    conn.execute('CREATE TABLE "Cards" (GrpId INTEGER, IsToken INTEGER)')
    conn.executemany('INSERT INTO "Cards" VALUES (?, ?)', [(90573, 0), (106909, 1), (94178, 1)])
    conn.commit()
    conn.close()
    assert ce.token_arena_ids(db) == {106909, 94178}
    assert ce.token_arena_ids(tmp_path / "missing.mtga") == set()
    assert ce.token_arena_ids(None) == set()


def test_run_scan_cli_passes_arena_tokens_to_the_scan(tmp_path, monkeypatch):
    db = tmp_path / "tracker.sqlite3"
    sqlite3.connect(db).close()
    card_db = tmp_path / "Raw_CardDatabase_fake.mtga"
    conn = sqlite3.connect(card_db)
    conn.execute('CREATE TABLE "Cards" (GrpId INTEGER, IsToken INTEGER)')
    conn.execute('INSERT INTO "Cards" VALUES (106909, 1)')
    conn.commit()
    conn.close()
    out = tmp_path / "out.json"
    seen = {}

    def fake_scan(_conn, **kwargs):
        seen.update(kwargs)
        return {90573: 4}

    monkeypatch.setattr(ce, "scan_collection", fake_scan)
    code = ce.run_scan_cli(["--scan-json", str(db), str(out), "--card-db", str(card_db)])
    assert code == 0
    assert seen["token_ids"] == {106909}


def test_scan_helper_command_carries_the_card_db(monkeypatch):
    from mtga_tracker import collection_api

    monkeypatch.delattr(collection_api.sys, "frozen", raising=False)
    command = collection_api._scan_helper_command("db", "out", card_db="cards.mtga")
    assert command[-2:] == ["--card-db", "cards.mtga"]
