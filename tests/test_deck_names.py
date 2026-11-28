import copy
import json

import pytest

from mtga_tracker import deck_names
from tests.deck_names_fixtures import SAMPLE_FILE


def _damaged(damage):
    data = copy.deepcopy(SAMPLE_FILE)
    damage(data)
    return data


def _standard(data):
    return data["formats"]["standard"]


def _deck(data, period=0, deck=0):
    return _standard(data)["periods"][period]["decks"][deck]


def test_parse_file_reads_the_sample():
    f = deck_names.parse_file(SAMPLE_FILE)
    std = f.formats["standard"]
    assert [p.id for p in std.periods] == [1, 2]
    assert std.rules[0].weight == 3
    assert std.periods[1].holders["shared card"] == 2
    assert f.formats["brawl"].periods == ()


def test_parse_file_builds_the_types():
    f = deck_names.parse_file(SAMPLE_FILE)
    assert f.schema == 1
    assert f.built == "2026-11-27"
    assert f.sources == ("made-up ladder data", "made-up rules")
    assert set(f.formats) == {"standard", "brawl"}

    std = f.formats["standard"]
    energy, prowess = std.rules
    assert energy == deck_names.Rule(
        name="Energy",
        color=True,
        own=True,
        all=frozenset({"guide of souls"}),
        any=(frozenset({"amped raiders", "static prison"}),),
        two=(frozenset({"galvanic discharge", "ocelot pride", "ajani, nacatl pariah"}),),
        none=frozenset({"ethereal armor"}),
    )
    assert (prowess.own, prowess.weight, prowess.any, prowess.none) == (False, 2, (), frozenset())
    assert std.roles["Aggro"] == frozenset(
        {"monastery swiftspear", "heartfire hero", "emberheart challenger"}
    )
    assert std.makeup == deck_names.Makeup(0.5, 2.3, 0.2, 0.25, 0.4, False)

    first, second = std.periods
    assert (first.start, first.end) == ("2026-10-01T16:00:00+00:00", "2026-11-10T16:00:00+00:00")
    assert second.end is None
    auras, prowess_deck, mardu = second.decks
    assert (auras.name, auras.played, auras.colours, auras.plain) == (
        "Mono-White Auras",
        12345,
        frozenset("W"),
        False,
    )
    assert auras.cards["ethereal armor"] == 0.97
    assert prowess_deck.colours == frozenset("UR")
    assert (mardu.name, mardu.plain, mardu.colours) == ("Mardu", True, frozenset("WBR"))
    # 0.08 is under the 0.10 holder share, so period 1 has one holder.
    assert first.holders["shared card"] == 1
    assert second.holders["ethereal armor"] == 1
    assert "nothing" not in second.holders

    brawl = f.formats["brawl"]
    assert brawl.rules == ()
    assert brawl.makeup.provisional is True
    assert set(brawl.roles) == {"Aggro", "Control"}


def test_parsed_file_is_read_only():
    f = deck_names.parse_file(SAMPLE_FILE)
    with pytest.raises(TypeError):
        f.formats["pauper"] = f.formats["brawl"]
    with pytest.raises(TypeError):
        f.formats["standard"].periods[0].decks[0].cards["opt"] = 0.5


def test_parse_file_does_not_change_its_input():
    data = copy.deepcopy(SAMPLE_FILE)
    deck_names.parse_file(data)
    assert data == SAMPLE_FILE


@pytest.mark.parametrize(
    "damage",
    [
        lambda d: d.update(schema=2),
        lambda d: d["formats"]["standard"]["periods"][0]["decks"][0]["cards"].update({"x": 1.5}),
        lambda d: d["formats"]["standard"]["rules"].append({"name": "Empty", "color": False}),
        lambda d: d["formats"].update(standard="nope"),
        lambda d: d["formats"]["standard"]["periods"][0]["decks"][0].update(name="n" * 81),
    ],
)
def test_parse_file_refuses_a_damaged_file(damage):
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_file(_damaged(damage))


@pytest.mark.parametrize(
    "damage",
    [
        lambda d: d.pop("schema"),
        lambda d: d.update(schema="1"),
        lambda d: d.update(schema=True),
        lambda d: d.update(built=None),
        lambda d: d.update(sources=["ok", 3]),
        lambda d: d.update(formats=[]),
        lambda d: _deck(d)["cards"].update({"x": 0}),
        lambda d: _deck(d)["cards"].update({"x": True}),
        lambda d: _deck(d)["cards"].update({"x": float("nan")}),
        lambda d: _deck(d)["cards"].update({"c" * 151: 0.5}),
        lambda d: _deck(d)["cards"].update({f"card {i}": 0.5 for i in range(400)}),
        lambda d: _deck(d).update(name=""),
        lambda d: _deck(d).update(played=-1),
        lambda d: _deck(d).update(played=1.5),
        lambda d: _deck(d).update(colors="RW"),
        lambda d: _deck(d).update(colors="WX"),
        lambda d: _deck(d).update(colors="WW"),
        lambda d: _deck(d).update(plain="yes"),
        lambda d: _standard(d)["periods"][0]["decks"].extend([_deck(d)] * 1000),
        lambda d: _standard(d)["periods"].extend(
            dict(_standard(d)["periods"][1], id=i) for i in range(3, 8)
        ),
        lambda d: _standard(d)["periods"][1].update(id=1),
        lambda d: _standard(d)["periods"][0].update(start="2026-10-01T16:00:00"),
        lambda d: _standard(d)["periods"][0].update(start="last month"),
        lambda d: _standard(d)["periods"][0].update(end="2026-09-01T16:00:00+00:00"),
        lambda d: _standard(d)["rules"].extend([_standard(d)["rules"][1]] * 1999),
        lambda d: _standard(d)["rules"][0].update(any=[[]]),
        lambda d: _standard(d)["rules"][0].update(two=[["only one"]]),
        lambda d: _standard(d)["rules"][0].update(all="guide of souls"),
        lambda d: _standard(d)["rules"][0].update(own=1),
        lambda d: _standard(d)["roles"].update({f"Role {i}": ["opt"] for i in range(49)}),
        lambda d: _standard(d)["roles"].update(Aggro="monastery swiftspear"),
        lambda d: _standard(d)["makeup"].pop("aggro_mana"),
        lambda d: _standard(d)["makeup"].update(aggro_creatures=1.5),
        lambda d: _standard(d)["makeup"].update(aggro_mana=-1),
        lambda d: _standard(d)["makeup"].update(provisional="no"),
    ],
)
def test_parse_file_refuses_values_out_of_its_limits(damage):
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_file(_damaged(damage))


def test_parse_file_accepts_values_at_its_limits():
    def at_limits(d):
        deck = _deck(d)
        deck["name"] = "n" * 80
        deck["cards"] = {("c" * 146) + f"{i:04d}": 1 for i in range(400)}
        deck["colors"] = None
        _deck(d, deck=1)["colors"] = "WUBRG"
        _deck(d, deck=2)["colors"] = ""
        std = _standard(d)
        std["periods"].extend(dict(std["periods"][1], id=i) for i in range(3, 7))
        std["rules"].extend([std["rules"][1]] * 1998)
        std["roles"].update({f"Role {i}": ["opt"] for i in range(48)})

    f = deck_names.parse_file(_damaged(at_limits))
    first = f.formats["standard"].periods[0].decks
    assert len(first[0].cards) == 400
    assert first[0].colours is None
    assert first[1].colours == frozenset("WUBRG")
    assert first[2].colours == frozenset()
    std = f.formats["standard"]
    assert (len(std.periods), len(std.rules), len(std.roles)) == (6, 2000, 50)


def test_parse_file_refuses_what_is_not_a_file():
    for data in (None, [], "schema 1", 1):
        with pytest.raises(deck_names.DeckFileError):
            deck_names.parse_file(data)


def test_parse_bytes_refuses_oversized_and_non_json():
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_bytes(b" " * (deck_names.MAX_FILE_BYTES + 1))
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_bytes(b"{not json")


HUGE_INT = "1" + "0" * 400


@pytest.mark.parametrize(
    "old, where",
    [
        ('"ethereal armor": 0.97', "cards['ethereal armor']"),
        ('"aggro_mana": 2.3', "makeup.aggro_mana"),
    ],
)
def test_parse_bytes_refuses_a_number_too_large_for_a_float(old, where):
    text = json.dumps(SAMPLE_FILE)
    assert old in text
    key = old.split(":")[0]
    raw = text.replace(old, f"{key}: {HUGE_INT}", 1).encode("utf-8")
    with pytest.raises(deck_names.DeckFileError, match=r"too large") as caught:
        deck_names.parse_bytes(raw)
    assert where in str(caught.value)


def test_parse_file_refuses_a_number_too_large_for_a_float():
    data = copy.deepcopy(SAMPLE_FILE)
    _deck(data)["cards"]["ethereal armor"] = 10**400
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_file(data)


def test_parse_bytes_refuses_deep_nesting():
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_bytes(b"[" * 200000 + b"]" * 200000)


def test_parse_bytes_refuses_text_that_is_not_utf8():
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_bytes(b'{"schema": 1, "built": "\xff"}')


def test_parse_bytes_reads_the_sample():
    raw = json.dumps(SAMPLE_FILE).encode("utf-8")
    assert deck_names.parse_bytes(raw) == deck_names.parse_file(SAMPLE_FILE)


def test_unknown_keys_and_formats_are_ignored():
    def add_unknowns(d):
        d["extra"] = {"anything": [1, 2]}
        d["formats"]["pauper"] = {"rules": "not even a list"}
        _standard(d)["extra"] = True
        _standard(d)["rules"][0]["extra"] = None
        _standard(d)["periods"][0]["extra"] = "x"
        _deck(d)["extra"] = 7
        _standard(d)["makeup"]["extra"] = "y"

    f = deck_names.parse_file(_damaged(add_unknowns))
    assert "pauper" not in f.formats
    assert f == deck_names.parse_file(SAMPLE_FILE)


def test_every_part_of_a_format_is_optional():
    f = deck_names.parse_file({"schema": 1, "built": "2026-11-27", "formats": {"historic": {}}})
    assert f.sources == ()
    assert f.formats["historic"] == deck_names.FormatData(
        rules=(), roles={}, makeup=None, periods=()
    )


def test_format_keys():
    assert deck_names.FORMAT_KEYS == (
        "standard",
        "alchemy",
        "explorer",
        "historic",
        "timeless",
        "brawl",
    )


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Opt (Instant)", "opt"),
        ("Fire // Ice", "fire"),
        ("  Llanowar Elves ", "llanowar elves"),
        (None, ""),
    ],
)
def test_normalize_card(raw, expected):
    assert deck_names.normalize_card(raw) == expected


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Fire // Ice (Instant)", "fire"),
        ("", ""),
        ("Ajani, Nacatl Pariah (Creature)", "ajani, nacatl pariah"),
    ],
)
def test_normalize_card_more_shapes(raw, expected):
    assert deck_names.normalize_card(raw) == expected
