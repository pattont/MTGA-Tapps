"""Ability event helpers for CardTracker."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Set

from .annotations import AnnotationDetails
from .replay_capture import ReplayFact, replay_safe
from .revealed_cards import is_known_card_name


class TrackerAbilitiesMixin:
    """Focused event helpers used by TrackerEventsMixin."""

    def _handle_ability_instance_created(
        self,
        affected_ids: List[int],
        affector_id: Optional[int],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        user_action_instance_ids: Optional[Set[int]],
        *,
        selecting_targets: bool = False,
    ) -> None:
        """Track ability instance source and emit non-user-action ability text when useful."""
        if not affected_ids or affector_id is None:
            return
        ability_instance_id = int(affected_ids[0])
        game = self.game_state
        iid = ability_instance_id
        game.pending_triggers.pop(iid, None)
        game.ability_instance_sources[iid] = int(affector_id)
        if iid in (user_action_instance_ids or ()):
            return
        ability = self._lookup_object(iid, game_objects_by_id)
        source = self._lookup_object(int(affector_id), game_objects_by_id)
        grp = ability.get("grpId")
        if self._is_activated_ability_grp(grp):
            # A deferred activation is confirmed by UserActionTaken.
            return
        seat = (
            ability.get("controllerSeatId")
            or source.get("controllerSeatId")
            or ability.get("ownerSeatId")
            or source.get("ownerSeatId")
        )
        if not self._is_tracked_seat(seat):
            return
        stacked = self._on_public_stack(iid, ability)
        if not stacked:
            # Bare creations include mana production and cancelled triggers.
            # A pending object may be promoted by a later listing or resolution.
            if ability.get("zoneId") is not None or selecting_targets:
                game.pending_triggers[iid] = (seat, grp)
            elif grp:
                self._describe_unstacked(seat, source, grp)
            return
        self._emit_stack_ability(iid, seat, grp, source, selecting=selecting_targets)

    def _on_public_stack(self, iid, ability):
        return (
            self._replay_zone_name(ability.get("zoneId")) == "stack"
            or iid in self.game_state.listed_stack
        )

    def _describe_unstacked(self, seat, source, grp, targets=None):
        # Older sparse messages can supply a useful label, but no stack evidence.
        text = self._ability_text_for(source.get("grpId"), grp)
        if self._should_log_ability_text(source, text):
            name = self.card_db.get_card_name(source["grpId"])
            self._emit_ability_event(
                "",
                seat,
                name,
                text,
                target_text=self._ability_target_suffix(targets, {}),
                turn_override=self._flush_pending_active_turn_header()
                or self._ability_turn_override(seat),
            )

    def _emit_stack_ability(self, iid, seat, grp, source, *, activated=False, selecting=False):
        game = self.game_state
        key = self._stack_key(iid)
        if game.stack_items.get(key, {}).get("status") == "pending":
            return
        source_grp = source.get("grpId")
        text = self._ability_text_for(source_grp, grp)
        description = self._normalize_ability_text(text) or (
            "Activated ability" if activated else "Triggered ability"
        )
        name = self.card_db.get_card_name(source_grp) if source_grp else None
        label = f"[{name}] - {description}" if is_known_card_name(name) else description
        targets = [] if selecting else self._target_ids_for_instance(iid)
        label += self._ability_target_suffix(targets, {})
        active = self._flush_pending_active_turn_header()
        turn = active or self._ability_turn_override(seat)
        if active is None:
            self._flush_pending_turn_header_for_seat(seat)
        self._register_stack_item(
            iid, seat_id=seat, label=label, kind="ability", turn_override=turn
        )
        item = game.stack_items[key]
        item["activated"] = activated
        item["targets"] = targets
        fact = self._replay_stack_push(
            iid, key, seat_id=seat, kind="ability", ability=(grp, description, activated, targets)
        )
        self._print_event_fact(
            self._format_actor_event("", seat, label, turn_override=turn), "ability", fact
        )

    def _promote_trigger(self, instance_id: int) -> None:
        game = self.game_state
        trigger = game.pending_triggers.pop(instance_id, None)
        if trigger:
            seat, grp = trigger
            source = self._lookup_object(game.ability_instance_sources.get(instance_id))
            self._emit_stack_ability(instance_id, seat, grp, source)

    @replay_safe()
    def _submitted_targets(self, iid):
        key = self._stack_key(iid)
        item = self.game_state.stack_items.get(key)
        targets = self._target_ids_for_instance(iid)
        if not item or item["status"] != "pending" or not targets or item.get("targets") == targets:
            return
        item["targets"] = targets
        stack_id = self._replay_state().stack_ids.get(key)
        if not stack_id:
            return
        payload = {"stack_id": stack_id}
        self._replay_targets(payload, targets)
        # Name only targets visible now. Keep the original action intact.
        seat = item["seat"]
        label = "selected targets" + self._ability_target_suffix(targets, {})
        self._print_event_fact(
            self._format_actor_event("", seat, label),
            "ability",
            ReplayFact("stack_targets", seat_id=seat, controller_seat=seat, payload=payload),
        )

    def _observe_trigger_stack(self, zones: dict, objects: dict, annotations: list) -> None:
        game = self.game_state
        game.listed_stack = [
            iid
            for z in zones.values()
            if z.get("type") == "ZoneType_Stack"
            for iid in reversed(z.get("objectInstanceIds") or [])
        ]
        if not game.pending_triggers:
            return
        for ann in annotations:
            if isinstance(ann, dict) and any(
                tag in (ann.get("type") or [])
                for tag in (
                    "AnnotationType_UserActionTaken",
                    "AnnotationType_AbilityInstanceCreated",
                )
            ):
                for iid in ann.get("affectedIds") or []:
                    game.pending_triggers.pop(iid, None)
        for iid in game.listed_stack:
            self._promote_trigger(iid)
        for iid in list(game.pending_triggers):
            if self._on_public_stack(iid, objects.get(iid) or {}):
                self._promote_trigger(iid)

    def _ability_text_for(self, source_grp_id: Any, ability_grp_id: Any) -> Optional[str]:
        """Return an ability's text, looked up on its source card first.

        Some abilities are not in their source's own ability list: a
        planeswalker token's loyalty abilities, or the delayed trigger one
        creates. Arena's ability table still has their text, so fall back to
        it, but only for a source with a real name (never a "Card #N" holder).
        """
        if source_grp_id is None or ability_grp_id is None:
            return None
        try:
            return self._ability_label(int(source_grp_id), int(ability_grp_id))
        except (LookupError, TypeError, ValueError, OSError):
            return None

    def _ability_label(self, source_grp_id, ability_grp_id):
        text = self.card_db.get_card_ability_text(source_grp_id, ability_grp_id)
        if text:
            return text
        get_text = getattr(self.card_db, "get_ability_text", None)
        text = get_text(int(ability_grp_id)) if callable(get_text) else None
        if not isinstance(text, str) or not text.strip():
            return None
        card_name = self.card_db.get_card_name(int(source_grp_id))
        if not is_known_card_name(card_name):
            return None
        return text.strip().replace("CARDNAME", card_name)

    def _is_activated_ability_grp(self, ability_grp_id: Any) -> bool:
        """True when Arena's card DB marks this abilityGrpId as an activated ability."""
        lookup = getattr(self.card_db, "is_activated_ability", None)
        if ability_grp_id is None or not callable(lookup):
            return False
        try:
            return bool(lookup(int(ability_grp_id)))
        except (TypeError, ValueError):
            return False

    def _handle_ability_instance_deleted(self, affected_ids: List[int]) -> None:
        """Clear ability instance metadata once Arena deletes the instance."""
        if not affected_ids:
            return
        ability_instance_id = int(affected_ids[0])
        self.game_state.pending_triggers.pop(ability_instance_id, None)
        source = self.game_state.ability_instance_sources.pop(ability_instance_id, None)
        if source is not None:
            self.game_state.deleted_ability_sources[ability_instance_id] = source
        self.game_state.instance_target_ids.pop(ability_instance_id, None)

    def _ability_target_suffix(self, target_ids: List[int], game_objects_by_id: dict) -> str:
        target_str = ""
        if target_ids:
            target_names = []
            for t_id in target_ids:
                if t_id == self.game_state.player_seat_id:
                    target_names.append("[you]")
                elif t_id == self.game_state.opponent_seat_id:
                    target_names.append("[opponent]")
                else:
                    t_obj = self._lookup_object(t_id, game_objects_by_id)
                    if t_obj:
                        target_names.append(f"[{self._object_display_label(t_obj, t_id)}]")
                    else:
                        target_names.append(f"[ID {t_id}]")
            if target_names:
                target_str = f" -> {', '.join(target_names)}"
        return target_str

    def _handle_user_action_taken(
        self,
        affected_ids: List[int],
        details: List[Dict[str, Any]],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        actor=None,
    ) -> None:
        """Handle explicit user action annotations for activated abilities."""
        if not affected_ids:
            return
        ability_grp_id = None
        target_ids = []
        for detail in details:
            key = detail.get("key", "")
            if key == "abilityGrpId":
                ability_grp_id = detail.get("valueInt32", [None])[0]
            elif key in ("target", "target_id"):
                target_id = detail.get("valueInt32", [None])[0]
                if target_id is not None:
                    target_ids.append(target_id)
            elif key == "targets":
                target_list = detail.get("valueInt32", [])
                if isinstance(target_list, list):
                    target_ids.extend([tid for tid in target_list if tid is not None])

        ability_instance_id = int(affected_ids[0])
        self.game_state.pending_triggers.pop(ability_instance_id, None)
        if not target_ids:
            target_ids = self._target_ids_for_instance(ability_instance_id)
        if self._flush_pending_spell_cast(ability_instance_id, game_objects_by_id):
            return
        source_instance_id = self.game_state.ability_instance_sources.get(ability_instance_id)
        source_obj = (
            self._lookup_object(source_instance_id, game_objects_by_id)
            if source_instance_id is not None
            else {}
        )
        if source_instance_id is None:
            return
        ability = self._lookup_object(ability_instance_id, game_objects_by_id)
        seat = (
            actor
            if self._is_tracked_seat(actor)
            else (
                ability.get("controllerSeatId")
                or source_obj.get("controllerSeatId")
                or ability.get("ownerSeatId")
                or source_obj.get("ownerSeatId")
            )
        )
        if not self._is_tracked_seat(seat):
            return
        grp = ability_grp_id or ability.get("grpId")
        if not self._on_public_stack(ability_instance_id, ability):
            if grp and ability_instance_id not in self.game_state.instant_abilities:
                self._describe_unstacked(seat, source_obj, grp, target_ids)
            return
        if target_ids:
            self.game_state.instance_target_ids[ability_instance_id] = target_ids
        self._emit_stack_ability(ability_instance_id, seat, grp, source_obj, activated=True)

    def _handle_resolution_start(
        self,
        affected_ids: List[int],
        details: List[Dict[str, Any]],
        game_objects_by_id: Dict[int, Dict[str, Any]],
    ) -> None:
        """Starting resolution can open a choice, even just before concession."""
        for instance in affected_ids or ():
            key = self._stack_key(instance)
            item = self.game_state.stack_items.get(key)
            if not item:
                source = self._lookup_object(
                    self.game_state.ability_instance_sources.get(instance), game_objects_by_id
                )
                grp = next(
                    (
                        d["valueInt32"][0]
                        for d in details
                        if d.get("key") == "grpid" and d.get("valueInt32")
                    ),
                    None,
                )
                seat = source.get("controllerSeatId") or source.get("ownerSeatId")
                if self._is_tracked_seat(seat) and grp:
                    # Instance-wide targets cannot identify which mode used them.
                    self._describe_unstacked(seat, source, grp)
            if item and item["status"] == "pending" and not item.get("started"):
                item["started"] = True
                self._record_replay_stack_status(key, "started")

    def _handle_scry_annotation(
        self,
        annotation: Dict[str, Any],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
    ) -> None:
        """Count a scry and say where the cards went.

        Arena reports a scry once the player has ordered the cards:
        ``affectedIds`` are the card instance ids looked at, ``topIds`` /
        ``bottomIds`` split them by destination, and ``affectorId`` is the
        scry ability instance (whose controller is the seat that scried and
        whose ``objectSourceGrpId`` is the card that granted the scry). The
        player's own cards were shown to them, so their objects carry a
        grpId and can be named; the opponent's stay hidden — counts only.
        """
        affected_ids = [
            int(value) for value in (annotation.get("affectedIds") or []) if isinstance(value, int)
        ]
        details = AnnotationDetails.from_annotation(annotation)
        top_ids = list(details.top_ids)
        bottom_ids = list(details.bottom_ids)
        looked = len(set(affected_ids + top_ids + bottom_ids))
        if not looked:
            return
        complete = looked == len(top_ids) + len(bottom_ids)

        affector_id = annotation.get("affectorId")
        ability_obj = (
            self._lookup_object(int(affector_id), game_objects_by_id)
            if isinstance(affector_id, int)
            else {}
        )
        if isinstance(affector_id, int) and not ability_obj.get("controllerSeatId"):
            ability_obj = self.game_state.deleted_objects.get(affector_id) or ability_obj
        seat = ability_obj.get("controllerSeatId") or ability_obj.get("ownerSeatId")
        if seat is None:
            for instance_id in affected_ids + top_ids + bottom_ids:
                card = self._lookup_object(instance_id, game_objects_by_id)
                seat = card.get("ownerSeatId") or card.get("controllerSeatId")
                if seat is not None:
                    break
        if seat not in (1, 2) or seat not in (
            self.game_state.player_seat_id,
            self.game_state.opponent_seat_id,
        ):
            return
        seat = int(seat)

        stats = self._seat_stats(seat)
        if stats is not None:
            stats["scries"] = int(stats.get("scries", 0)) + 1
            if not complete:
                stats["scry_split_unknown"] = True
            stats["scry_cards"] = int(stats.get("scry_cards", 0)) + looked
            stats["scry_top"] = int(stats.get("scry_top", 0)) + len(top_ids)
            stats["scry_bottom"] = int(stats.get("scry_bottom", 0)) + len(bottom_ids)

        source_card: Optional[str] = None
        source_grp_id = ability_obj.get("objectSourceGrpId")
        if isinstance(source_grp_id, int) and source_grp_id > 0:
            source_card = self.card_db.get_card_name(int(source_grp_id))

        is_player = seat == self.game_state.player_seat_id
        top_names = self._scried_card_names(top_ids, game_objects_by_id) if is_player else []
        bottom_names = self._scried_card_names(bottom_ids, game_objects_by_id) if is_player else []

        self._flush_pending_turn_header_for_seat(seat)
        self._print_event_fact(
            self._format_actor_event(
                "🔮",
                seat,
                (
                    self._scry_line_text(len(top_ids), len(bottom_ids), top_names, bottom_names)
                    if complete
                    else f"scried {looked} (order unknown)"
                ),
                turn_override=self._ability_turn_override(seat),
            ),
            "scry",
            ReplayFact(
                "scry",
                seat_id=seat,
                amount=looked,
                payload={
                    "top": [self._replay_root(i) for i in top_ids] if is_player else [],
                    "bottom": [self._replay_root(i) for i in bottom_ids] if is_player else [],
                    "top_names": top_names,
                    "bottom_names": bottom_names,
                },
            ),
        )
        self._record_library_event(
            seat,
            kind="scry",
            looked=looked,
            kept_top=len(top_ids),
            bottomed=len(bottom_ids),
            to_graveyard=0,
            source_card=source_card,
            top_names=top_names if is_player else None,
            bottom_names=bottom_names if is_player else None,
        )

    def _scried_card_names(
        self,
        instance_ids: List[int],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]],
    ) -> List[str]:
        """Names of the player's scried cards, in Arena's order. Ids whose
        object is not a real card (or is still hidden) are left out rather
        than placeholdered — same rule as the draw path."""
        names: List[str] = []
        for instance_id in instance_ids:
            obj = self._lookup_object(instance_id, game_objects_by_id)
            grp_id = obj.get("grpId")
            if not isinstance(grp_id, int) or grp_id <= 0:
                continue
            obj_type = obj.get("type")
            if obj_type is not None and obj_type != "GameObjectType_Card":
                continue
            names.append(self.card_db.get_card_name(int(grp_id)))
        return names

    @staticmethod
    def _scry_line_text(
        kept_top: int,
        bottomed: int,
        top_names: List[str],
        bottom_names: List[str],
    ) -> str:
        """``scried 2 — kept [Opt] on top, bottomed [Plains]`` and its
        variants; the opponent's version carries counts only."""
        looked = kept_top + bottomed
        parts: List[str] = []
        if kept_top:
            if top_names and len(top_names) == kept_top:
                listed = ", ".join(f"[{name}]" for name in top_names)
                parts.append(f"kept {listed} on top")
            elif looked == kept_top:
                parts.append("kept all on top" if kept_top > 1 else "kept it on top")
            else:
                parts.append(f"{kept_top} top")
        if bottomed:
            if bottom_names and len(bottom_names) == bottomed:
                listed = ", ".join(f"[{name}]" for name in bottom_names)
                parts.append(f"bottomed {listed}")
            elif looked == bottomed:
                parts.append(
                    "bottomed both"
                    if bottomed == 2
                    else ("bottomed all" if bottomed > 2 else "bottomed it")
                )
            else:
                parts.append(f"{bottomed} bottom")
        summary = ", ".join(parts)
        return f"scried {looked} — {summary}" if summary else f"scried {looked}"

    def _handle_tapped_untapped_permanent(
        self,
        affected_ids: List[int],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
    ) -> None:
        """Log meaningful tap/untap results from non-mana abilities."""
        if not affected_ids:
            return
        tapped = None
        for detail in annotation.get("details") or []:
            if not isinstance(detail, dict) or detail.get("key") != "tapped":
                continue
            values = detail.get("valueInt32", [])
            if isinstance(values, list) and values:
                tapped = values[0]
            elif isinstance(values, int):
                tapped = values
            break
        if tapped not in (0, 1):
            return

        affector_id = annotation.get("affectorId")
        if affector_id is None:
            return
        ability_instance_id = int(affector_id)
        source_instance_id = self.game_state.ability_instance_sources.get(ability_instance_id)
        if source_instance_id is None:
            return
        ability_obj = self._lookup_object(ability_instance_id, game_objects_by_id)
        source_obj = self._lookup_object(source_instance_id, game_objects_by_id)
        target_id = int(affected_ids[0])
        if int(tapped) == 1 and self._canonical_instance_id(
            target_id
        ) == self._canonical_instance_id(source_instance_id):
            # The source tapping itself is its own {T} cost, already in the
            # ability's text ("tap, Sacrifice this artifact: ...").
            return
        target_obj = self._lookup_object(target_id, game_objects_by_id)
        if not source_obj or not target_obj:
            return

        source_grp_id = source_obj.get("grpId") or ability_obj.get("objectSourceGrpId")
        ability_grp_id = ability_obj.get("grpId")
        ability_text = self._ability_text_for(source_grp_id, ability_grp_id)
        if not self._should_log_ability_text(source_obj, ability_text):
            return

        source_seat = source_obj.get("controllerSeatId")
        if source_seat is None:
            source_seat = source_obj.get("ownerSeatId")
        if source_seat not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
            return

        action = "tapped" if int(tapped) == 1 else "untapped"
        dedupe_key = (ability_instance_id, target_id, action)
        if dedupe_key in self.game_state.logged_tap_untap_events:
            return
        self.game_state.logged_tap_untap_events.add(dedupe_key)

        source_name = self._object_display_name(source_obj, source_instance_id)
        target_label = self._object_display_label(target_obj, target_id)
        self._flush_pending_turn_header_for_seat(source_seat)
        self._print_event(
            self._format_actor_event(
                "",
                source_seat,
                f"[{source_name}] {action} [{target_label}]",
                turn_override=self._ability_turn_override(source_seat),
            ),
            "ability",
        )

    def _handle_ability_activated(
        self,
        affected_ids: List[int],
        annotation: Dict[str, Any],
        game_objects: List[Dict[str, Any]],
    ):
        """Handle activated ability events."""
        if not affected_ids:
            return

        details = annotation.get("details", [])
        ability_source_id = affected_ids[0] if affected_ids else None
        target_ids = []
        ability_grp_id = None

        # Extract ability details
        for detail in details:
            key = detail.get("key", "")
            if key == "target" or key == "target_id":
                target_id = detail.get("valueInt32", [None])[0]
                if target_id:
                    target_ids.append(target_id)
            elif key == "targets":
                target_list = detail.get("valueInt32", [])
                if target_list:
                    target_ids.extend(target_list)
            elif key == "abilityGrpId":
                ability_grp_id = detail.get("valueInt32", [None])[0]

        # Find the source card
        source_obj = None
        for obj in game_objects:
            if obj.get("instanceId") == ability_source_id:
                source_obj = obj
                break

        if source_obj:
            grp_id = source_obj.get("grpId")
            owner_seat = source_obj.get("ownerSeatId")
            active_turn_override = self._flush_pending_active_turn_header()
            if active_turn_override is None:
                self._flush_pending_turn_header_for_seat(owner_seat)
            card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
            ability_text = (
                self.card_db.get_card_ability_text(int(grp_id), int(ability_grp_id))
                if grp_id is not None and ability_grp_id is not None
                else None
            )

            # Find targets
            target_str = ""
            if target_ids:
                target_names = []
                for t_id in target_ids:
                    # Check if it's a player seat
                    if t_id == self.game_state.player_seat_id:
                        target_names.append("you")
                    elif t_id == self.game_state.opponent_seat_id:
                        target_names.append("opponent")
                    else:
                        # Find target object
                        for obj in game_objects:
                            if obj.get("instanceId") == t_id:
                                t_grp_id = obj.get("grpId")
                                t_name = (
                                    self.card_db.get_card_name(t_grp_id)
                                    if t_grp_id
                                    else f"[ID: {t_id}]"
                                )
                                t_owner_seat = obj.get("ownerSeatId")
                                t_owner = (
                                    "your"
                                    if t_owner_seat == self.game_state.player_seat_id
                                    else "opponent's"
                                )
                                target_names.append(f"{t_name} ({t_owner})")
                                break
                        else:
                            target_names.append(f"[ID: {t_id}]")

                if target_names:
                    target_str = f" targeting {', '.join(target_names)}"

            if ability_text and self._should_log_ability_text(source_obj, ability_text):
                self._emit_ability_event(
                    "🔮",
                    owner_seat,
                    card_name,
                    ability_text,
                    target_text=target_str,
                    turn_override=active_turn_override or self._ability_turn_override(owner_seat),
                )
            elif ability_text:
                return
            else:
                self._print_event(
                    self._format_actor_event(
                        "🔮",
                        owner_seat,
                        f"activated ability: [{card_name}]{target_str}",
                        turn_override=active_turn_override
                        or self._ability_turn_override(owner_seat),
                    ),
                    "ability",
                )

    def _handle_triggered_ability(
        self,
        affected_ids: List[int],
        annotation: Dict[str, Any],
        game_objects: List[Dict[str, Any]],
    ):
        """Handle triggered ability events."""
        if not affected_ids:
            return

        details = annotation.get("details", [])
        trigger_source_id = affected_ids[0] if affected_ids else None

        # Extract trigger details
        trigger_type = None
        for detail in details:
            key = detail.get("key", "")
            if key == "trigger_type" or key == "trigger":
                trigger_type = detail.get("valueString", [None])[0]
                break

        # Find the source card
        source_obj = None
        for obj in game_objects:
            if obj.get("instanceId") == trigger_source_id:
                source_obj = obj
                break

        if source_obj:
            grp_id = source_obj.get("grpId")
            owner_seat = source_obj.get("ownerSeatId")
            active_turn_override = self._flush_pending_active_turn_header()
            if active_turn_override is None:
                self._flush_pending_turn_header_for_seat(owner_seat)
            card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
            trigger_desc = trigger_type if trigger_type else "triggered"
            owner = "your" if owner_seat == self.game_state.player_seat_id else "opponent's"
            self._print_event(
                self._format_actor_event(
                    "",
                    owner_seat,
                    f"Triggered: [{card_name}] ({owner}) - {trigger_desc}",
                    turn_override=active_turn_override or self._ability_turn_override(owner_seat),
                ),
                "ability",
            )

    def _should_log_ability_text(
        self, source_obj: Dict[str, Any], ability_text: Optional[str]
    ) -> bool:
        """Filter out noisy abilities such as basic land mana taps."""
        normalized = self._normalize_ability_text(ability_text)
        if not normalized:
            return False
        if self._is_mana_ability_text(normalized):
            return False
        return True
