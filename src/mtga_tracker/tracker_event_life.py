"""Life-total event helpers for CardTracker."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Set, Tuple

from .revealed_cards import is_known_card_name


class TrackerLifeMixin:
    """Focused event helpers used by TrackerEventsMixin."""

    def _explain_prevented_gain(self, annotation, annotations, objects) -> bool:
        """Explain a disqualified effect only with public, unambiguous evidence.

        Arena supplies the blocker but no amount or recipient. Require a
        single resolving spell with one unconditional fixed gain for its
        controller. This is an explanation, never a change to life or stats.
        """
        blocker = objects.get(annotation.get("affectorId"))
        texts = getattr(self.card_db, "get_card_ability_texts", None)
        if not blocker or not callable(texts) or annotation.get("affectedIds"):
            return False
        # Check Arena's order before the tracker groups actions for display.
        sequence = [
            a
            for a in annotations
            if any(
                tag in (a.get("type") or [])
                for tag in (
                    "AnnotationType_ResolutionStart",
                    "AnnotationType_DisqualifiedEffect",
                    "AnnotationType_ResolutionComplete",
                )
            )
        ]
        if len(sequence) != 3 or sequence[1] is not annotation:
            return False
        start, _, end = sequence
        ids = start.get("affectedIds") or []
        if (
            "AnnotationType_ResolutionStart" not in start["type"]
            or "AnnotationType_ResolutionComplete" not in end["type"]
            or len(ids) != 1
            or end.get("affectedIds") != ids
        ):
            return False
        spell = objects.get(ids[0]) or {}
        for obj in (blocker, spell):
            if (
                obj.get("visibility") != "Visibility_Public"
                or obj.get("isFacedown")
                or obj.get("type") != "GameObjectType_Card"
                or not obj.get("grpId")
            ):
                return False
        seat = spell.get("controllerSeatId")
        if not self._is_tracked_seat(seat):
            return False
        try:
            rules = texts(blocker["grpId"])
            if not any(
                rule.replace("’", "'").strip() == "Players can't gain life." for rule in rules
            ):
                return False
            spell_rules = texts(spell["grpId"])
            if len(spell_rules) != 1 or "•" in spell_rules[0]:
                return False
            gains = re.findall(r"(?:^|[.] )You gain ([1-9][0-9]*) life[.](?= |$)", spell_rules[0])
            if len(gains) != 1:
                return False
            source = self.card_db.get_card_name(blocker["grpId"])
            name = self.card_db.get_card_name(spell["grpId"])
        except (LookupError, OSError, TypeError, ValueError):
            return False
        if not is_known_card_name(source) or not is_known_card_name(name):
            return False
        self._print_event(
            self._format_actor_event(
                "",
                seat,
                f"couldn't gain {gains[0]} life from [{name}] because of [{source}]",
                turn_override=self._event_turn_number(seat),
            ),
            "ability",
        )
        return True

    def _starting_life_total_for_current_format(self) -> int:
        """Return the expected starting life for the current match format."""
        return 25 if self._is_brawl_format() else 20

    def _seed_initial_life_totals(self, data: Dict[str, Any]) -> None:
        """Apply format-specific starting life before emitting first turn/life events."""
        if self.game_state.turn_number > 0 or self.game_state.last_turn_announced > 0:
            return
        expected_life = self._starting_life_total_for_current_format()
        if expected_life == 20:
            return
        players = data.get("players", [])
        if not isinstance(players, list):
            return
        for player in players:
            if not isinstance(player, dict):
                continue
            seat_id = self._normalize_seat_id(player.get("systemSeatNumber"))
            life = player.get("lifeTotal")
            if seat_id is None or not isinstance(life, int):
                continue
            if life != expected_life:
                continue
            if seat_id == self.game_state.player_seat_id:
                self.game_state.player_life = life
            elif seat_id == self.game_state.opponent_seat_id:
                self.game_state.opponent_life = life

    def _emit_life_change(
        self,
        seat_id: int,
        diff: int,
        life: int,
        turn_override: Optional[int] = None,
        source_label: Optional[str] = None,
        source_object_id: Optional[int] = None,
    ) -> None:
        """Print one life-change line with optional turn override for late-arriving events."""
        if not self.game_state.in_match or diff == 0:
            return
        turn_for_display = self._event_turn_number(
            seat_id,
            (
                turn_override
                if turn_override is not None
                else (self.game_state.turn_number if self.game_state.turn_number > 0 else None)
            ),
        )
        life_event_key = (seat_id, diff, life, turn_for_display)
        if self.game_state.last_emitted_life_event == life_event_key:
            return
        self.game_state.last_emitted_life_event = life_event_key
        late_life_event = (
            self.game_state.turn_number > 0
            and turn_for_display > 0
            and turn_for_display < self.game_state.turn_number
        )
        if not late_life_event:
            self._flush_pending_turn_header_for_seat(seat_id)
        actor = self._seat_label(seat_id)
        turn_prefix = self._turn_prefix_for_number(turn_for_display)
        life_fact = self._replay_life_fact(seat_id, diff, source_object_id)
        if diff > 0:
            stats = self._seat_stats(seat_id)
            if stats is not None:
                stats["life_gain"] += diff
            source_text = f" [{source_label}]" if source_label else ""
            text = f"{turn_prefix}{actor}: gained {diff} life{source_text} (now {life})"
            if late_life_event:
                self._print_event_fact(text, "life_gain", life_fact)
            else:
                self._print_event_fact(
                    self._format_actor_event(
                        "💚",
                        seat_id,
                        f"gained {diff} life{source_text} (now {life})",
                        turn_override=turn_for_display,
                    ),
                    "life_gain",
                    life_fact,
                )
        elif diff < 0:
            lost_life = -diff
            stats = self._seat_stats(seat_id)
            if stats is not None:
                stats["life_lost"] += lost_life
            source_text = f" [{source_label}]" if source_label else ""
            text = f"{turn_prefix}{actor}: lost {-diff} life{source_text} (now {life})"
            if late_life_event:
                self._print_event_fact(text, "life_loss", life_fact)
            else:
                self._print_event_fact(
                    self._format_actor_event(
                        "💔",
                        seat_id,
                        f"lost {-diff} life{source_text} (now {life})",
                        turn_override=turn_for_display,
                    ),
                    "life_loss",
                    life_fact,
                )

    def _collect_life_updates(self, data: Dict[str, Any]) -> List[tuple]:
        """Return changed life totals as (seat_id, diff, new_life)."""
        life_updates: List[tuple] = []
        players = data.get("players", [])
        if isinstance(players, list):
            for player in players:
                seat_id = player.get("systemSeatNumber")
                life = player.get("lifeTotal")
                if life is None or seat_id is None:
                    continue
                old_life = None
                if seat_id == self.game_state.player_seat_id:
                    old_life = self.game_state.player_life
                elif seat_id == self.game_state.opponent_seat_id:
                    old_life = self.game_state.opponent_life
                if old_life is None or life == old_life:
                    continue
                life_updates.append((seat_id, life - old_life, life))
        return life_updates

    def _late_life_turn_override(
        self,
        data: Dict[str, Any],
        *,
        turn_changed: bool,
        exited_combat_this_update: bool,
        previous_attack_target_ids: Set[int],
        life_updates: List[tuple],
    ) -> Optional[int]:
        """Return previous turn number when Arena reports combat life loss late."""
        if (
            turn_changed
            and self.game_state.turn_number > 1
            and (exited_combat_this_update or self._has_combat_or_damage_annotations(data))
            and not self._has_new_turn_action_annotations(data)
        ):
            return self.game_state.turn_number - 1
        elif (
            turn_changed
            and self.game_state.turn_number > 1
            and previous_attack_target_ids
            and not self._has_new_turn_action_annotations(data)
            and any(
                diff < 0 and seat_id in previous_attack_target_ids
                for seat_id, diff, _life in life_updates
            )
        ):
            return self.game_state.turn_number - 1
        return None

    def _apply_life_updates(
        self, life_updates: List[tuple], late_life_turn_override: Optional[int]
    ) -> None:
        """Apply changed life totals and emit visible life-change rows."""
        for seat_id, diff, life in life_updates:
            if seat_id == self.game_state.player_seat_id:
                self.game_state.player_life = life
            elif seat_id == self.game_state.opponent_seat_id:
                self.game_state.opponent_life = life
            self._emit_life_change(
                seat_id,
                diff,
                life,
                turn_override=late_life_turn_override,
            )

    def _flush_deferred_life_updates(self) -> None:
        """Emit life updates deferred until after stack resolution annotations."""
        deferred = getattr(self, "_deferred_life_updates", None)
        if not deferred:
            return
        self._deferred_life_updates = None
        life_updates, late_life_turn_override = deferred
        self._apply_life_updates(life_updates, late_life_turn_override)

    def _handle_modified_life(
        self,
        affected_ids: List[int],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        *,
        life_total_seats_in_payload: Set[int],
    ) -> None:
        """Handle life deltas when the payload does not include that player's new life total."""
        details = annotation.get("details", [])
        diff = None
        for detail in details if isinstance(details, list) else []:
            if detail.get("key") in ("life", "amount"):
                values = detail.get("valueInt32", [])
                if isinstance(values, list) and values:
                    diff = values[0]
                elif isinstance(values, int):
                    diff = values
                break
        if diff is None:
            return

        source_seat, source_obj, source_instance_id = self._life_change_source(
            annotation, game_objects_by_id
        )
        affector_id = annotation.get("affectorId")
        source_label = None
        if source_obj:
            source_label = self._object_display_name(
                source_obj, source_obj.get("instanceId") or source_instance_id or affector_id
            )

        for raw_seat_id in affected_ids:
            seat_id = self._normalize_seat_id(raw_seat_id)
            if seat_id not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
                continue
            if seat_id in life_total_seats_in_payload:
                continue
            old_life = (
                self.game_state.player_life
                if seat_id == self.game_state.player_seat_id
                else self.game_state.opponent_life
            )
            new_life = int(old_life) + int(diff)
            if seat_id == self.game_state.player_seat_id:
                self.game_state.player_life = new_life
            else:
                self.game_state.opponent_life = new_life
            self._emit_life_change(
                int(seat_id),
                int(diff),
                new_life,
                source_label=source_label,
                source_object_id=source_obj.get("instanceId") if source_obj else None,
            )

    def _life_change_source(
        self,
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        *,
        include_deleted: bool = False,
    ) -> Tuple[Optional[int], Dict[str, Any], Optional[int]]:
        """(controlling seat, object, ability source id) of a ModifiedLife's affector.

        An ability's affector is the ability instance; its card is the one the
        instance was created from. An affector that is a seat is that player.
        """
        affector_id = annotation.get("affectorId")
        source_instance_id = (
            self.game_state.ability_instance_sources.get(int(affector_id))
            if affector_id is not None
            else None
        )
        if source_instance_id is None and include_deleted and affector_id is not None:
            source_instance_id = self.game_state.deleted_ability_sources.get(int(affector_id))
        source_obj = (
            self._lookup_object(source_instance_id, game_objects_by_id)
            if source_instance_id is not None
            else {}
        )
        if not source_obj and affector_id is not None:
            source_obj = self._lookup_object(int(affector_id), game_objects_by_id)
        source_seat = source_obj.get("controllerSeatId")
        if source_seat is None:
            source_seat = source_obj.get("ownerSeatId")
        if source_seat is None and affector_id in (1, 2) and not source_obj:
            source_seat = int(affector_id)
        return source_seat, source_obj, source_instance_id

    def _count_life_paid(
        self, annotations: List[Any], game_objects_by_id: Dict[int, Dict[str, Any]]
    ) -> None:
        """Count life each seat lost this message without damage, from its own source.

        Arena sends a ModifiedLife with every life change, damage included, and
        a DamageDealt for the damage. Each loss is matched first to damage from
        the same affector, then to the seat's other damage in this message; what
        is left is life lost without damage. When the seat's own permanent or
        spell caused it (a shock land, Phyrexian Arena, "pay N life") it is
        life paid; when the other seat's did (a drain) it is not counted again:
        the life figures already show it. A loss whose affector names nothing,
        in a message where the losing seat took an action, is that seat's cost
        (a shock land). Any other loss whose source stays unknown makes the
        seat's life paid unknown for the game. Runs after the message's
        annotations, so an ability's source is known.
        """
        seats = (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
        damage_by_affector: Dict[Tuple[Any, int], int] = {}
        damage_by_seat: Dict[int, int] = {}
        losses: List[Tuple[Dict[str, Any], int, int]] = []
        for annotation in annotations:
            if not isinstance(annotation, dict):
                continue
            types = annotation.get("type") or []
            if not isinstance(types, list):
                types = [types]
            amounts = {
                detail.get("key"): (detail.get("valueInt32") or [None])[0]
                for detail in annotation.get("details") or []
                if isinstance(detail, dict)
            }
            for raw_seat in annotation.get("affectedIds") or []:
                seat = self._normalize_seat_id(raw_seat)
                if seat not in seats or seat is None:
                    continue
                if "AnnotationType_DamageDealt" in types or "AnnotationType_Damage" in types:
                    amount = amounts.get("damage") or amounts.get("amount") or 0
                    if isinstance(amount, int) and amount > 0:
                        key = (annotation.get("affectorId"), int(seat))
                        damage_by_affector[key] = damage_by_affector.get(key, 0) + amount
                        damage_by_seat[int(seat)] = damage_by_seat.get(int(seat), 0) + amount
                elif "AnnotationType_ModifiedLife" in types:
                    change = amounts.get("life")
                    if change is None:
                        change = amounts.get("amount")
                    if isinstance(change, int) and change < 0:
                        losses.append((annotation, int(seat), -change))
        acting_seats = {
            self._normalize_seat_id(annotation.get("affectorId"))
            for annotation in annotations
            if isinstance(annotation, dict)
            and "AnnotationType_UserActionTaken" in (annotation.get("type") or [])
        }
        unmatched: List[Tuple[Dict[str, Any], int, int]] = []
        for annotation, seat, lost in losses:
            key = (annotation.get("affectorId"), seat)
            covered = min(lost, damage_by_affector.get(key, 0))
            if covered:
                damage_by_affector[key] -= covered
                damage_by_seat[seat] -= covered
            if lost > covered:
                unmatched.append((annotation, seat, lost - covered))
        for annotation, seat, lost in unmatched:
            covered = min(lost, damage_by_seat.get(seat, 0))
            if covered:
                damage_by_seat[seat] -= covered
            not_damage = lost - covered
            if not_damage <= 0:
                continue
            source_seat, _obj, _source = self._life_change_source(
                annotation, game_objects_by_id, include_deleted=True
            )
            if source_seat is None and seat in acting_seats:
                # A cost paid while taking an action: Arena gives the payment a
                # made-up affector (9002, 9003...) that names no object, beside a
                # SyntheticEvent and the paying seat's UserActionTaken (a shock
                # land: PlayLand, then the payment, then UserActionTaken
                # actionType 3). Every such loss in the logs looked like this.
                source_seat = seat
            stats = self._seat_stats(seat)
            if stats is None:
                continue
            if source_seat is None:
                # Whose card caused it is not known: life paid is not known
                # for this seat in this game (saved as NULL, never 0).
                stats["life_paid_unknown"] = 1
            elif int(source_seat) == seat:
                stats["life_paid"] += not_damage
