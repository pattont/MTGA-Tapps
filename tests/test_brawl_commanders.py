"""Brawl commanders in the Review page's data, the deck report's rows and the
AI Coach prompts (coach_report, review, ai_prompts, ai_losses), over small
made-up histories. A game without commanders reads exactly as before."""

import sqlite3

import pytest

from mtga_tracker import (
    ai_losses,
    ai_prompts,
    ai_review_lists,
    ai_reviews,
    coach_report,
    dashboard,
    review,
)
from tests.ai_game_fixtures import fixture_cards, load_replay_fixture, use_card_db, write_card_db
from tests.test_review import DECK, _db, _g, _pinned_clock  # noqa: F401 - the clock fixture

BRAWL = "Play_Brawl_Historic"
MY_COMMANDER = "Thistle Warden of Test"
THEIR_COMMANDER = "Ember Duke of Samples"
PARTNER = "Quiet Partner of Mocks"


def _commanders(db_path, rows, colors=None):
    """``rows``: (participant id, card name) in stored order; ``colors`` the
    commander cards' colour identity."""
    with sqlite3.connect(db_path) as conn:
        for name, identity in (colors or {}).items():
            conn.execute(
                "INSERT OR IGNORE INTO cards (name, first_seen_at, color_identity) "
                "VALUES (?, '2026-01-01', ?)",
                (name, identity),
            )
        for participant_id, name in rows:
            conn.execute(
                "INSERT INTO participant_commanders (participant_id, card_name) VALUES (?, ?)",
                (participant_id, name),
            )


def _brawl_history(tmp_path):
    """Constructed losses to Mono-Red Aggro (3) and Brawl losses to one
    commander (4, the most), a Brawl win against it and a Brawl win with only
    the player's commander known."""
    db_path = _db(
        tmp_path,
        [
            _g("c1", "2026-12-02T10:00:00", opp="Mono-Red Aggro"),
            _g("c2", "2026-12-01T10:00:00", opp="Mono-Red Aggro"),
            _g("c3", "2026-11-30T10:00:00", opp="Mono-Red Aggro"),
            _g("b1", "2026-12-02T12:00:00", fmt=BRAWL),
            _g("b2", "2026-12-01T12:00:00", fmt=BRAWL),
            _g("b3", "2026-11-30T12:00:00", fmt=BRAWL),
            _g("b4", "2026-11-29T12:00:00", fmt=BRAWL),
            _g("w1", "2026-12-01T13:00:00", "win", fmt=BRAWL),
            _g("w2", "2026-12-01T14:00:00", "win", fmt=BRAWL),
        ],
    )
    rows = []
    for game_id in ("b1", "b2", "b3", "b4", "w1"):
        rows += [(f"p-{game_id}", MY_COMMANDER), (f"o-{game_id}", THEIR_COMMANDER)]
    rows.append(("p-w2", MY_COMMANDER))
    _commanders(db_path, rows, {MY_COMMANDER: "G", THEIR_COMMANDER: "R"})
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE participants SET ending_life = 20 WHERE role = 'player'")
    return db_path


# --- the rows -------------------------------------------------------------------


def test_loss_rows_carry_commanders_only_for_brawl_games(tmp_path):
    db_path = _brawl_history(tmp_path)
    # A partner pair, stored in this order.
    _commanders(db_path, [("o-b2", PARTNER)])
    with sqlite3.connect(db_path) as conn:
        losses = {
            row["game_id"]: row
            for row in coach_report._loss_rows(conn, "1 = 1", [], True, outcome="loss")
        }
        wins = {
            row["game_id"]: row
            for row in coach_report._loss_rows(conn, "1 = 1", [], True, outcome="win")
        }
    assert losses["b1"]["commanders"] == [MY_COMMANDER]
    assert losses["b1"]["opponent_commanders"] == [THEIR_COMMANDER]
    assert losses["b2"]["opponent_commanders"] == [THEIR_COMMANDER, PARTNER]
    # Only the player's commander known: both keys, the opponent's empty.
    assert wins["w2"]["commanders"] == [MY_COMMANDER]
    assert wins["w2"]["opponent_commanders"] == []
    # A constructed game's row has neither key.
    assert "commanders" not in losses["c1"] and "opponent_commanders" not in losses["c1"]


def test_without_commander_rows_the_rows_are_unchanged(tmp_path):
    plain = _db(tmp_path, [_g("c1", "2026-12-02T10:00:00"), _g("c2", "2026-12-01T10:00:00")])
    with sqlite3.connect(plain) as conn:
        before = coach_report._loss_rows(conn, "1 = 1", [], True)
        conn.execute("DROP TABLE participant_commanders")
        without_table = coach_report._loss_rows(conn, "1 = 1", [], True)
    assert before == without_table
    assert all("commanders" not in row for row in before)


def test_the_payloads_carry_the_keys(tmp_path):
    db_path = _brawl_history(tmp_path)
    report = coach_report.coach_report(db_path, deck=DECK, results="both")
    for key in ("loss_games", "win_games"):
        rows = {row["game_id"]: row for row in report[key]}
        brawl = next(row for game_id, row in rows.items() if game_id.startswith(("b", "w")))
        assert brawl["commanders"] == [MY_COMMANDER]
        assert all("commanders" not in row for gid, row in rows.items() if gid.startswith("c"))
    page = review.review_payload(db_path, days=30)
    rows = {row["game_id"]: row for row in page["loss_games"]}
    assert rows["b1"]["opponent_commanders"] == [THEIR_COMMANDER]
    assert "opponent_commanders" not in rows["c1"]
    wins = review.review_payload(db_path, days=30, result="win")
    assert {row["game_id"]: row for row in wins["loss_games"]}["w1"]["commanders"] == [MY_COMMANDER]
    ai_reviews.save_review(
        db_path,
        kind="losses",
        provider="openai",
        model="test-model",
        prompt_version=1,
        status="plain",
        reply_text="Looked.",
        reply_json=None,
        input_chars=10,
        cut_level=0,
        usage_id=None,
        own_deck=DECK,
        scope={"game_ids": ["b1", "c1"]},
    )
    status, body = ai_review_lists.losses_list(db_path, DECK, "", [])
    assert status == 200
    assert body["loss_games"]["b1"]["opponent_commanders"] == [THEIR_COMMANDER]
    assert "commanders" not in body["loss_games"]["c1"]


# --- the game lists (All Games, Challenges, the matchup page) ---------------------


def test_game_list_rows_name_both_commanders_only_on_brawl_games(tmp_path):
    db_path = _brawl_history(tmp_path)
    _commanders(db_path, [("o-b2", PARTNER)])
    rows = {row["game_id"]: row for row in dashboard.all_games(db_path)["games"]}
    assert rows["b1"]["opponent_commanders"] == [THEIR_COMMANDER]
    # Partners in the order stored.
    assert rows["b2"]["opponent_commanders"] == [THEIR_COMMANDER, PARTNER]
    assert rows["b1"]["commanders"] and rows["b2"]["commanders"]
    # Only the player's commander known: both keys, the opponent's empty.
    assert rows["w2"]["commanders"] and rows["w2"]["opponent_commanders"] == []
    # Every constructed game: neither key.
    for game_id in ("c1", "c2", "c3"):
        assert "commanders" not in rows[game_id] and "opponent_commanders" not in rows[game_id]


def test_game_list_rows_without_commanders_are_unchanged(tmp_path):
    plain = _db(tmp_path, [_g("c1", "2026-12-02T10:00:00"), _g("c2", "2026-12-01T10:00:00")])
    before = dashboard.all_games(plain)
    with sqlite3.connect(plain) as conn:
        conn.execute("DROP TABLE participant_commanders")
    assert dashboard.all_games(plain) == before
    assert all("opponent_commanders" not in row for row in before["games"])


def test_game_list_commanders_are_read_a_slice_at_a_time(tmp_path, monkeypatch):
    """A fixed number of statements, never one per game: with a slice of two
    ids, five games take three statements."""
    db_path = _brawl_history(tmp_path)
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 2)
    seen = []
    with sqlite3.connect(db_path) as conn:
        conn.set_trace_callback(seen.append)
        found = coach_report.commanders_by_game(conn, ["b1", "b2", "b3", "b4", "c1"])
    assert sum("FROM participant_commanders pc" in sql for sql in seen) == 3
    assert found["b4"] == ([MY_COMMANDER], [THEIR_COMMANDER]) and "c1" not in found


# --- the Review page's counts ---------------------------------------------------


def test_a_brawl_commander_is_lost_to_most_and_the_toughest_matchup(tmp_path):
    db_path = _brawl_history(tmp_path)
    page = review.review_payload(db_path, days=30)
    most = page["tracker_saw"]["lost_to_most"]
    assert most["opponent_deck"] == THEIR_COMMANDER and most["commander"] is True
    assert most["count"] == 4 and most["colors"] == "R"
    wins = review.review_payload(db_path, days=30, result="win")
    assert wins["toughest_matchup"] == {
        "opponent_deck": THEIR_COMMANDER,
        "colors": "R",
        "losses": 4,
        "commander": True,
    }
    flags = {row["game_id"]: row["worth_a_look"] for row in wins["loss_games"]}
    assert flags["w1"] == ["toughest_matchup"] and flags["w2"] == []
    beat = wins["tracker_saw"]["beat_most"]
    assert beat["opponent_deck"] == THEIR_COMMANDER and beat["commander"] is True


def test_partners_count_under_their_joined_names(tmp_path):
    db_path = _brawl_history(tmp_path)
    _commanders(db_path, [(f"o-{game_id}", PARTNER) for game_id in ("b1", "b2", "b3", "b4")])
    page = review.review_payload(db_path, days=30)
    most = page["tracker_saw"]["lost_to_most"]
    # The pair is one matchup, under both names.
    assert most["opponent_deck"] == f"{THEIR_COMMANDER} / {PARTNER}"
    assert most["count"] == 4 and most["commander"] is True


def test_without_brawl_the_counts_are_what_they_were(tmp_path):
    db_path = _db(
        tmp_path,
        [
            _g("c1", "2026-12-02T10:00:00", opp="Mono-Red Aggro"),
            _g("c2", "2026-12-01T10:00:00", opp="Mono-Red Aggro"),
            _g("c3", "2026-11-30T10:00:00", opp="Mono-Red Aggro"),
            _g("c4", "2026-11-29T10:00:00"),
            _g("w1", "2026-12-01T13:00:00", "win", opp="Mono-Red Aggro"),
        ],
    )
    most = review.review_payload(db_path, days=30)["tracker_saw"]["lost_to_most"]
    assert "commander" not in most and most["opponent_deck"] == "Mono-Red Aggro"
    wins = review.review_payload(db_path, days=30, result="win")
    assert wins["toughest_matchup"] == {
        "opponent_deck": "Mono-Red Aggro",
        "colors": "R",
        "losses": 3,
    }
    assert wins["loss_games"][0]["worth_a_look"] == ["toughest_matchup"]


# --- the game review prompt ------------------------------------------------------

RECORDED = "mulligan_counter_unknown"


@pytest.fixture
def brawl_game(tmp_path, monkeypatch):
    """The recorded fixture game with a commander on each seat, both in the card DB."""
    cards = fixture_cards(RECORDED) + [(MY_COMMANDER, False), (THEIR_COMMANDER, False)]
    write_card_db(
        tmp_path / "Raw",
        cards,
        extra={
            MY_COMMANDER: "Whenever CARDNAME attacks, draw a card.",
            THEIR_COMMANDER: "CARDNAME deals 1 damage to each opponent at your upkeep.",
        },
    )
    use_card_db(monkeypatch, tmp_path / "Raw")
    db_path = tmp_path / "t.sqlite3"
    game_id = load_replay_fixture(db_path, RECORDED)
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM participant_commanders")
    _commanders(db_path, [(f"{game_id}:participant:player", MY_COMMANDER)])
    _commanders(db_path, [(f"{game_id}:participant:opponent", THEIR_COMMANDER)])
    return db_path, game_id


def _prompt(db_path, game_id, level=None, budget=16000):
    return ai_prompts.build_game_prompt(
        db_path,
        game_id,
        None,
        budget_tokens=budget,
        chars_per_token=3.8,
        max_tokens=16000,
        level=level,
    )


def _section(user, head):
    return next(block for block in user.split("\n\n") if block.startswith(head))


def test_the_commander_line_names_the_card(brawl_game):
    db_path, game_id = brawl_game
    prompt = _prompt(db_path, game_id, level=0)
    assert f"Commander: {MY_COMMANDER}" in _section(prompt.user, "YOUR LIST")
    assert "Commander: None" not in prompt.user
    # The reply check knows both commanders.
    assert {MY_COMMANDER, THEIR_COMMANDER} <= set(prompt.scope["cards"])


def test_the_game_section_says_brawl(brawl_game):
    db_path, game_id = brawl_game
    game = _section(_prompt(db_path, game_id, level=0).user, "GAME")
    assert f"Commanders: you {MY_COMMANDER}, opponent {THEIR_COMMANDER}." in game
    assert ai_prompts.BRAWL_NOTE in game
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM participant_commanders WHERE participant_id LIKE '%:opponent'")
    game = _section(_prompt(db_path, game_id, level=0).user, "GAME")
    assert f"Commanders: you {MY_COMMANDER}, opponent not seen." in game


def test_commander_text_is_kept_at_every_level(brawl_game):
    db_path, game_id = brawl_game
    for level in range(ai_prompts.MAX_CUT_LEVEL + 1):
        glossary = _section(_prompt(db_path, game_id, level=level).user, "CARD TEXT")
        assert f"{MY_COMMANDER} " in glossary and "draw a card" in glossary, level
        assert f"{THEIR_COMMANDER} " in glossary and "each opponent" in glossary, level


def test_deep_cuts_write_a_brawl_lists_lands_as_a_count(brawl_game):
    db_path, game_id = brawl_game
    with sqlite3.connect(db_path) as conn:
        participant = f"{game_id}:participant:player"
        land_copies = conn.execute(
            "SELECT SUM(quantity) FROM game_deck_cards WHERE participant_id = ? "
            "AND deck_zone = 'deck' AND type_category = 'Land'",
            (participant,),
        ).fetchone()[0]
        lands = [
            row[0]
            for row in conn.execute(
                "SELECT display_name FROM game_deck_cards WHERE participant_id = ? "
                "AND deck_zone = 'deck' AND type_category = 'Land'",
                (participant,),
            )
        ]
    assert land_copies and lands
    shallow = _prompt(db_path, game_id, level=2)
    main = next(line for line in shallow.user.splitlines() if line.startswith("Main ("))
    assert "lands" not in main.split(": ", 1)[1].rsplit("; ", 1)[-1]
    assert "your lands as a count" not in shallow.cut_text
    for level in (3, 6):
        deep = _prompt(db_path, game_id, level=level)
        main = next(line for line in deep.user.splitlines() if line.startswith("Main ("))
        assert main.endswith(f"; and {land_copies} lands"), main
        assert not any(f"; {name}" in main or f" {name};" in main for name in lands)
        assert "your lands as a count" in deep.cut_text
    assert len(_prompt(db_path, game_id, level=3).user) < len(
        _prompt(db_path, game_id, level=2).user
    )


def test_lands_are_counted_only_when_that_is_shorter():
    rows = [("deck", "Plains", 40), ("deck", "Shock", 1), ("deck", "Opt (Instant)", 1)]
    listed = "YOUR LIST\nMain (42): 40 Plains; 1 Shock; 1 Opt\nSideboard: none"
    # One land name: "and 40 lands" is no shorter than "40 Plains".
    assert ai_prompts._list_with_lands_counted(listed, rows, lambda name: name == "Plains") is None
    rows = [("deck", "Plains", 20), ("deck", "Sacred Foundry", 20), ("deck", "Shock", 2)]
    listed = "YOUR LIST\nMain (42): 20 Plains; 20 Sacred Foundry; 2 Shock\nSideboard: none"
    assert ai_prompts._list_with_lands_counted(listed, rows, lambda name: name != "Shock") == (
        "YOUR LIST\nMain (42): 2 Shock; and 40 lands\nSideboard: none"
    )
    assert ai_prompts._list_with_lands_counted(listed, rows, lambda name: False) is None


def test_the_mana_curve_counts_the_commander_and_stays_when_lands_are_counted(brawl_game):
    db_path, game_id = brawl_game
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO cards (name, first_seen_at, mana_cost, mana_value) "
            "VALUES (?, '2026-01-01', '{3}{G}', 4)",
            (MY_COMMANDER,),
        )
    curve = (
        "Mana curve (nonland cards by mana value): 1: 9, 2: 15, 3: 7, 4: 1, 5: 2, 7+: 4. "
        "Average 2.68. Lands: 23 of 61 cards."
    )
    for level in (0, 3, 6):
        prompt = _prompt(db_path, game_id, level=level)
        assert _section(prompt.user, "YOUR LIST").splitlines()[-1] == curve, level
    assert "your lands as a count" in _prompt(db_path, game_id, level=3).cut_text


def test_a_game_without_commanders_keeps_its_prompt(tmp_path, monkeypatch):
    write_card_db(tmp_path / "Raw", fixture_cards(RECORDED))
    use_card_db(monkeypatch, tmp_path / "Raw")
    db_path = tmp_path / "t.sqlite3"
    game_id = load_replay_fixture(db_path, RECORDED)
    for level in (0, 3, 6):
        prompt = _prompt(db_path, game_id, level=level)
        assert "Commander" not in prompt.user and "Brawl:" not in prompt.user
        assert "lands as a count" not in (prompt.cut_text or "")


# --- the losses review -----------------------------------------------------------


def test_a_brawl_loss_is_headed_by_the_commanders(tmp_path, monkeypatch):
    from tests.test_ai_prompts import LOSSES_DECK, _losses_db, _losses_prompt, _newest_losses

    db_path = _losses_db(tmp_path, monkeypatch)
    newest = _newest_losses(db_path, 1)[0]
    _commanders(db_path, [(f"p-{newest}", MY_COMMANDER), (f"o-{newest}", THEIR_COMMANDER)])
    user = _losses_prompt(db_path).user
    blocks = [block for block in user.split("\n\n") if block.startswith("Game ")]
    head, mine = blocks[0].splitlines()[:2]
    assert f" vs {THEIR_COMMANDER} (commander)" in head
    assert head.endswith("; deck Azorius Lifegain") or head.endswith("; deck Mono-Red Aggro")
    assert mine == f"Your commander: {MY_COMMANDER}."
    assert user.count(ai_prompts.BRAWL_NOTE) == 1
    assert user.split("\n\n", 1)[0].endswith(ai_prompts.BRAWL_NOTE)
    # The other losses read as before.
    assert all("(commander)" not in block for block in blocks[1:])
    assert (
        ai_losses.losses_facts(db_path, LOSSES_DECK, None, 10)["losses"][1].get("commanders")
        is None
    )


def test_losses_without_commanders_have_no_brawl_note(tmp_path, monkeypatch):
    from tests.test_ai_prompts import _losses_db, _losses_prompt

    db_path = _losses_db(tmp_path, monkeypatch)
    user = _losses_prompt(db_path).user
    assert "Brawl:" not in user and "(commander)" not in user and "Your commander" not in user
