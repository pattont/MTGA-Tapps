"""Regressions for the evidence rules in PARSER_STABILIZATION.md."""

import pytest
from test_replay_capture import (
    started_tracker,
    event_rows,
    message,
    obj,
    ann,
    zt,
    BF,
    LIB,
    O,
    P,
    STACK,
    HAND,
    oic,
)
from test_replay_builder import _Rows, _game_rows, build_recorded, validate_stream
import test_hidden_activation as hid


@pytest.mark.parametrize("kind,why", [("trigger", None), ("spell", None), ("spell", "unknown")])
def test_unconfirmed_exit(kind, why):
    b = _Rows()
    b.turn_row(1, P)
    b.add(
        "stack_push",
        seat_id=P,
        object_id=501,
        arena_id=1004,
        payload={"stack_id": "s1", "stack_kind": kind, "name": "Grizzly Bears"},
    )
    if why:
        b.move(501, "stack", "graveyard", why, P, 1004, "Grizzly Bears")
    b.turn_row(2, O)
    b.add("game_end")
    s = build_recorded(_game_rows(b.rows))
    assert not validate_stream(s)
    closes = [
        e for e in s["events"] if e["kind"].startswith("stack_") and e["kind"] != "stack_push"
    ]
    assert [(e["kind"], e.get("uncertain")) for e in closes] == [("stack_fizzle", True)]


@pytest.mark.parametrize("who", [P, O])
def test_final_public_proposal(tmp_path, who):
    t = started_tracker(tmp_path)
    cast = message(
        oic(220, 230),
        zt(230, HAND[who], STACK, "CastSpell"),
        objects=[obj(230, 1004, who, STACK)],
        gameStateId=174,
        prevGameStateId=173,
    )
    for zone in cast["data"]["zones"]:
        if zone["zoneId"] == STACK:
            zone["objectInstanceIds"] = [230]
    t._handle_event(cast)
    t._handle_event(
        message(gameStateId=175, prevGameStateId=174, gameInfo={"stage": "GameStage_GameOver"})
    )
    assert not t.player_cards and not t.opponent_cards
    pushes = [
        r for r in event_rows(tmp_path / "analytics.sqlite3") if r["event_subtype"] == "stack_push"
    ]
    assert len(pushes) == 1 and pushes[0]["payload"]["proposed"] and not pushes[0]["visible"]


@pytest.mark.parametrize(
    "flags",
    [
        dict(isFacedown=True),
        dict(visibility="Visibility_Private"),
        dict(visibility="Visibility_Hidden"),
        dict(visibility="Visibility_Private", viewers=[O]),
    ],
)
def test_private_move(tmp_path, flags):
    t = started_tracker(tmp_path)
    t._handle_event(
        message(zt(400, LIB[O], BF, "ManifestLike"), objects=[obj(400, 1004, O, BF, **flags)])
    )
    rows = event_rows(tmp_path / "analytics.sqlite3")
    moves = [r for r in rows if r["event_subtype"] == "move"]
    assert len(moves) == 1 and not moves[0]["arena_id"]
    assert t.card_db.get_card_name(1004) not in str(rows)


def test_no_cost_invented(tmp_path):
    t = hid._tracker(tmp_path)
    hid._activate(t)
    hid._summarized(t)
    t._handle_event(
        message(
            ann("ResolutionComplete", [hid.ABILITY_ID], hid.ABILITY_ID, grpid=hid.FETCH_ABILITY),
            zones=False,
        )
    )
    assert t.game_state.player_life == 20
    assert not [
        r
        for r in event_rows(tmp_path / "analytics.sqlite3")
        if r["event_subtype"] == "life" or r["zone_from"] == "battlefield"
    ]


@pytest.mark.parametrize("player", [P, O])
@pytest.mark.parametrize("text", [None, "Draw a card.", "Ziehe eine Karte.", "Add {G}."])
def test_controller_and_completion_independent_of_label(tmp_path, player, text):
    t = started_tracker(tmp_path, player=player)
    owner = 3 - player
    if text:
        t.card_db.ability_texts[(1006, 9001)] = text
    src = obj(700, 1006, owner, BF, controllerSeatId=player)
    ability = obj(701, 9001, owner, STACK, type="GameObjectType_Ability", controllerSeatId=player)
    t._handle_event(
        message(
            ann("AbilityInstanceCreated", [701], 700),
            ann("UserActionTaken", [701], player, abilityGrpId=9001),
            objects=[src, ability],
        )
    )
    t._handle_event(
        message(ann("ResolutionStart", [701], 701, grpid=9001), objects=[obj(700, 1006, owner, BF)])
    )
    rows = lambda: [
        r
        for r in event_rows(tmp_path / "analytics.sqlite3")
        if (r["event_subtype"] or "").startswith("stack_")
    ]
    assert [r["event_subtype"] for r in rows()] == ["stack_push", "stack_start"]
    push = rows()[0]
    assert push["seat_id"] == push["controller_seat"] == player
    assert push["payload"]["ability_id"] == 9001 and push["payload"]["stack_kind"] == "activated"
    for _ in range(2):
        t._handle_event(message(ann("ResolutionComplete", [701], 701, grpid=9001)))
    assert [r["event_subtype"] for r in rows()] == ["stack_push", "stack_start", "stack_resolve"]


def test_submitted_targets_are_chronological(tmp_path):
    t = started_tracker(tmp_path)
    t._handle_event(
        message(
            ann("AbilityInstanceCreated", [305], 301),
            ann("PlayerSelectingTargets", [305], P),
            objects=[
                obj(301, 2100, P, BF),
                obj(286, 1004, O, BF),
                obj(305, 999999, P, STACK, type="GameObjectType_Ability", parentId=301),
            ],
        )
    )
    for _ in range(2):
        t._handle_event(
            message(
                ann("PlayerSubmittedTargets", [305], P),
                persistentAnnotations=[ann("TargetSpec", [286, O], 305)],
            )
        )
    rows = [
        r
        for r in event_rows(tmp_path / "analytics.sqlite3")
        if (r["event_subtype"] or "").startswith("stack_")
    ]
    push, update = rows
    assert push["payload"]["stack_id"] == update["payload"]["stack_id"]
    assert "targets" not in push["payload"] and "target_seats" not in push["payload"]
    assert update["visible"] and "[opponent]" in update["text"]
    assert update["payload"]["targets"] == [286] and update["payload"]["target_seats"] == [O]


def test_live_first_sighting_without_summary(tmp_path):
    from mtga_tracker.live_api import _events_payload
    from scripts.parser_validation.compare import read_db

    t = started_tracker(tmp_path)
    t._handle_event(message(zt(400, LIB[P], HAND[P], "Draw"), objects=[obj(400, 1004, P, HAND[P])]))
    with read_db(tmp_path / "analytics.sqlite3") as db:
        gid = db.execute("SELECT game_id FROM game_events WHERE event_type='draw'").fetchone()[0]
        events, _ = _events_payload(db, gid, 0)
    assert t.card_db.get_card_name(1004) in [
        s.get("card_name") for e in events for s in e["text_segments"]
    ]


def test_visibility_with_later_reveal(tmp_path):
    from mtga_tracker.card_visibility import visible_object

    t = started_tracker(tmp_path)
    hidden = obj(400, 1004, O, BF, visibility="Visibility_Private", viewers=[O])
    assert visible_object({**hidden, "viewers": [P, O]}, P)["grpId"] == 1004
    t._handle_event(message(zt(400, LIB[O], BF, "ManifestLike"), objects=[hidden]))
    original = event_rows(tmp_path / "analytics.sqlite3")
    t._handle_event(message(objects=[obj(400, 1004, O, BF)]))
    assert t._lookup_object(400).get("grpId") == 1004
    assert t.card_db.get_card_name(1004) not in str(original)
    assert event_rows(tmp_path / "analytics.sqlite3")[: len(original)] == original


@pytest.mark.parametrize("public", [True, False])
def test_unfamiliar_move_retains_only_current_visibility(tmp_path, public):
    from scripts.parser_validation.compare import read_db
    from mtga_tracker.gameplay_feed import public_details

    t = started_tracker(tmp_path)
    flags = {} if public else {"visibility": "Visibility_Hidden"}
    move = message(zt(401, LIB[O], BF, "FutureTransfer"), objects=[obj(401, 1004, O, BF, **flags)])
    t._handle_event(move)
    path = tmp_path / "analytics.sqlite3"
    rows = event_rows(path)
    fact = next(r for r in rows if r["event_subtype"] == "move")
    assert not fact["visible"] and fact["payload"]["category"] == "FutureTransfer"
    assert fact["payload"]["reason"] == "unknown"
    with read_db(path) as db:
        gid = db.execute("SELECT game_id FROM game_events WHERE event_subtype='move'").fetchone()[0]
        details = public_details(db, gid)
        assert len(details) == 1 and "moved from library to battlefield" in details[0]["text"]
        assert (t.card_db.get_card_name(1004) in str(details)) == public
        assert not public_details(db, gid, since=details[0]["id"])


def test_nonstack_activation_is_not_a_trigger(tmp_path):
    t = started_tracker(tmp_path)
    t._handle_event(
        message(
            ann("AbilityInstanceCreated", [701], 700),
            ann("UserActionTaken", [701], P, abilityGrpId=9001),
            ann("AbilityInstanceDeleted", [701], 700),
            objects=[obj(700, 1006, P, BF), obj(701, 9001, P, BF, type="GameObjectType_Ability")],
        )
    )
    assert not t.game_state.stack_items
    assert not any(
        r["event_subtype"] == "stack_push" for r in event_rows(tmp_path / "analytics.sqlite3")
    )


def test_cast_and_submission_same_batch_use_one_target_list(tmp_path):
    t = started_tracker(tmp_path)
    t._handle_event(
        message(
            oic(220, 230),
            zt(230, HAND[P], STACK, "CastSpell"),
            ann("PlayerSubmittedTargets", [230], P),
            objects=[obj(230, 1004, P, STACK)],
            persistentAnnotations=[ann("TargetSpec", [O], 230)],
        )
    )
    rows = [
        r
        for r in event_rows(tmp_path / "analytics.sqlite3")
        if r["event_subtype"] in ("stack_push", "stack_targets")
    ]
    assert len(rows) == 1 and rows[0]["payload"]["target_seats"] == [O]
