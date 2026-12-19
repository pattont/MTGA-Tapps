"""The name rule (name_scrub.py) over the cases it shares with the dashboard's
share/names.ts (tests/fixtures/name_rule_cases.json)."""

import json
import re
from pathlib import Path

import pytest

from mtga_tracker.name_scrub import NameLeft, find_names, scrub

CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "name_rule_cases.json").read_text(encoding="utf-8")
)

_TOKEN = re.compile(r"\{(opponent|you|your)\}")


def _opens_sentence(before: str) -> bool:
    return (
        before.strip() == ""
        or re.search(r"[.!?]\s*$", before) is not None
        or re.search(r"\n[ \t]*$", before) is not None
    )


def render(expected: str) -> str:
    """The fixture's expected text in this module's words: "Opponent" always,
    "you" / "your" with a capital at the start of a sentence."""
    out = ""
    last = 0
    for match in _TOKEN.finditer(expected):
        out += expected[last : match.start()]
        word = {"opponent": "Opponent", "you": "you", "your": "your"}[match.group(1)]
        if match.group(1) != "opponent" and _opens_sentence(out):
            word = word[0].upper() + word[1:]
        out += word
        last = match.end()
    return out + expected[last:]


@pytest.mark.parametrize("case", CASES, ids=[case["about"] for case in CASES])
def test_every_shared_case(case):
    out = scrub(case["text"], opponent_names=[case["opponent"]], player_names=[case["player"]])
    assert out == render(case["expected"])
    assert find_names(out, [case["opponent"], case["player"]]) == []


@pytest.mark.parametrize("case", CASES, ids=[case["about"] for case in CASES])
def test_brackets_are_left_byte_for_byte(case):
    out = scrub(case["text"], opponent_names=[case["opponent"]], player_names=[case["player"]])
    assert re.findall(r"\[[^\]]*\]", out) == re.findall(r"\[[^\]]*\]", case["text"])


def test_find_names_reports_what_is_left():
    assert find_names("Tim was slow, Bobby too", ["Tim", "Bob", "Ann"]) == ["Tim"]
    assert find_names("[Tim's Gambit] and my time", ["Tim"]) == []
    assert find_names("和王伟打了三局", ["王伟"]) == ["王伟"]


def test_short_names_and_nothing_to_do():
    assert scrub("I won", opponent_names=["I"], player_names=[]) == "I won"
    assert scrub("", opponent_names=["Tim"], player_names=["Ann"]) == ""
    assert scrub(None, opponent_names=["Tim"], player_names=[]) == ""
    assert scrub("Tim won", opponent_names=[], player_names=[]) == "Tim won"
    assert find_names("I won", ["I", ""]) == []


def test_several_names_for_one_side_and_shown_opponents():
    out = scrub("Tim and Ann both", opponent_names=["Tim", "Ann"], player_names=[])
    assert out == "Opponent and Opponent both"
    # The opponent shown, the player's own name still taken out.
    assert scrub("Tim beat Lumen", opponent_names=[], player_names=["Lumen"]) == "Tim beat you"


def test_name_left_is_a_value_error():
    assert issubclass(NameLeft, ValueError)


def test_ascii_shortcut_respects_word_spacing_and_unicode_equivalents(monkeypatch):
    assert scrub("BOB   Smith won", opponent_names=["Bob Smith"], player_names=[]) == "Opponent won"
    assert scrub("STRASSE won", opponent_names=["Straße"], player_names=[]) == "Opponent won"
    assert scrub("İris won", opponent_names=["Iris"], player_names=[]) == "Opponent won"
    monkeypatch.setattr("mtga_tracker.name_scrub._matcher", lambda _: pytest.fail("unused regex"))
    assert scrub("Mono Red", opponent_names=["Bob Smith"], player_names=["Joe"]) == "Mono Red"
