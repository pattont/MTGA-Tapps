"""Core GRE event-processing orchestration for CardTracker."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Set

from .card_visibility import visible_object
from .replay_capture import ReplayFact
from .annotations import AnnotationDetails
from .tracker_casts import confirmed_annotations
from .tracker_event_abilities import TrackerAbilitiesMixin
from .tracker_event_client_actions import TrackerClientActionsMixin
from .tracker_event_hidden_activations import TrackerHiddenActivationsMixin
from .tracker_event_life import TrackerLifeMixin
from .tracker_event_reveals import TrackerRevealsMixin
from .tracker_event_targets import TrackerTargetsMixin
from .tracker_event_turns import TrackerTurnStateMixin


class TrackerEventsMixin(
    TrackerClientActionsMixin,
    TrackerHiddenActivationsMixin,
    TrackerTurnStateMixin,
    TrackerLifeMixin,
    TrackerTargetsMixin,
    TrackerAbilitiesMixin,
    TrackerRevealsMixin,
):
    """Core event orchestration used by CardTracker."""

    @staticmethod
    def _annotation_category(annotation: Dict[str, Any]) -> Optional[str]:
        """Get zone-transfer category string from one annotation payload."""
        details = annotation.get("details", [])
        if not isinstance(details, list):
            return None
        for detail in details:
            if not isinstance(detail, dict):
                continue
            if detail.get("key") != "category":
                continue
            value = detail.get("valueString", [])
            if isinstance(value, list) and value:
                first = value[0]
                return str(first) if first is not None else None
        return None

    @staticmethod
    def _is_ignored_diagnostic_annotation(ann_type: List[str]) -> bool:
        """Return True for routine annotations that are already represented elsewhere.

        Counters, tokens, attachments, shuffles, reveals, P/T changes, target
        submissions and new-turn markers are captured for replay by
        ``_process_replay_annotation`` and never reach this check; taps come
        from the objects' ``isTapped`` state.
        """
        ignored_types = {
            "AnnotationType_GainDesignation",
            "AnnotationType_LayeredEffectCreated",
            "AnnotationType_LayeredEffectDestroyed",
            "AnnotationType_ManaPaid",
            "AnnotationType_ModifiedLife",
            "AnnotationType_MultistepEffectComplete",
            "AnnotationType_MultistepEffectStarted",
            "AnnotationType_PlayerSelectingTargets",
            "AnnotationType_ShouldntPlay",
            "AnnotationType_SyntheticEvent",
        }
        return any(item in ignored_types for item in ann_type)

    def _annotation_processing_priority(
        self,
        annotation: Dict[str, Any],
        user_action_instance_ids: Optional[Set[int]] = None,
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
    ) -> int:
        """Keep activation lines ahead of cost/result zone transfers emitted in the same payload."""
        ann_types = annotation.get("type", [])
        if not isinstance(ann_types, list):
            ann_types = [ann_types] if ann_types else []
        if "AnnotationType_ObjectIdChanged" in ann_types:
            return 0
        if "AnnotationType_AbilityInstanceCreated" in ann_types:
            # Only an activation goes ahead of the costs it paid. A trigger keeps
            # Arena's order, after the move that caused it: an enters trigger
            # moved ahead printed before its land or creature entered.
            return (
                0
                if self._is_activation_annotation(
                    annotation, user_action_instance_ids, game_objects_by_id
                )
                else 10
            )
        if "AnnotationType_UserActionTaken" in ann_types:
            return 1
        affector_id = annotation.get("affectorId")
        if (
            "AnnotationType_ZoneTransfer" in ann_types
            and self._annotation_category(annotation) in {"Discard", "Sacrifice", "Exile"}
            and affector_id is not None
            and int(affector_id) in (user_action_instance_ids or set())
        ):
            return 2
        return 10

    def _is_activation_annotation(
        self,
        annotation: Dict[str, Any],
        user_action_instance_ids: Optional[Set[int]],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]],
    ) -> bool:
        """True when an AbilityInstanceCreated is an activated ability."""
        affected = annotation.get("affectedIds") or []
        if not affected or affected[0] is None:
            return False
        instance_id = int(affected[0])
        if instance_id in (user_action_instance_ids or set()):
            return True
        ability_obj = (game_objects_by_id or {}).get(instance_id) or {}
        return self._is_activated_ability_grp(ability_obj.get("grpId"))

    def _unprocessed_annotations(self, data: Dict[str, Any]) -> List[Any]:
        """The message's annotations, minus any a full state repeats.

        Annotation ids are unique within a game. A GameStateType_Full message
        can carry annotations an earlier diff already delivered, and handling
        them again prints and stores the event twice (a Mountain and The
        Naked Time each "sacrificed" a second time a few seconds later).
        Diffs are never filtered: only a full state repeats annotations.
        """
        annotations = list(data.get("annotations") or [])
        g = self.game_state
        info = data.get("gameInfo")
        if isinstance(info, dict) and info.get("gameNumber") is not None:
            game_key = (info.get("matchID"), info.get("gameNumber"))
            if game_key != g.processed_annotation_game:
                g.processed_annotation_game = game_key
                g.processed_annotation_ids = set()
        seen = g.processed_annotation_ids
        full_state = data.get("type") == "GameStateType_Full"
        kept = []
        for annotation in annotations:
            annotation_id = annotation.get("id") if isinstance(annotation, dict) else None
            if annotation_id is not None:
                if full_state and annotation_id in seen:
                    continue
                seen.add(annotation_id)
            kept.append(annotation)
        return kept

    def _record_control_change(self, instance_id: int, obj: dict) -> None:
        controller = obj.get("controllerSeatId")
        owner = obj.get("ownerSeatId")
        if (
            controller not in (1, 2)
            or owner not in (1, 2)
            or obj.get("zoneId") != (self.game_state.battlefield_zone_id or 28)
            or obj.get("isFacedown")
            or not obj.get("grpId")
            or obj.get("visibility") in ("Visibility_Private", "Visibility_Hidden")
        ):
            return
        name = self._object_display_name(obj, instance_id)
        self._print_event_fact(
            self._format_actor_event("", controller, f"gained control of [{name}]"),
            "zone",
            ReplayFact(
                "move",
                object_id=self._canonical_instance_id(instance_id),
                arena_id=obj["grpId"],
                seat_id=owner,
                controller_seat=controller,
                zone_from="battlefield",
                zone_to="battlefield",
                payload={"reason": "control", "owner": owner, "name": name},
            ),
        )

    def _process_game_events(self, data: Dict[str, Any]):
        """Process and display important game events."""
        replay_state = self._replay_state()
        replay_state.hand_arrivals = set()
        replay_state.battlefield_arrivals.clear()
        self._capture_arena_game_info(data)
        game_objects = [
            visible_object(obj, self.game_state.player_seat_id)
            for obj in data.get("gameObjects", [])
            if isinstance(obj, dict)
        ]
        game_objects_by_id = {
            obj.get("instanceId"): obj
            for obj in game_objects
            if isinstance(obj, dict) and obj.get("instanceId") is not None
        }
        zones_by_id = self._zone_index(data)
        self._replay_learn_zones(zones_by_id)
        self._replay_check_gap(data, zones_by_id, game_objects_by_id)
        if self.game_state.battlefield_zone_id is None:
            for zone_id, zone in zones_by_id.items():
                if isinstance(zone, dict) and zone.get("type") == "ZoneType_Battlefield":
                    self.game_state.battlefield_zone_id = int(zone_id)
                    break
        raw_players = data.get("players", [])
        self._observe_player_poison(raw_players if isinstance(raw_players, list) else [])
        self._observe_player_mulligans(raw_players if isinstance(raw_players, list) else [])
        self._observe_library_sizes(data)
        from .overlay_zones import observe_zones

        observe_zones(self, zones_by_id.values(), game_objects_by_id)

        # An expiring control effect can return a permanent at untap with
        # no ControllerChanged. Keep explicit changes in annotation order.
        if self.game_state.controller_changes:
            explicit = {
                iid
                for ann in data.get("annotations") or []
                if isinstance(ann, dict)
                and "AnnotationType_ControllerChanged" in (ann.get("type") or [])
                for iid in ann.get("affectedIds") or []
            }
            for iid in self.game_state.controller_changes:
                if iid not in explicit and iid in game_objects_by_id:
                    self._record_control_change(iid, game_objects_by_id[iid])
            self.game_state.controller_changes.clear()

        # Newer MTGA logs often represent attackers via gameObjects.attackState
        # instead of AnnotationType_AttackerDeclared.
        if game_objects:
            self._handle_attack_state_objects(game_objects)
        self._capture_target_specs(data.get("persistentAnnotations"))
        self._observe_trigger_stack(zones_by_id, game_objects_by_id, data.get("annotations") or [])
        self.game_state.instant_abilities = {
            iid
            for a in data.get("annotations") or []
            if isinstance(a, dict)
            and "AnnotationType_AbilityInstanceDeleted" in (a.get("type") or [])
            for iid in a.get("affectedIds") or []
        }

        # Process annotations for high-level events
        if "annotations" in data or self.game_state.provisional_casts:
            annotations = self._unprocessed_annotations(data)
            pending_seat = None
            if self.game_state.pending_player_turn_header:
                pending_seat = self.game_state.player_seat_id
            elif self.game_state.pending_opponent_turn_header:
                pending_seat = self.game_state.opponent_seat_id
            players = data.get("players", [])
            if not isinstance(players, list):
                players = []
            user_action_instance_ids = {
                int(annotation["affectedIds"][0])
                for annotation in annotations
                if isinstance(annotation, dict)
                and "AnnotationType_UserActionTaken" in (annotation.get("type", []) or [])
                and isinstance(annotation.get("affectedIds"), list)
                and annotation.get("affectedIds")
                and annotation.get("affectedIds")[0] is not None
            }
            annotations, originals = confirmed_annotations(
                self, data, annotations, game_objects_by_id, zones_by_id, user_action_instance_ids
            )
            return_cards = self._return_departures(
                annotations, game_objects_by_id, zones_by_id, originals
            )
            target_selecting_instance_ids = {
                int(annotation["affectedIds"][0])
                for annotation in annotations
                if isinstance(annotation, dict)
                and "AnnotationType_PlayerSelectingTargets" in (annotation.get("type", []) or [])
                and isinstance(annotation.get("affectedIds"), list)
                and annotation.get("affectedIds")
                and annotation.get("affectedIds")[0] is not None
            }
            life_total_seats_in_payload = {
                int(player.get("systemSeatNumber"))
                for player in players
                if isinstance(player, dict)
                and player.get("systemSeatNumber") is not None
                and player.get("lifeTotal") is not None
            }
            ordered = sorted(
                annotations,
                key=lambda annotation: (
                    (
                        self._annotation_actor_seat(annotation, game_objects_by_id) == pending_seat
                        if pending_seat
                        in (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
                        else False
                    ),
                    self._annotation_processing_priority(
                        annotation, user_action_instance_ids, game_objects_by_id
                    ),
                ),
            )
            for annotation in ordered:
                self._process_annotation(
                    annotation,
                    game_objects,
                    game_objects_by_id=game_objects_by_id,
                    zones_by_id=zones_by_id,
                    life_total_seats_in_payload=life_total_seats_in_payload,
                    user_action_instance_ids=user_action_instance_ids,
                    deferred_spell_instance_ids=target_selecting_instance_ids,
                    return_cards=return_cards,
                    originals=originals,
                )
            self._count_life_paid(ordered, game_objects_by_id)

        self._observe_library_reveal(game_objects)
        self._flush_deferred_life_updates()
        self._flush_revealed_cards(zones_by_id)
        if self.game_state.pending_triggers:
            for instance in data.get("diffDeletedInstanceIds") or []:
                if instance in self.game_state.pending_triggers:
                    self._handle_ability_instance_deleted([instance])
        self._reconcile_deleted_stack_items(data.get("diffDeletedInstanceIds"))
        self._reconcile_hidden_hand_changes(data, game_objects_by_id, zones_by_id)
        self._replay_flush_object_changes()

    def _process_annotation(
        self,
        annotation: Dict[str, Any],
        game_objects: List[Dict[str, Any]],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
        zones_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
        life_total_seats_in_payload: Optional[Set[int]] = None,
        user_action_instance_ids: Optional[Set[int]] = None,
        deferred_spell_instance_ids: Optional[Set[int]] = None,
        return_cards: Optional[Dict[int, dict]] = None,
        originals: Optional[Dict[int, int]] = None,
    ):
        """Process a single annotation (game event)."""
        ann_type = annotation.get("type", [])
        if not isinstance(ann_type, list):
            ann_type = [ann_type] if ann_type else []
        affected_ids = annotation.get("affectedIds", [])
        details = annotation.get("details", [])
        affector_id = annotation.get("affectorId")

        if game_objects_by_id is None:
            game_objects_by_id = {
                obj.get("instanceId"): obj
                for obj in game_objects
                if isinstance(obj, dict) and obj.get("instanceId") is not None
            }

        if "AnnotationType_AbilityInstanceCreated" in ann_type:
            self._handle_ability_instance_created(
                affected_ids,
                affector_id,
                game_objects_by_id,
                user_action_instance_ids,
                selecting_targets=bool(
                    affected_ids and affected_ids[0] in (deferred_spell_instance_ids or ())
                ),
            )
            return
        if "AnnotationType_PlayerSubmittedTargets" in ann_type:
            for instance in affected_ids or []:
                self._submitted_targets(instance)
            return
        if self.game_state.pending_triggers and (
            "AnnotationType_ResolutionStart" in ann_type
            or "AnnotationType_ResolutionComplete" in ann_type
        ):
            # Arena may skip the intervening stack listing.
            for instance in affected_ids or []:
                self._promote_trigger(instance)

        parsed_details = AnnotationDetails.from_annotation(annotation)
        category = (
            self._movement_category(parsed_details, zones_by_id)
            if "AnnotationType_ZoneTransfer" in ann_type
            else parsed_details.category
        )
        zone_src = parsed_details.zone_src
        zone_dest = parsed_details.zone_dest
        target_id = parsed_details.target_id
        target_ids = parsed_details.target_ids
        source_id = parsed_details.source_id
        orig_instance_id = parsed_details.orig_instance_id
        new_instance_id = parsed_details.new_instance_id

        if "AnnotationType_ObjectIdChanged" in ann_type:
            self._record_object_id_change(orig_instance_id, new_instance_id, game_objects_by_id)
            return

        if "AnnotationType_ControllerChanged" in ann_type:
            for instance_id in affected_ids:
                self._record_control_change(instance_id, game_objects_by_id.get(instance_id) or {})
            return

        if "AnnotationType_ManaPaid" in ann_type:
            self._replay_payment(affector_id, parsed_details.mana_color, game_objects_by_id)
            return
        if "AnnotationType_TokenCreated" in ann_type:
            self._replay_token_created(affected_ids, game_objects_by_id)
            self._count_token_creations(affected_ids, game_objects_by_id)
            return

        if "AnnotationType_RevealedCardCreated" in ann_type:
            self._note_revealed_cards(affected_ids, game_objects_by_id)
            return
        if self._process_replay_annotation(
            ann_type, annotation, affected_ids, affector_id, details, game_objects_by_id
        ):
            return

        if not target_ids:
            lookup_ids = []
            if affected_ids:
                lookup_ids.append(affected_ids[0])
            if affector_id is not None:
                lookup_ids.append(affector_id)
            for lookup_id in lookup_ids:
                target_ids = self._target_ids_for_instance(lookup_id)
                if target_ids:
                    target_id = target_ids[0]
                    break

        if self._process_pre_object_annotation(
            ann_type,
            affected_ids,
            details,
            affector_id,
            annotation,
            game_objects,
            game_objects_by_id,
            life_total_seats_in_payload,
        ):
            return

        # Only process if we have affected cards
        if not affected_ids:
            self._log_unhandled_annotation(
                annotation,
                game_objects_by_id=game_objects_by_id,
                note="no affected ids",
            )
            return

        instance_id = affected_ids[0]

        # Find the card object for this instance
        if category == "Return" and return_cards and instance_id in return_cards:
            card_obj = visible_object(return_cards[instance_id], self.game_state.player_seat_id)
        else:
            card_obj = self._lookup_object(instance_id, game_objects_by_id)
        if category == "Sacrifice" and originals and instance_id in originals:
            # The graveyard object may already be back under its owner's control.
            # Read the exact departure, never a prior incarnation at the root ID.
            old_id = originals[instance_id]
            departing = game_objects_by_id.get(old_id)
            if not departing:
                previous = self.game_state.deleted_objects.get(old_id) or (
                    self.game_state.object_snapshots.get(old_id)
                )
                if previous and zone_src is not None and previous.get("zoneId") == zone_src:
                    departing = previous
            if (
                departing
                and self._is_tracked_seat(departing.get("controllerSeatId"))
                and departing.get("ownerSeatId") == card_obj.get("ownerSeatId")
            ):
                card_obj = dict(card_obj, controllerSeatId=departing["controllerSeatId"])
        if category in ("CastSpell", "PlaySpell") and not target_ids:
            target_ids = self._target_ids_for_instance(instance_id)
            target_id = target_ids[0] if target_ids else target_id
        target_obj = self._lookup_object(target_id, game_objects_by_id) if target_id else None
        target_objs = (
            self._target_objects_for_annotation(target_ids, game_objects_by_id)
            if target_ids
            else []
        )

        # Handle different annotation types
        if "AnnotationType_ZoneTransfer" in ann_type:
            if self._process_zone_transfer_annotation(
                category=category,
                instance_id=int(instance_id),
                card_obj=card_obj,
                annotation=annotation,
                game_objects_by_id=game_objects_by_id,
                zones_by_id=zones_by_id,
                zone_src=zone_src,
                zone_dest=zone_dest,
                source_id=source_id,
                affector_id=affector_id,
                target_id=target_id,
                target_obj=target_obj,
                target_objs=target_objs,
                deferred_spell_instance_ids=deferred_spell_instance_ids,
            ):
                return

        # Handle resolution annotations
        elif "AnnotationType_ResolutionStart" in ann_type:
            self._handle_resolution_start(affected_ids, details, game_objects_by_id)
            return

        elif "AnnotationType_Scry" in ann_type:
            self._handle_scry_annotation(annotation, game_objects_by_id)
            return

        if "AnnotationType_ZoneTransfer" in ann_type and self._known_zone_transfer_category(
            category
        ):
            return

        self._log_unhandled_annotation(annotation, game_objects_by_id=game_objects_by_id)

    def _known_hand_delta_by_seat(
        self,
        data: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Dict[int, Dict[str, Any]],
    ) -> Dict[int, int]:
        """Return hand-size delta already explained by explicit annotations in this packet."""
        deltas: Dict[int, int] = {}
        counted_departures: Set[int] = set()
        annotations = data.get("annotations", [])
        if not isinstance(annotations, list):
            return deltas

        for annotation in annotations:
            if not isinstance(annotation, dict):
                continue
            ann_type = annotation.get("type", [])
            if not isinstance(ann_type, list):
                ann_type = [ann_type] if ann_type else []
            if "AnnotationType_ZoneTransfer" not in ann_type:
                continue

            details = annotation.get("details", [])
            if not isinstance(details, list):
                continue

            category = self._annotation_category(annotation)
            zone_src = None
            zone_dest = None
            for detail in details:
                if not isinstance(detail, dict):
                    continue
                key = detail.get("key", "")
                if key == "zone_src":
                    zone_src = detail.get("valueInt32", [None])[0]
                elif key == "zone_dest":
                    zone_dest = detail.get("valueInt32", [None])[0]

            affected_ids = annotation.get("affectedIds", [])
            instance_id = (
                affected_ids[0] if isinstance(affected_ids, list) and affected_ids else None
            )
            canonical_id = (
                self._canonical_instance_id(instance_id) if instance_id is not None else None
            )
            card_obj = (
                self._lookup_object(instance_id, game_objects_by_id)
                if instance_id is not None
                else {}
            )
            seat_id = self._resolve_zone_transfer_seat(
                card_obj=card_obj,
                annotation=annotation,
                game_objects_by_id=game_objects_by_id,
                zone_src=zone_src,
                zone_dest=zone_dest,
                zones_by_id=zones_by_id,
                prefer_controller=category in ("PlayLand", "CastSpell", "PlaySpell", "Resolve"),
            )
            if not self._is_tracked_seat(seat_id):
                continue

            if category in ("Draw", "Return"):
                deltas[int(seat_id)] = deltas.get(int(seat_id), 0) + 1
                continue
            if category == "Discard":
                deltas[int(seat_id)] = deltas.get(int(seat_id), 0) - 1
                continue

            if category == "PlayLand":
                if canonical_id is None and instance_id is None:
                    continue
                key = int(canonical_id if canonical_id is not None else instance_id)
                if key not in counted_departures:
                    counted_departures.add(key)
                    deltas[int(seat_id)] = deltas.get(int(seat_id), 0) - 1
                continue

            if category in ("CastSpell", "PlaySpell", "Resolve"):
                src_zone = (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
                src_type = src_zone.get("type") if isinstance(src_zone, dict) else None
                if src_type not in (None, "ZoneType_Hand"):
                    continue
                if canonical_id is None and instance_id is None:
                    continue
                key = int(canonical_id if canonical_id is not None else instance_id)
                if key not in counted_departures:
                    counted_departures.add(key)
                    deltas[int(seat_id)] = deltas.get(int(seat_id), 0) - 1
                continue

            if category == "Exile":
                src_zone = (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
                if isinstance(src_zone, dict) and src_zone.get("type") == "ZoneType_Hand":
                    deltas[int(seat_id)] = deltas.get(int(seat_id), 0) - 1

        return deltas

    def _reconcile_hidden_hand_changes(
        self,
        data: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Dict[int, Dict[str, Any]],
    ) -> None:
        """Infer hidden hand draws from zone-count deltas when MTGA omits draw annotations."""
        replay_state = self._replay_state()
        previous_hand_ids = dict(replay_state.hand_ids)
        current_hand_sizes = self._extract_hand_sizes(data)
        if not current_hand_sizes:
            return

        previous_hand_sizes = dict(self.game_state.last_hand_size_by_seat)
        self.game_state.last_hand_size_by_seat = current_hand_sizes

        if not previous_hand_sizes:
            return
        if not self.game_state.opening_hand_capture_closed and self.game_state.turn_number <= 1:
            return

        known_delta = self._known_hand_delta_by_seat(data, game_objects_by_id, zones_by_id)
        for seat_id, current_size in current_hand_sizes.items():
            previous_size = previous_hand_sizes.get(int(seat_id))
            if previous_size is None:
                continue
            residual = (
                int(current_size) - int(previous_size) - int(known_delta.get(int(seat_id), 0))
            )
            if residual <= 0:
                continue
            self._replay_hidden_hand_draws(
                int(seat_id), residual, previous_hand_ids.get(int(seat_id))
            )
            stats = self._seat_stats(seat_id)
            if stats is not None:
                stats["cards_drawn"] += residual
