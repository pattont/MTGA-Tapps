"""Distinguish a proposed cast, a committed cast and a new use of the same card."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from .annotations import AnnotationDetails
from .replay_capture import ReplayFact, replay_safe


@dataclass
class ProposedCast:
    source_zone: int
    origin: int
    annotation: dict
    card: dict
    zones: dict
    turn: int
    state_id: int
    modes: List[Tuple[Optional[int], str, List[int]]] = field(default_factory=list)


@replay_safe()
def _record_proposal(tracker, proposal, iid):
    seat = proposal.card.get("controllerSeatId")
    zone = proposal.zones.get(proposal.card.get("zoneId"), {})
    if (
        proposal.card.get("visibility") != "Visibility_Public"
        or seat not in (1, 2)
        or zone.get("type") != "ZoneType_Stack"
        or iid not in (zone.get("objectInstanceIds") or [])
    ):
        return
    root = tracker._canonical_instance_id(proposal.origin)
    payload = {
        "stack_kind": "spell",
        "proposed": True,
        "stack_id": tracker._replay_state().allocate_stack_id(root),
    }
    grp = tracker._replay_card_payload(proposal.card, payload)
    tracker._record_silent_event(
        ReplayFact(
            "stack_push",
            object_id=root,
            arena_id=grp,
            seat_id=seat,
            controller_seat=seat,
            zone_from=tracker._replay_zone_name(proposal.source_zone, proposal.zones),
            zone_to="stack",
            payload=payload,
        )
    )


def _begin_cast(tracker, origin: int, stack_id: int) -> None:
    """A new hand/exile object gets a new play, while the replay keeps its root."""
    game = tracker.game_state
    root = tracker._canonical_instance_id(origin)
    previous = game.cast_sources.get(root)
    if previous is not None and previous != origin:
        game.seen_instance_ids.discard(root)
        game.seen_instance_ids.discard(stack_id)
        game.stack_items.pop(root, None)
        game.pending_spell_roots.pop(root, None)
        # A different spell can target different objects on the second cast.
        game.instance_target_ids.pop(root, None)
    game.cast_sources[root] = origin


def _discard(tracker, stack_id: int, proposal: ProposedCast) -> None:
    game = tracker.game_state
    game.provisional_casts.pop(stack_id)
    root = tracker._canonical_instance_id(proposal.origin)
    if game.instance_roots.get(stack_id) == root:
        game.instance_roots.pop(stack_id, None)
        game.object_snapshots.pop(stack_id, None)
        game.instance_target_ids.pop(stack_id, None)
        game.instance_target_ids.pop(root, None)


def confirmed_annotations(
    tracker,
    data: Dict[str, Any],
    annotations: List[dict],
    objects: Dict[int, dict],
    zones: Dict[int, dict],
    actions: Set[int],
) -> Tuple[List[dict], Dict[int, int]]:
    """Hold only the cast transfer while Arena is asking for targets or payment.

    Return the batch's new-to-old IDs too, so other moves can identify the
    departing permanent even after earlier renames have been collapsed.
    The ordinary handler must own every side effect, including the replay move.
    The later UserActionTaken may come after several diffs. A full state that
    puts the original card back cancels the proposal without a compensating row.
    """
    game = tracker.game_state
    pending = game.provisional_casts
    transfers = []
    originals = {}
    confirmed = set(actions)
    for index, ann in enumerate(annotations):
        if not isinstance(ann, dict):
            continue
        types = ann.get("type") or []
        ids = ann.get("affectedIds") or []
        if "AnnotationType_ObjectIdChanged" in types:
            details = AnnotationDetails.from_annotation(ann)
            if details.new_instance_id is not None and details.orig_instance_id is not None:
                originals[details.new_instance_id] = details.orig_instance_id
        elif "AnnotationType_ZoneTransfer" in types and ids:
            if tracker._annotation_category(ann) in ("CastSpell", "PlaySpell"):
                transfers.append((ids[0], index, ann))
            elif (
                tracker._replay_zone_name(AnnotationDetails.from_annotation(ann).zone_src, zones)
                == "stack"
            ):
                confirmed.update(ids)
        elif (
            "AnnotationType_ResolutionStart" in types
            or "AnnotationType_ResolutionComplete" in types
        ):
            confirmed.update(ids)

    if not pending and not transfers:
        return annotations, originals
    # A stack departure can have its own fresh ID. Resolve it to the spell.
    confirmed.update(old for new, old in originals.items() if new in confirmed)
    for stack_id, proposal in list(pending.items()):
        restored = data.get("type") == "GameStateType_Full" and proposal.origin in (
            zones.get(proposal.source_zone, {}).get("objectInstanceIds") or []
        )
        # A rollback can be summarized. Arena may already be assigning this
        # number to a different card, whose move cannot confirm our spell.
        reassigned = stack_id in originals and originals[stack_id] != proposal.origin
        if restored or reassigned:
            _discard(tracker, stack_id, proposal)
        elif stack_id in confirmed:
            pending.pop(stack_id)
            _begin_cast(tracker, proposal.origin, stack_id)
            # Use the public cast snapshot, even if the confirming message
            # simultaneously moves the card off the stack.
            tracker._process_annotation(
                proposal.annotation,
                [],
                game_objects_by_id={**objects, stack_id: proposal.card},
                zones_by_id=proposal.zones,
            )
            for seat, text, modes in proposal.modes:
                tracker._print_modal_choice(seat, text, modes)
        elif proposal.turn != game.turn_number or any(
            originals.get(new) == proposal.origin and new != stack_id for new, _, _ in transfers
        ):
            _discard(tracker, stack_id, proposal)

    held = set()
    for stack_id, index, ann in transfers:
        origin = originals.get(stack_id)
        if origin is None:
            continue
        details = AnnotationDetails.from_annotation(ann)
        if (
            isinstance(data.get("prevGameStateId"), int)
            and isinstance(data.get("gameStateId"), int)
            and details.zone_src is not None
            and stack_id not in confirmed
            and stack_id in objects
            and data.get("type") != "GameStateType_Full"
        ):
            pending[stack_id] = ProposedCast(
                details.zone_src,
                origin,
                ann,
                objects[stack_id],
                {key: zones[key] for key in (details.zone_src, details.zone_dest) if key in zones},
                game.turn_number,
                data["gameStateId"],
            )
            held.add(index)
        else:
            _begin_cast(tracker, origin, stack_id)
    if (data.get("gameInfo") or {}).get("stage") == "GameStage_GameOver":
        for iid, proposal in pending.items():
            _record_proposal(tracker, proposal, iid)
        pending.clear()
    if held:
        annotations = [ann for index, ann in enumerate(annotations) if index not in held]
    return annotations, originals
