"""The deck-names builder (scripts/deck_names_builder.py, scripts/build_deck_names.py).

Every ladder row, rule file, card fact and share here is made up; nothing touches the
network or an Arena install.
"""

import copy
import importlib.util
import json
import subprocess
import types
import urllib.error
from pathlib import Path

import pytest
import requests

from mtga_deck_downloader.scrapers.common import ScrapeError
from mtga_deck_downloader.scrapers.untapped import UntappedScraper
from mtga_tracker import deck_names
from mtga_tracker.deck_names import CardInfo

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def _load_script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


builder = _load_script("deck_names_builder")
cli = _load_script("build_deck_names")

START = "2026-11-10T16:00:00+00:00"


# --------------------------------------------------------------------------
# Made-up decks


def _raw(decks, archetypes, period_id=5, start=START, end=None, event="Ladder"):
    return {
        "id": period_id,
        "start": start,
        "end": end,
        "event": event,
        "archetypes": archetypes,
        "decks": decks,
    }


def _list(archetype, matches, cards):
    return {"archetype": archetype, "matches": matches, "main": {card: 4 for card in cards}}


AGGRO = ["Goblin A", "Goblin B", "Goblin C", "Goblin D", "Goblin E", "Goblin F"]
CONTROL = ["Counter A", "Counter B", "Wrath A", "Draw A", "Draw B", "Counter C"]
MIDRANGE = ["Beast A", "Beast B", "Beast C", "Beast D", "Removal A", "Removal B"]
TWINS = ["Twin A", "Twin B", "Twin C", "Twin D", "Twin E", "Twin F"]

FACTS = {
    **{deck_names.normalize_card(card): ("R", False) for card in AGGRO + TWINS},
    **{deck_names.normalize_card(card): ("WU", False) for card in CONTROL},
    **{deck_names.normalize_card(card): ("BG", False) for card in MIDRANGE},
    "rocky land": ("", True),
}

INFO = {
    **{deck_names.normalize_card(card): CardInfo("Creature", 1.0) for card in AGGRO},
    **{
        deck_names.normalize_card(card): CardInfo("Instant" if i % 2 else "Sorcery", 3.0)
        for i, card in enumerate(CONTROL)
    },
    **{deck_names.normalize_card(card): CardInfo("Creature", 4.0) for card in MIDRANGE[:4]},
    **{deck_names.normalize_card(card): CardInfo("Sorcery", 3.0) for card in MIDRANGE[4:]},
}

ROLE_ARCHETYPES = {1: "Mono-Red Aggro", 2: "Azorius Control", 3: "Golgari Midrange"}


def _role_raw(period_id=5, start=START, event="Ladder"):
    return _raw(
        [
            _list(1, 300, AGGRO + ["Rocky Land"]),
            _list(2, 200, CONTROL + ["Island"]),
            _list(3, 100, MIDRANGE),
        ],
        dict(ROLE_ARCHETYPES),
        period_id=period_id,
        start=start,
        event=event,
    )


def _formats(tmp_path, roles=None):
    """A made-up MTGOFormatData Formats folder, with the given role lists."""
    root = tmp_path / "Formats"
    for fmt in builder.RULE_FORMATS:
        (root / fmt / "Archetypes").mkdir(parents=True)
        (root / fmt / "Fallbacks").mkdir(parents=True)
    for i, (name, cards) in enumerate((roles or {}).items()):
        fmt = builder.RULE_FORMATS[i % len(builder.RULE_FORMATS)]
        _write(root / fmt / "Fallbacks" / f"{name}.json", {"Name": name, "CommonCards": cards})
    return root


def _write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    return path


def _rules_dir(tmp_path, aliases=None):
    root = tmp_path / "deck_rules"
    root.mkdir()
    _write(root / "aliases.json", aliases or {})
    return root


GOOD_ROLES = {"Aggro": AGGRO, "Control": CONTROL, "Midrange": MIDRANGE}


def _lower(roles):
    return {name: sorted(card.lower() for card in cards) for name, cards in roles.items()}


# --------------------------------------------------------------------------
# ladder_decks


def test_ladder_decks_weights_lists_by_matches_and_drops_rare_cards():
    raw = _raw(
        [
            _list(1, 30, ["Card A", "Card B", "Plains"]),
            _list(1, 9, ["Card A", "Card C"]),
            _list(1, 0, ["Card A", "Card D"]),  # no matches still counts once
        ],
        {1: "Mono-White Auras"},
    )
    period = builder.ladder_decks(raw, {}, {})
    assert period["id"] == 5 and period["start"] == START and period["end"] is None
    (deck,) = period["decks"]
    assert deck["name"] == "Mono-White Auras"
    assert deck["played"] == 40
    # D sits in 1 of 40 weighted lists: under 0.05, left out. Plains is a land.
    assert deck["cards"] == {"card a": 1.0, "card b": 0.75, "card c": 0.23}


def test_ladder_decks_rounds_shares_and_normalizes_names():
    raw = _raw(
        [
            _list(1, 1, ["Fire // Ice", "Bolt (Instant)"]),
            _list(1, 1, ["FIRE // ICE"]),
            _list(1, 1, ["Other"]),
        ],
        {1: "Izzet Spells"},
    )
    (deck,) = builder.ladder_decks(raw, {}, {})["decks"]
    assert deck["cards"] == {"fire": 0.67, "bolt": 0.33, "other": 0.33}


def test_ladder_decks_colours_come_from_core_nonland_cards():
    facts = {
        "red one": ("R", False),
        "white one": ("W", False),
        "black splash": ("B", False),
        "dual land": ("WB", True),
    }
    lists = [_list(1, 1, ["Red One", "White One", "Dual Land"]) for _ in range(4)]
    lists.append(_list(1, 0, ["Red One", "Black Splash"]))  # 1 of 5: under 0.25
    lists.append(_list(2, 1, ["Mystery Card"]))  # unknown card: no colour
    lists.append(_list(3, 1, ["Mystery Card"]))
    raw = _raw(lists, {1: "Boros Heroic", 2: "Mono-Green Stompy", 3: "Odd Pile"})
    decks = {deck["name"]: deck for deck in builder.ladder_decks(raw, {}, facts)["decks"]}
    assert decks["Boros Heroic"]["colors"] == "WR"
    assert "dual land" not in decks["Boros Heroic"]["cards"]
    assert decks["Mono-Green Stompy"]["colors"] == "G"  # from the name
    assert decks["Odd Pile"]["colors"] is None


def test_ladder_decks_marks_plain_colour_names():
    raw = _raw(
        [_list(1, 1, ["A"]), _list(2, 1, ["B"]), _list(3, 1, ["C"]), _list(4, 1, ["D"])],
        {1: "Mardu", 2: "Mono-Red", 3: "Mono-Red Aggro", 4: "4c Legends"},
    )
    plain = {deck["name"]: deck["plain"] for deck in builder.ladder_decks(raw, {}, {})["decks"]}
    assert plain == {
        "Mardu": True,
        "Mono-Red": True,
        "Mono-Red Aggro": False,
        "4c Legends": False,
    }


def test_ladder_decks_applies_aliases_and_merges_bo1_and_bo3():
    bo1 = _raw([_list(7, 3, ["Saw", "Altar"])], {7: "Orzhov Aristocrats"}, event="Ladder")
    bo3 = _raw(
        [_list(7, 1, ["Saw", "Bat"])],
        {7: "Orzhov Sacrifice"},
        period_id=99,
        start="2026-11-11T16:00:00+00:00",
        event="Traditional_Ladder",
    )
    merged = builder.merge_events([bo1, bo3])
    period = builder.ladder_decks(merged, {"Orzhov Aristocrats": "Orzhov Sacrifice"}, {})
    assert period["id"] == 5 and period["start"] == START
    (deck,) = period["decks"]
    assert deck["name"] == "Orzhov Sacrifice"
    assert deck["played"] == 4
    assert deck["cards"] == {"saw": 1.0, "altar": 0.75, "bat": 0.25}


def test_ladder_decks_writes_a_type_under_its_one_name():
    # deck_names.TYPE_ALIASES: "Lifedrain" is "Lifegain", so both lists make one deck.
    raw = _raw(
        [_list(7, 3, ["Saw", "Altar"]), _list(8, 1, ["Saw", "Bat"])],
        {7: "Orzhov Lifegain", 8: "Orzhov Lifedrain"},
    )
    (deck,) = builder.ladder_decks(raw, {}, {})["decks"]
    assert deck["name"] == "Orzhov Lifegain"
    assert deck["played"] == 4
    assert deck["cards"] == {"saw": 1.0, "altar": 0.75, "bat": 0.25}


def test_ladder_decks_writes_utc_times_in_offset_form():
    raw = _raw([_list(1, 1, ["A"])], {1: "Deck"}, start="2026-11-10T16:00:00Z")
    assert builder.ladder_decks(raw, {}, {})["start"] == START


# --------------------------------------------------------------------------
# read_rules / read_roles


def test_read_rules_maps_each_condition_kind(tmp_path):
    root = tmp_path / "Formats"
    folder = root / "Standard" / "Archetypes"
    _write(
        folder / "Every.json",
        {
            "Name": "Every Kind",
            "IncludeColorInName": True,
            "Conditions": [
                {"Type": "InMainboard", "Cards": ["Card A", "Card B"]},
                {"Type": "InMainOrSideboard", "Cards": ["Card C"]},
                {"Type": "OneOrMoreInMainboard", "Cards": ["Card D", "Card E"]},
                {"Type": "OneOrMoreInMainOrSideboard", "Cards": ["Card F"]},
                {"Type": "TwoOrMoreInMainboard", "Cards": ["G1", "G2", "G3"]},
                {"Type": "TwoOrMoreInMainOrSideboard", "Cards": ["H1", "H2"]},
                {"Type": "DoesNotContain", "Cards": ["No A"]},
                {"Type": "DoesNotContainMainboard", "Cards": ["No B"]},
                {"Type": "DoesNotContainSideboard", "Cards": ["Ignored"]},
            ],
        },
    )
    for kind in ("InSideboard", "OneOrMoreInSideboard", "TwoOrMoreInSideboard"):
        _write(
            folder / f"{kind}.json",
            {
                "Name": kind,
                "IncludeColorInName": False,
                "Conditions": [
                    {"Type": "InMainboard", "Cards": ["Card A"]},
                    {"Type": kind, "Cards": ["Side A", "Side B"]},
                ],
            },
        )
    (rule,) = builder.read_rules(root, "Standard")
    assert rule == {
        "name": "Every Kind",
        "color": True,
        "all": ["card a", "card b", "card c"],
        "any": [["card d", "card e"], ["card f"]],
        "two": [["g1", "g2", "g3"], ["h1", "h2"]],
        "none": ["no a", "no b"],
    }


def test_read_rules_allows_trailing_commas_and_flattens_variants(tmp_path):
    root = tmp_path / "Formats"
    _write(
        root / "Pioneer" / "Archetypes" / "Legends.json",
        """{
          "Name": "Legends",
          "IncludeColorInName": true,
          "Conditions": [
            {"Type": "InMainboard", "Cards": ["Relic Card",],},
          ],
          "Variants": [
            {"Name": "5c Legends", "IncludeColorInName": false,
             "Conditions": [{"Type": "InMainboard", "Cards": ["Big Legend"]}]},
          ],
        }""",
    )
    _write(root / "Pioneer" / "Archetypes" / "Broken.json", "{not json")
    rules = builder.read_rules(root, "Pioneer")
    assert rules == [
        {"name": "Legends", "color": True, "all": ["relic card"]},
        {"name": "5c Legends", "color": False, "all": ["big legend", "relic card"]},
    ]


def test_read_rules_reads_our_own_rules_folder(tmp_path):
    rules_dir = _rules_dir(tmp_path)
    _write(
        rules_dir / "standard" / "Ours.json",
        {"Name": "Ours", "Conditions": [{"Type": "InMainboard", "Cards": ["Our Card"]}]},
    )
    assert builder.read_rules(rules_dir, "standard") == [
        {"name": "Ours", "color": False, "all": ["our card"]}
    ]
    assert builder.read_rules(rules_dir, "alchemy") == []


def test_read_roles_pools_formats_and_folds_names(tmp_path):
    root = _formats(tmp_path)
    for fmt, name, cards in (
        ("Standard", "Control", ["Counter A"]),
        ("Modern", "GenericControl", ["Wrath A", "Counter A"]),
        ("Modern", "GenericMidrange", ["Beast A"]),
        ("Pauper", "RDW", ["Goblin A"]),
        ("Vintage", "Other Aggro", ["Goblin B"]),
        ("Pioneer", "BigMana", ["Ramp A"]),
        ("Legacy", "Stompy", ["Ape A"]),
    ):
        _write(root / fmt / "Fallbacks" / f"{name}.json", {"Name": name, "CommonCards": cards})
    assert builder.read_roles(root) == {
        "Aggro": ["goblin a", "goblin b"],
        "Control": ["counter a", "wrath a"],
        "Midrange": ["beast a"],
        "Ramp": ["ramp a"],
        "Stompy": ["ape a"],
    }


# --------------------------------------------------------------------------
# vet_borrowed


def _deck(name, played, cards, colors):
    return {"name": name, "played": played, "colors": colors, "plain": False, "cards": cards}


def test_vet_borrowed_keeps_a_tight_rule_and_drops_loose_ones():
    # The loose rule fires on five names of equal play: the top three hold 60%. (On four
    # names the top three always hold at least 75%, so the 70% bar cannot drop it there.)
    decks = [
        _deck("Izzet Prowess", 100, {"swift": 1.0, "bolt": 0.9}, "UR"),
        _deck("Golgari Midrange", 100, {"beast": 1.0, "bolt": 0.9, "draw": 0.6}, "BG"),
        _deck("Mono-Red Aggro", 100, {"goblin": 1.0, "bolt": 0.9}, "R"),
        _deck("Boros Heroic", 100, {"hero": 1.0, "bolt": 0.9}, "WR"),
        _deck("Azorius Control", 100, {"counter": 1.0, "bolt": 0.5, "draw": 0.4}, "WU"),
    ]
    tight = {"name": "Prowess", "color": True, "all": ["swift"]}
    loose = {"name": "Burn", "color": True, "all": ["bolt"]}
    wrong_colour = {"name": "Blue Control", "color": False, "all": ["beast"]}
    right_colour = {"name": "Golgari Beasts", "color": False, "all": ["beast"]}
    nowhere = {"name": "Nothing", "color": False, "all": ["missing"]}
    rare = {"name": "Card Draw", "color": False, "all": ["draw"]}  # 0.4 in control: not core
    assert builder.vet_borrowed(tight, decks)
    assert not builder.vet_borrowed(loose, decks)
    assert not builder.vet_borrowed(wrong_colour, decks)
    assert builder.vet_borrowed(right_colour, decks)
    assert not builder.vet_borrowed(nowhere, decks)
    assert builder.vet_borrowed(rare, decks)  # fires on Golgari only


# --------------------------------------------------------------------------
# The checks


def _file(pool_entry, pool="standard"):
    return {"schema": 1, "built": "2026-11-27", "sources": [], "formats": {pool: pool_entry}}


def test_known_answer_is_deterministic_for_a_seed_and_right_on_distinct_lists():
    period = builder.ladder_decks(_role_raw(), {}, FACTS)
    data = _file({"periods": [period]})
    first = builder.known_answer(data, "standard", deals=300, facts=FACTS)
    assert first == builder.known_answer(data, "standard", deals=300, facts=FACTS)
    assert first == (1.0, 1.0)


def test_known_answer_counts_a_list_name_given_a_colour_word_as_right():
    # The matcher puts the colours in front of a list name that has none
    # ("Walkers" -> "Mono-Red Walkers"): still the deck's own name.
    raw = _role_raw()
    raw["archetypes"] = {1: "Walkers", 2: "Lockdown", 3: "Stompy"}
    data = _file({"periods": [builder.ladder_decks(raw, {}, FACTS)]})
    assert builder.known_answer(data, "standard", deals=300, facts=FACTS) == (1.0, 1.0)


def test_known_answer_low_on_lists_it_cannot_tell_apart():
    raw = _raw(
        [_list(1, 100, AGGRO), _list(2, 100, AGGRO)],
        {1: "Mono-Red Goblins", 2: "Mono-Red Burn"},
    )
    data = _file({"periods": [builder.ladder_decks(raw, {}, FACTS)]})
    named, right = builder.known_answer(data, "standard", deals=400, facts=FACTS)
    assert named == 1.0
    assert 0.3 < right < 0.7


def test_role_check_uses_only_the_roles():
    period = builder.ladder_decks(_role_raw(), {}, FACTS)
    good = _file({"periods": [period], "roles": _lower(GOOD_ROLES)})
    assert builder.role_check(good, "standard", deals=300, facts=FACTS) == (1.0, 1.0)
    swapped = {"Aggro": CONTROL, "Control": AGGRO, "Midrange": MIDRANGE}
    bad = _file({"periods": [period], "roles": _lower(swapped)})
    named, right = builder.role_check(bad, "standard", deals=300, facts=FACTS)
    assert named == 1.0 and right < 0.5


def test_tune_makeup_finds_cut_offs_or_none_without_card_info():
    period = builder.ladder_decks(_role_raw(), {}, FACTS)
    data = _file({"periods": [period]})
    block = builder.tune_makeup(data, "standard", INFO, deals=300, facts=FACTS)
    assert block is not None and block["provisional"] is False
    deck_names.parse_file(_file({"makeup": block}))
    assert builder.tune_makeup(data, "standard", None, deals=300) is None
    assert builder.tune_makeup(data, "standard", {}, deals=300) is None


# --------------------------------------------------------------------------
# build


def _build(
    tmp_path,
    ladder,
    previous=None,
    roles=GOOD_ROLES,
    aliases=None,
    held_back=None,
    left_out=None,
    card_info=INFO,
    log=None,
):
    sub = tmp_path / f"run{len(list(tmp_path.iterdir()))}"
    sub.mkdir()
    return builder.build(
        ladder,
        _formats(sub, roles),
        _rules_dir(sub, aliases),
        previous,
        "2026-11-27",
        facts=FACTS,
        card_info=card_info,
        log=log,
        held_back=held_back,
        left_out=left_out,
    )


def _low_raw(period_id=5):
    """Role decks plus two names with one list between them: about 75% right."""
    raw = _role_raw(period_id=period_id)
    raw["archetypes"].update({4: "Mono-Red Twins", 5: "Mono-Red Copies"})
    raw["decks"] += [_list(4, 300, TWINS), _list(5, 300, TWINS)]
    return raw


def _period(period_id, start, end=None, names=("Old Deck",)):
    return {
        "id": period_id,
        "start": start,
        "end": end,
        "decks": [
            {"name": n, "played": 10, "colors": None, "plain": False, "cards": {"x": 1.0}}
            for n in names
        ],
    }


def test_build_writes_a_file_the_reader_accepts(tmp_path):
    data = _build(tmp_path, {"standard": [_role_raw(), _role_raw(event="Traditional_Ladder")]})
    parsed = deck_names.parse_file(data)
    assert data["schema"] == 1 and data["built"] == "2026-11-27"
    assert data["sources"] == ["untapped.gg ladder data", "MTGOFormatData (MIT)"]
    standard = data["formats"]["standard"]
    assert [p["id"] for p in standard["periods"]] == [5]
    assert {d["name"] for d in standard["periods"][0]["decks"]} == set(ROLE_ARCHETYPES.values())
    assert standard["roles"] == _lower(GOOD_ROLES)
    assert standard["makeup"]["provisional"] is False
    assert parsed.formats["standard"].periods[0].decks[0].played == 600


def test_build_keeps_four_periods_and_closes_the_old_open_one(tmp_path):
    previous = _file(
        {
            "periods": [
                _period(4, "2026-10-20T16:00:00+00:00"),
                _period(3, "2026-10-01T16:00:00+00:00", "2026-10-20T16:00:00+00:00"),
                _period(2, "2026-09-01T16:00:00+00:00", "2026-10-01T16:00:00+00:00"),
                _period(1, "2026-08-01T16:00:00+00:00", "2026-09-01T16:00:00+00:00"),
            ]
        }
    )
    data = _build(tmp_path, {"standard": [_role_raw(period_id=5)]}, previous=previous)
    periods = data["formats"]["standard"]["periods"]
    assert [p["id"] for p in periods] == [5, 4, 3, 2]
    assert periods[1]["end"] == START
    deck_names.parse_file(data)


def test_build_replaces_the_open_period(tmp_path):
    previous = _file(
        {
            "periods": [
                _period(5, START, names=("Stale A", "Stale B")),
                _period(4, "2026-10-20T16:00:00+00:00", START),
            ]
        }
    )
    data = _build(tmp_path, {"standard": [_role_raw(period_id=5)]}, previous=previous)
    periods = data["formats"]["standard"]["periods"]
    assert [p["id"] for p in periods] == [5, 4]
    assert {d["name"] for d in periods[0]["decks"]} == set(ROLE_ARCHETYPES.values())


def test_build_holds_back_a_pool_that_scores_low_and_goes_on(tmp_path):
    previous = {
        "schema": 1,
        "built": "2026-11-20",
        "sources": [],
        "formats": {
            "standard": {"periods": [_period(4, "2026-10-20T16:00:00+00:00", names=("A", "B"))]},
            "historic": {"periods": [_period(3, "2026-10-20T16:00:00+00:00")]},
        },
    }
    before = copy.deepcopy(previous)
    held = []
    data = _build(
        tmp_path,
        {"standard": [_low_raw()], "historic": [_role_raw()]},
        previous=previous,
        held_back=held,
    )
    assert [pool for pool, _ in held] == ["standard"]
    assert "known-answer" in held[0][1] and "under 85%" in held[0][1]
    standard = data["formats"]["standard"]
    assert standard["periods"] == before["formats"]["standard"]["periods"]
    assert standard["roles"] and standard["makeup"]  # still built from the new lists
    historic = data["formats"]["historic"]["periods"]
    assert [p["id"] for p in historic] == [5, 3]
    assert previous == before
    deck_names.parse_file(data)


def test_build_held_back_pool_without_a_previous_file_has_no_lists(tmp_path):
    held = []
    data = _build(tmp_path, {"standard": [_low_raw()], "historic": [_role_raw()]}, held_back=held)
    assert [pool for pool, _ in held] == ["standard"]
    assert "periods" not in data["formats"]["standard"]
    assert [p["id"] for p in data["formats"]["historic"]["periods"]] == [5]


def test_build_refuses_when_every_pool_is_held_back_without_a_previous_file(tmp_path):
    with pytest.raises(builder.BuildRefused, match="no format has a new period"):
        _build(tmp_path, {"standard": [_low_raw()], "explorer": [_low_raw()]})


def test_build_refuses_when_a_pool_loses_half_its_names(tmp_path):
    # The same open period as the previous file's: the source broke.
    names = tuple(f"Old Deck {i}" for i in range(7))
    previous = _file({"periods": [_period(5, START, names=names)]})
    with pytest.raises(builder.BuildRefused, match="names"):
        _build(tmp_path, {"standard": [_role_raw(period_id=5)]}, previous=previous)


def test_build_holds_back_a_new_period_that_lost_half_the_names(tmp_path):
    # A period change: the new period is days old and thin. Standard is held back
    # (its previous periods kept) and the build goes on with Historic.
    names = tuple(f"Old Deck {i}" for i in range(7))
    previous = {
        "schema": 1,
        "built": "2026-11-20",
        "sources": [],
        "formats": {
            "standard": {"periods": [_period(4, "2026-10-20T16:00:00+00:00", names=names)]},
            "historic": {"periods": [_period(3, "2026-10-20T16:00:00+00:00")]},
        },
    }
    before = copy.deepcopy(previous)
    held, lines = [], []
    data = _build(
        tmp_path,
        {"standard": [_role_raw(period_id=5)], "historic": [_role_raw(period_id=5)]},
        previous=previous,
        held_back=held,
        log=lines.append,
    )
    assert [pool for pool, _ in held] == ["standard"]
    assert "new period 5" in held[0][1] and "under half" in held[0][1]
    assert any(line.startswith("standard: held back") for line in lines)
    assert data["formats"]["standard"]["periods"] == before["formats"]["standard"]["periods"]
    assert [p["id"] for p in data["formats"]["historic"]["periods"]] == [5, 3]
    deck_names.parse_file(data)


def test_build_leaves_roles_out_under_the_bar(tmp_path):
    swapped = {"Aggro": CONTROL, "Control": AGGRO, "Midrange": MIDRANGE}
    data = _build(tmp_path, {"standard": [_role_raw()]}, roles=swapped)
    assert "roles" not in data["formats"]["standard"]
    assert data["formats"]["brawl"]["roles"]  # Brawl takes the pooled roles anyway


def test_build_gives_brawl_historic_makeup_marked_provisional(tmp_path):
    brawl = _raw(
        [_list(1, 50, AGGRO), _list(2, 50, CONTROL)],
        {1: "Krenko Goblins", 2: "Teferi Pile"},
        event="Brawl_Ladder",
    )
    data = _build(tmp_path, {"historic": [_role_raw()], "brawl": [brawl]})
    historic = data["formats"]["historic"]
    assert data["formats"]["brawl"] == {
        "roles": historic["roles"],
        "makeup": dict(historic["makeup"], provisional=True),
    }
    deck_names.parse_file(data)


def test_build_vets_borrowed_rules_and_keeps_own_ones(tmp_path):
    sub = tmp_path / "rules"
    sub.mkdir()
    formats = _formats(sub, GOOD_ROLES)
    tight = {
        "Name": "Goblins",
        "IncludeColorInName": True,
        "Conditions": [{"Type": "InMainboard", "Cards": ["Goblin A"]}],
    }
    loose = {
        "Name": "Blue Beasts",
        "IncludeColorInName": False,
        "Conditions": [{"Type": "InMainboard", "Cards": ["Beast A"]}],
    }
    own = {
        "Name": "Rogue Pile",
        "IncludeColorInName": False,
        "Conditions": [{"Type": "InMainboard", "Cards": ["Never Seen"]}],
    }
    _write(formats / "Modern" / "Archetypes" / "Goblins.json", tight)
    _write(formats / "Modern" / "Archetypes" / "BlueBeasts.json", loose)
    _write(formats / "Standard" / "Archetypes" / "Rogue.json", own)
    rules_dir = _rules_dir(sub)
    _write(rules_dir / "standard" / "Ours.json", dict(own, Name="Our Pile"))
    data = builder.build(
        {"standard": [_role_raw()]}, formats, rules_dir, None, "2026-11-27", FACTS, INFO
    )
    rules = [(r["name"], r["own"]) for r in data["formats"]["standard"]["rules"]]
    assert rules == [("Our Pile", True), ("Rogue Pile", True), ("Goblins", False)]


def test_ladder_decks_leaves_out_unnamed_archetypes_and_counts_them():
    raw = _raw(
        [_list(1, 9, ["A", "B"]), _list(2, 29, ["C", "D"]), _list(2, 0, ["C"])],
        {1: "Mono-Red Aggro", 2: "Archetype 12"},
    )
    unnamed = {}
    period = builder.ladder_decks(raw, {}, {}, unnamed)
    assert [deck["name"] for deck in period["decks"]] == ["Mono-Red Aggro"]
    assert unnamed == {"lists": 2, "played": 30, "total": 39}


def test_build_refuses_mostly_unnamed_archetypes_without_a_previous_file(tmp_path):
    raw = _role_raw()
    raw["archetypes"][9] = "Archetype 9"
    raw["decks"].append(_list(9, 700, TWINS))
    with pytest.raises(builder.BuildRefused, match="did not name"):
        _build(tmp_path, {"standard": [raw]})
    raw["decks"][-1]["matches"] = 500  # under half of the play: left out, build goes on
    data = _build(tmp_path, {"standard": [raw]})
    names = {d["name"] for d in data["formats"]["standard"]["periods"][0]["decks"]}
    assert names == set(ROLE_ARCHETYPES.values())


def _previous_with(pool_periods):
    return {"schema": 1, "built": "2026-11-20", "sources": [], "formats": pool_periods}


def test_build_holds_back_an_empty_period_and_refuses_when_nothing_has_decks(tmp_path):
    previous = _previous_with(
        {"standard": {"periods": [_period(4, "2026-10-20T16:00:00+00:00", names=("A", "B"))]}}
    )
    empty = _raw([], {1: "Mono-Red Aggro"})
    held = []
    data = _build(
        tmp_path,
        {"standard": [empty], "historic": [_role_raw()]},
        previous=previous,
        held_back=held,
    )
    assert held == [("standard", "the new period has no decks")]
    assert data["formats"]["standard"]["periods"] == previous["formats"]["standard"]["periods"]
    with pytest.raises(builder.BuildRefused, match="no format has a new period"):
        _build(tmp_path, {"standard": [empty]}, previous=previous)
    with pytest.raises(builder.BuildRefused, match="no format has a new period"):
        _build(tmp_path, {}, previous=previous)
    with pytest.raises(builder.BuildRefused, match="no format has a new period"):
        _build(tmp_path, {"brawl": [_role_raw(event="Brawl_Ladder")]})


@pytest.mark.parametrize(
    "counts, refused",
    [
        ({"rows": 100, "undecoded": 5, "cards": 95, "unresolved": 5}, None),
        ({"rows": 100, "undecoded": 6, "cards": 100, "unresolved": 0}, "failed to decode"),
        ({"rows": 100, "undecoded": 0, "cards": 94, "unresolved": 6}, "have no name"),
    ],
)
def test_build_refuses_lists_that_failed_to_decode_or_name_their_cards(tmp_path, counts, refused):
    bo3 = dict(_role_raw(event="Traditional_Ladder"), counts=counts)
    ladder = {"standard": [_role_raw(), bo3]}
    if refused is None:
        _build(tmp_path, ladder)
    else:
        with pytest.raises(builder.BuildRefused, match=refused):
            _build(tmp_path, ladder)


@pytest.mark.parametrize(
    "counts, problem",
    [
        ({"rows": 100, "undecoded": 6, "cards": 100, "unresolved": 0}, "failed to decode"),
        ({"rows": 100, "undecoded": 0, "cards": 94, "unresolved": 6}, "have no name"),
    ],
)
def test_a_brawl_check_failure_leaves_brawls_lists_out_and_the_build_goes_on(
    tmp_path, counts, problem
):
    # Role-named Brawl lists that would tune its own cut-offs, but whose counts fail.
    brawl = dict(_role_raw(event="Brawl_Ladder"), counts=counts)
    left_out, lines = [], []
    data = _build(
        tmp_path,
        {"historic": [_role_raw()], "brawl": [brawl]},
        left_out=left_out,
        log=lines.append,
    )
    assert [pool for pool, _ in left_out] == ["brawl"]
    assert problem in left_out[0][1]
    assert any(line.startswith("brawl: left out its own lists") for line in lines)
    # The provisional fallback: Historic's cut-offs.
    assert _makeup_of(data, "brawl") == dict(_makeup_of(data, "historic"), provisional=True)
    assert data["formats"]["brawl"]["roles"]
    deck_names.parse_file(data)


# --------------------------------------------------------------------------
# card facts


class _FakeCardDb:
    def color_identity_index_by_name(self):
        return {"Arena Card": "UB", "Shared Card": "G"}

    def list_type_indexes(self):
        return {}, {"Arena Card": "Creature", "Arena Land": "Land", "Shared Card": "Sorcery"}

    def mana_cost_index_by_name(self):
        return {"Arena Card": ("{1}{U}{B}", 3.0)}


def test_card_facts_from_arena_then_formatdata(tmp_path):
    formats = tmp_path / "Formats"
    _write(
        formats / "card_colors.json",
        {
            "Lands": [{"Name": "Format Land", "Color": "WU"}],
            "NonLands": [
                {"Name": "Format Card // Back", "Color": "R"},
                {"Name": "Shared Card", "Color": "W"},
            ],
        },
    )
    names = ["Arena Card", "Arena Land", "Shared Card", "Format Card", "Format Land", "Forest"]
    facts = builder.card_facts(names + ["Nobody Knows"], formats, _FakeCardDb())
    assert facts == {
        "arena card": ("UB", False),
        "arena land": ("", True),
        "shared card": ("G", False),
        "format card": ("R", False),
        "format land": ("WU", True),
        "forest": ("", True),
    }
    no_arena = builder.card_facts(["Shared Card", "Plains"], formats, None)
    assert no_arena == {"shared card": ("W", False), "plains": ("", True)}


def test_card_info_for_reads_types_and_mana_values():
    info = builder.card_info_for(["Arena Card", "Shared Card", "Unknown"], _FakeCardDb())
    assert info == {
        "arena card": CardInfo("Creature", 3.0),
        "shared card": CardInfo("Sorcery", None),
    }
    assert builder.card_info_for(["Arena Card"], None) == {}


# --------------------------------------------------------------------------
# The network edges, with fakes


class _FakeDecoder:
    _title_to_name = {1: "Goblin A", 2: "Goblin B", 3: "Fire // Ice"}

    def _ensure_lookups(self):
        pass

    def _decode_deckstring(self, deckstring):
        if deckstring == "broken":
            raise ValueError("bad")
        ids = [int(part) for part in deckstring.split(".")]
        return types.SimpleNamespace(main_deck_title_ids=ids, sideboard_title_ids=[])


#: Deck rows with nothing wrong in them, for runs that go on to ``build``.
CLEAN_ROWS = [{"ds": "1.1.2.3", "ptg": 11, "rs": {"BRONZE": [5, 3]}}]


class _FakeScraper(UntappedScraper):
    def __init__(self, deck_rows=None):  # no session: nothing here may reach the network
        self._deckstring_decoder = _FakeDecoder()
        self.urls = []
        self.deck_rows = deck_rows

    def _get_json(self, url):
        self.urls.append(url)
        if url.endswith("/meta-periods/active"):
            return [
                {
                    "id": 70,
                    "event_name": "Ladder",
                    "start_ts": "2026-10-01T16:00:00+00:00",
                    "end_ts": "2026-11-10T16:00:00+00:00",
                },
                {
                    "id": 60,
                    "event_name": "Ladder",
                    "start_ts": "2026-08-01T16:00:00+00:00",
                    "end_ts": "2026-10-01T16:00:00+00:00",
                },
                {
                    "id": 71,
                    "event_name": "Traditional_Ladder",
                    "start_ts": "2026-10-01T17:00:00+00:00",
                    "end_ts": "2026-11-10T17:00:00+00:00",
                },
                {"id": 75, "event_name": "Ladder", "start_ts": START, "end_ts": None},
                {
                    "id": 76,
                    "event_name": "Traditional_Ladder",
                    "start_ts": "2026-11-10T17:00:00+00:00",
                    "end_ts": None,
                },
            ]
        if url.endswith("/tags"):
            return [
                {"id": 900, "name": "Mono-Red", "metadata": {"type": 7}},
                {"id": 901, "name": "Goblins", "metadata": {"type": 6}},
            ]
        if "archetypes_by_event" in url:
            return [{"primary_tag_group_id": 11, "primary_tags": [900, 901], "stats": {}}]
        if "decks_by_event" in url and self.deck_rows is not None:
            return self.deck_rows
        if "decks_by_event" in url:
            return [
                {"ds": "1.1.2.3.9", "ptg": 11, "rs": {"BRONZE": [5, 3], "GOLD": [2, 1]}},
                {"ds": "broken", "ptg": 11, "rs": {}},
                {"ds": "", "ptg": 11, "rs": {}},
            ]
        raise AssertionError(f"unexpected request {url}")


def test_fetch_ladder_reads_the_open_period_of_each_event():
    scraper = _FakeScraper()
    ladder = builder.fetch_ladder(scraper, pause=0)
    assert list(ladder) == ["standard"]
    bo1, bo3 = ladder["standard"]
    assert bo1 == {
        "id": 75,
        "start": START,
        "end": None,
        "event": "Ladder",
        "source_id": 75,
        "ready": True,
        "archetypes": {11: "Mono-Red Goblins"},
        "decks": [
            {
                "archetype": 11,
                "matches": 7,
                "main": {"Goblin A": 2, "Goblin B": 1, "Fire // Ice": 1},
            }
        ],
        # Title id 9 has no name; the "broken" row did not decode.
        "counts": {"rows": 2, "undecoded": 1, "cards": 4, "unresolved": 1},
    }
    # The pool's period is its first event's, whatever the second event's id and times.
    assert (bo3["id"], bo3["start"], bo3["source_id"]) == (75, START, 76)
    assert bo3["event"] == "Traditional_Ladder"
    queries = [url for url in scraper.urls if "_by_event_" in url]
    assert len(queries) == 4
    assert all("MetaPeriodId=7" in url for url in queries)
    assert all("RankingClassScopeFilter=BRONZE_TO_PLATINUM" in url for url in queries)


@pytest.mark.parametrize("payload", ["archetypes_by_event", "decks_by_event", "/tags"])
def test_fetch_ladder_raises_on_a_payload_that_is_not_a_list(payload):
    scraper = _FakeScraper()
    real = scraper._get_json
    scraper._get_json = lambda url: {"error": "moved"} if payload in url else real(url)
    with pytest.raises(ValueError, match="unexpected"):
        builder.fetch_ladder(scraper, pause=0)


class _SlowScraper(_FakeScraper):
    """The source answering "not computed yet" (the scraper's ScrapeError for an
    empty body) to the URLs holding a key of ``waits``, that many times (-1: always)."""

    def __init__(self, waits, deck_rows=None):
        super().__init__(deck_rows)
        self.waits = dict(waits)

    def _get_json(self, url):
        for key, left in self.waits.items():
            if key in url and left:
                self.waits[key] = left - 1
                self.urls.append(url)
                raise ScrapeError(f"Unsupported JSON payload from {url}.")
        return super()._get_json(url)


def test_fetch_ladder_asks_again_for_an_event_not_ready_yet():
    scraper = _SlowScraper({"decks_by_event_scope_and_rank_v2/free?MetaPeriodId=75": 2})
    waits, not_ready = [], []
    ladder = builder.fetch_ladder(scraper, pause=0, sleep=waits.append, not_ready=not_ready)
    asked = [url for url in scraper.urls if "decks_by_event" in url and "MetaPeriodId=75" in url]
    assert len(asked) == 3
    assert waits == [builder.NOT_READY_WAIT] * 2
    assert not_ready == []
    assert [raw["source_id"] for raw in ladder["standard"]] == [75, 76]
    assert ladder["standard"][0]["decks"] and ladder["standard"][0]["ready"]


def test_fetch_ladder_skips_and_reports_an_event_never_ready():
    scraper = _SlowScraper({"archetypes_by_event_scope_and_rank_v2/free?MetaPeriodId=76": -1})
    waits, not_ready = [], []
    ladder = builder.fetch_ladder(scraper, pause=0, sleep=waits.append, not_ready=not_ready)
    assert not_ready == [("standard", "Traditional_Ladder")]
    assert [(raw["source_id"], raw["ready"]) for raw in ladder["standard"]] == [
        (75, True),
        (76, False),
    ]
    assert ladder["standard"][1]["decks"] == []
    asked = [url for url in scraper.urls if "MetaPeriodId=76" in url]
    assert len(asked) == 3 and all("archetypes_by_event" in url for url in asked)  # no deck query
    assert waits == [builder.NOT_READY_WAIT] * 2


@pytest.mark.parametrize("payload", ["/meta-periods/active", "/tags"])
def test_fetch_ladder_a_scrape_error_on_the_period_or_tag_list_is_fatal(payload):
    scraper = _SlowScraper({payload: -1})
    waits = []
    with pytest.raises(ScrapeError):
        builder.fetch_ladder(scraper, pause=0, sleep=waits.append, not_ready=[])
    assert waits == [] and len([url for url in scraper.urls if payload in url]) == 1


def _unready(event, period_id=5, start=START, end=None):
    return {
        "id": period_id,
        "start": start,
        "end": end,
        "event": event,
        "ready": False,
        "archetypes": {},
        "decks": [],
        "counts": {},
    }


def test_build_holds_back_a_pool_with_no_ready_event(tmp_path):
    previous = _previous_with(
        {"standard": {"periods": [_period(4, "2026-10-20T16:00:00+00:00", names=("A", "B"))]}}
    )
    held = []
    data = _build(
        tmp_path,
        {
            "standard": [_unready("Ladder"), _unready("Traditional_Ladder")],
            "historic": [_role_raw()],
        },
        previous=previous,
        held_back=held,
    )
    assert held == [("standard", "the source has not computed Ladder, Traditional_Ladder yet")]
    assert data["formats"]["standard"]["periods"] == previous["formats"]["standard"]["periods"]
    assert [p["id"] for p in data["formats"]["historic"]["periods"]] == [5]


def test_build_refuses_when_nothing_was_ready_and_there_is_no_previous_file(tmp_path):
    ladder = {
        pool: [_unready(event) for event in events] for pool, events in builder.EVENTS.items()
    }
    with pytest.raises(builder.BuildRefused, match="no format has a new period"):
        _build(tmp_path, ladder)


def test_build_a_pool_built_from_its_second_event_keeps_the_first_events_period(tmp_path):
    scraper = _SlowScraper(
        {"decks_by_event_scope_and_rank_v2/free?MetaPeriodId=75": -1}, deck_rows=CLEAN_ROWS
    )
    not_ready = []
    ladder = builder.fetch_ladder(scraper, pause=0, sleep=lambda s: None, not_ready=not_ready)
    assert not_ready == [("standard", "Ladder")]
    data = _build(tmp_path, ladder)
    (period,) = data["formats"]["standard"]["periods"]
    assert (period["id"], period["start"], period["end"]) == (75, START, None)


# --------------------------------------------------------------------------
# The period that just ended

ENDED_START = "2026-10-01T16:00:00+00:00"


def test_first_run_reads_and_builds_the_period_that_just_ended(tmp_path):
    scraper = _FakeScraper(deck_rows=CLEAN_ROWS)
    ladder = builder.fetch_ladder(scraper, pause=0, have_periods=builder.period_ids(None))
    ids = [(raw["id"], raw["source_id"], raw["end"]) for raw in ladder["standard"]]
    assert ids == [
        (75, 75, None),
        (75, 76, None),
        (70, 70, START),  # the latest end of Ladder, not period 60
        (70, 71, START),  # Bo3's own times are not used
    ]
    assert len([url for url in scraper.urls if "_by_event_" in url]) == 8
    data = _build(tmp_path, ladder)
    periods = data["formats"]["standard"]["periods"]
    assert [(p["id"], p["start"], p["end"]) for p in periods] == [
        (75, START, None),
        (70, ENDED_START, START),
    ]
    deck_names.parse_file(data)


def test_weekly_run_asks_nothing_for_an_ended_period_the_file_has():
    scraper = _FakeScraper()
    previous = _previous_with({"standard": {"periods": [_period(70, ENDED_START, START)]}})
    ladder = builder.fetch_ladder(scraper, pause=0, have_periods=builder.period_ids(previous))
    queries = [url for url in scraper.urls if "_by_event_" in url]
    assert len(queries) == 4
    assert not any(f"MetaPeriodId={i}&" in url for url in queries for i in (60, 70, 71))
    assert all(raw["end"] is None for raw in ladder["standard"])


def _ended(raw, period_id=4, start=ENDED_START, end=START):
    return dict(raw, id=period_id, start=start, end=end)


def test_an_ended_period_that_fails_is_left_out_and_the_build_goes_on(tmp_path):
    left, held = [], []
    data = _build(
        tmp_path,
        {"standard": [_role_raw(), _ended(_low_raw())]},
        held_back=held,
        left_out=left,
    )
    assert [p["id"] for p in data["formats"]["standard"]["periods"]] == [5]
    assert held == [] and [pool for pool, _ in left] == ["standard"]
    assert left[0][1].startswith("ended period 4: known-answer test")

    left = []
    data = _build(
        tmp_path,
        {
            "standard": [
                _role_raw(),
                _ended(_unready("Ladder")),
                _ended(_unready("Traditional_Ladder")),
            ]
        },
        left_out=left,
    )
    assert [p["id"] for p in data["formats"]["standard"]["periods"]] == [5]
    assert left == [
        ("standard", "ended period 4: the source has not computed Ladder, Traditional_Ladder yet")
    ]

    left = []
    bad = dict(_ended(_role_raw()), counts={"rows": 100, "undecoded": 50})
    data = _build(tmp_path, {"standard": [_role_raw(), bad]}, left_out=left)
    assert [p["id"] for p in data["formats"]["standard"]["periods"]] == [5]
    assert left == [("standard", "ended period 4: 50 of 100 lists failed to decode")]


def test_an_ended_period_counts_toward_the_four_period_limit(tmp_path):
    previous = _previous_with(
        {
            "standard": {
                "periods": [
                    _period(3, "2026-09-01T16:00:00+00:00"),  # still open in the old file
                    _period(2, "2026-08-01T16:00:00+00:00", "2026-09-01T16:00:00+00:00"),
                    _period(1, "2026-07-01T16:00:00+00:00", "2026-08-01T16:00:00+00:00"),
                ]
            }
        }
    )
    data = _build(tmp_path, {"standard": [_role_raw(), _ended(_role_raw())]}, previous=previous)
    periods = data["formats"]["standard"]["periods"]
    assert [p["id"] for p in periods] == [5, 4, 3, 2]
    assert periods[1]["end"] == START
    assert periods[2]["end"] == ENDED_START  # closed where the ended period starts

    # The open period not ready (held back): the ended one still joins, four at most.
    previous["formats"]["standard"]["periods"].append(
        _period(0, "2026-06-01T16:00:00+00:00", "2026-07-01T16:00:00+00:00")
    )
    data = _build(
        tmp_path,
        {
            "standard": [_unready("Ladder"), _ended(_role_raw())],
            "historic": [_role_raw()],
        },
        previous=previous,
    )
    assert [p["id"] for p in data["formats"]["standard"]["periods"]] == [4, 3, 2, 1]


# --------------------------------------------------------------------------
# Brawl's makeup


def _makeup_of(data, pool):
    return data["formats"][pool].get("makeup")


def _brawl_lines(lines):
    return [line for line in lines if line.startswith("brawl: ") and "makeup" in line]


def test_brawl_falls_back_to_standard_then_to_the_starting_values(tmp_path):
    lines = []
    data = _build(tmp_path, {"standard": [_role_raw()]}, log=lines.append)
    assert _makeup_of(data, "brawl") == dict(_makeup_of(data, "standard"), provisional=True)
    assert _brawl_lines(lines) == ["brawl: provisional makeup cut-offs copied from standard"]

    lines = []
    data = _build(tmp_path, {"standard": [_role_raw()]}, card_info={}, log=lines.append)
    assert _makeup_of(data, "standard") is None
    assert _makeup_of(data, "brawl") == dict(builder.STARTING_MAKEUP, provisional=True)
    assert _brawl_lines(lines) == ["brawl: provisional makeup cut-offs from the starting values"]


def test_brawl_prefers_historic_to_standard(tmp_path):
    lines = []
    data = _build(
        tmp_path, {"standard": [_role_raw()], "historic": [_role_raw()]}, log=lines.append
    )
    assert _makeup_of(data, "brawl") == dict(_makeup_of(data, "historic"), provisional=True)
    assert _brawl_lines(lines) == ["brawl: provisional makeup cut-offs copied from historic"]


def test_brawl_tunes_its_own_role_named_lists(tmp_path):
    brawl = _role_raw(event="Brawl_Ladder")
    lines = []
    data = _build(tmp_path, {"standard": [_role_raw()], "brawl": [brawl]}, log=lines.append)
    assert _makeup_of(data, "brawl")["provisional"] is False
    assert _brawl_lines(lines) == ["brawl: makeup cut-offs tuned on its own lists"]


def test_brawl_role_named_lists_under_the_bar_fall_back(tmp_path):
    # Names that say the opposite of the cards: tuning cannot reach the bar.
    brawl = _raw(
        [_list(1, 300, CONTROL), _list(2, 200, AGGRO), _list(3, 100, CONTROL)],
        {1: "Mono-Red Aggro", 2: "Azorius Control", 3: "Golgari Midrange"},
        event="Brawl_Ladder",
    )
    data = _build(tmp_path, {"standard": [_role_raw()], "brawl": [brawl]})
    assert _makeup_of(data, "brawl") == dict(_makeup_of(data, "standard"), provisional=True)


def test_cli_a_ladder_read_error_is_one_line_and_exit_1(tmp_path, monkeypatch, capsys):
    _offline_build(monkeypatch, tmp_path, {})

    def broken(scraper, **kwargs):
        raise ScrapeError("Unsupported JSON payload from https://example.invalid/periods.")

    monkeypatch.setattr(cli.builder, "fetch_ladder", broken)
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out)]) == 1
    err = capsys.readouterr().err.strip().splitlines()
    assert len(err) == 1 and err[0].startswith("Build refused: reading the ladder failed:")
    assert not out.exists()


def test_cli_a_network_error_on_the_fetch_is_one_line_and_exit_1(tmp_path, monkeypatch, capsys):
    _offline_build(monkeypatch, tmp_path, {})

    def offline(scraper, **kwargs):
        raise requests.ConnectionError("connection refused")

    monkeypatch.setattr(cli.builder, "fetch_ladder", offline)
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out)]) == 1
    err = capsys.readouterr().err.strip().splitlines()
    assert err == ["Build refused: reading the ladder failed: connection refused"]
    assert not out.exists()


def test_cli_prints_the_events_not_ready(tmp_path, monkeypatch, capsys):
    _offline_build(monkeypatch, tmp_path, {})

    def partly(scraper, not_ready=None, **kwargs):
        not_ready.append(("standard", "Traditional_Ladder"))
        return {"standard": [_role_raw()]}

    monkeypatch.setattr(cli.builder, "fetch_ladder", partly)
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out)]) == 0
    assert "Not ready this run: Traditional_Ladder (standard)" in capsys.readouterr().out


def _git(cwd, *args):
    subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True)


def _publish_clone(tmp_path, name="MTGA-Tapps-DeckNames"):
    """A bare repository standing in for GitHub and a clone of it ready to publish."""
    tmp_path.mkdir(parents=True, exist_ok=True)
    remote = tmp_path / f"{name}.git"
    _git(tmp_path, "init", "--quiet", "--bare", "--initial-branch=main", str(remote))
    clone = tmp_path / "clone"
    _git(tmp_path, "clone", "--quiet", str(remote), str(clone))
    _git(clone, "config", "user.name", "Builder")
    _git(clone, "config", "user.email", "builder@example.invalid")
    _git(clone, "config", "commit.gpgsign", "false")
    _write(clone / "README.md", "deck names\n")
    _git(clone, "add", "README.md")
    _git(clone, "commit", "--quiet", "-m", "start")
    _git(clone, "push", "--quiet", "origin", "HEAD")
    return remote, clone


def _remote_file(remote, name):
    done = subprocess.run(
        ["git", "-C", str(remote), "show", f"main:{name}"],
        check=True,
        capture_output=True,
    )
    return done.stdout


def test_publish_git_commits_and_pushes_each_file(tmp_path):
    remote, clone = _publish_clone(tmp_path)
    data = _write(tmp_path / "out" / "deck_names.json", "{}")
    note = _write(tmp_path / "out" / "SOURCES.txt", "sources")
    files = {"deck_names.json": data, "SOURCES.txt": note}
    assert builder.publish_git(files, clone, "built 2026-11-30") is True
    assert _remote_file(remote, "deck_names.json") == b"{}"
    assert _remote_file(remote, "SOURCES.txt") == b"sources"
    # The same files again: nothing to commit, and the push is a no-op.
    assert builder.publish_git(files, clone, "built 2026-12-07") is False


def test_publish_git_raises_with_gits_message_when_the_push_fails(tmp_path):
    remote, clone = _publish_clone(tmp_path)
    _git(clone, "remote", "set-url", "origin", str(tmp_path / "gone" / "MTGA-Tapps-DeckNames.git"))
    data = _write(tmp_path / "deck_names.json", "{}")
    with pytest.raises(RuntimeError, match="git pull"):
        builder.publish_git({"deck_names.json": data}, clone, "built")


def test_publish_repo_problem_accepts_a_ready_clone(tmp_path):
    _, clone = _publish_clone(tmp_path)
    assert builder.publish_repo_problem(clone) is None


def test_publish_repo_problem_names_what_is_wrong(tmp_path):
    assert "not a clone" in builder.publish_repo_problem(tmp_path / "missing")
    _, other = _publish_clone(tmp_path / "a", name="Something-Else")
    assert "not MTGA-Tapps-DeckNames" in builder.publish_repo_problem(other)
    _, clone = _publish_clone(tmp_path / "b")
    _write(clone / "stray.txt", "x")
    assert "uncommitted" in builder.publish_repo_problem(clone)


# --------------------------------------------------------------------------
# The command line


def _no_network(monkeypatch):
    def refuse(*args, **kwargs):
        raise AssertionError("the network was used")

    monkeypatch.setattr(cli.builder, "fetch_ladder", refuse)
    monkeypatch.setattr(cli.builder, "download_formatdata", refuse)
    monkeypatch.setattr(cli.builder, "publish_git", refuse)


def test_publish_without_a_clone_exits_2_and_builds_nothing(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("HOME", str(tmp_path))
    _no_network(monkeypatch)
    out = tmp_path / "deck_names.json"
    code = cli.main(["--publish", "--previous", "none", "--out", str(out)])
    assert code == 2
    assert not out.exists()
    err = capsys.readouterr().err
    assert "MTGA-Tapps-DeckNames is not a clone" in err and "nothing was built" in err


def _offline_build(monkeypatch, tmp_path, ladder):
    formats = _formats(tmp_path, GOOD_ROLES)
    monkeypatch.setattr(cli.builder, "fetch_ladder", lambda scraper, **kwargs: ladder)
    monkeypatch.setattr(cli.builder, "download_formatdata", lambda dest: formats)
    monkeypatch.setattr(cli.builder, "open_card_database", lambda: None)
    monkeypatch.setattr(cli.builder, "card_facts", lambda names, *a, **k: FACTS)
    monkeypatch.setattr(cli.builder, "card_info_for", lambda names, *a, **k: INFO)
    monkeypatch.setattr(cli, "RULES_DIR", _rules_dir(tmp_path))
    monkeypatch.setattr(cli, "make_scraper", lambda: None)


def test_cli_writes_the_file_and_the_bundled_copy(tmp_path, monkeypatch):
    _offline_build(monkeypatch, tmp_path, {"standard": [_role_raw()]})
    bundle = tmp_path / "assets" / "deck_names.json"
    monkeypatch.setattr(cli, "BUNDLE_PATH", bundle)
    out = tmp_path / "out" / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out), "--bundle"]) == 0
    written = json.loads(out.read_text(encoding="utf-8"))
    deck_names.parse_file(written)
    assert json.loads(bundle.read_text(encoding="utf-8")) == written


def test_cli_refused_build_changes_nothing_and_exits_1(tmp_path, monkeypatch, capsys):
    _offline_build(monkeypatch, tmp_path, {"standard": [_low_raw()]})
    out = tmp_path / "deck_names.json"
    out.write_text("old", encoding="utf-8")
    assert cli.main(["--previous", "none", "--out", str(out)]) == 1
    assert out.read_text(encoding="utf-8") == "old"
    assert "standard" in capsys.readouterr().err


def test_cli_prints_a_held_back_pool_and_exits_0(tmp_path, monkeypatch, capsys):
    _offline_build(monkeypatch, tmp_path, {"standard": [_low_raw()], "historic": [_role_raw()]})
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out)]) == 0
    printed = [line for line in capsys.readouterr().out.splitlines() if line.startswith("Held")]
    assert len(printed) == 1 and printed[0].startswith("Held back standard: known-answer test")
    assert printed[0].endswith("; no previous periods.")
    written = json.loads(out.read_text(encoding="utf-8"))
    assert "periods" not in written["formats"]["standard"]
    assert written["formats"]["historic"]["periods"]


def test_cli_reads_a_previous_file_from_a_path(tmp_path, monkeypatch):
    _offline_build(monkeypatch, tmp_path, {"standard": [_role_raw(period_id=5)]})
    previous = tmp_path / "previous.json"
    previous.write_text(
        json.dumps(_file({"periods": [_period(4, "2026-10-20T16:00:00+00:00")]})),
        encoding="utf-8",
    )
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", str(previous), "--out", str(out)]) == 0
    periods = json.loads(out.read_text(encoding="utf-8"))["formats"]["standard"]["periods"]
    assert [p["id"] for p in periods] == [5, 4]


def _ready_clone(tmp_path, monkeypatch):
    """A publish clone at the default place: --publish gets past its first check."""
    monkeypatch.setenv("HOME", str(tmp_path))
    _, clone = _publish_clone(tmp_path)
    target = tmp_path / ".config" / "tapps-tracker" / "MTGA-Tapps-DeckNames"
    target.parent.mkdir(parents=True)
    clone.rename(target)
    return target


def test_cli_a_missing_previous_url_stops_the_build(tmp_path, monkeypatch, capsys):
    _no_network(monkeypatch)
    _ready_clone(tmp_path, monkeypatch)

    def not_found(request, timeout=None):
        raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, None)

    monkeypatch.setattr(cli.urllib.request, "urlopen", not_found)
    out = tmp_path / "deck_names.json"
    code = cli.main(
        ["--previous", "https://example.invalid/deck_names.json", "--out", str(out), "--publish"]
    )
    assert code == 1
    assert not out.exists()
    assert "--previous none" in capsys.readouterr().err


def test_cli_refused_build_with_publish_uploads_nothing(tmp_path, monkeypatch):
    _offline_build(monkeypatch, tmp_path, {"standard": [_low_raw()]})
    _ready_clone(tmp_path, monkeypatch)
    uploads = []
    monkeypatch.setattr(cli.builder, "publish_git", lambda *a, **k: uploads.append(a))
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out), "--publish"]) == 1
    assert uploads == [] and not out.exists()


def test_cli_refuses_a_file_over_the_readers_size_cap(tmp_path, monkeypatch, capsys):
    # build()'s own check has no size cap; the tracker's reader has one.
    _offline_build(monkeypatch, tmp_path, {"standard": [_role_raw()]})
    _ready_clone(tmp_path, monkeypatch)
    bundle = tmp_path / "assets" / "deck_names.json"
    monkeypatch.setattr(cli, "BUNDLE_PATH", bundle)
    monkeypatch.setattr(deck_names, "MAX_FILE_BYTES", 100)
    uploads = []
    monkeypatch.setattr(cli.builder, "publish_git", lambda *a, **k: uploads.append(a))
    out = tmp_path / "deck_names.json"

    assert cli.main(["--previous", "none", "--out", str(out), "--bundle", "--publish"]) == 1

    assert uploads == [] and not out.exists() and not bundle.exists()
    err = capsys.readouterr().err
    assert err.startswith("Build refused: ") and "over 100" in err


def test_cli_publishes_the_file_and_a_sources_note(tmp_path, monkeypatch):
    _offline_build(monkeypatch, tmp_path, {"standard": [_role_raw()]})
    clone = _ready_clone(tmp_path, monkeypatch)
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out), "--publish"]) == 0
    remote = tmp_path / "MTGA-Tapps-DeckNames.git"
    assert _remote_file(remote, "deck_names.json") == out.read_bytes()
    assert b"MTGOFormatData" in _remote_file(remote, "SOURCES.txt")
    assert (clone / "deck_names.json").read_bytes() == out.read_bytes()


def _published_clone(tmp_path, monkeypatch, previous):
    """A ready clone whose remote already holds ``previous`` as deck_names.json."""
    clone = _ready_clone(tmp_path, monkeypatch)
    (clone / "deck_names.json").write_text(json.dumps(previous), encoding="utf-8")
    _git(clone, "add", "deck_names.json")
    _git(clone, "commit", "--quiet", "-m", "built")
    _git(clone, "push", "--quiet", "origin", "HEAD")
    return clone


def test_cli_publish_starts_from_the_clones_copy(tmp_path, monkeypatch):
    _offline_build(monkeypatch, tmp_path, {"standard": [_role_raw(period_id=5)]})
    _published_clone(
        tmp_path, monkeypatch, _file({"periods": [_period(4, "2026-10-20T16:00:00+00:00")]})
    )

    def no_download(*args, **kwargs):
        raise AssertionError("the published file was downloaded")

    monkeypatch.setattr(cli.urllib.request, "urlopen", no_download)
    out = tmp_path / "deck_names.json"
    assert cli.main(["--out", str(out), "--publish"]) == 0
    periods = json.loads(out.read_text(encoding="utf-8"))["formats"]["standard"]["periods"]
    assert [p["id"] for p in periods] == [5, 4]


def test_cli_publish_from_a_clone_without_a_file_exits_2_and_builds_nothing(
    tmp_path, monkeypatch, capsys
):
    _no_network(monkeypatch)
    _ready_clone(tmp_path, monkeypatch)
    out = tmp_path / "deck_names.json"
    assert cli.main(["--out", str(out), "--publish"]) == 2
    assert not out.exists()
    err = capsys.readouterr().err
    assert "holds no deck_names.json yet" in err and "--previous" in err


def test_cli_an_explicit_previous_wins_over_the_clones_copy(tmp_path, monkeypatch):
    _offline_build(monkeypatch, tmp_path, {"standard": [_role_raw(period_id=5)]})
    _published_clone(
        tmp_path, monkeypatch, _file({"periods": [_period(4, "2026-10-20T16:00:00+00:00")]})
    )
    out = tmp_path / "deck_names.json"
    assert cli.main(["--previous", "none", "--out", str(out), "--publish"]) == 0
    periods = json.loads(out.read_text(encoding="utf-8"))["formats"]["standard"]["periods"]
    assert [p["id"] for p in periods] == [5]


def test_previous_file_deep_copies_are_left_alone(tmp_path):
    previous = _file({"periods": [_period(4, "2026-10-20T16:00:00+00:00")]})
    before = copy.deepcopy(previous)
    _build(tmp_path, {"standard": [_role_raw(period_id=5)]}, previous=previous)
    assert previous == before


def test_the_example_schedule_runs_the_job_daily_in_the_background():
    # A run that has already published today skips (deck_names_job.published_today).
    import plistlib

    path = (
        Path(__file__).resolve().parents[1] / "scripts" / "com.tappstracker.decknames.plist.example"
    )
    with path.open("rb") as stream:
        plist = plistlib.load(stream)
    assert plist["ProgramArguments"][-1].endswith("scripts/deck_names_job.py")
    assert plist["StartCalendarInterval"] == {"Hour": 6, "Minute": 0}
    assert plist["EnvironmentVariables"]["PYTHONUNBUFFERED"] == "1"
    assert plist["ProcessType"] == "Background"
    assert plist["LowPriorityIO"] is True and plist["Nice"] == 10


def test_ladder_sample_keeps_queue_and_rank_counts_before_list_cutoffs():
    raw = dict(
        event="Traditional_Ladder",
        sample_start=START,
        sample_through="2026-12-02T00:00:00+00:00",
        archetypes={11: "Orzhov Lifedrain", 12: "Orzhov Lifegain", 13: "Boros"},
        sample_rows=[
            dict(primary_tag_group_id=11, stats={"bronze": {"total_matches": 7}}),
            dict(primary_tag_group_id=12, stats={"bronze": {"total_matches": 2}}),
            dict(primary_tag_group_id=13, stats={"gold": {"total_matches": 3}}),
        ],
    )
    sample = builder.ladder_sample("standard", raw, {})
    assert sample["best_of"] == 3
    assert sample["counts"] == {"Orzhov Lifegain": [9, 0, 0, 0], "": [0, 0, 3, 0]}


def test_published_ladder_samples_preserve_each_queue(tmp_path):
    raws = [_role_raw(), _role_raw(event="Traditional_Ladder")]
    for raw, total in zip(raws, (27, 13)):
        raw.update(
            sample_start=START,
            sample_through="2026-11-27T00:00:00+00:00",
            sample_rows=[dict(primary_tag_group_id=1, stats={"gold": {"total_matches": total}})],
        )
    data = _build(tmp_path, {"standard": raws})
    standard = deck_names.parse_file(data).formats["standard"]
    assert [(s.best_of, s.counts["Mono-Red Aggro"][2]) for s in standard.ladder] == [
        (1, 27),
        (3, 13),
    ]
    assert standard.periods[0].decks[0].played == 600
