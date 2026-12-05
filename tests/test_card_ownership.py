"""A played card counts as one of a seat's cards only when that seat OWNS it.

Arena keeps a card's owner in ``ownerSeatId`` while ``controllerSeatId``
follows whoever cast it or took it. A card one seat casts from the other's
exiled library, or a permanent it takes for a turn, must not reach the
caster's card list (game_card_summary, opponent colours, deck names, Deck AI,
the live opponent list). The console still prints the play for the seat that
made it, and the play counters still count it.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_tracker_combat_winner import make_tracker  # noqa: E402

YOU, OPP = 1, 2
YOUR_LIBRARY, OPP_LIBRARY, STACK, BATTLEFIELD, EXILE = 11, 21, 27, 28, 29
ZONES = {
    YOUR_LIBRARY: {"zoneId": YOUR_LIBRARY, "type": "ZoneType_Library", "ownerSeatId": YOU},
    OPP_LIBRARY: {"zoneId": OPP_LIBRARY, "type": "ZoneType_Library", "ownerSeatId": OPP},
    STACK: {"zoneId": STACK, "type": "ZoneType_Stack"},
    BATTLEFIELD: {"zoneId": BATTLEFIELD, "type": "ZoneType_Battlefield"},
    EXILE: {"zoneId": EXILE, "type": "ZoneType_Exile"},
}
BOLT, ELVES, SEASON, FOREST, ANGEL = 601, 602, 603, 604, 605


def _tracker():
    tracker = make_tracker()
    state = tracker.game_state
    state.player_seat_id, state.opponent_seat_id, state.in_match = YOU, OPP, True
    state.turn_number = state.last_turn_announced = 5
    state.last_player_turn_number = state.last_opponent_turn_number = 5
    state.active_player = OPP
    tracker.card_db.names.update(
        {
            BOLT: "Lightning Bolt",
            ELVES: "Llanowar Elves",
            SEASON: "Doubling Season",
            FOREST: "Forest",
            ANGEL: "Serra Angel",
        }
    )
    return tracker


def _card(instance_id, grp_id, *, owner, controller, zone, types, **extra):
    card = {
        "instanceId": instance_id,
        "grpId": grp_id,
        "type": "GameObjectType_Card",
        "zoneId": zone,
        "visibility": "Visibility_Public",
        "cardTypes": list(types),
        **extra,
    }
    if owner is not None:
        card["ownerSeatId"] = owner
    if controller is not None:
        card["controllerSeatId"] = controller
    return card


def _move(tracker, card, category, src, dest, **kwargs):
    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [card["instanceId"]],
        "details": [
            {"key": "category", "valueString": [category]},
            {"key": "zone_src", "valueInt32": [src]},
            {"key": "zone_dest", "valueInt32": [dest]},
        ],
    }
    tracker._process_annotation(annotation, [card], zones_by_id=ZONES, **kwargs)


def _names(events):
    return [event.card_name for event in events]


def _borrowed(tracker, seat):
    return _names(tracker.game_state.borrowed_card_events.get(seat, []))


def _revealed(tracker, seat):
    return [(e.card_name, e.source) for e in tracker.game_state.revealed_card_events.get(seat, [])]


def test_a_normal_cast_and_land_play_go_to_their_owner_as_before(capsys):
    tracker = _tracker()
    bolt = _card(700, BOLT, owner=OPP, controller=OPP, zone=STACK, types=["CardType_Instant"])
    _move(tracker, bolt, "CastSpell", OPP_LIBRARY, STACK)
    forest = _card(
        701, FOREST, owner=YOU, controller=YOU, zone=BATTLEFIELD, types=["CardType_Land"]
    )
    _move(tracker, forest, "PlayLand", YOUR_LIBRARY, BATTLEFIELD)
    out = capsys.readouterr().out

    assert "Opponent: cast [Lightning Bolt (Instant)]" in out
    assert "You: played [Forest (Land)]" in out
    assert _names(tracker.opponent_cards) == ["Lightning Bolt (Instant)"]
    assert _names(tracker.player_cards) == ["Forest (Land)"]
    assert _borrowed(tracker, YOU) == _borrowed(tracker, OPP) == []
    assert tracker.session_opponent_cards_played == tracker.session_player_cards_played == 1


def test_the_opponent_casting_your_card_stays_out_of_their_cards(capsys):
    tracker = _tracker()
    # Your card, exiled from your library by their spell, then cast by them.
    bolt = _card(710, BOLT, owner=YOU, controller=OPP, zone=STACK, types=["CardType_Instant"])
    _move(tracker, bolt, "CastSpell", EXILE, STACK)
    out = capsys.readouterr().out

    # The console still tells what happened, for the seat that cast it.
    assert "Opponent: cast [Lightning Bolt (Instant)]" in out
    # Not one of their cards, and not a card you played either.
    assert tracker.opponent_cards == []
    assert tracker.player_cards == []
    assert _borrowed(tracker, OPP) == ["Lightning Bolt (Instant)"]
    assert tracker._live_opponent_seen() is None
    assert tracker._live_opponent_card_names() is None
    assert tracker._opponent_card_names() == []
    assert _revealed(tracker, YOU) == []
    # The play itself still counts.
    assert tracker.session_opponent_cards_played == 1
    assert _names(tracker._cards_played(player=False)) == ["Lightning Bolt (Instant)"]


def test_you_casting_an_opponent_card_never_seen_records_it_as_revealed(capsys):
    tracker = _tracker()
    # Their card was exiled face down (never revealed); you cast it.
    season = _card(
        720, SEASON, owner=OPP, controller=YOU, zone=STACK, types=["CardType_Enchantment"]
    )
    _move(tracker, season, "CastSpell", EXILE, STACK)
    out = capsys.readouterr().out

    assert "You: cast [Doubling Season (Enchantment)]" in out
    assert tracker.player_cards == []
    assert tracker.opponent_cards == []
    assert _borrowed(tracker, YOU) == ["Doubling Season (Enchantment)"]
    # It is evidence of their deck: a revealed card of its owner.
    assert _revealed(tracker, OPP) == [("Doubling Season", "exile")]
    assert tracker._opponent_card_names() == ["Doubling Season"]
    assert tracker.session_player_cards_played == 1


def test_you_casting_an_opponent_card_already_revealed_adds_nothing_more(capsys):
    tracker = _tracker()
    exiled = _card(
        730, SEASON, owner=OPP, controller=OPP, zone=EXILE, types=["CardType_Enchantment"]
    )
    _move(tracker, exiled, "Exile", OPP_LIBRARY, EXILE)
    assert _revealed(tracker, OPP) == [("Doubling Season", "exile")]

    cast = _card(731, SEASON, owner=OPP, controller=YOU, zone=STACK, types=["CardType_Enchantment"])
    _move(tracker, cast, "CastSpell", EXILE, STACK)
    capsys.readouterr()

    assert _revealed(tracker, OPP) == [("Doubling Season", "exile")]
    assert tracker.player_cards == []


def test_you_casting_an_opponent_card_from_elsewhere_is_not_called_an_exile(capsys):
    tracker = _tracker()
    # Cast straight from a zone that is not exile: no reveal kind fits.
    bolt = _card(735, BOLT, owner=OPP, controller=YOU, zone=STACK, types=["CardType_Instant"])
    _move(tracker, bolt, "CastSpell", OPP_LIBRARY, STACK)
    capsys.readouterr()

    assert tracker.player_cards == []
    assert _borrowed(tracker, YOU) == ["Lightning Bolt (Instant)"]
    assert _revealed(tracker, OPP) == []


def test_a_land_played_by_the_seat_that_does_not_own_it(capsys):
    tracker = _tracker()
    tracker.game_state.active_player = YOU
    forest = _card(
        740, FOREST, owner=OPP, controller=YOU, zone=BATTLEFIELD, types=["CardType_Land"]
    )
    _move(tracker, forest, "PlayLand", EXILE, BATTLEFIELD)
    out = capsys.readouterr().out

    assert "You: played [Forest (Land)]" in out
    assert tracker.player_cards == []
    assert _borrowed(tracker, YOU) == ["Forest (Land)"]
    # The scoreboard's land count is a play count: it keeps the land.
    assert tracker._live_lands_played(tracker._cards_played(player=True)) == 1


def test_a_deferred_cast_is_filed_under_its_owner_too(capsys):
    tracker = _tracker()
    bolt = _card(750, BOLT, owner=YOU, controller=OPP, zone=STACK, types=["CardType_Instant"])
    _move(tracker, bolt, "CastSpell", EXILE, STACK, deferred_spell_instance_ids={750})
    assert capsys.readouterr().out == ""
    assert tracker.game_state.pending_spell_roots[750]["from"] == "ZoneType_Exile"

    assert tracker._flush_pending_spell_cast(750, {750: bolt})
    out = capsys.readouterr().out
    assert "Opponent: cast [Lightning Bolt (Instant)]" in out
    assert tracker.opponent_cards == []
    assert _borrowed(tracker, OPP) == ["Lightning Bolt (Instant)"]


def test_an_unknown_owner_files_the_card_under_the_caster_as_before(capsys):
    tracker = _tracker()
    elves = _card(
        760,
        ELVES,
        owner=None,
        controller=OPP,
        zone=STACK,
        types=["CardType_Creature"],
        power={"value": 1},
        toughness={"value": 1},
    )
    _move(tracker, elves, "CastSpell", EXILE, STACK)
    bolt = _card(761, BOLT, owner=None, controller=YOU, zone=STACK, types=["CardType_Instant"])
    _move(tracker, bolt, "CastSpell", EXILE, STACK)
    capsys.readouterr()

    assert _names(tracker.opponent_cards) == ["Llanowar Elves (Creature 1/1)"]
    assert _names(tracker.player_cards) == ["Lightning Bolt (Instant)"]
    assert _borrowed(tracker, YOU) == _borrowed(tracker, OPP) == []


def test_taking_control_of_a_permanent_adds_nothing_to_your_cards(capsys):
    tracker = _tracker()
    angel = _card(
        770,
        ANGEL,
        owner=OPP,
        controller=OPP,
        zone=STACK,
        types=["CardType_Creature"],
        power={"value": 4},
        toughness={"value": 4},
    )
    _move(tracker, angel, "CastSpell", OPP_LIBRARY, STACK)
    resolved = dict(angel, zoneId=BATTLEFIELD)
    _move(tracker, resolved, "Resolve", STACK, BATTLEFIELD)

    # You take it for a turn and attack with it; then it goes back.
    stolen = dict(resolved, controllerSeatId=YOU)
    for annotations, card in (
        (
            [
                {
                    "id": 1,
                    "type": ["AnnotationType_ControllerChanged"],
                    "affectorId": 900,
                    "affectedIds": [770],
                }
            ],
            stolen,
        ),
        (
            [
                {
                    "id": 2,
                    "type": ["AnnotationType_DamageDealt"],
                    "affectorId": 770,
                    "affectedIds": [OPP],
                    "details": [
                        {"key": "damage", "valueInt32": [4]},
                        {"key": "type", "valueInt32": [1]},
                    ],
                }
            ],
            dict(stolen, attackState="AttackState_Attacking"),
        ),
        (
            [
                {
                    "id": 3,
                    "type": ["AnnotationType_ControllerChanged"],
                    "affectorId": 900,
                    "affectedIds": [770],
                }
            ],
            resolved,
        ),
    ):
        tracker._handle_event(
            {
                "type": "game_state",
                "data": {
                    "turnInfo": {"turnNumber": 6, "activePlayer": YOU, "phase": "Phase_Combat"},
                    "zones": list(ZONES.values()),
                    "gameObjects": [card],
                    "annotations": annotations,
                },
            }
        )
    capsys.readouterr()

    assert tracker.player_cards == []
    assert _names(tracker.opponent_cards) == ["Serra Angel (Creature 4/4)"]
    assert _borrowed(tracker, YOU) == _borrowed(tracker, OPP) == []
