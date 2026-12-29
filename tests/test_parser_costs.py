"""Costs end when resolution begins, even if the stack item remains pending."""

import pytest

from test_replay_capture import (
    BF,
    EXILE,
    GY,
    HAND,
    LIB,
    LIMBO,
    O,
    P,
    STACK,
    ann,
    event_rows,
    message,
    obj,
    oic,
    started_tracker,
    zt,
)


@pytest.mark.parametrize("seat", [P, O])
@pytest.mark.parametrize(
    "action,source,destination,stat",
    [
        ("Sacrifice", BF, GY[P], "creatures_removed"),
        ("Exile", BF, EXILE, "creatures_removed"),
        ("Exile", LIB[P], EXILE, None),
        ("Discard", HAND[P], GY[P], None),
        ("Return", BF, HAND[P], "creatures_bounced"),
    ],
)
@pytest.mark.parametrize("stage", ["casting", "same_message", "after_choice"])
def test_zone_cost_window(tmp_path, seat, action, source, destination, stat, stage):
    t = started_tracker(tmp_path)
    t._register_stack_item(410, seat_id=seat, label="Test", kind="spell")
    spell = obj(410, 1003, seat, STACK)
    card = obj(411, 1004, P, destination)
    start = ann("ResolutionStart", [410], 410)
    if stage == "after_choice":
        t._handle_event(message(start, objects=[spell]))
    events = [start] if stage == "same_message" else []
    events.append(zt(411, source, destination, action, 410))
    change = message(*events, objects=[spell, card])
    change["data"]["zones"].append({"zoneId": HAND[P], "type": "ZoneType_Hand", "ownerSeatId": P})
    t._handle_event(change)
    rows = event_rows(tmp_path / "analytics.sqlite3")
    lines = [r["text"] for r in rows if r["visible"] and r["event_type"] == "zone"]
    assert len(lines) == 1
    cost = stage == "casting" and seat == P
    assert ("as cost" in lines[0]) == cost
    if stat:
        expected = not cost and (action != "Sacrifice" or seat != P)
        assert t._seat_stats(P)[stat] == int(expected)


@pytest.mark.parametrize("activated", [True, False])
def test_only_an_activation_can_have_a_pending_ability_cost(tmp_path, activated):
    t = started_tracker(tmp_path)
    t._register_stack_item(420, seat_id=P, label="Test", kind="ability")
    t.game_state.stack_items[420]["activated"] = activated
    t._handle_event(
        message(zt(421, BF, GY[P], "Sacrifice", 420), objects=[obj(421, 1004, P, GY[P])])
    )
    rows = event_rows(tmp_path / "analytics.sqlite3")
    assert any("as cost" in (r["text"] or "") for r in rows) == activated


@pytest.mark.parametrize("controller", [P, O])
@pytest.mark.parametrize("departure", ["limbo", "deleted", "token"])
@pytest.mark.parametrize("stage", ["payment", "resolving", "forced"])
def test_sacrifice_after_control_change(tmp_path, controller, departure, stage):
    t = started_tracker(tmp_path)
    token = departure == "token"
    owner = 3 - controller
    source = owner if stage == "forced" else controller
    t._register_stack_item(420, seat_id=source, label="Test", kind="ability")
    t.game_state.stack_items[420]["activated"] = True
    ability = obj(420, 9001, source, STACK, type="GameObjectType_Ability")
    # Neither the original hand id nor the graveyard id identifies the payer.
    if not token:
        t._handle_event(message(oic(400, 421), objects=[obj(400, 1004, owner, HAND[owner])]))
    permanent = obj(421, 2100 if token else 1004, owner, BF, controllerSeatId=controller)
    if token:
        permanent["type"] = "GameObjectType_Token"
    t._handle_event(message(objects=[permanent]))
    if stage != "payment":
        t._handle_event(message(ann("ResolutionStart", [420], 420), objects=[ability]))
    objects = [ability]
    if departure != "deleted":
        objects.append(dict(permanent, zoneId=LIMBO))
    if not token:
        objects.append(obj(422, 1004, owner, GY[owner]))
    t._handle_event(
        message(
            oic(421, 422, 420),
            zt(422, BF, GY[owner], "Sacrifice", 420),
            objects=objects,
            diffDeletedInstanceIds=[421] if departure == "deleted" else [],
        )
    )
    rows = event_rows(tmp_path / "analytics.sqlite3")
    [move] = [r for r in rows if (r["payload"] or {}).get("reason") == "sacrifice"]
    assert ("You:" if controller == P else "Opponent:") in move["text"]
    assert ("as cost" in move["text"]) == (stage == "payment")
    assert move["actor_role"] == ("player" if controller == P else "opponent")
    assert move["seat_id"] == move["controller_seat"] == controller
    assert move["payload"]["owner"] == owner
    assert move["zone_to"] == "graveyard"
    assert move["object_id"] == (421 if token else 400)
    assert t._seat_stats(controller)["tokens_sacrificed"] == int(token)
    assert t._seat_stats(owner)["tokens_sacrificed"] == 0
    assert t._seat_stats(controller)["creatures_removed"] == int(stage == "forced")
    assert t._seat_stats(owner)["creatures_removed"] == 0
