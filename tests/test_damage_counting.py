"""Damage counts only Arena's DamageDealt annotations (migration 42's rule).

Each test is one or two minimal GRE messages. Before the rule, a combat hit,
whose new life total arrives in the same message as its DamageDealt, was
counted once from the life total and again from the annotation, and it left a
leftover that hid the next life loss.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from test_tracker_combat_winner import make_tracker  # noqa: E402

YOU, OPP = 1, 2


def _tracker():
    tracker = make_tracker()
    state = tracker.game_state
    state.player_seat_id, state.opponent_seat_id, state.in_match = YOU, OPP, True
    state.turn_number = state.last_turn_announced = 5
    state.active_player = YOU
    state.player_life = state.opponent_life = 20
    return tracker


def _creature(instance_id, controller, *, types=("CardType_Creature",)):
    return {
        "instanceId": instance_id,
        "grpId": 70000 + instance_id,
        "controllerSeatId": controller,
        "ownerSeatId": controller,
        "cardTypes": list(types),
        "power": {"value": 3},
        "toughness": {"value": 3},
    }


def _damage(source, target, amount, *, combat=True, annotation_id=1):
    return {
        "id": annotation_id,
        "type": ["AnnotationType_DamageDealt"],
        "affectorId": source,
        "affectedIds": [target],
        "details": [
            {"key": "damage", "valueInt32": [amount]},
            {"key": "type", "valueInt32": [1 if combat else 2]},
        ],
    }


def _life(source, seat, change, annotation_id=2):
    return {
        "id": annotation_id,
        "type": ["AnnotationType_ModifiedLife"],
        "affectorId": source,
        "affectedIds": [seat],
        "details": [{"key": "life", "valueInt32": [change]}],
    }


def _message(tracker, annotations, objects, *, you=None, opp=None, phase="Phase_Combat"):
    players = [
        {
            "systemSeatNumber": YOU,
            "lifeTotal": tracker.game_state.player_life if you is None else you,
        },
        {
            "systemSeatNumber": OPP,
            "lifeTotal": tracker.game_state.opponent_life if opp is None else opp,
        },
    ]
    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "turnInfo": {"turnNumber": 5, "activePlayer": YOU, "phase": phase},
                "players": players,
                "gameObjects": objects,
                "annotations": annotations,
            },
        }
    )


def _stats(tracker, seat):
    return tracker.game_state.match_stats[seat]


def test_a_combat_hit_counts_once(capsys):
    tracker = _tracker()
    attacker = _creature(300, YOU)
    _message(tracker, [_damage(300, OPP, 5), _life(300, OPP, -5)], [attacker], opp=15)
    capsys.readouterr()
    assert _stats(tracker, YOU)["total_damage"] == 5
    assert _stats(tracker, OPP)["damage_taken"] == 5
    assert _stats(tracker, OPP)["life_lost"] == 5
    assert _stats(tracker, YOU)["life_paid"] == _stats(tracker, OPP)["life_paid"] == 0


def test_two_hits_in_a_row_count_once_each_and_leave_nothing_behind(capsys):
    """The old leftover from the first hit hid part of the second and a later payment."""
    tracker = _tracker()
    attacker = _creature(300, YOU)
    land = _creature(310, OPP, types=("CardType_Land",))
    _message(tracker, [_damage(300, OPP, 2), _life(300, OPP, -2)], [attacker], opp=18)
    _message(
        tracker,
        [_damage(300, OPP, 5, annotation_id=3), _life(300, OPP, -5, annotation_id=4)],
        [attacker],
        opp=13,
    )
    # The opponent then pays 2 life for their own land.
    _message(tracker, [_life(310, OPP, -2, annotation_id=5)], [land], opp=11, phase="Phase_Main2")
    capsys.readouterr()
    assert _stats(tracker, YOU)["total_damage"] == 7
    assert _stats(tracker, OPP)["damage_taken"] == 7
    assert _stats(tracker, OPP)["life_lost"] == 9
    assert _stats(tracker, OPP)["life_paid"] == 2
    assert _stats(tracker, OPP)["total_damage"] == 0


def test_a_burn_spell_to_the_face_counts_once(capsys):
    tracker = _tracker()
    spell = _creature(400, OPP, types=("CardType_Instant",))
    resolution = {
        "id": 9,
        "type": ["AnnotationType_ResolutionStart"],
        "affectorId": 400,
        "affectedIds": [400],
        "details": [{"key": "grpid", "valueInt32": [70400]}],
    }
    _message(
        tracker,
        [resolution, _damage(400, YOU, 3, combat=False), _life(400, YOU, -3)],
        [spell],
        you=17,
        phase="Phase_Main1",
    )
    capsys.readouterr()
    assert _stats(tracker, OPP)["total_damage"] == 3
    assert _stats(tracker, YOU)["damage_taken"] == 3
    assert _stats(tracker, YOU)["life_lost"] == 3


def test_damage_to_a_creature_is_not_damage_dealt(capsys):
    tracker = _tracker()
    attacker = _creature(300, YOU)
    blocker = _creature(500, OPP)
    _message(tracker, [_damage(300, 500, 3)], [attacker, blocker])
    capsys.readouterr()
    assert _stats(tracker, YOU)["total_damage"] == 0
    assert _stats(tracker, YOU)["damage_to_permanents"] == 3
    assert _stats(tracker, OPP)["damage_taken"] == 0


def test_damage_to_a_planeswalker_is_damage_to_permanents(capsys):
    tracker = _tracker()
    attacker = _creature(300, YOU)
    # The planeswalker (600) is not in this message: the damage still counts.
    _message(tracker, [_damage(300, 600, 4)], [attacker])
    capsys.readouterr()
    assert _stats(tracker, YOU)["damage_to_permanents"] == 4
    assert _stats(tracker, YOU)["total_damage"] == 0


def _shock_land_message(seat, land_id, *, first_id=122, affector=9002, action=True):
    """A shock land paid for, as Arena logs it: the land played, then a
    SyntheticEvent and a ModifiedLife whose affector is a made-up id that
    names no object, then the paying seat's UserActionTaken (actionType 3)."""
    annotations = [
        {
            "id": first_id,
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [land_id],
            "details": [
                {"key": "zone_src", "valueInt32": [35]},
                {"key": "zone_dest", "valueInt32": [28]},
                {"key": "category", "valueString": ["PlayLand"]},
            ],
        },
        {
            "id": first_id + 1,
            "type": ["AnnotationType_SyntheticEvent"],
            "affectorId": affector,
            "affectedIds": [seat],
            "details": [{"key": "type", "valueInt32": [1]}],
        },
        _life(affector, seat, -2, annotation_id=first_id + 2),
    ]
    if action:
        annotations.append(
            {
                "id": first_id + 3,
                "type": ["AnnotationType_UserActionTaken"],
                "affectorId": seat,
                "affectedIds": [land_id],
                "details": [
                    {"key": "actionType", "valueInt32": [3]},
                    {"key": "abilityGrpId", "valueInt32": [0]},
                ],
            }
        )
    return annotations


def test_a_shock_land_payment_is_life_paid_not_damage(capsys):
    tracker = _tracker()
    land = _creature(279, YOU, types=("CardType_Land",))
    _message(tracker, _shock_land_message(YOU, 279), [land], you=18, phase="Phase_Main1")
    capsys.readouterr()
    assert _stats(tracker, YOU)["life_paid"] == 2
    assert _stats(tracker, YOU)["life_paid_unknown"] == 0
    assert _stats(tracker, YOU)["life_lost"] == 2
    assert _stats(tracker, YOU)["total_damage"] == 0
    assert _stats(tracker, YOU)["self_damage"] == 0
    assert _stats(tracker, OPP)["life_paid"] == 0


def test_a_loss_whose_source_is_unknown_makes_life_paid_unknown(capsys, tmp_path):
    """Without the paying seat's action the made-up affector names no one:
    life paid is saved as NULL for that seat, never as 0."""
    tracker = _tracker()
    land = _creature(279, OPP, types=("CardType_Land",))
    _message(
        tracker, _shock_land_message(OPP, 279, action=False), [land], opp=18, phase="Phase_Main1"
    )
    capsys.readouterr()
    assert _stats(tracker, OPP)["life_paid_unknown"] == 1
    assert _stats(tracker, YOU)["life_paid_unknown"] == 0

    from mtga_tracker.analytics import AnalyticsStore

    store = AnalyticsStore(tmp_path / "paid.sqlite3")
    conn = store.connect()
    tracker._persist_participant_stats(conn, "g", "p-opp", OPP, 0)
    tracker._persist_participant_stats(conn, "g", "p-you", YOU, 0)
    paid = dict(
        conn.execute("SELECT participant_id, life_paid FROM game_participant_stats").fetchall()
    )
    store.close()
    assert paid == {"p-opp": None, "p-you": 0}


def test_damage_from_your_own_source_is_self_damage(capsys):
    tracker = _tracker()
    land = _creature(320, YOU, types=("CardType_Land",))
    _message(tracker, [_damage(320, YOU, 1, combat=False), _life(320, YOU, -1)], [land], you=19)
    capsys.readouterr()
    assert _stats(tracker, YOU)["self_damage"] == 1
    assert _stats(tracker, YOU)["total_damage"] == 0
    assert _stats(tracker, YOU)["life_paid"] == 0
    assert _stats(tracker, YOU)["damage_taken"] == 0


def test_a_drain_is_neither_damage_nor_life_paid(capsys):
    tracker = _tracker()
    drainer = _creature(330, OPP, types=("CardType_Enchantment",))
    _message(
        tracker,
        [_life(330, YOU, -1), _life(330, OPP, 1, annotation_id=3)],
        [drainer],
        you=19,
        opp=21,
        phase="Phase_Main1",
    )
    capsys.readouterr()
    assert _stats(tracker, YOU)["life_lost"] == 1
    assert _stats(tracker, OPP)["life_gain"] == 1
    for seat in (YOU, OPP):
        assert _stats(tracker, seat)["total_damage"] == 0
        assert _stats(tracker, seat)["life_paid"] == 0
        assert _stats(tracker, seat)["damage_taken"] == 0


def test_a_paid_ability_resolving_and_deleted_in_one_message_is_life_paid(capsys):
    """An ability's affector is gone by the end of the message; its card is remembered."""
    tracker = _tracker()
    arena = _creature(340, OPP, types=("CardType_Enchantment",))
    tracker.game_state.ability_instance_sources[901] = 340
    deleted = {
        "id": 7,
        "type": ["AnnotationType_AbilityInstanceDeleted"],
        "affectorId": 340,
        "affectedIds": [901],
    }
    _message(tracker, [_life(901, OPP, -1), deleted], [arena], opp=19, phase="Phase_Main1")
    capsys.readouterr()
    assert _stats(tracker, OPP)["life_paid"] == 1
    assert _stats(tracker, YOU)["total_damage"] == 0


def test_lifelink_counts_the_damage_once_and_the_gain_as_life_gained(capsys):
    tracker = _tracker()
    attacker = _creature(300, YOU)
    _message(
        tracker,
        [_damage(300, OPP, 4), _life(300, OPP, -4), _life(300, YOU, 4, annotation_id=3)],
        [attacker],
        you=24,
        opp=16,
    )
    capsys.readouterr()
    assert _stats(tracker, YOU)["total_damage"] == 4
    assert _stats(tracker, YOU)["life_gain"] == 4
    assert _stats(tracker, OPP)["life_lost"] == 4
    assert _stats(tracker, YOU)["life_paid"] == 0
