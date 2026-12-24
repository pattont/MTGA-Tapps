"""Reading an AI Coach reply (ai_replies.py)."""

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


def test_json_with_nothing_usable_is_rejected():
    parsed = _parse('{"note": "nothing here"}')
    assert parsed is None


# --- sideboard plans -------------------------------------------------------------

DECKLIST = {
    "main": [
        {"name": "Llanowar Elves", "quantity": 4},
        {"name": "Salt Vampire", "quantity": 2},
        {"name": "Unholy Annex // Ritual Chamber", "quantity": 4},
        {"name": "Forest", "quantity": 20},
    ],
    "sideboard": [
        {"name": "Duress", "quantity": 3},
        {"name": "Torpor Orb", "quantity": 2},
        {"name": "Day of Black Sun", "quantity": 1},
    ],
}
THEIRS = {"Not on My Watch", "Captain America, Super-Soldier"}


def _plan(**overrides):
    plan = {
        "summary": "A creature deck with first strike.",
        "in": [{"card": "Torpor Orb", "count": 2, "why": "Stops their enter triggers."}],
        "out": [{"card": "Salt Vampire", "count": 2, "why": "Trades badly."}],
        "on_play_vs_draw": "Same plan.",
        "watch_for": [{"card": "Not on My Watch", "why": "Attack with the lesser creature."}],
        "confidence": "low",
    }
    plan.update(overrides)
    return json.dumps(plan)


def _parse_plan(raw):
    return parse_reply(raw, "sideboard", known_cards=THEIRS, decklist=DECKLIST)


def test_a_sideboard_plan_parses_and_keeps_the_lists_spelling():
    parsed = _parse_plan(
        _plan(
            **{
                "in": [{"card": "torpor orb", "count": "2", "why": "x"}],
                "out": [{"card": "Unholy Annex", "count": 2}],
            }
        )
    )
    assert parsed.status == "structured"
    assert parsed.data["in"] == [{"card": "Torpor Orb", "count": 2, "why": "x"}]
    assert parsed.data["out"] == [
        {"card": "Unholy Annex // Ritual Chamber", "count": 2, "why": None}
    ]
    assert parsed.data["in_total"] == 2 and parsed.data["out_total"] == 2
    assert parsed.data["watch_for"] == [
        {"card": "Not on My Watch", "why": "Attack with the lesser creature."}
    ]
    assert parsed.dropped == []


def test_cards_not_in_the_sideboard_or_too_many_copies_are_dropped_and_listed():
    parsed = _parse_plan(
        _plan(
            **{
                "in": [
                    {"card": "Torpor Orb", "count": 2},
                    {"card": "Llanowar Elves", "count": 1},  # a main-deck card
                    {"card": "Day of Black Sun", "count": 2},  # the sideboard has 1
                ],
                "out": [
                    {"card": "Salt Vampire", "count": 2},
                    {"card": "Duress", "count": 1},  # a sideboard card
                ],
            }
        )
    )
    assert [line["card"] for line in parsed.data["in"]] == ["Torpor Orb"]
    assert [line["card"] for line in parsed.data["out"]] == ["Salt Vampire"]
    assert parsed.dropped == [
        "1 Llanowar Elves, which is not in your sideboard",
        "2 Day of Black Sun: your sideboard has 1",
        "1 Duress, which is not in your main deck",
    ]
    assert parsed.data["dropped"] == parsed.dropped


def test_lines_of_one_card_add_up_before_the_copies_check():
    parsed = _parse_plan(
        _plan(**{"in": [{"card": "Duress", "count": 2}, {"card": "Duress", "count": 2}]})
    )
    assert parsed.data["in"] == []
    assert parsed.dropped == ["4 Duress: your sideboard has 3"]


def test_an_unbalanced_plan_is_kept_as_it_is():
    parsed = _parse_plan(
        _plan(
            **{
                "in": [{"card": "Duress", "count": 3}],
                "out": [{"card": "Salt Vampire", "count": 2}],
            }
        )
    )
    assert parsed.data["in_total"] == 3
    assert parsed.data["out_total"] == 2
    assert parsed.dropped == []


def test_a_card_on_both_sides_and_an_unseen_watch_card_are_dropped():
    # One Duress in the main deck too: in and out are each possible alone.
    decklist = {**DECKLIST, "main": [*DECKLIST["main"], {"name": "Duress", "quantity": 1}]}
    parsed = parse_reply(
        _plan(
            **{
                "in": [{"card": "Duress", "count": 1}],
                "out": [{"card": "Duress", "count": 1}, {"card": "Salt Vampire", "count": 1}],
                "watch_for": [
                    {"card": "Wrath of Test", "why": "never seen"},
                    "Keep mana up for their tricks.",
                    {"card": "Not on My Watch", "why": "a"},
                    {"card": "Not on My Watch", "why": "b"},
                    {"card": "Not on My Watch", "why": "c"},
                ],
            }
        ),
        "sideboard",
        known_cards=THEIRS,
        decklist=decklist,
    )
    assert parsed.data["in"] == []
    assert parsed.data["out"] == [{"card": "Salt Vampire", "count": 1, "why": None}]
    assert parsed.data["watch_for"][0] == {"card": None, "why": "Keep mana up for their tricks."}
    assert len(parsed.data["watch_for"]) == 3
    assert parsed.dropped == [
        "Duress, which it put both in and out",
        "watching for Wrath of Test, which they were never seen with",
        "1 watch-for notes past the first 3",
    ]


def test_a_sideboard_reply_with_nothing_usable_is_rejected():
    parsed = _parse_plan(json.dumps({"confidence": "low", "in": [], "out": []}))
    assert parsed is None
    assert _parse_plan("Bring in Torpor Orb, take out Salt Vampire.").status == "plain"


# --- losses reviews ---------------------------------------------------------------

LETTERS = ["A", "B", "C", "D", "E"]


def _losses_reply(**changes):
    body = {
        "summary": "Long games against control end in concessions at high life.",
        "patterns": [
            {
                "title": "Full life, no way through",
                "games": ["B", "C", "D"],
                "explanation": "You conceded at 20 life after long games.",
                "kind": "matchup",
                "advice": "Keep a threat back for after the sweeper.",
            },
            {
                "title": "Short on lands",
                "games": ["A", "E"],
                "explanation": "Two games saw fewer lands than expected.",
                "kind": "luck",
                "advice": None,
            },
        ],
        "luck_note": "Lands ran a little under the deck's rate.",
        "next_steps": ["Watch game D in the replay."],
        "confidence": "medium",
    }
    body.update(changes)
    return json.dumps(body)


def test_a_losses_review_parses():
    parsed = parse_reply(_losses_reply(), "losses", letters=LETTERS)
    assert parsed.status == "structured" and parsed.dropped == []
    assert [pattern["games"] for pattern in parsed.data["patterns"]] == [
        ["B", "C", "D"],
        ["A", "E"],
    ]
    assert parsed.data["patterns"][1]["advice"] is None
    assert parsed.data["luck_note"] == "Lands ran a little under the deck's rate."
    assert parsed.data["confidence"] == "medium"


def test_an_unknown_letter_in_a_pattern_is_dropped_and_listed():
    patterns = [
        {
            "title": "Wide boards",
            "games": ["a", "Game C", "Q", "C", "F."],
            "explanation": "x",
            "kind": "play",
        }
    ]
    parsed = parse_reply(_losses_reply(patterns=patterns), "losses", letters=LETTERS)
    assert parsed.data["patterns"][0]["games"] == ["A", "C"]
    assert parsed.dropped == [
        "game Q in Wide boards, which is not one of these losses",
        "game F in Wide boards, which is not one of these losses",
    ]


def test_a_pattern_kind_outside_the_list_has_none_and_limits_hold():
    patterns = [
        {"title": f"p{index}", "games": ["A"], "explanation": "x", "kind": "tilt"}
        for index in range(7)
    ]
    parsed = parse_reply(
        _losses_reply(patterns=patterns, next_steps=["a", "b", "c", "d"], confidence="sure"),
        "losses",
        letters=LETTERS,
    )
    assert len(parsed.data["patterns"]) == 5
    assert {pattern["kind"] for pattern in parsed.data["patterns"]} == {None}
    assert parsed.data["next_steps"] == ["a", "b", "c"]
    assert parsed.data["confidence"] is None
    assert "2 patterns past the first 5" in parsed.dropped


def test_a_losses_reply_with_nothing_usable_is_rejected():
    parsed = parse_reply('{"patterns": []}', "losses", letters=LETTERS)
    assert parsed is None


def test_unfinished_object_is_never_plain_but_mana_symbols_are():
    assert _parse('Here is my review:\n```json\n{"moments":[{"turn":1}') is None
    assert _parse('{"verdict": "Lost on turn') is None
    assert _parse("{2}{R} would have been enough.").status == "plain"


def test_moment_must_match_this_turn_and_uses_recorded_lands():
    moment = dict(
        turn=1,
        card="Looter",
        title="Strong one-land opening",
        decision=1,
        alternative="Wait",
        tradeoff="Less pressure",
    )
    raw = json.dumps(dict(verdict="Close", moments=[moment, dict(moment, turn=2)]))
    result = parse_reply(
        raw,
        "game",
        known_cards={"Looter"},
        total_turns=2,
        anchors={1: [("Replay: [Looter] moved", 42)], 2: [("[Other] cast", 44)]},
        kept_lands=2,
    )
    assert len(result.data["moments"]) == 1 and result.dropped
    saved = result.data["moments"][0]
    assert saved["title"] == "Opening hand · 2 lands"
    assert saved["observations"] == ["[Looter] moved"] and saved["row_id"] == 42
    assert saved["alternative"] == "Wait" and saved["tradeoff"] == "Less pressure"


def test_sideboard_variants_are_checked_independently():
    variant = json.loads(_plan())
    parsed = _parse_plan(
        _plan(on_draw=variant, on_play={**variant, "in": [{"card": "Unknown", "count": 1}]})
    )
    assert parsed.data["on_draw"]["in_total"] == 2
    assert parsed.data["on_play"]["in_total"] == 0 and parsed.data["on_play"]["dropped"]


def test_metric_patterns_need_two_supporting_letters():
    pattern = dict(title="Flood", metric="flood", games=["A", "B", "C"])
    raw = json.dumps(dict(summary="Review", patterns=[pattern]))
    for games in (["A"], ["A", "C"]):
        result = parse_reply(
            raw, "losses", letters=["A", "B", "C"], metrics={"flood": dict(letters=games)}
        )
        assert [p["games"] for p in result.data["patterns"]] == ([games] if len(games) > 1 else [])


def test_empty_play_draw_variants_do_not_make_a_match_review():
    scope = {"checks": {}, "decklist": {"main": [], "sideboard": []}}
    raw = json.dumps({"plan": {"on_play": {}, "on_draw": {"in": [], "out": []}}})
    assert parse_reply(raw, "match", match_scope=scope) is None


def test_decision_uses_prior_reveal_not_later_response_even_on_same_turn():
    anchors = {
        9: [("Opponent: revealed [Mortify]", 80)],
        17: [
            ("You: played [Swamp]", 90),
            ("You: cast [Emrakul]", 91),
            ("Opponent: cast [Mortify] -> [Emrakul]", 92),
        ],
    }
    play = dict(turn=17, decision="E3", card="Emrakul", prior=1, advice="Consider removal.")
    raw = _reply(
        moments=[
            play,
            dict(play, prior="E2"),
            dict(play, prior=4),
            dict(play, prior=3),
            dict(play, decision=2),
            dict(play, decision=1),
            dict(play, decision=None),
            dict(play, prior=700),
        ]
    )
    for kind in ("game", "match"):
        scope = {
            "checks": {1: dict(anchors=anchors, cards=["Emrakul"], turns=17, can_compare=False)}
        }
        body = json.loads(raw)
        for item in body["moments"]:
            item["game"] = 1
        body["limits"] = "No full turn-by-turn log after turn 17."
        parsed = parse_reply(json.dumps(body), kind, anchors=anchors, match_scope=scope)
        assert parsed.data["limits"] is None
        assert len(parsed.dropped) == 6
        assert [
            (m["row_id"], m["prior_row_id"], m["prior_turn"]) for m in parsed.data["moments"]
        ] == [(91, 80, 9), (91, 90, 17)]


def test_match_assesses_unchanged_list_and_never_shows_unchecked_alternatives():
    scope = {
        "checks": {n: dict(can_compare=n > 1) for n in (1, 2, 3)},
        "original": {"main": {"Cut Down": 2}, "sideboard": {"Duress": 2}},
        "log_gaps": ["Game 2 · The log ends on turn 8 of 10."],
    }
    line = {"card": "Duress", "count": 2, "why": "Disruption."}
    cut = {"card": "Cut Down", "count": 2, "why": "Few targets."}
    valid = {"game": 2, "assessment": "Adapt.", "in": [line], "out": [cut]}
    keep = {"game": 3, "assessment": "Keep the same list.", "keep": True, "in": [], "out": []}

    def checked(*items):
        raw = _reply(moments=[], boarding=items, limits="Missing log after game 3.")
        return parse_reply(raw, "match", match_scope=scope).data

    result = checked(valid, keep)
    assert not result["dropped"]
    assert result["limits"] == scope["log_gaps"][0]
    assert result["boarding"][0]["in_total"] == 2
    assert result["boarding"][1]["keep"]
    for bad in [
        {"game": 2, "assessment": "Alternative: in 4 Duress, out 4 Cut Down."},
        dict(valid, keep=True),
        dict(valid, **{"in": [dict(line, count=3)]}),
        dict(valid, **{"in": [dict(line, why="")]}),
        dict(valid, **{"in": [line, "3 extra"]}),
        dict(valid, out=[dict(cut, count=1)]),
        dict(valid, out=[dict(cut, card="Unknown")]),
    ]:
        result = checked(bad)
        assert not result["boarding"]
        assert any("G2" in reason for reason in result["dropped"])
        assert any("G3" in reason for reason in result["dropped"])


def test_only_recorded_openers_can_use_turn_zero_without_an_event():
    keep = {"turn": 0, "title": "Keep the four-land opener", "decision": None, "card": None}
    raw = _reply(moments=[keep, dict(keep, title="Cast a spell"), dict(keep, prior=2)])
    checked = parse_reply(raw, "game", anchors={}, opener=True, kept_lands=4)
    assert len(checked.data["moments"]) == 1
    assert checked.data["moments"][0]["opener"] and checked.data["moments"][0]["turn"] == 1
    assert not parse_reply(raw, "game", anchors={}, opener=False).data["moments"]


def test_assessment_does_not_repeat_an_unchecked_list_alongside_checked_swaps():
    scope = {
        "checks": {2: {"can_compare": True}},
        "original": {"main": {"Cut Down": 2}, "sideboard": {"Duress": 2}},
    }
    item = {
        "game": 2,
        "assessment": "Your plan diluted the deck. A balanced alternative is to bring in four Duress and cut four Cut Down. That would help.",
        "in": [dict(card="Duress", count=2, why="Disrupt.")],
        "out": [dict(card="Cut Down", count=2, why="Few targets.")],
    }
    result = parse_reply(_reply(moments=[], boarding=[item]), "match", match_scope=scope)
    assert result.data["boarding"][0]["assessment"] == "Your plan diluted the deck."
    assert result.data["boarding"][0]["in_total"] == 2
    item["assessment"] = "Few targets. There is no need to remove every Cut Down."
    result = parse_reply(_reply(moments=[], boarding=[item]), "match", match_scope=scope)
    assert result.data["boarding"][0]["assessment"] == "Few targets."


def test_highlights_only_rank_valid_decisions_across_the_entire_review():
    def pick(game, assessment, highlight=True, decision=1):
        return dict(
            game=game,
            turn=1,
            title="Keep pressure",
            assessment=assessment,
            highlight=highlight,
            decision=decision,
        )

    anchors = {1: [("Attack", 10)]}
    moments = [
        pick(1, "good", False),
        pick(2, "good"),
        pick(1, "mistake"),
        pick(1, "unclear"),
        pick(1, "unlucky"),
        pick(1, "good", "true"),
        pick(2, "mistake", decision=5),
    ]
    scope = {
        "checks": {i: dict(anchors=anchors, cards=[], turns=1, can_compare=False) for i in (1, 2)}
    }
    for kind in ("game", "match"):

        def highlights(items):
            result = parse_reply(_reply(moments=items), kind, anchors=anchors, match_scope=scope)
            return [
                (m.get("game"), m["assessment"])
                for m in result.data["moments"]
                if m.get("highlight")
            ]

        match = kind == "match"
        assert highlights(moments) == [
            (2 if match else None, "good"),
            (1 if match else None, "mistake"),
        ]
        assert highlights([pick(1, "good"), pick(2, "good"), pick(2, "mistake")]) == [
            (2 if match else None, "mistake")
        ]
        assert not highlights([pick(1, "unclear"), pick(2, "unlucky"), pick(1, "good", False)])
