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

from mtga_tracker import ai_prompts, name_scrub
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


def _build_prompt(db_path, game_id, question=None, budget=12000, level=None):
    return ai_prompts.build_game_prompt(
        db_path,
        game_id,
        question,
        budget_tokens=budget,
        chars_per_token=3.8,
        max_tokens=1500,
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


def test_budgets():
    assert ai_prompts.budget_for("game", local=False, context_tokens=4096, chars_per_token=3.8) == (
        12000,
        1500,
    )
    assert ai_prompts.budget_for("game", local=True, context_tokens=4096, chars_per_token=3.8) == (
        2696,
        1000,
    )
    assert ai_prompts.budget_for("game", local=True, context_tokens=8192, chars_per_token=3.8)[
        0
    ] == (8192 - 1400)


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
    assert "T8 You (life after: you 14, opp 20)\n  You: cast [Card 8" in log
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


def _sideboard_prompt(db_path, budget=6000, level=None, target="Lifegain"):
    return ai_prompts.build_sideboard_prompt(
        db_path,
        SIDEBOARD_DECK,
        target,
        budget_tokens=budget,
        chars_per_token=3.8,
        max_tokens=800,
        level=level,
    )


def test_the_sideboard_prompt_holds_both_lists_and_their_cards(tmp_path, monkeypatch):
    db_path = _sideboard_db(tmp_path, monkeypatch)
    prompt = _sideboard_prompt(db_path)
    user = prompt.user
    assert prompt.system == ai_prompts.SYSTEM_SIDEBOARD and prompt.fits
    assert prompt.cut_level == 0 and prompt.max_tokens == 800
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
        db_path, deck, "Lifegain", budget_tokens=6000, chars_per_token=3.8, max_tokens=800
    )
    assert "Your deck: Opponent Crusher" in prompt.user
    monkeypatch.setattr(name_scrub, "scrub", lambda text, **_names: text)
    with pytest.raises(name_scrub.NameLeft):
        ai_prompts.build_sideboard_prompt(
            db_path, deck, "Lifegain", budget_tokens=6000, chars_per_token=3.8, max_tokens=800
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
