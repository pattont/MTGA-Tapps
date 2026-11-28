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


# --- The matcher: steps 1 to 3 (lists and rules) --------------------------------------------

F = deck_names.parse_file(SAMPLE_FILE)
Match = deck_names.Match
match = deck_names.match

IN_P1 = "2026-10-20T12:00:00+00:00"
IN_P2 = "2026-11-20T12:00:00+00:00"
OUTSIDE = "2020-01-01T00:00:00+00:00"
A_CARDS = ["ethereal armor", "sentinel of the nameless city", "audacity", "sheltered by ghosts"]
UNKNOWN_CARDS = ["made-up card one", "made-up card two", "made-up card three", "made-up card four"]
# Every condition of the Energy rule, and the plain "Mardu" list of period 2.
RULE_CARDS = ["guide of souls", "amped raiders", "galvanic discharge", "ocelot pride"]
MARDU_CARDS_WITH_RULE = RULE_CARDS


def _variant(change):
    data = copy.deepcopy(SAMPLE_FILE)
    change(data)
    return deck_names.parse_file(data)


def _one_period_file(decks):
    """A standard format of one open period holding ``decks``, and no rules."""
    period = {"id": 9, "start": "2026-11-01T00:00:00+00:00", "end": None, "decks": decks}
    return deck_names.parse_file(
        {"schema": 1, "built": "2026-11-27", "formats": {"standard": {"periods": [period]}}}
    )


def _ladder(name, colors, played, cards):
    return {"name": name, "played": played, "colors": colors, "plain": False, "cards": cards}


def test_list_match_names_the_deck():
    # 4 of deck A's cards, started inside period 2
    assert match(F, "standard", A_CARDS, "W", IN_P2) == Match("Mono-White Auras", "list", 2)
    assert match(F, "standard", A_CARDS, "W", IN_P1) == Match("Mono-White Auras", "list", 1)


def test_off_colour_card_rules_a_deck_out():
    # A's cards, colours "WU": A is skipped
    assert match(F, "standard", A_CARDS, "WU", IN_P2) is None


def test_close_call_prefers_fewer_unseen_colours_then_more_played():
    cards = {"card a": 1.0, "card b": 1.0, "card c": 1.0, "card d": 1.0}
    seen = list(cards)
    slightly_worse = dict(cards, **{"card d": 0.6})  # scores 0.975 against 1.0
    much_worse = dict(cards, **{"card d": 0.2})  # scores 0.825: outside the 0.08 margin

    # Within the margin, the deck with fewer colours not seen wins, though it scores
    # lower and is played less.
    f = _one_period_file(
        [
            _ladder("Boros Aggro", "WR", 9000, cards),
            _ladder("Mono-Red Aggro", "R", 100, slightly_worse),
        ]
    )
    assert match(f, "standard", seen, "R", IN_P2) == Match("Mono-Red Aggro", "list", 9)

    # Same colours not seen: the more played deck wins.
    f = _one_period_file(
        [
            _ladder("Mono-Red Aggro", "R", 100, cards),
            _ladder("Mono-Red Burn", "R", 9000, slightly_worse),
        ]
    )
    assert match(f, "standard", seen, "R", IN_P2) == Match("Mono-Red Burn", "list", 9)

    # Outside the margin, the best score wins.
    f = _one_period_file(
        [
            _ladder("Boros Aggro", "WR", 100, cards),
            _ladder("Mono-Red Aggro", "R", 9000, much_worse),
        ]
    )
    assert match(f, "standard", seen, "R", IN_P2) == Match("Boros Aggro", "list", 9)


def test_two_cards_name_nothing():
    assert match(F, "standard", A_CARDS[:2], "W", IN_P2) is None
    # Under three cards, not even a rule that holds names the deck.
    prowess = ["monastery swiftspear", "slickshot show-off"]
    assert match(F, "standard", prowess, "UR", None) is None
    assert match(F, "standard", prowess + ["made-up card one"], "UR", None) == Match(
        "Izzet Prowess", "rule", None
    )


def test_a_card_no_deck_holds_counts_against_all():
    # 3 of A's cards + 4 unknown cards: below the floor
    three = ["ethereal armor", "audacity", "sheltered by ghosts"]
    assert match(F, "standard", three, "W", IN_P2) == Match("Mono-White Auras", "list", 2)
    assert match(F, "standard", three + UNKNOWN_CARDS, "W", IN_P2) is None


def test_list_needs_three_cards_in_the_deck():
    # Two of A's cards and one card of no deck: only two hits.
    seen = A_CARDS[:2] + UNKNOWN_CARDS[:1]
    assert match(F, "standard", seen, "W", IN_P2) is None


def test_game_outside_every_period_skips_lists_and_uses_rules():
    assert match(F, "standard", RULE_CARDS, "R", OUTSIDE).source == "rule"
    assert match(F, "standard", RULE_CARDS, "R", OUTSIDE) == Match("Mono-Red Energy", "rule", None)
    assert match(F, "standard", A_CARDS, "W", OUTSIDE) is None
    assert match(F, "standard", RULE_CARDS, "R", None) == Match("Mono-Red Energy", "rule", None)


def test_format_without_lists_uses_rules():
    f = _variant(lambda d: d["formats"]["standard"].pop("periods"))
    assert match(f, "standard", RULE_CARDS, "WR", IN_P2) == Match("Boros Energy", "rule", None)
    assert match(f, "standard", A_CARDS, "W", IN_P2) is None


def test_plain_list_gives_colours_not_a_name():
    # the plain "Mardu" deck matches; the rule name takes its colours, not the one colour seen
    assert match(F, "standard", MARDU_CARDS_WITH_RULE, "R", IN_P2) == Match(
        "Mardu Energy", "rule", 2
    )
    # Without a rule the plain list alone names nothing.
    no_rule = ["ocelot pride", "galvanic discharge", "amped raiders"]
    assert match(F, "standard", no_rule, "R", IN_P2) is None


ENERGY_PASSES = ["guide of souls", "amped raiders", "galvanic discharge", "ocelot pride"]


@pytest.mark.parametrize(
    "seen, named",
    [
        (ENERGY_PASSES, True),
        # any: either card of the group will do
        (["guide of souls", "static prison", "galvanic discharge", "ocelot pride"], True),
        # two: any two of the group of three
        (["guide of souls", "amped raiders", "ajani, nacatl pariah", "ocelot pride"], True),
        # all: a required card not seen yet fails the rule
        (["made-up card one", "amped raiders", "galvanic discharge", "ocelot pride"], False),
        # any: no card of the group seen
        (["guide of souls", "made-up card one", "galvanic discharge", "ocelot pride"], False),
        # two: only one card of the group seen
        (["guide of souls", "amped raiders", "galvanic discharge", "made-up card one"], False),
        # none: an excluded card seen fails the rule
        (ENERGY_PASSES + ["ethereal armor"], False),
    ],
)
def test_rule_kinds(seen, named):
    # all / any / two / none, each failing and passing; a required card not seen fails
    expected = Match("Mono-Red Energy", "rule", None) if named else None
    assert match(F, "standard", seen, "R", None) == expected


def test_rule_with_most_conditions_met_wins():
    def add_rules(d):
        d["formats"]["standard"]["rules"] = [
            {"name": "Small", "color": True, "own": True, "all": ["card a"]},
            {"name": "Big", "color": True, "own": False, "all": ["card a", "card b"]},
        ]

    f = _variant(add_rules)
    assert match(f, "standard", ["card a", "card b", "card c"], "G", None) == Match(
        "Mono-Green Big", "rule", None
    )
    assert match(f, "standard", ["card a", "card c", "card d"], "G", None) == Match(
        "Mono-Green Small", "rule", None
    )


def test_rule_tie_goes_to_the_own_rule():
    def add_rules(d):
        d["formats"]["standard"]["rules"] = [
            {"name": "Borrowed", "color": True, "own": False, "all": ["card a", "card b"]},
            {
                "name": "Ours",
                "color": True,
                "own": True,
                "any": [["card a"]],
                "two": [["card b", "card c"]],
            },
            {"name": "Ours Too", "color": True, "own": True, "all": ["card a", "card c"]},
        ]

    f = _variant(add_rules)
    # Both weigh 2 and hold; the own rule wins, the first of them on a further tie.
    assert match(f, "standard", ["card a", "card b", "card c"], "B", None) == Match(
        "Mono-Black Ours", "rule", None
    )


def test_rule_without_colour_flag_keeps_its_name():
    # color false: name unchanged
    f = _variant(lambda d: d["formats"]["standard"]["rules"][0].update(color=False))
    assert match(f, "standard", RULE_CARDS, "R", None) == Match("Energy", "rule", None)
    assert match(f, "standard", RULE_CARDS, "R", IN_P2) == Match("Energy", "rule", 2)


def test_rule_name_without_a_known_colour_is_bare():
    assert match(F, "standard", RULE_CARDS, "", None) == Match("Energy", "rule", None)


def test_unknown_pool_names_nothing():
    assert match(F, "pauper", A_CARDS, "W", IN_P2) is None
    assert match(F, "historic", A_CARDS, "W", IN_P2) is None


def test_brawl_uses_no_lists_and_no_rules():
    def copy_standard_into_brawl(d):
        std = d["formats"]["standard"]
        d["formats"]["brawl"].update(rules=std["rules"], periods=std["periods"])

    f = _variant(copy_standard_into_brawl)
    assert match(f, "brawl", A_CARDS, "W", IN_P2) is None
    assert match(f, "brawl", RULE_CARDS, "R", IN_P2) is None


def test_match_takes_card_info_without_using_it_yet():
    info = {card: deck_names.CardInfo("creature", 2.0) for card in A_CARDS}
    assert match(F, "standard", A_CARDS, "W", IN_P2, card_info=info) == Match(
        "Mono-White Auras", "list", 2
    )


@pytest.mark.parametrize(
    "started_at, period_id",
    [
        ("2026-10-01T16:00:00+00:00", 1),  # a period's start is inside it
        ("2026-10-01T15:59:59+00:00", None),
        ("2026-11-10T15:59:59+00:00", 1),
        ("2026-11-10T16:00:00+00:00", 2),  # its end is not: the next period holds it
        ("2026-11-10T17:00:00+02:00", 1),  # 15:00 UTC
        ("2026-11-10T16:30:00", 2),  # no time zone is UTC
        ("2026-11-10 16:30:00", 2),
        ("2026-11-10T16:30:00Z", 2),
        ("2099-01-01T00:00:00+00:00", 2),  # the last period has no end
        ("2020-01-01T00:00:00+00:00", None),
        (None, None),
        ("", None),
        ("not a time", None),
    ],
)
def test_period_for(started_at, period_id):
    period = deck_names.period_for(F.formats["standard"], started_at)
    assert (period.id if period else None) == period_id


def test_period_for_a_format_without_periods():
    assert deck_names.period_for(F.formats["brawl"], IN_P2) is None
