import sqlite3

from mtga_tracker import collection_api, crafting


def test_crafting_reads_local_printings_and_selected_inventory(tmp_path, monkeypatch):
    path = tmp_path / "cards.sqlite"
    with sqlite3.connect(path) as conn:
        conn.executescript("""
            CREATE TABLE Cards(TitleId, IsPrimaryCard, IsToken, Rarity);
            CREATE TABLE Localizations_enUS(LocId, Loc);
            INSERT INTO Localizations_enUS VALUES (1, '<i>Opt</i>'), (2, 'Pet');
            INSERT INTO Cards VALUES (1,1,0,4),(1,1,0,2),(2,1,1,2),(2,0,0,3);
        """)
    db = tmp_path / "history.sqlite"
    with sqlite3.connect(db) as conn:
        conn.executescript("""
            CREATE TABLE inventory_snapshots(id, captured_at, gems, gold, vault_progress,
                                              wc_common, wc_uncommon, wc_rare, wc_mythic);
            INSERT INTO inventory_snapshots VALUES (1,'2026-12-01',0,0,0,7,6,5,4);
        """)
    monkeypatch.setattr(collection_api, "_arena_card_db_path", lambda: path)
    status, result = collection_api.handle_get("/api/collection/crafting", {}, db)
    assert status == 200
    assert result["rarities"] == {"Opt": "common"}
    assert result["inventory"]["wc_rare"] == 5
    monkeypatch.setattr(collection_api, "_arena_card_db_path", lambda: None)
    assert crafting.inputs(tmp_path / "missing") == {"rarities": {}, "inventory": None}
