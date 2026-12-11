"""An activation whose reply Arena logged only as "Message summarized".

Issue #69: cracking your own fetch land (Flooded Strand, Prismatic Vista) makes
Arena send the activation together with a search showing your whole library.
Over 50 objects, so the log holds only "Message summarized because ...": the
activation, the life paid and the sacrifice never reached the tracker, the
replay kept the land on the battlefield, and the life line merged the fetch's
1 life into the shock land's 2. Message shapes from a real Player.log.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_replay_capture import (  # noqa: E402
    BF,
    GY,
    HAND,
    LIB,
    LIMBO,
    P,
    ann,
    event_rows,
    message,
    obj,
    oic,
    started_tracker,
    zt,
)

STRAND, VENTS, FETCH_ABILITY = 3001, 3002, 137646
STRAND_ID, ABILITY_ID = 307, 308
FETCH_TEXT = (
    "{oT}, Pay 1 life, Sacrifice this land: Search your library for an Island or Plains "
    "card, put it onto the battlefield, then shuffle."
)
WHEN = datetime(2026, 10, 1, 21, 1, 0)


def _tracker(tmp_path):
    tracker = started_tracker(tmp_path)
    tracker.card_db.names.update({STRAND: "Flooded Strand", VENTS: "Steam Vents"})
    tracker.card_db.ability_texts[(STRAND, FETCH_ABILITY)] = FETCH_TEXT
    g = tracker.game_state
    g.player_life = 20
    g.opponent_life = 20
    # The land was played earlier and is on the battlefield.
    tracker._handle_event(
        message(
            oic(292, STRAND_ID),
            zt(STRAND_ID, HAND[P], BF, "PlayLand"),
            ann("UserActionTaken", [STRAND_ID], P, actionType=3, abilityGrpId=0),
            objects=[obj(STRAND_ID, STRAND, P, BF, cardTypes=["CardType_Land"])],
        )
    )
    return tracker


def _activate(tracker, instance_id=STRAND_ID, grp_id=STRAND, ability=FETCH_ABILITY):
    payload = {
        "requestId": 48,
        "clientToMatchServiceMessageType": "ClientToMatchServiceMessageType_ClientToGREMessage",
        "payload": {
            "type": "ClientMessageType_PerformActionResp",
            "gameStateId": 101,
            "respId": 138,
            "performActionResp": {
                "actions": [
                    {
                        "actionType": "ActionType_Activate",
                        "grpId": grp_id,
                        "instanceId": instance_id,
                        "facetId": instance_id,
                        "abilityGrpId": ability,
                        "shouldStop": True,
                    }
                ],
                "autoPassPriority": "AutoPassPriority_Yes",
            },
        },
    }
    tracker._process_line(
        "[UnityCrossThreadLogger]10/1/2026 9:01:00 PM: X to Match: ClientToGremessage "
        + json.dumps(payload),
        timestamp=WHEN,
    )


def _summarized(tracker):
    tracker._process_line(
        "[UnityCrossThreadLogger]10/1/2026 9:01:00 PM: Match to X: GreToClientEvent\n"
        "[Message summarized because one or more GameStateMessages exceeded the 50 GameObject "
        "or 50 Annotation limit.]",
        timestamp=WHEN,
    )


def _zones(battlefield, limbo):
    return [
        {"zoneId": BF, "type": "ZoneType_Battlefield", "objectInstanceIds": battlefield},
        {"zoneId": LIMBO, "type": "ZoneType_Limbo", "objectInstanceIds": limbo},
    ]


def _printed(tmp_path):
    return [
        row
        for row in event_rows(tmp_path / "analytics.sqlite3", "visible = 1")
        if row["turn_number"] is not None
    ]


def _fetch_message(**extra):
    event = message(
        oic(205, 310, 308),
        zt(310, LIB[P], BF, "Put", 308),
        ann("ModifiedLife", [P], 9002, life=-2),
        ann("UserActionTaken", [310], P, actionType=0),
        objects=[obj(310, VENTS, P, BF, cardTypes=["CardType_Land"])],
        zones=False,
    )
    event["data"]["zones"] = _zones([310], [205, STRAND_ID, 292])
    event["data"]["players"] = [{"systemSeatNumber": P, "lifeTotal": 17}]
    event["data"].update(extra)
    return event


def test_a_summarized_fetch_shows_its_activation_sacrifice_and_life(tmp_path):
    tracker = _tracker(tmp_path)
    _activate(tracker)
    _summarized(tracker)
    tracker._handle_event(_fetch_message())
    tracker._handle_event(
        message(
            ann("ResolutionComplete", [ABILITY_ID], ABILITY_ID, grpid=FETCH_ABILITY),
            ann("AbilityInstanceDeleted", [ABILITY_ID], STRAND_ID),
            zones=False,
        )
    )

    rows = _printed(tmp_path)
    texts = [row["text"].split("] ", 1)[-1].strip() for row in rows]
    assert texts[1:] == [
        "You: [Flooded Strand] - tap, Pay 1 life, Sacrifice this land: Search your library "
        "for an Island or Plains card, put it onto the battlefield, then shuffle.",
        "You: [Flooded Strand] was sacrificed as cost",
        "You: lost 1 life (now 19)",
        "You: lost 2 life (now 17)",
        "You: put [Steam Vents] onto battlefield",
    ]
    played, push, sacrifice, paid, shock, put = rows
    # Replay rows name a card by its root id: the land's id from its play.
    land = played["object_id"]
    assert (push["event_subtype"], push["object_id"], push["arena_id"]) == (
        "stack_push",
        land,
        STRAND,
    )
    assert push["payload"]["stack_kind"] == "activated"
    assert (sacrifice["object_id"], sacrifice["zone_from"], sacrifice["zone_to"]) == (
        land,
        "battlefield",
        "graveyard",
    )
    assert sacrifice["payload"]["reason"] == "sacrifice"
    assert (paid["event_subtype"], paid["amount"]) == ("life", -1)
    # The fetched land names the fetch land as its source, as an opponent's does.
    assert put["payload"]["by"] == land
    assert (shock["event_subtype"], shock["amount"]) == ("life", -2)
    stats = tracker._seat_stats(P)
    assert stats["life_paid"] == 3 and not stats.get("life_paid_unknown")


def test_an_activation_logged_in_full_is_not_printed_twice(tmp_path):
    tracker = _tracker(tmp_path)
    tracker.card_db.ability_texts[(STRAND, FETCH_ABILITY)] = FETCH_TEXT
    _activate(tracker)
    ability = {
        "instanceId": ABILITY_ID,
        "grpId": FETCH_ABILITY,
        "type": "GameObjectType_Ability",
        "ownerSeatId": P,
        "controllerSeatId": P,
        "zoneId": 27,
    }
    tracker._handle_event(
        message(
            ann("AbilityInstanceCreated", [ABILITY_ID], STRAND_ID),
            ann("UserActionTaken", [ABILITY_ID], P, actionType=2, abilityGrpId=FETCH_ABILITY),
            oic(STRAND_ID, 309, ABILITY_ID),
            zt(309, BF, GY[P], "Sacrifice", ABILITY_ID),
            objects=[obj(309, STRAND, P, GY[P], cardTypes=["CardType_Land"]), ability],
        )
    )
    # A later summary (a big mill, say) must not bring the activation back.
    _summarized(tracker)
    tracker._handle_event(_fetch_message())
    texts = [row["text"] for row in _printed(tmp_path)]
    assert sum("Flooded Strand] - tap" in text for text in texts) == 1
    assert sum("sacrificed" in text for text in texts) == 1


def test_a_summary_with_no_sign_of_the_activation_prints_nothing(tmp_path):
    tracker = _tracker(tmp_path)
    _activate(tracker)
    _summarized(tracker)
    # The next message neither moves the land nor names an unknown ability.
    event = message(ann("PhaseOrStepModified", [P], phase=3, step=0), zones=False)
    event["data"]["zones"] = _zones([STRAND_ID], [292])
    tracker._handle_event(event)
    tracker._handle_event(_fetch_message())
    texts = [row["text"] for row in _printed(tmp_path)]
    assert not any("Flooded Strand] -" in text or "sacrificed" in text for text in texts)


def test_a_prompt_before_the_answer_keeps_the_wait(tmp_path):
    """Steam Vents asks "pay 2 life?" as it would enter: a game-state message
    with nothing in it can come between the search and the land's arrival."""
    tracker = _tracker(tmp_path)
    _activate(tracker)
    _summarized(tracker)
    tracker._handle_event(message(zones=False))
    tracker._handle_event(_fetch_message())
    texts = [row["text"] for row in _printed(tmp_path)]
    assert sum("Flooded Strand] - tap" in text for text in texts) == 1
    assert sum("was sacrificed as cost" in text for text in texts) == 1
