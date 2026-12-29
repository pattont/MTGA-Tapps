import sqlite3

from mtga_tracker import card_database
from mtga_tracker.card_database import CardDatabase


def _write_raw_card_db(path, grp_id=12345, title_id=67890, name="Recovered Card"):
    conn = sqlite3.connect(path)
    conn.execute('CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER)')
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    conn.execute('INSERT INTO "Cards" ("GrpId", "TitleId") VALUES (?, ?)', (grp_id, title_id))
    conn.execute(
        'INSERT INTO "Localizations_enUS" ("LocId", "Loc") VALUES (?, ?)', (title_id, name)
    )
    conn.commit()
    conn.close()


def test_card_database_retries_local_db_resolution_after_initial_miss(tmp_path, monkeypatch):
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )

    db = CardDatabase()

    assert db.get_card_name(12345) == "Card #12345"

    _write_raw_card_db(raw_dir / "Raw_CardDatabase_test.mtga")

    assert db.get_card_name(12345) == "Recovered Card"


def test_card_database_resolves_primary_type_category_from_local_db(tmp_path, monkeypatch):
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    raw_path = raw_dir / "Raw_CardDatabase_test.mtga"
    conn = sqlite3.connect(raw_path)
    conn.execute('CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "Types" TEXT)')
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    conn.execute('INSERT INTO "Cards" ("GrpId", "TitleId", "Types") VALUES (111, 222, "5")')
    conn.execute('INSERT INTO "Localizations_enUS" ("LocId", "Loc") VALUES (222, "Forest")')
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )

    db = CardDatabase()

    assert db.get_card_type_category(111) == "Land"
    by_id, by_name, title_names = db.deck_color_index()
    assert title_names == {222: "Forest"}
    assert by_id[111] == by_name["Forest"]


def test_list_type_indexes_place_multi_type_cards_by_id_and_name(tmp_path, monkeypatch):
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    conn = sqlite3.connect(raw_dir / "Raw_CardDatabase_test.mtga")
    conn.execute('CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "Types" TEXT)')
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    rows = [
        (1, 11, "1,2", "Steel Overseer"),
        (2, 12, "5,2", "Dryad Arbor"),
        (3, 13, "11,4", "<nobr>All-Out</nobr> Assault"),
        (4, 14, "11", "Kindred Only"),
        (5, 15, "3", "Unholy Annex"),
    ]
    for grp, loc, types, name in rows:
        conn.execute('INSERT INTO "Cards" VALUES (?, ?, ?)', (grp, loc, types))
        conn.execute('INSERT INTO "Localizations_enUS" VALUES (?, ?)', (loc, name))
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database,
        "get_mtga_raw_card_db_folders",
        lambda mtga_data_dir=None, log_path=None: [raw_dir],
    )

    by_id, by_name = CardDatabase().list_type_indexes()

    # An artifact creature lists with creatures and a land creature with lands.
    assert by_id == {1: "Creature", 2: "Land", 3: "Instant", 5: "Enchantment"}
    assert by_name["All-Out Assault"] == "Instant"
    assert "Kindred Only" not in by_name
    # Tracker analytics keep their single-code lookup.
    assert CardDatabase().get_card_type_category(1) is None


def test_new_set_db_dropped_alongside_old_is_picked_up_mid_session(tmp_path, monkeypatch):
    """Set-release day: Arena downloads a NEW Raw_CardDatabase while the old
    one still exists. The cached old path passes exists(), so the miss on a
    new-set card must trigger the switch — no tracker restart required."""
    import os
    import time as _time

    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    monkeypatch.setattr(
        card_database,
        "get_mtga_raw_card_db_folders",
        lambda mtga_data_dir=None, log_path=None: [raw_dir],
    )

    old_db = raw_dir / "Raw_CardDatabase_old.mtga"
    _write_raw_card_db(old_db, grp_id=111, name="Old Set Card")
    os.utime(old_db, (1000000, 1000000))

    db = CardDatabase()
    assert db.get_card_name(111) == "Old Set Card"  # resolves + caches old DB

    new_db = raw_dir / "Raw_CardDatabase_new.mtga"
    _write_raw_card_db(new_db, grp_id=222, name="New Set Card")
    os.utime(new_db, (_time.time(), _time.time()))

    db.allow_db_recheck()  # a game just ended
    assert db.get_card_name(222) == "New Set Card"  # miss → recheck → switch
    assert db._mtga_db_path == new_db
    assert db.get_card_name(111) == "Old Set Card"  # still cached from before


def test_db_recheck_runs_at_most_once_per_arming(tmp_path, monkeypatch):
    """Misses only re-scan the folder once per game boundary — repeated
    unknown ids (art variants, tokens) must not glob the disk per miss."""
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    monkeypatch.setattr(
        card_database,
        "get_mtga_raw_card_db_folders",
        lambda mtga_data_dir=None, log_path=None: [raw_dir],
    )
    _write_raw_card_db(raw_dir / "Raw_CardDatabase_only.mtga", grp_id=111, name="A Card")

    db = CardDatabase()
    assert db.get_card_name(111) == "A Card"

    calls = []
    original = db._find_mtga_card_database_paths

    def counting():
        calls.append(1)
        return original()

    db._find_mtga_card_database_paths = counting
    for _ in range(5):
        db.get_card_name(999999)  # repeated misses; initial arming allows ONE re-scan
    assert len(calls) == 1

    db.allow_db_recheck()  # game ended — one more re-scan allowed
    db.get_card_name(999999)
    db.get_card_name(999998)
    assert len(calls) == 2


def test_connect_mtga_db_never_creates_a_file(tmp_path):
    import pytest
    import sqlite3

    missing = tmp_path / "Raw_CardDatabase_gone.mtga"
    with pytest.raises(sqlite3.OperationalError):
        CardDatabase._connect_mtga_db(missing)
    assert not missing.exists()  # plain connect() would have created it


def test_parse_arena_mana_cost_formats():
    parse = CardDatabase.parse_arena_mana_cost
    # Old-school text
    assert parse("2BB") == ("{2}{B}{B}", 4.0)
    assert parse("X(W/U)(W/U)") == ("{X}{W/U}{W/U}", 2.0)
    assert parse("0") == ("{0}", 0.0)
    # GRE pip text ('o' separators)
    assert parse("o2oBoB") == ("{2}{B}{B}", 4.0)
    assert parse("oXo(G/W)") == ("{X}{G/W}", 1.0)
    assert parse("o10oGoG") == ("{10}{G}{G}", 12.0)
    # Already-braced Scryfall notation passes through
    assert parse("{1}{B/P}{U}") == ("{1}{B/P}{U}", 3.0)
    # Twobrid counts as 2; Phyrexian and snow pips count as 1
    assert parse("(2/W)(2/W)") == ("{2/W}{2/W}", 4.0)
    assert parse("(G/P)S") == ("{G/P}{S}", 2.0)
    # Lands / empty costs
    assert parse(None) == ("", 0.0)
    assert parse("   ") == ("", 0.0)
    # Garbage is refused, never guessed
    assert parse("2%%") is None
    assert parse("(W/Q)") is None
    assert parse("{unclosed") is None


def test_mana_cost_index_by_name_probes_cost_column(tmp_path, monkeypatch):
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    raw_path = raw_dir / "Raw_CardDatabase_test.mtga"
    conn = sqlite3.connect(raw_path)
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "OldSchoolManaText" TEXT)'
    )
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    rows = [
        (1, 10, "1B"),
        (2, 20, "(G/W)(G/W)"),
        (3, 30, None),  # land: NULL cost stays out of the index
        (4, 40, "not-a-cost%%"),  # unparsable: skipped, not guessed
    ]
    for grp_id, title_id, cost in rows:
        conn.execute(
            'INSERT INTO "Cards" ("GrpId", "TitleId", "OldSchoolManaText") VALUES (?, ?, ?)',
            (grp_id, title_id, cost),
        )
    for title_id, name in ((10, "Dusk Rat"), (20, "Watchwolf"), (30, "Swamp"), (40, "Broken")):
        conn.execute(
            'INSERT INTO "Localizations_enUS" ("LocId", "Loc") VALUES (?, ?)', (title_id, name)
        )
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )

    db = CardDatabase()
    index = db.mana_cost_index_by_name()

    assert index["Dusk Rat"] == ("{1}{B}", 2.0)
    assert index["Watchwolf"] == ("{G/W}{G/W}", 2.0)
    assert "Swamp" not in index  # NULL cost filtered by the query
    assert "Broken" not in index  # unparsable value skipped


def test_mana_cost_index_single_localizations_table(tmp_path, monkeypatch):
    """Newer Arena clients renamed Localizations_enUS to a single
    Localizations table with a Format column — the cost index must still
    resolve names through it (a hard-coded join blanked the live pips)."""
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    raw_path = raw_dir / "Raw_CardDatabase_test.mtga"
    conn = sqlite3.connect(raw_path)
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "OldSchoolManaText" TEXT)'
    )
    conn.execute('CREATE TABLE "Localizations" ("LocId" INTEGER, "Loc" TEXT, "Format" TEXT)')
    conn.execute('INSERT INTO "Cards" VALUES (1, 10, "1B")')
    conn.execute('INSERT INTO "Localizations" VALUES (10, "Dusk Rat", "en-US/1")')
    conn.execute('INSERT INTO "Localizations" VALUES (10, "Rat der Daemmerung", "de-DE/1")')
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )

    db = CardDatabase()
    index = db.mana_cost_index_by_name()

    assert index["Dusk Rat"] == ("{1}{B}", 2.0)
    assert "Rat der Daemmerung" not in index


def test_color_identity_index_single_localizations_table(tmp_path, monkeypatch):
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    raw_path = raw_dir / "Raw_CardDatabase_test.mtga"
    conn = sqlite3.connect(raw_path)
    conn.execute('CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "Colors" TEXT)')
    conn.execute('CREATE TABLE "Localizations" ("LocId" INTEGER, "Loc" TEXT, "Format" TEXT)')
    conn.execute('INSERT INTO "Cards" VALUES (1, 10, "2,4")')
    conn.execute('INSERT INTO "Localizations" VALUES (10, "Izzet Bolt", "en-US/1")')
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )

    db = CardDatabase()
    index = db.color_identity_index_by_name()

    assert index["Izzet Bolt"] == "UR"


def test_empty_cost_index_not_cached_for_the_session(tmp_path, monkeypatch):
    """A transient failure (no Arena DB reachable) must not pin an empty
    index for the rest of the session — the next call retries."""
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: []
    )
    db = CardDatabase()
    assert db.mana_cost_index_by_name() == {}
    assert db.color_identity_index_by_name() == {}

    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    raw_path = raw_dir / "Raw_CardDatabase_test.mtga"
    conn = sqlite3.connect(raw_path)
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "OldSchoolManaText" TEXT, "Colors" TEXT)'
    )
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    conn.execute('INSERT INTO "Cards" VALUES (1, 10, "1B", "3")')
    conn.execute('INSERT INTO "Localizations_enUS" VALUES (10, "Dusk Rat")')
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )
    # The DB "came back" — the empty result was not cached, so this resolves.
    assert db.mana_cost_index_by_name()["Dusk Rat"] == ("{1}{B}", 2.0)
    assert db.color_identity_index_by_name()["Dusk Rat"] == "B"


def test_stats_index_by_name_reads_printed_power_and_toughness(tmp_path, monkeypatch):
    """Arena's Cards table carries printed Power/Toughness as text ('' when the
    card has none). A 0-power creature is indexed like any other; the first
    printing of a name wins; cards without both values stay out."""
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    conn = sqlite3.connect(raw_dir / "Raw_CardDatabase_test.mtga")
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "Power" TEXT, "Toughness" TEXT)'
    )
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    conn.executemany(
        'INSERT INTO "Cards" VALUES (?, ?, ?, ?)',
        [(1, 10, "0", "2"), (2, 20, "", ""), (3, 30, "*", "*"), (4, 10, "1", "1"), (5, 40, None, None)],
    )
    conn.executemany(
        'INSERT INTO "Localizations_enUS" VALUES (?, ?)',
        [(10, "Exhibition Tidecaller"), (20, "Island"), (30, "Tarmogoyf"), (40, "Blank")],
    )
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database, "get_mtga_raw_card_db_folders", lambda mtga_data_dir=None, log_path=None: [raw_dir]
    )

    index = CardDatabase().stats_index_by_name()

    assert index == {"Exhibition Tidecaller": ("0", "2"), "Tarmogoyf": ("*", "*")}


def test_interchangeable_name_index_links_both_names_of_one_card(tmp_path, monkeypatch):
    """Arena links a Universes Beyond name and its Omenpath name through
    InterchangeableTitleId; both map to one key, markup is stripped, and cards
    without a partner (or with a dangling partner id) stay out."""
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    conn = sqlite3.connect(raw_dir / "Raw_CardDatabase_test.mtga")
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "InterchangeableTitleId" INTEGER)'
    )
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    conn.executemany(
        'INSERT INTO "Cards" VALUES (?, ?, ?)',
        [(97973, 10, 20), (104806, 20, 10), (5, 30, 0), (6, 40, 999), (7, 50, 60), (8, 60, 50)],
    )
    conn.executemany(
        'INSERT INTO "Localizations_enUS" VALUES (?, ?)',
        [
            (10, "Superior Spider-Man"),
            (20, "Kavaero, Mind-Bitten"),
            (30, "Forest"),
            (40, "Lonely Card"),
            (50, "<nobr>Anti-Venom</nobr>, Horrifying Healer"),
            (60, "Omenpath Healer"),
        ],
    )
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database,
        "get_mtga_raw_card_db_folders",
        lambda mtga_data_dir=None, log_path=None: [raw_dir],
    )

    index = CardDatabase().interchangeable_name_index()

    assert index == {
        "superior spider-man": "kavaero, mind-bitten",
        "kavaero, mind-bitten": "kavaero, mind-bitten",
        "anti-venom, horrifying healer": "anti-venom, horrifying healer",
        "omenpath healer": "anti-venom, horrifying healer",
    }


def test_replay_card_facts_mark_flying_and_graveyard_cast_keywords(tmp_path, monkeypatch):
    """Flying is its own ability (Abilities.Id 8, BaseId 0); flashback-style
    keywords are matched by BaseId. Both land in the replay's ``keywords``."""
    raw_dir = tmp_path / "Raw"
    raw_dir.mkdir()
    conn = sqlite3.connect(raw_dir / "Raw_CardDatabase_test.mtga")
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "IsToken" INTEGER,'
        ' "LinkedFaceType" INTEGER, "LinkedFaceGrpIds" TEXT, "AbilityIds" TEXT,'
        ' "Types" TEXT, "Power" TEXT, "Toughness" TEXT)'
    )
    conn.execute('CREATE TABLE "Abilities" ("Id" INTEGER, "BaseId" INTEGER)')
    conn.execute('CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Loc" TEXT)')
    conn.executemany(
        'INSERT INTO "Abilities" VALUES (?, ?)',
        [(8, 0), (13, 0), (900, 35), (901, 0), (1515, 211), (191, 10)],
    )
    conn.executemany(
        'INSERT INTO "Cards" VALUES (?, ?, 0, 0, "", ?, ?, ?, ?)',
        [
            (1, 10, "8:46,1097:11780", "2", "5", "5"),
            (2, 20, "13:47", "2", "1", "4"),
            (3, 30, "900:1", "4", "", ""),
            (4, 50, "3:22,10:42,104:97", "2", "3", "4"),
            (5, 60, "191:1,1515:4", "2", "2", "2"),
        ],
    )
    conn.executemany(
        'INSERT INTO "Cards" VALUES (?, ?, 1, 0, "", ?, "2", "1", "1")',
        [(40, 40, "8:46"), (41, 40, ""), (42, 40, "8:46,1:100,12:38")],
    )
    conn.executemany(
        'INSERT INTO "Localizations_enUS" VALUES (?, ?)',
        [
            (10, "Shivan Dragon"),
            (20, "Giant Spider"),
            (30, "Faithless Looting"),
            (40, "Bird"),
            (50, "Test Knight"),
            (60, "Warded Test"),
        ],
    )
    conn.commit()
    conn.close()
    monkeypatch.setattr(
        card_database,
        "get_mtga_raw_card_db_folders",
        lambda mtga_data_dir=None, log_path=None: [raw_dir],
    )

    facts = CardDatabase().replay_card_facts()

    assert facts["shivan dragon"]["keywords"] == ["flying"]
    assert facts["giant spider"]["keywords"] == ["reach"]
    assert facts["test knight"]["keywords"] == ["double strike", "hexproof", "indestructible"]
    assert facts["warded test"]["keywords"] == ["ward"]
    assert facts["#ability:1515"] == {"keyword": "ward"}
    assert "#ability:191" not in facts
    assert facts["faithless looting"]["keywords"] == ["flashback"]
    # Tokens go by Arena id: one Bird flies, the other does not.
    assert facts["#40"] == {"keywords": ["flying"]}
    assert facts["#42"] == {"keywords": ["flying", "deathtouch", "lifelink"]}
    assert "#41" not in facts and "bird" not in facts


def test_attachment_keywords_require_a_static_grant_and_matching_references():
    conn = sqlite3.connect(":memory:")
    conn.executescript(
        """
        CREATE TABLE Abilities (Id INTEGER, TextId INTEGER, Category INTEGER, ReferencedAbilityIds TEXT);
        CREATE TABLE Localizations_enUS (LocId INTEGER, Loc TEXT);
        """
    )
    examples = [
        (174298, 3, "12,211", "Enchanted creature gets +1/+0 and has lifelink and ward {o2}."),
        (1267, 3, "9,10", "Equipped creature has hexproof and haste."),
        (9075, 3, "104", "Equipped creature has indestructible."),
        (4, 3, "10", "Equipped creature has hexproof as long as it is untapped."),
        (5, 3, "12", "Enchanted creature loses lifelink."),
        (6, 3, "10", "Equipped creature has hexproof from blue."),
        (7, 2, "10", "Equipped creature has hexproof."),
        (8, 3, "8", "Equipped creature has hexproof."),
        (9, 3, "10", "Enchanted creature has hexproof until end of turn."),
    ]
    for key, category, refs, text in examples:
        conn.execute("INSERT INTO Abilities VALUES (?, ?, ?, ?)", (key, key, category, refs))
        conn.execute("INSERT INTO Localizations_enUS VALUES (?, ?)", (key, text))
    assert CardDatabase._attachment_keywords(conn.cursor(), str) == {
        174298: ["lifelink", "ward"],
        1267: ["hexproof", "haste"],
        9075: ["indestructible"],
    }


def test_counter_type_facts_name_every_arena_counter():
    import sqlite3 as _sqlite3

    conn = _sqlite3.connect(":memory:")
    conn.executescript(
        """
        CREATE TABLE Enums (Type TEXT, Value INTEGER, LocId INTEGER);
        CREATE TABLE Localizations_enUS (LocId INTEGER, Formatted INTEGER, Loc TEXT);
        INSERT INTO Enums VALUES ('CounterType', 211, 5), ('CounterType', 1, 6), ('Other', 3, 7);
        INSERT INTO Localizations_enUS VALUES (5, 0, 'Plan'), (6, 1, '<nobr>+1/+1</nobr>'),
            (6, 0, '+1/+1'), (7, 0, 'Nope');
        """
    )

    def clean(text):
        return str(text).replace("<nobr>", "").replace("</nobr>", "")

    facts = CardDatabase._counter_type_facts(conn.cursor(), clean)
    assert facts == {"#counter:211": {"counter": "plan"}, "#counter:1": {"counter": "+1/+1"}}


def test_exile_until_leaves_abilities_are_found_by_their_text():
    import sqlite3 as _sqlite3

    conn = _sqlite3.connect(":memory:")
    conn.executescript(
        """
        CREATE TABLE Abilities (Id INTEGER, TextId INTEGER);
        CREATE TABLE Localizations_enUS (LocId INTEGER, Formatted INTEGER, Loc TEXT);
        INSERT INTO Abilities VALUES (1, 11), (2, 12), (3, 13);
        INSERT INTO Localizations_enUS VALUES
            (11, 0, 'When CARDNAME enters, exile target nonland permanent an opponent controls until CARDNAME leaves the battlefield.'),
            (12, 0, 'Exile target creature. Its controller gains 3 life.'),
            (13, 0, 'Exile all graveyards.');
        """
    )
    ids = CardDatabase._exile_until_leaves_ability_ids(conn.cursor(), lambda text: str(text))
    assert ids == {1}


def test_cast_from_exile_abilities_are_found_by_their_text():
    """Cards their owner may cast while exiled: Emrakul, the Exigent Doom's cycle
    only after exiling itself from the hand, Eternal Scourge wherever it was
    exiled from; conditional permissions stay out."""
    import sqlite3 as _sqlite3

    from mtga_tracker.card_database import CAST_FROM_EXILE_TEXT

    conn = _sqlite3.connect(":memory:")
    conn.executescript(
        """
        CREATE TABLE Abilities (Id INTEGER, TextId INTEGER);
        CREATE TABLE Localizations_enUS (LocId INTEGER, Formatted INTEGER, Loc TEXT);
        INSERT INTO Abilities VALUES (1, 11), (2, 12), (3, 13), (4, 14);
        INSERT INTO Localizations_enUS VALUES
            (11, 0, '{o3}, Exile this card from your hand: Target land gains "{oT}: Add {oCoC}" until this card is cast from exile. You may cast this card for as long as it remains exiled.'),
            (12, 0, 'You may cast this card from exile.'),
            (13, 0, 'You may cast this card from exile as long as you control a Lukka planeswalker.'),
            (14, 0, 'Exile target nonland permanent. You may cast that card for as long as it remains exiled.');
        """
    )
    found = {
        keyword: CardDatabase._ability_ids_matching(conn.cursor(), str, pattern)
        for keyword, pattern in CAST_FROM_EXILE_TEXT.items()
    }
    assert found == {"cast_from_exile": {2}, "cast_while_exiled": {1}}
