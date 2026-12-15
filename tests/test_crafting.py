import sqlite3

from mtga_tracker import collection_api, crafting, deckfinder_api


def test_crafting_reads_local_printings_and_selected_inventory(tmp_path, monkeypatch):
    path = tmp_path / "cards.sqlite"
    with sqlite3.connect(path) as conn:
        conn.executescript(
            """
            CREATE TABLE Cards(TitleId, IsPrimaryCard, IsToken, Rarity);
            CREATE TABLE Localizations_enUS(LocId, Loc);
            INSERT INTO Localizations_enUS VALUES (1, '<i>Opt</i>'), (2, 'Pet'), (3, 'Elsewhere'), (4, 'Left');
            INSERT INTO Cards VALUES (1,1,0,4),(1,1,0,2),(2,1,1,2),(2,0,0,3),(3,1,0,5),(4,1,0,3);
        """
        )
    db = tmp_path / "history.sqlite"
    with sqlite3.connect(db) as conn:
        conn.executescript(
            """
            CREATE TABLE inventory_snapshots(id, captured_at, gems, gold, vault_progress,
                                              wc_common, wc_uncommon, wc_rare, wc_mythic);
            INSERT INTO inventory_snapshots VALUES (1,'2026-12-01',0,0,0,7,6,5,4),
                                                  (2,'2026-12-02',0,0,0,1,2,0,4);
        """
        )
    monkeypatch.setattr(collection_api, "_arena_card_db_path", lambda: path)
    text = "Deck\n4 Opt (STA) 19\n1 A-Left // Right\nSideboard\n1 Pet"
    status, result = deckfinder_api.handle_post(
        "/api/deckfinder/card-info", {"deck_text": text}, db
    )
    assert status == 200
    facts = result["crafting"]
    assert facts["rarities"] == {"Opt": "common", "A-Left // Right": "uncommon"}
    assert facts["inventory"]["wc_rare"] == 0
    assert facts["inventory"]["captured_at"] == "2026-12-02"
    monkeypatch.setattr(collection_api, "_arena_card_db_path", lambda: None)
    assert crafting.inputs(db, ["Opt"])["inventory"] == facts["inventory"]
    missing = crafting.inputs(tmp_path / "missing", ["Opt"])
    assert missing["rarities"] == {} and missing["inventory"] is None
    assert missing["collection"] is None
