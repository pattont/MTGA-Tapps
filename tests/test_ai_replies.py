"""Reading a Second Opinion reply (ai_replies.py)."""

import json

from mtga_tracker.ai_replies import parse_reply

KNOWN = {"Llanowar Elves", "Burst Lightning (Instant)", "Unholy Annex // Ritual Chamber"}


def _reply(**overrides):
    reply = {
        "verdict": "You lost the race on turn 6.",
        "answer": None,
        "moments": [
            {
                "turn": 3,
                "title": "Elves on curve",
                "card": "Llanowar Elves",
                "what_happened": "You cast Llanowar Elves.",
                "assessment": "good",
                "advice": None,
            }
        ],
        "takeaways": ["Keep two-landers with Elves."],
        "confidence": "medium",
        "limits": "The opponent's hand was hidden.",
    }
    reply.update(overrides)
    return json.dumps(reply)


def _parse(raw, total_turns=9):
    return parse_reply(raw, "game", total_turns=total_turns, known_cards=KNOWN)


def test_fenced_json_parses():
    parsed = _parse(f"```json\n{_reply()}\n```")
    assert parsed.status == "structured"
    assert parsed.data["verdict"] == "You lost the race on turn 6."
    assert parsed.data["moments"][0]["assessment"] == "good"
    assert parsed.data["confidence"] == "medium"
    assert parsed.dropped == []


def test_a_think_block_before_the_json_parses():
    parsed = _parse(f"<think>Turn 3 looks key. {{not json}}</think>\n{_reply()}")
    assert parsed.status == "structured"
    assert parsed.data["moments"][0]["turn"] == 3


def test_a_lone_closing_think_tag_is_cut_away():
    parsed = _parse(f"reasoning without an opening tag</think>{_reply()}")
    assert parsed.status == "structured"


def test_an_unclosed_think_block_gives_nothing():
    assert _parse("<think>Turn 3 was the turning point, so I") is None


def test_prose_with_json_inside_parses():
    parsed = _parse(f"Here is my review:\n{_reply()}\nHope it helps!")
    assert parsed.status == "structured"
    assert parsed.data["takeaways"] == ["Keep two-landers with Elves."]


def test_braces_inside_strings_do_not_end_the_object():
    parsed = _parse(_reply(verdict="Lost to {2}{R} removal on turn 4.") + " trailing }")
    assert parsed.data["verdict"] == "Lost to {2}{R} removal on turn 4."


def test_pure_prose_is_plain():
    parsed = _parse("You lost mainly because of turn 5. Keep removal for the Recruits.")
    assert parsed.status == "plain"
    assert parsed.data is None
    assert parsed.text.startswith("You lost mainly")


def test_an_empty_reply_gives_nothing():
    assert _parse("") is None
    assert _parse(None) is None
    assert _parse("<think>hm</think>   ") is None
    assert _parse("```\n```") is None


def test_turns_outside_the_game_are_dropped():
    moments = [
        {"turn": 0, "title": "Mulligan", "assessment": "good"},
        {"turn": 12, "title": "Too late", "assessment": "good"},
        {"turn": "T4", "title": "Written as T4", "assessment": "good"},
        {"turn": "never", "title": "No turn", "assessment": "good"},
    ]
    parsed = _parse(_reply(moments=moments), total_turns=9)
    assert [moment["turn"] for moment in parsed.data["moments"]] == [4]
    assert len(parsed.dropped) == 3
    assert parsed.data["dropped"] == parsed.dropped


def test_an_unknown_card_is_dropped_and_listed():
    moments = [
        {"turn": 2, "title": "Invented", "card": "Lightning Bolt", "assessment": "mistake"},
        {"turn": 2, "title": "Suffix", "card": "Burst Lightning", "assessment": "mistake"},
        {"turn": 5, "title": "One face", "card": "ritual chamber", "assessment": "good"},
    ]
    parsed = _parse(_reply(moments=moments))
    assert [moment["title"] for moment in parsed.data["moments"]] == ["Suffix", "One face"]
    assert parsed.dropped == ["a moment naming Lightning Bolt, which is not in this game"]


def test_an_unknown_assessment_becomes_unclear():
    parsed = _parse(_reply(moments=[{"turn": 2, "title": "x", "assessment": "brilliant"}]))
    assert parsed.data["moments"][0]["assessment"] == "unclear"
    assert _parse(_reply(confidence="very")).data["confidence"] is None


def test_more_than_six_moments_are_cut_to_six_and_three_takeaways():
    moments = [{"turn": turn, "title": f"m{turn}", "assessment": "good"} for turn in range(1, 9)]
    parsed = _parse(_reply(moments=moments, takeaways=["a", "b", "c", "d"]))
    assert len(parsed.data["moments"]) == 6
    assert parsed.data["takeaways"] == ["a", "b", "c"]


def test_json_with_nothing_usable_is_kept_as_plain_text():
    parsed = _parse('{"note": "nothing here"}')
    assert parsed.status == "plain"
