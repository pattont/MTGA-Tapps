"""What a game review sends (ai_prompts.py) and Arena's card text (card_database).

Games come from the anonymized replay fixtures with made-up names; card text
from a made-up Arena card database. Nothing touches the network.

Snapshots live in tests/fixtures/ai_prompts/; after a deliberate change to the
prompt, rewrite them with UPDATE_AI_PROMPT_SNAPSHOTS=1 and read the diff.
"""

import os
import sqlite3
import urllib.request
from pathlib import Path

import pytest

from mtga_tracker import ai_losses, ai_prompts, ai_sideboard, name_scrub
from mtga_tracker.card_database import CardDatabase
from tests.ai_game_fixtures import (
    OPPONENT_NAME,
    PLAYER_DECK,
    PLAYER_NAME,
    fixture_cards,
    load_replay_fixture,
    use_card_db,
    write_card_db,
)
from tests.test_matchup_sideboard import BO3, BOARDED, _build, _game

SNAPSHOTS = Path(__file__).parent / "fixtures" / "ai_prompts"
RECORDED = "mulligan_counter_unknown"


@pytest.fixture
def game(tmp_path, monkeypatch):
    """A recorded game (mulligan, counters) with card text; returns (db, game id)."""
    write_card_db(tmp_path / "Raw", fixture_cards(RECORDED))
    use_card_db(monkeypatch, tmp_path / "Raw")
    db_path = tmp_path / "t.sqlite3"
    return db_path, load_replay_fixture(db_path, RECORDED)


def _build_prompt(db_path, game_id, question=None, budget=16000, level=None):
    return ai_prompts.build_game_prompt(
        db_path,
        game_id,
        question,
        budget_tokens=budget,
        chars_per_token=3.8,
        max_tokens=16000,
        level=level,
    )


def _note(db_path, game_id, note, tags=""):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO game_annotations (game_id, note, tags, updated_at) "
            "VALUES (?, ?, ?, '2026-07-26T02:00:00')",
            (game_id, note, tags),
        )


def test_snapshots_of_every_cut_level(game):
    db_path, game_id = game
    question = "Should I have kept my first seven?"
    lengths = []
    for level in range(0, ai_prompts.MAX_CUT_LEVEL + 1):
        prompt = _build_prompt(db_path, game_id, question, level=level)
        assert prompt.cut_level == level
        assert prompt.input_chars == len(prompt.system) + len(prompt.user)
        assert prompt.system == ai_prompts.SYSTEM_GAME
        text = ai_prompts.preview_text(prompt)
        path = SNAPSHOTS / f"{RECORDED}_level{level}.txt"
        if os.environ.get("UPDATE_AI_PROMPT_SNAPSHOTS"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        assert text == path.read_text(encoding="utf-8"), f"level {level} changed"
        lengths.append(len(prompt.user))
    # Each level is no longer than the one before.
    assert all(later <= earlier for earlier, later in zip(lengths, lengths[1:]))
    assert lengths[-1] < lengths[0]


def test_the_first_level_that_fits_is_used(game):
    db_path, game_id = game
    full = _build_prompt(db_path, game_id)
    assert full.cut_level == 0 and full.fits and full.cut_text is None
    tight = _build_prompt(db_path, game_id, budget=ai_prompts.tokens_for(len(full.user), 3.8) - 1)
    assert tight.cut_level >= 1 and tight.fits
    assert tight.cut_text.startswith("The log without resolved lines")


def test_level_six_over_budget_does_not_fit(game):
    db_path, game_id = game
    prompt = _build_prompt(db_path, game_id, budget=50)
    assert prompt.cut_level == 6
    assert prompt.fits is False
    assert "no draws by turn" in prompt.cut_text


@pytest.mark.parametrize("kind,local_reply", [("game", 1000), ("sideboard", 800), ("losses", 1000)])
def test_budgets(kind, local_reply):
    assert ai_prompts.budget_for(kind, local=False, context_tokens=4096, chars_per_token=3.8) == (
        16000,
        16000,
    )
    for context in (4096, 8192):
        assert ai_prompts.budget_for(
            kind, local=True, context_tokens=context, chars_per_token=3.8
        ) == (
            min(context - 1400, ai_prompts.hosted_user_budget(kind, context - 1000, 3.8)),
            local_reply,
        )


def test_no_display_name_is_ever_inserted(game):
    db_path, game_id = game
    # A display name planted in a printed log line is the tracker's own text
    # (not free text): it does not stop the request.
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE game_events SET text = text || ' ' || ? WHERE id = "
            "(SELECT MIN(id) FROM game_events WHERE game_id = ? AND event_type = 'land')",
            (OPPONENT_NAME, game_id),
        )
    for level in range(0, ai_prompts.MAX_CUT_LEVEL + 1):
        prompt = _build_prompt(db_path, game_id, "Was turn 4 right?", level=level)
        text = prompt.system + prompt.user
        # Only the planted log line carries it; nothing else inserts a name.
        assert PLAYER_NAME not in text
        assert text.count(OPPONENT_NAME) <= 1
        assert PLAYER_DECK in text


def test_an_opponent_named_like_a_word_in_card_text(tmp_path, monkeypatch):
    write_card_db(tmp_path / "Raw", fixture_cards(RECORDED))
    use_card_db(monkeypatch, tmp_path / "Raw")
    db_path = tmp_path / "t.sqlite3"
    game_id = load_replay_fixture(db_path, RECORDED, opponent_name="Gain")
    _note(db_path, game_id, "Gain had it. Will gain more next time", "Gain's deck")
    prompt = _build_prompt(db_path, game_id)
    assert "you gain" in prompt.user  # card text untouched
    assert "Gain" not in prompt.user
    # Free text follows the name rule, which ignores case.
    assert "Opponent had it. Will Opponent more next time" in prompt.user
    assert "Tags: Opponent's deck" in prompt.user


def test_the_note_tags_question_and_deck_names_are_scrubbed(game):
    db_path, game_id = game
    _note(
        db_path,
        game_id,
        f"{OPPONENT_NAME} had the answer; {PLAYER_NAME}'s hand was slow. [{OPPONENT_NAME}] "
        f"https://example.com/{OPPONENT_NAME}",
        f"vs {OPPONENT_NAME},tilt",
    )
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE participants SET deck_name = ? WHERE game_id = ? AND role = 'player'",
            (f"{PLAYER_NAME}'s Elves", game_id),
        )
        conn.execute(
            "UPDATE participants SET deck_match = ?, deck_match_source = 'user' "
            "WHERE game_id = ? AND role = 'opponent'",
            (f"{OPPONENT_NAME} Ramp", game_id),
        )
    prompt = _build_prompt(db_path, game_id, f"Did {OPPONENT_NAME} bluff on turn 5?")
    text = prompt.system + prompt.user
    assert OPPONENT_NAME not in text and PLAYER_NAME not in text
    assert "Opponent had the answer; your hand was slow. (Opponent) (link)" in text
    assert "Tags: vs Opponent; tilt" in text
    assert "Did Opponent bluff on turn 5?" in text
    assert "Your deck: Your Elves" in text
    assert "Opponent's deck: Opponent Ramp" in text


def test_a_placeholder_name_is_not_a_name(tmp_path, monkeypatch):
    """The tracker stores "Opponent" / "You" when Arena never gave a name. Those
    are the words the scrub itself writes, so they must not stop a request."""
    write_card_db(tmp_path / "Raw", fixture_cards(RECORDED))
    use_card_db(monkeypatch, tmp_path / "Raw")
    db_path = tmp_path / "t.sqlite3"
    game_id = load_replay_fixture(db_path, RECORDED, player_name="You", opponent_name="Opponent")
    _note(db_path, game_id, "My opponent kept removal up. Should you hold the counter?", "opponent")
    prompt = _build_prompt(db_path, game_id, "Did my opponent have it when you attacked?")
    assert "My opponent kept removal up. Should you hold the counter?" in prompt.user
    assert "Did my opponent have it when you attacked?" in prompt.user
    assert "Tags: opponent" in prompt.user


@pytest.mark.parametrize("where", ["note", "question", "deck"])
def test_a_name_left_after_the_scrub_stops_the_request(game, monkeypatch, where):
    db_path, game_id = game
    monkeypatch.setattr(name_scrub, "scrub", lambda text, **_names: text)
    question = None
    if where == "note":
        _note(db_path, game_id, f"{OPPONENT_NAME} again")
    elif where == "question":
        question = f"Why did {PLAYER_NAME} lose?"
    else:
        with sqlite3.connect(db_path) as conn:
            conn.execute(
                "UPDATE participants SET deck_name = ? WHERE game_id = ? AND role = 'player'",
                (f"{PLAYER_NAME} Elves", game_id),
            )
    with pytest.raises(ai_prompts.NameLeft):
        _build_prompt(db_path, game_id, question)


def _note_block(user):
    blocks = [block for block in user.split("\n\n") if block.startswith("PLAYER'S NOTE")]
    return blocks[0] if blocks else None


def test_a_question_that_is_the_note_sends_the_words_once(game):
    """The game page asks with the note's text: the note block then leaves the
    words out, compared with whitespace collapsed and case ignored."""
    db_path, game_id = game
    _note(db_path, game_id, "Should I have kept\n my first  seven?", "mull,tilt")
    with_note = _build_prompt(db_path, game_id)
    asked = _build_prompt(db_path, game_id, "  should i have KEPT my first seven? ")
    assert with_note.user.count("Should I have kept") == 1
    assert _note_block(with_note.user) == (
        "PLAYER'S NOTE\nShould I have kept\n my first  seven?\nTags: mull; tilt"
    )
    assert asked.user.count("first seven?") == 1
    assert _note_block(asked.user) == "PLAYER'S NOTE\nTags: mull; tilt"
    assert "QUESTION\nshould i have KEPT my first seven?\n" in asked.user
    # Everything before the note block is what it was.
    assert asked.user.split("PLAYER'S NOTE")[0] == with_note.user.split("PLAYER'S NOTE")[0]


def test_a_question_that_is_the_note_without_tags_drops_the_block(game):
    db_path, game_id = game
    _note(db_path, game_id, "Was the attack on 4 right?")
    asked = _build_prompt(db_path, game_id, "Was the attack on 4 right?")
    assert _note_block(asked.user) is None
    assert asked.user.endswith("QUESTION\nWas the attack on 4 right?\n")


def test_another_question_or_none_keeps_the_note(game):
    db_path, game_id = game
    _note(db_path, game_id, "Was the attack on 4 right?")
    other = _build_prompt(db_path, game_id, "Was the attack on 5 right?")
    assert _note_block(other.user) == "PLAYER'S NOTE\nWas the attack on 4 right?"
    assert "QUESTION\nWas the attack on 5 right?" in other.user
    none = _build_prompt(db_path, game_id)
    assert _note_block(none.user) == "PLAYER'S NOTE\nWas the attack on 4 right?"
    assert none.user.endswith("QUESTION\nnone\n")


def test_a_question_that_is_the_note_is_still_checked_for_names(game, monkeypatch):
    db_path, game_id = game
    monkeypatch.setattr(name_scrub, "scrub", lambda text, **_names: text)
    _note(db_path, game_id, f"Why did {OPPONENT_NAME} keep?")
    with pytest.raises(ai_prompts.NameLeft):
        _build_prompt(db_path, game_id, f"Why did {OPPONENT_NAME} keep?")


def test_question_is_note():
    assert ai_prompts.question_is_note(" Keep\n or  SHIP? ", "keep or ship?")
    assert not ai_prompts.question_is_note("Keep or ship?", "Keep or ship")
    assert not ai_prompts.question_is_note(None, "")
    assert not ai_prompts.question_is_note("  ", "")
    assert not ai_prompts.question_is_note("Keep?", None)


def test_the_question_is_capped():
    assert len(ai_prompts.clean_question("x" * 900)) == ai_prompts.QUESTION_MAX
    assert ai_prompts.clean_question("   ") is None
    assert ai_prompts.clean_question(" Keep\n or  ship? ") == "Keep or ship?"


def test_card_text_symbols_and_names(game):
    db_path, game_id = game
    prompt = _build_prompt(db_path, game_id)
    assert "{T}: Add {G}." in prompt.user  # Arena's {oT} / {oG}
    assert "CARDNAME" not in prompt.user
    assert "<i>" not in prompt.user
    level3 = _build_prompt(db_path, game_id, level=3)
    # Mana-only lands lose their text at level 3.
    assert "{T}: Add {G}." not in level3.user.split("CARD TEXT", 1)[1]


def test_bo3_game_two_lists_the_swaps(tmp_path):
    db_path = _build(
        tmp_path,
        [("m1", BO3, 3, "2026-06-01", [_game(1, "loss"), _game(2, "win", 0, BOARDED)])],
    )
    prompt = _build_prompt(db_path, "m1-2")
    assert "Game 2 of a Best-of-3." in prompt.user
    assert "Swaps from game 1: in " in prompt.user
    game_one = _build_prompt(db_path, "m1-1")
    assert "Swaps from game" not in game_one.user


def test_a_reconstructed_game_builds(tmp_path):
    db_path = tmp_path / "old.sqlite3"
    game_id = load_replay_fixture(db_path, "short_game", recorded=False)
    prompt = _build_prompt(db_path, game_id)
    assert prompt.fits
    assert "LOG (T = game turn" in prompt.user
    assert "T1 " in prompt.user
    assert prompt.scope["total_turns"] == 11
    assert "Llanowar Elves" in prompt.scope["cards"]


def test_rules_text_by_name_never_goes_online(tmp_path, monkeypatch):
    write_card_db(
        tmp_path / "Raw",
        [("Fable Test // Back Face", False), ("Grizzly Test", False), ("Test Land", True)],
        extra={"Grizzly Test": "{o1oG}, {oT}: CARDNAME deals 1 damage to any target."},
    )

    def no_network(*args, **kwargs):
        raise AssertionError("no request may be made")

    monkeypatch.setattr(urllib.request, "urlopen", no_network)
    cards = use_card_db(monkeypatch, tmp_path / "Raw")
    found = cards.rules_text_by_name(
        [
            "Grizzly Test (Creature 2/2)",
            "Fable Test // Back Face",
            "Test Land (Land)",
            "Not A Card",
            "Card #123",
        ]
    )
    assert set(found) == {
        "Grizzly Test (Creature 2/2)",
        "Fable Test // Back Face",
        "Test Land (Land)",
    }
    grizzly = found["Grizzly Test (Creature 2/2)"]
    assert grizzly.name == "Grizzly Test"
    assert grizzly.texts == ("{1}{G}, {T}: Grizzly Test deals 1 damage to any target.",)
    assert grizzly.power == "2" and grizzly.toughness == "2"
    assert found["Test Land (Land)"].land is True
    assert found["Test Land (Land)"].cost is None


def test_rules_text_symbols():
    assert CardDatabase._rules_symbols("{oT}: Add {oG}{oG}.") == "{T}: Add {G}{G}."
    assert CardDatabase._rules_symbols("{o2oW}, {oT}") == "{2}{W}, {T}"
    assert CardDatabase._rules_symbols("Pay {oEoE}.") == "Pay {E}{E}."
    assert CardDatabase._rules_symbols("{o1o(R/G)}") == "{1}{R/G}"


def test_middle_turns_fold_into_one_line_each_except_big_life_swings():
    timeline = []
    life = 20
    for turn in range(1, 15):
        whose = "YOUR TURN" if turn % 2 == 0 else "OPPONENT'S TURN"
        timeline.append(
            {"turn_number": turn, "event_type": "turn", "text": f"Turn {turn} - {whose}"}
        )
        if turn == 8:
            life -= 6
        timeline.append(
            {
                "turn_number": turn,
                "event_type": "cast",
                "text": f"[0:{turn:02d}] You: cast [Card {turn} (Creature 1/1)]",
                "player_life": life,
                "opponent_life": 20,
            }
        )
    turns = ai_prompts._turns(timeline, (20, 20))
    log, folded = ai_prompts._log_text(turns, 4)
    # First 4, last 6 and the turn life moved by 6 stay whole.
    assert folded == [5, 6, 7]
    assert "T5 Opp (life after: you 20, opp 20): You: cast [Card 5 (Creature 1/1)]" in log
    assert "T8 You (life after: you 14, opp 20)\n  E5 You: cast [Card 8" in log
    assert ai_prompts._cut_text(4, folded).count("turns 5–7 as one line each") == 1


# --- the sideboard plan prompt ---------------------------------------------------

SIDEBOARD_DECK = "Golgari Midrange"
#: The opponent's cards in each game of the matchup, with plays.
THEIR_CARDS = {"Lightning Helix (Instant)": 1, "Sacred Foundry (Land)": 1, "Card #4242": 0}


def _sideboard_db(tmp_path, monkeypatch, matches=None, opponent_name=OPPONENT_NAME):
    """Best-of-3 matches against "Azorius Lifegain" with made-up display names,
    the opponent's cards seen, and card text for every card."""
    db_path = _build(
        tmp_path,
        matches
        or [
            ("m1", BO3, 3, "2026-06-01", [_game(1, "win"), _game(2, "win", 0, BOARDED)]),
            ("m2", BO3, 3, "2026-06-02", [_game(1, "loss", 0), _game(2, "loss", 1, BOARDED)]),
            ("b1", "Ladder", 1, "2026-06-03", [_game(1, "win")]),
        ],
        deck=SIDEBOARD_DECK,
    )
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE participants SET display_name = CASE role WHEN 'player' THEN ? ELSE ? END",
            (PLAYER_NAME, opponent_name),
        )
        for (game_id,) in conn.execute("SELECT id FROM games").fetchall():
            for name, plays in THEIR_CARDS.items():
                conn.execute(
                    "INSERT INTO game_card_summary (game_id, participant_id, display_name, "
                    "type_category, played_count) VALUES (?, ?, ?, ?, ?)",
                    (game_id, f"o-{game_id}", name, "Land" if "Land" in name else "Instant", plays),
                )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, display_name, "
            "type_category, played_count) VALUES ('m1-1', 'o-m1-1', 'Gideon Test', 'Creature', 2)"
        )
    names = {"Llanowar Elves", "Cut Down", "Requiting Hex", "Duress", "Pick Your Poison"}
    names |= {"Lightning Helix", "Gideon Test", "Opt"}
    cards = [(name, False) for name in sorted(names)]
    cards += [("Forest", True), ("Sacred Foundry", True)]
    write_card_db(tmp_path / "Raw", cards, extra={"Sacred Foundry": "{oT}: Add {oR} or {oW}."})
    use_card_db(monkeypatch, tmp_path / "Raw")
    return db_path


def _sideboard_prompt(db_path, budget=16000, level=None, target="Lifegain"):
    return ai_prompts.build_sideboard_prompt(
        db_path,
        SIDEBOARD_DECK,
        target,
        budget_tokens=budget,
        chars_per_token=3.8,
        max_tokens=16000,
        level=level,
    )


def test_the_sideboard_prompt_holds_both_lists_and_their_cards(tmp_path, monkeypatch):
    db_path = _sideboard_db(tmp_path, monkeypatch)
    prompt = _sideboard_prompt(db_path)
    user = prompt.user
    assert prompt.system == ai_prompts.SYSTEM_SIDEBOARD and prompt.fits
    assert prompt.cut_level == 0 and prompt.max_tokens == 16000
    # Every main-deck and sideboard line with its count.
    assert "YOUR MAIN DECK (30)\n4 Llanowar Elves; 2 Cut Down; 2 Requiting Hex; 22 Forest" in user
    assert "YOUR SIDEBOARD (5)\n3 Duress; 2 Pick Your Poison" in user
    # The opponent's cards in every constructed game against it (Bo1 too), with plays;
    # "Card #N" labels are not cards.
    assert "OPPONENT CARDS SEEN in 5 games against this deck" in user
    assert "Lightning Helix (Instant): 5 games, 5 plays" in user
    assert "Sacred Foundry (Land): 5 games, 5 plays" in user
    assert "Gideon Test (Creature): 1 game, 2 plays" in user
    assert "Card #4242" not in user
    # Earlier swaps with their results, newest first.
    swaps = user.split("SWAPS YOU MADE BEFORE", 1)[1].split("\n\n", 1)[0]
    assert swaps.index("2026-06-02, match lost") < swaps.index("2026-06-01, match won")
    assert "game 2 (won, on the draw): in 2 Duress; 2 Opt; out 2 Cut Down; 2 Requiting Hex" in swaps
    # Card text: nonland main cards, the sideboard and their cards; no basic or mana land.
    text = user.split("CARD TEXT\n", 1)[1]
    for name in ("Llanowar Elves", "Cut Down", "Duress", "Pick Your Poison", "Lightning Helix"):
        assert f"\n{name} " in f"\n{text}"
    assert "Forest" not in text and "Sacred Foundry" not in text
    assert "(Standard)" in user and "against Lifegain" in user
    scope = prompt.scope
    assert scope["plan_group"] == "Lifegain" and scope["asked"] == {"group": "Lifegain"}
    assert scope["bo3_matches"] == 2 and scope["games"] == 5 and scope["cards_seen"] == 3
    assert sorted(scope["match_ids"]) == ["m1", "m2"] and scope["decklist_digest"]
    assert {line["name"] for line in scope["decklist"]["sideboard"]} == {
        "Duress",
        "Pick Your Poison",
    }
    assert set(scope["opponent_cards"]) == {"Lightning Helix", "Sacred Foundry", "Gideon Test"}


def test_a_thin_matchup_states_its_record(tmp_path, monkeypatch):
    db_path = _sideboard_db(
        tmp_path,
        monkeypatch,
        [("m1", BO3, 3, "2026-06-01", [_game(1, "win"), _game(2, "win", 0, BOARDED)])],
    )
    user = _sideboard_prompt(db_path, target=["Azorius Lifegain"]).user
    assert (
        "Record over 1 finished Best-of-3 match: game 1 1-0 (on the play 1-0); "
        "games 2-3 1-0 (on the draw 1-0); matches 1-0." in user
    )
    assert "Only 1 match: thin evidence." in user


def test_no_bo3_match_says_so(tmp_path, monkeypatch):
    db_path = _sideboard_db(
        tmp_path, monkeypatch, [("b1", "Ladder", 1, "2026-06-03", [_game(1, "win")])]
    )
    prompt = _sideboard_prompt(db_path)
    assert "no finished Best-of-3 match with this deck against it yet" in prompt.user
    assert prompt.scope["bo3_matches"] == 0


def test_the_sideboard_prompt_names_nobody(tmp_path, monkeypatch):
    db_path = _sideboard_db(tmp_path, monkeypatch)
    from mtga_tracker import sideboard_plans

    sideboard_plans.save_plan(
        db_path,
        {
            "deck": SIDEBOARD_DECK,
            "opponent": "Lifegain",
            "kind": "group",
            "side": "any",
            "note": f"{OPPONENT_NAME} always holds Helix; {PLAYER_NAME}'s plan.",
            "cards_in": [{"name": "Duress", "quantity": 2}],
            "cards_out": [{"name": "Cut Down", "quantity": 2}],
        },
    )
    prompt = _sideboard_prompt(db_path)
    sent = ai_prompts.preview_text(prompt)
    assert PLAYER_NAME not in sent and OPPONENT_NAME not in sent
    assert "----- the matchup -----" in sent
    plan = sent.split("YOUR SAVED PLAN", 1)[1].split("\n\n", 1)[0]
    assert "In: 2 Duress\nOut: 2 Cut Down" in plan
    assert "Note: Opponent always holds Helix; your plan." in plan
    assert prompt.scope["had_plan"] is True


def test_a_name_left_in_the_sideboard_free_text_stops_it(tmp_path, monkeypatch):
    db_path = _sideboard_db(tmp_path, monkeypatch)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE participants SET deck_name = ? WHERE role = 'player'",
            (f"{OPPONENT_NAME} Crusher",),
        )
    deck = f"{OPPONENT_NAME} Crusher"
    prompt = ai_prompts.build_sideboard_prompt(
        db_path, deck, "Lifegain", budget_tokens=16000, chars_per_token=3.8, max_tokens=16000
    )
    assert "Your deck: Opponent Crusher" in prompt.user
    monkeypatch.setattr(name_scrub, "scrub", lambda text, **_names: text)
    with pytest.raises(name_scrub.NameLeft):
        ai_prompts.build_sideboard_prompt(
            db_path, deck, "Lifegain", budget_tokens=16000, chars_per_token=3.8, max_tokens=16000
        )


def test_sideboard_cut_levels_shrink_and_the_last_may_not_fit(tmp_path, monkeypatch):
    from mtga_tracker import ai_sideboard

    db_path = _sideboard_db(tmp_path, monkeypatch)
    lengths = [
        len(_sideboard_prompt(db_path, level=level).user)
        for level in range(ai_sideboard.MAX_CUT_LEVEL + 1)
    ]
    assert all(later <= earlier for earlier, later in zip(lengths, lengths[1:]))
    assert lengths[-1] < lengths[0]
    level1 = _sideboard_prompt(db_path, level=1)
    assert "Sacred Foundry" not in level1.user
    assert level1.cut_text.startswith("Their 40 most seen cards without lands")
    level4 = _sideboard_prompt(db_path, level=4)
    assert "Llanowar Elves " not in level4.user.split("CARD TEXT\n", 1)[1]
    tight = _sideboard_prompt(db_path, budget=20)
    assert tight.cut_level == ai_sideboard.MAX_CUT_LEVEL and tight.fits is False


def test_a_deck_without_a_sideboard_is_refused(tmp_path, monkeypatch):
    from mtga_tracker import ai_sideboard

    db_path = _sideboard_db(
        tmp_path,
        monkeypatch,
        [("m1", BO3, 3, "2026-06-01", [_game(1, "win", side={}), _game(2, "win", side={})])],
    )
    with pytest.raises(ai_sideboard.NoDecklist, match="has no sideboard"):
        _sideboard_prompt(db_path)
    with pytest.raises(LookupError):
        _sideboard_prompt(db_path, target="Mono-Red Aggro")


# --- the losses review prompt -------------------------------------------------------

LOSSES_DECK = "Golgari Midrange"


def _losses_db(tmp_path, monkeypatch, losses=12, wins=4, opponent_name=OPPONENT_NAME):
    """``losses`` Best-of-1 losses and ``wins`` wins with LOSSES_DECK, one a day
    (newest last), against "Azorius Lifegain" (every third loss "Mono-Red
    Aggro"), each with cards played, a printed log and made-up display names."""
    matches = []
    outcomes = ["loss"] * losses + ["win"] * wins
    # Spread the wins among the losses so the newest game is a loss.
    outcomes = sorted(outcomes, key=lambda outcome: (outcome == "loss",))
    for index, outcome in enumerate(outcomes):
        opp = "Mono-Red Aggro" if index % 3 == 2 else "Azorius Lifegain"
        day = f"2026-06-{index + 1:02d}"
        matches.append((f"b{index:02d}", "Ladder", 1, day, [_game(1, outcome, index % 2, opp=opp)]))
    db_path = _build(tmp_path, matches, deck=LOSSES_DECK)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE participants SET display_name = CASE role WHEN 'player' THEN ? ELSE ? END",
            (PLAYER_NAME, opponent_name),
        )
        conn.execute(
            "UPDATE games SET total_turns = 9, outcome_reason = CASE outcome "
            "WHEN 'loss' THEN 'You reached 0 life' ELSE 'Opponent conceded' END"
        )
        conn.execute("UPDATE participants SET ending_life = 0 WHERE role = 'player'")
        conn.execute("UPDATE participants SET ending_life = 12 WHERE role = 'opponent'")
        for (game_id,) in conn.execute("SELECT id FROM games").fetchall():
            for seat, name, kind, plays in (
                ("p", "Llanowar Elves", "Creature", 1),
                ("p", "Forest (Land)", "Land", 3),
                ("o", "Lightning Helix (Instant)", "Instant", 2),
                ("o", "Gideon Test", "Creature", 1),
                ("o", "Card #4242", None, 1),
            ):
                conn.execute(
                    "INSERT INTO game_card_summary (game_id, participant_id, display_name, "
                    "type_category, played_count) VALUES (?, ?, ?, ?, ?)",
                    (game_id, f"{seat}-{game_id}", name, kind, plays),
                )
            for turn, role, kind, text, you, opp in (
                (1, "player", "turn", "Turn 1 - YOUR TURN", 20, 20),
                (1, "player", "cast", "[0:10] You: cast [Llanowar Elves]", None, None),
                (2, "opponent", "cast", "[0:40] Opponent: cast [Lightning Helix] -> You", 17, 23),
                (3, "player", "cast", "[1:10] You: cast [Cut Down] -> [Gideon Test]", None, None),
                (5, "opponent", "combat_damage", "[2:10] Opponent: 6 damage", 11, 23),
                (9, "opponent", "combat_damage", "[4:10] Opponent: 11 damage", 0, 23),
            ):
                conn.execute(
                    "INSERT INTO game_events (session_id, game_id, event_time, turn_number, "
                    "actor_role, event_type, text, player_life, opponent_life, visible) "
                    "VALUES ('s', ?, ?, ?, ?, ?, ?, ?, ?, 1)",
                    (game_id, f"2026-06-01T00:0{turn}:00", turn, role, kind, text, you, opp),
                )
            conn.execute(
                "INSERT INTO game_events (session_id, game_id, event_time, turn_number, "
                "actor_role, event_type, text, visible) VALUES "
                "('s', ?, '2026-06-01T00:01:30', 1, 'player', 'cast', '[Silent Card]', 0)",
                (game_id,),
            )
    write_card_db(tmp_path / "Raw", [("Llanowar Elves", False), ("Forest", True)])
    use_card_db(monkeypatch, tmp_path / "Raw")
    return db_path


def _losses_prompt(db_path, n=10, opponent=None, budget=16000, level=None, deck=LOSSES_DECK):
    return ai_prompts.build_losses_prompt(
        db_path,
        deck,
        opponent,
        n,
        budget_tokens=budget,
        chars_per_token=3.8,
        max_tokens=16000,
        level=level,
    )


def _newest_losses(db_path, count):
    with sqlite3.connect(db_path) as conn:
        return [
            row[0]
            for row in conn.execute(
                "SELECT id FROM games WHERE outcome = 'loss' ORDER BY started_at DESC LIMIT ?",
                (count,),
            )
        ]


def test_the_losses_prompt_letters_the_newest_losses(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch)
    prompt = _losses_prompt(db_path)
    user = prompt.user
    assert prompt.system == ai_prompts.SYSTEM_LOSSES and prompt.fits and prompt.cut_level == 0
    assert prompt.max_tokens == 16000
    blocks = [block for block in user.split("\n\n") if block.startswith("Game ")]
    assert [block.split(" ", 2)[1] for block in blocks] == list("ABCDEFGHIJ")
    newest = _newest_losses(db_path, 10)
    assert prompt.scope["game_ids"] == newest
    dates = [block.split("(", 1)[1][:10] for block in blocks]
    assert dates == sorted(dates, reverse=True)
    assert user.startswith(
        "DECK: Golgari Midrange. Your record with it: 4-12 in 16 games.\n"
        "The 10 most recent losses of 12, newest first."
    )
    first = blocks[0]
    assert "vs Azorius Lifegain" in first or "vs Mono-Red Aggro" in first
    assert "Lost on turn 9: You reached 0 life. Final life 0-12." in first
    assert "Life (you-opp): T1 20-20, T2 17-23, T3 17-23, T5 11-23, T9 0-23" in first
    # The printed log's casts only (a silent replay row is not one), by first turn.
    assert "Your spells by first turn cast: Llanowar Elves T1, Cut Down T3" in first
    assert "Silent Card" not in user
    # Their nonland cards by plays; lands and "Card #N" labels are not key cards.
    assert "Opponent's key cards: Lightning Helix, Gideon Test" in first
    assert "Card #4242" not in user
    scope = prompt.scope
    assert scope["n"] == 10 and scope["losses_sent"] == 10 and scope["losses_total"] == 12
    assert scope["opponent"] is None and scope["asked"] is None
    assert scope["games"] == 16 and scope["wins"] == 4


def test_fewer_than_three_losses_is_refused(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch, losses=2, wins=3)
    with pytest.raises(ValueError, match="needs 3 losses"):
        _losses_prompt(db_path)
    with pytest.raises(ValueError):
        _losses_prompt(db_path, n=7)


def test_each_loss_reads_as_the_coach_report_reads_it(tmp_path, monkeypatch):
    from mtga_tracker import ai_losses, coach_report

    db_path = _losses_db(tmp_path, monkeypatch)
    _note(db_path, _newest_losses(db_path, 1)[0], "Flooded again", "mana, tilt")
    facts = ai_losses.losses_facts(db_path, LOSSES_DECK, None, 10)
    report = coach_report.coach_report(db_path, deck=LOSSES_DECK)
    by_id = {row["game_id"]: row for row in report["loss_games"]}
    # The report's rows add their match (to group a Best-of-3); the prompt does not need it.
    keys = set(report["loss_games"][0]) - set(coach_report.MATCH_FIELDS)
    for row in facts["losses"]:
        assert {key: row[key] for key in keys} == {key: by_id[row["game_id"]][key] for key in keys}
    first = _losses_prompt(db_path).user.split("Game B", 1)[0]
    assert "Your note: Flooded again Tags: mana; tilt" in first


def test_against_one_opponent_deck_only_its_constructed_games_count(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch)
    prompt = _losses_prompt(db_path, n=5, opponent=["Mono-Red Aggro"])
    assert "vs Azorius Lifegain" not in prompt.user
    assert prompt.user.count("vs Mono-Red Aggro") == prompt.scope["losses_sent"]
    assert "OPPONENT DECK: Mono-Red Aggro (a name from the tracker, not certain)." in prompt.user
    assert prompt.scope["opponent"] == "Mono-Red Aggro"
    assert prompt.scope["asked"] == {"names": ["Mono-Red Aggro"]}
    grouped = _losses_prompt(db_path, n=5, opponent="Lifegain")
    assert "vs Mono-Red Aggro" not in grouped.user
    assert grouped.scope["opponent"] == "Lifegain"
    with pytest.raises(LookupError):
        _losses_prompt(db_path, opponent="Elves")


def test_the_losses_prompt_names_nobody(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch)
    newest = _newest_losses(db_path, 2)
    _note(
        db_path, newest[0], f"{OPPONENT_NAME} had it again; {PLAYER_NAME}'s draws.", OPPONENT_NAME
    )
    _note(db_path, newest[1], f"See https://example.com/{OPPONENT_NAME} [{PLAYER_NAME}]")
    sent = ai_prompts.preview_text(_losses_prompt(db_path))
    assert PLAYER_NAME not in sent and OPPONENT_NAME not in sent
    assert "----- the losses -----" in sent
    assert "Your note: Opponent had it again; your draws. Tags: Opponent" in sent


def test_a_name_left_in_the_losses_free_text_stops_it(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch)
    deck = f"{OPPONENT_NAME} Crusher"
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE participants SET deck_name = ? WHERE role = 'player'", (deck,))
    assert "DECK: Opponent Crusher." in _losses_prompt(db_path, deck=deck).user
    monkeypatch.setattr(name_scrub, "scrub", lambda text, **_names: text)
    with pytest.raises(name_scrub.NameLeft):
        _losses_prompt(db_path, deck=deck)


def test_losses_cut_levels_shrink_and_the_last_may_not_fit(tmp_path, monkeypatch):
    from mtga_tracker import ai_losses

    db_path = _losses_db(tmp_path, monkeypatch)
    lengths = [
        len(_losses_prompt(db_path, n=20, level=level).user)
        for level in range(ai_losses.MAX_CUT_LEVEL + 1)
    ]
    assert all(later < earlier for earlier, later in zip(lengths, lengths[1:]))
    level3 = _losses_prompt(db_path, n=20, level=3)
    assert "Your spells" not in level3.user and "Life (you-opp)" not in level3.user
    assert level3.cut_text.startswith("The final life only")
    tight = _losses_prompt(db_path, budget=20)
    assert tight.cut_level == ai_losses.MAX_CUT_LEVEL and tight.fits is False


def test_the_losses_prompt_reads_in_a_fixed_number_of_statements(tmp_path, monkeypatch):
    """However many losses: the picks, the loss rows, the cards and the log
    each take a statement or a few, never one per game."""
    from mtga_tracker import game_derived

    db_path = _losses_db(tmp_path, monkeypatch, losses=22, wins=2)
    real_connect = sqlite3.connect
    counted = []

    def counting_connect(*args, **kwargs):
        conn = real_connect(*args, **kwargs)
        conn.set_trace_callback(counted.append)
        return conn

    def reads(n):
        counted.clear()
        _losses_prompt(db_path, n=n)
        # Statements that read the games (not a pragma or a look at the schema).
        data = [sql for sql in counted if sql.startswith("SELECT") and "sqlite_master" not in sql]
        return len(counted), len(data)

    monkeypatch.setattr(sqlite3, "connect", counting_connect)
    # The first prompt also loads Arena's card database once (the mana
    # curve's land check reads card text); it is kept for every prompt after.
    _losses_prompt(db_path, n=5)
    # Before the background pass has stored the games' derived rows...
    assert reads(5) == reads(20)
    # ...and after it, as a history normally is.
    with real_connect(db_path) as conn:
        ids = [row[0] for row in conn.execute("SELECT id FROM participants WHERE role = 'player'")]
        game_derived.store(conn, ids)
    five, twenty = reads(5), reads(20)
    assert five == twenty
    assert twenty[1] <= 16, counted  # Includes matched win sample and early plays.


# --- the mana curve -------------------------------------------------------------


def _card(quantity, mana_value, land=False, zone=None):
    card = {"quantity": quantity, "mana_value": mana_value, "land": land}
    if zone:
        card["zone"] = zone
    return card


def test_the_mana_curve_line():
    cards = [
        _card(11, 1),
        _card(8, 2),
        _card(3, 2.0),
        _card(11, 3),
        _card(3, 4),
        _card(24, None, land=True),
    ]
    assert ai_prompts.mana_curve_line(cards) == (
        "Mana curve (nonland cards by mana value): 1: 11, 2: 11, 3: 11, 4: 3. "
        "Average 2.17. Lands: 24 of 60 cards."
    )


def test_the_mana_curve_puts_seven_and_up_together_and_skips_empty_buckets():
    line = ai_prompts.mana_curve_line(
        [_card(3, 0), _card(4, 7), _card(1, 9), _card(1, 12), _card(20, 0, land=True)]
    )
    assert line == (
        "Mana curve (nonland cards by mana value): 0: 3, 7+: 6. Average 5.44. "
        "Lands: 20 of 29 cards."
    )


def test_the_mana_curve_leaves_out_cards_with_no_known_cost():
    line = ai_prompts.mana_curve_line([_card(4, 2), _card(3, None), _card(17, None, land=True)])
    assert line == (
        "Mana curve (nonland cards by mana value): 2: 4. Average 2.00. "
        "Lands: 17 of 24 cards. 3 cards with no known cost left out."
    )
    one = ai_prompts.mana_curve_line([_card(4, 2), _card(1, None)])
    assert one.endswith(" 1 card with no known cost left out.")


def test_the_mana_curve_counts_the_commander_and_not_the_sideboard():
    main = [_card(60, 3), _card(39, None, land=True)]
    with_commander = ai_prompts.mana_curve_line(main + [_card(1, 5, zone="commander")])
    assert with_commander == (
        "Mana curve (nonland cards by mana value): 3: 60, 5: 1. Average 3.03. "
        "Lands: 39 of 100 cards."
    )
    sideboard = [_card(15, 1, zone="sideboard"), _card(2, None, land=True, zone="sideboard")]
    assert ai_prompts.mana_curve_line(main + sideboard) == ai_prompts.mana_curve_line(main)


def test_no_mana_curve_without_a_nonland_card_of_known_cost():
    assert ai_prompts.mana_curve_line([]) is None
    assert ai_prompts.mana_curve_line([_card(24, 0, land=True), _card(36, None)]) is None
    assert ai_prompts.mana_curve_line([_card(4, 2, zone="sideboard")]) is None


def test_the_mana_curve_takes_a_label():
    line = ai_prompts.mana_curve_line([_card(1, 1)], label="Mana curve of your newest list")
    assert line.startswith("Mana curve of your newest list (nonland cards by mana value): 1: 1.")


GAME_CURVE = (
    "Mana curve (nonland cards by mana value): 1: 9, 2: 15, 3: 7, 5: 2, 7+: 4. "
    "Average 2.65. Lands: 23 of 60 cards."
)


def test_the_game_prompt_has_the_curve_in_your_list_at_every_level(game):
    db_path, game_id = game
    for level in range(ai_prompts.MAX_CUT_LEVEL + 1):
        user = _build_prompt(db_path, game_id, level=level).user
        your_list = next(block for block in user.split("\n\n") if block.startswith("YOUR LIST"))
        lines = your_list.splitlines()
        assert lines[-1] == GAME_CURVE, level
        assert lines[-2].startswith("Sideboard ("), level
        assert user.count("Mana curve") == 1


def test_the_game_prompt_has_no_curve_without_costs_or_a_list(game):
    db_path, game_id = game
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE cards SET mana_value = NULL")
    assert "Mana curve" not in _build_prompt(db_path, game_id).user
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE cards SET mana_value = 1")
        conn.execute("DELETE FROM game_deck_cards")
    user = _build_prompt(db_path, game_id).user
    assert "Main: not recorded" in user and "Mana curve" not in user


def _costs(db_path, costs=None):
    """Mana costs in the card table, as Arena's card DB backfill writes them."""
    costs = costs or {"Llanowar Elves": ("{G}", 1), "Cut Down": ("{B}", 1)}
    costs = {**costs, "Requiting Hex": costs.get("Requiting Hex", ("{1}{B}", 2))}
    with sqlite3.connect(db_path) as conn:
        for name, (cost, value) in costs.items():
            conn.execute(
                "INSERT OR IGNORE INTO cards (name, first_seen_at) VALUES (?, '2026-01-01')",
                (name,),
            )
            conn.execute(
                "UPDATE cards SET mana_cost = ?, mana_value = ? WHERE name = ?",
                (cost, value, name),
            )


#: The sideboard and losses fixtures' main deck: 4 Elves (1), 2 Cut Down (1),
#: 2 Requiting Hex (2) and 22 Forest.
LIST_CURVE = "(nonland cards by mana value): 1: 6, 2: 2. Average 1.25. Lands: 22 of 30 cards."


def test_the_sideboard_prompt_ends_the_main_deck_with_its_curve(tmp_path, monkeypatch):
    db_path = _sideboard_db(tmp_path, monkeypatch)
    _costs(db_path)
    for level in range(ai_sideboard.MAX_CUT_LEVEL + 1):
        user = _sideboard_prompt(db_path, level=level).user
        assert (
            "YOUR MAIN DECK (30)\n4 Llanowar Elves; 2 Cut Down; 2 Requiting Hex; 22 Forest\n"
            f"Mana curve {LIST_CURVE}\nYOUR SIDEBOARD (5)\n"
        ) in user, level
    # A land stored without the type Land is told by its card text.
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE game_deck_cards SET type_category = 'Other' WHERE display_name = 'Forest'"
        )
    assert f"Mana curve {LIST_CURVE}" in _sideboard_prompt(db_path).user


def test_the_sideboard_prompt_has_no_curve_without_costs(tmp_path, monkeypatch):
    db_path = _sideboard_db(tmp_path, monkeypatch)
    user = _sideboard_prompt(db_path).user
    assert "Mana curve" not in user
    assert "22 Forest\nYOUR SIDEBOARD (5)\n" in user


def test_the_losses_prompt_gives_the_newest_lists_curve_once(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch)
    _costs(db_path)
    for level in range(ai_losses.MAX_CUT_LEVEL + 1):
        user = _losses_prompt(db_path, level=level).user
        assert user.startswith(
            "DECK: Golgari Midrange. Your record with it: 4-12 in 16 games.\n"
            f"Mana curve of your newest list {LIST_CURVE}\n"
            "The 10 most recent losses of 12, newest first."
        ), level
        assert user.count("Mana curve") == 1
    against = _losses_prompt(db_path, n=5, opponent=["Mono-Red Aggro"]).user
    assert against.startswith(
        f"DECK: Golgari Midrange.\nMana curve of your newest list {LIST_CURVE}\nOPPONENT DECK:"
    )


def test_the_losses_prompt_has_no_curve_without_a_list_or_costs(tmp_path, monkeypatch):
    db_path = _losses_db(tmp_path, monkeypatch)
    assert "Mana curve" not in _losses_prompt(db_path).user
    _costs(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM game_deck_cards")
    user = _losses_prompt(db_path).user
    assert "Mana curve" not in user
    assert "Your record with it: 4-12 in 16 games.\nThe 10 most recent losses" in user


@pytest.mark.parametrize("raw", ["Explorer_Ladder", "Pioneer_Ladder"])
def test_pioneer_game_prompt(game, raw):
    db_path, game_id = game
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE matches SET format=?, best_of=1", (raw,))
    assert "Format: Pioneer Best-of-1 (Ranked)" in _build_prompt(db_path, game_id).user


def test_pioneer_in_sideboard_and_losses_prompts(tmp_path, monkeypatch):
    for kind, build_db, build_prompt in (
        ("sideboard", _sideboard_db, _sideboard_prompt),
        ("losses", _losses_db, _losses_prompt),
    ):
        folder = tmp_path / kind
        folder.mkdir()
        db = build_db(folder, monkeypatch)
        with sqlite3.connect(db) as conn:
            conn.execute("UPDATE matches SET format='Explorer_Ladder'")
        prompt = build_prompt(db).user
        assert "Pioneer" in prompt and "Explorer" not in prompt


@pytest.mark.parametrize("size", [100, 250])
def test_fifty_turn_game_with_a_large_deck(game, size):
    """Keep a busy log intact when possible, and keep the deck and final turn after cuts."""
    from mtga_tracker import dashboard

    db, game_id = game
    detail = dashboard.game_detail(db, game_id)
    brawl = size == 100
    detail["game"].update(total_turns=50, format_label="Brawl" if brawl else "Historic")
    detail["player"].update(deck_size=size, commanders=["Test Commander"] if brawl else [])
    main = 99 if brawl else 250
    rows = [("deck", f"Distinct Card {i}", 1) for i in range(1, main + 1)]
    # Repeat turns 5–8 from the fixture, preserving the opening and alternating seats.
    original = detail["timeline"]
    detail["timeline"] = [
        dict(row, turn_number=turn)
        for turn in range(1, 51)
        for row in original
        if row["turn_number"] == (turn if turn <= 4 else 5 + (turn - 5) % 4)
    ]
    budget, cap = ai_prompts.budget_for(
        "game", local=False, context_tokens=4096, chars_per_token=3.8
    )

    def build(chars_per_token):
        return ai_prompts.game_prompt_from_detail(
            detail,
            rows,
            None,
            budget_tokens=ai_prompts.hosted_user_budget("game", budget, chars_per_token),
            chars_per_token=chars_per_token,
            max_tokens=cap,
        )

    full = build(3.8)
    assert 12000 < ai_prompts.tokens_for(full.input_chars, 3.8) <= 16000
    assert full.fits and full.cut_level == 0
    compact = build(2.1)
    assert compact.fits and compact.cut_level > 0
    assert ai_prompts.tokens_for(compact.input_chars, 2.1) <= budget
    for prompt in (full, compact):
        assert f"Main ({main}):" in prompt.user
        main_line = next(line for line in prompt.user.splitlines() if line.startswith("Main ("))
        assert main_line.split(": ", 1)[1].split("; ") == [f"1 {name}" for _, name, _ in rows]
        assert ("Commander: Test Commander" in prompt.user) == brawl
        assert prompt.scope["total_turns"] == 50
        assert "T1 Opp" in prompt.user and "T50 You" in prompt.user


def test_private_bookmark_notes_and_focus_are_independent(game):
    db, g = game
    _note(db, g, "private note", "private reason")
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO replay_bookmarks(game_id,turn,note,created_at) VALUES(?,2,?,'2026')",
            (g, f"{OPPONENT_NAME} marked moment"),
        )

    def build(**opts):
        return ai_prompts.build_game_prompt(
            db,
            g,
            "Which line?",
            budget_tokens=16000,
            chars_per_token=3.8,
            max_tokens=16000,
            include_notes=False,
            **opts,
        )

    assert "PLAYER BOOKMARKS" not in build(bookmark_notes=True).user
    prompt = build(focus_bookmarks=True)
    assert prompt.scope["coverage"]["marked"] == [2]
    assert "marked moment" not in prompt.user
    assert "private" not in prompt.user
    marked = build(focus_bookmarks=True, bookmark_notes=True)
    assert "marked moment" in marked.user and OPPONENT_NAME not in marked.user


def test_interleaved_replay_observations_never_look_ahead():
    from mtga_tracker.ai_evidence import observations, interleave
    import json

    def row(i, obj, src, dst, **fields):
        return dict(
            id=i,
            turn_number=7,
            event_subtype="move",
            object_id=obj,
            target_object_id=None,
            zone_from=src,
            zone_to=dst,
            visible=False,
            payload_json=json.dumps(fields),
            actor_role="opponent",
            amount=None,
        )

    seen = observations(
        [
            row(1, 3, "library", "hand", name="Hidden draw"),
            row(2, 4, "hand", "battlefield", name="Source"),
            row(4, 5, "graveyard", "library", name="Looter", by=4),
            row(6, 3, "hand", "battlefield", name="Later reveal"),
        ]
    )
    together = interleave(
        [dict(id=3, text="Activate"), dict(id=5, text="Copy other card")], seen, set(), 0
    )
    assert [x["id"] for x in together] == [2, 3, 4, 5, 6]
    assert together[2]["text"] == "Replay: [Source] moved [Looter] from graveyard to library."
    assert "Hidden draw" not in str(seen)


def test_comparison_ignores_quick_results_and_respects_list_and_period(tmp_path, monkeypatch):
    db = _losses_db(tmp_path, monkeypatch)
    g = _newest_losses(db, 1)[0]
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE games SET total_turns=1 WHERE id=?", (g,))
    prompt = _losses_prompt(db, 5)
    assert "A" in prompt.scope["excluded"]
    assert all(
        "A" not in m["letters"] and m["loss"][1] <= 4 for m in prompt.scope["metrics"].values()
    )
    with pytest.raises(ai_losses.TooFewLosses):
        ai_losses.losses_facts(db, LOSSES_DECK, None, 5, filters={"since": "2099-01-01"})


def test_distinct_copies_from_hand_and_graveyard():
    from mtga_tracker.ai_evidence import observations
    import json

    def row(i, obj, src, dst, **fields):
        return dict(
            id=i,
            turn_number=1 if i == 1 else 7,
            event_subtype="stack_push" if dst == "stack" else "move",
            object_id=obj,
            target_object_id=None,
            zone_from=src,
            zone_to=dst,
            visible=False,
            payload_json=json.dumps(dict(name="Looter", **fields)),
            actor_role="player",
            amount=None,
        )

    seen = observations(
        [
            row(1, 1, "library", "hand", opening=True),
            row(2, 2, "graveyard", "library"),
            row(3, 1, "hand", "stack"),
        ]
    )
    assert "different copy" in seen[7][-1][0] and "opening hand" in seen[7][-1][0]


def test_coverage_uses_recorded_turns_and_cuts_only_affect_event_references():
    from mtga_tracker.ai_evidence import log_gap

    rows = [
        dict(
            id=10 + i,
            turn_number=i,
            text="Opponent: drew a card" if i == 2 else f"You: cast [Card {i}]",
        )
        for i in range(1, 18)
    ]
    assert log_gap(rows, 17) is None
    assert log_gap(rows, None) is None
    assert log_gap([], 17) == "No numbered turns were recorded."
    assert "turn 16 of 17" in log_gap(rows[:-1], 17)
    assert "turns 1–2, 6" in log_gap(rows[2:5] + rows[6:], 17)
    assert "turn 3." in log_gap(rows[:2] + rows[3:], 17)
    assert "turn 17 but" in log_gap(rows, 16)
    turns = ai_prompts._turns(rows, (20, 20))
    anchors = {}
    log, folded = ai_prompts._log_text(turns, 4, {7}, anchors=anchors)
    assert 5 in folded and 5 not in anchors and 7 in anchors
    assert anchors[2] == [] and "E2 You: cast [Card 3]" in log
    assert sum(map(len, anchors.values())) == 10
    anchors = {}
    log, _ = ai_prompts._log_text(turns, 2, {17}, anchors=anchors, headers_only=True)
    assert list(anchors) == [17] and "E1 You: cast [Card 17]" in log
