"""Zone-transfer and annotation dispatch CardTracker mixin methods."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Set

from .revealed_cards import HIDDEN_ZONES, is_known_card_name, is_public_card_object
from .state import CardEvent


def chosen_article(word: str) -> str:
    """'a' or 'an' before a land type ('an Island')."""
    return "an" if word[:1].lower() in "aeiou" else "a"


class TrackerZoneTransferMixin:
    """Zone-transfer helpers used by CardTracker."""

    def _emit_state_based_zone_transfer(
        self,
        *,
        category: str,
        instance_id: int,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
    ) -> bool:
        """Emit user-facing lines for state-based actions that move permanents."""
        reason_by_category = {
            "SBA_Damage": "lethal damage",
            "SBA_ZeroToughness": "0 toughness",
            "SBA_ZeroLoyalty": "0 loyalty",
            "SBA_UnattachedAura": "unattached Aura",
            "SBA_Deathtouch": "deathtouch",
            "SBA_LegendRule": "legend rule",
            "SBA_IllegalAttachment": "illegal attachment",
        }
        reason = reason_by_category.get(str(category))
        if reason is None:
            return False

        owner_seat = self._resolve_zone_transfer_seat(
            card_obj=card_obj,
            annotation=annotation,
            game_objects_by_id=game_objects_by_id,
            zone_src=zone_src,
            zone_dest=zone_dest,
            zones_by_id=zones_by_id,
        )
        if not self._is_tracked_seat(owner_seat):
            return True

        grp_id = card_obj.get("grpId") if isinstance(card_obj, dict) else None
        card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
        self._flush_pending_turn_header_for_seat(owner_seat)
        event_turn = self.game_state.turn_number if self.game_state.turn_number > 0 else None
        self._print_event(
            self._format_actor_event(
                "",
                owner_seat,
                f"[{card_name}] was put into graveyard ({reason})",
                turn_override=event_turn,
            ),
            "zone",
        )

        card_types = (card_obj or {}).get("cardTypes") or []
        if str(category) == "SBA_ZeroToughness":
            self._count_permanent_removed(instance_id, card_types, owner_seat)
        self._count_token_loss(card_obj, instance_id, category, owner_seat)
        return True

    def _handle_countered_zone_transfer(
        self,
        instance_id: int,
        canonical_instance_id: int,
        card_obj: Dict[str, Any],
    ) -> None:
        """Handle a zone-transfer category showing a spell was countered."""
        if card_obj:
            grp_id = card_obj.get("grpId")
            owner_seat = card_obj.get("ownerSeatId")
            card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
            if not self._emit_stack_item_status(canonical_instance_id, "countered"):
                self._flush_pending_turn_header_for_seat(owner_seat)
                event_turn = (
                    self.game_state.turn_number if self.game_state.turn_number > 0 else None
                )
                self._print_event(
                    self._format_actor_event(
                        "🚫",
                        owner_seat,
                        f"[{card_name}] was countered",
                        turn_override=event_turn,
                    ),
                    "counter",
                )
        self.game_state.pending_spell_roots.pop(canonical_instance_id, None)

    def _handle_draw_zone_transfer(
        self,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
    ) -> None:
        """Handle a draw zone transfer and update draw stats."""
        owner_seat = self._resolve_zone_transfer_seat(
            card_obj=card_obj,
            annotation=annotation,
            game_objects_by_id=game_objects_by_id,
            zone_src=zone_src,
            zone_dest=zone_dest,
            zones_by_id=zones_by_id,
        )
        if owner_seat not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
            return
        self._flush_pending_turn_header_for_seat(owner_seat)
        event_turn = self.game_state.turn_number if self.game_state.turn_number > 0 else None
        grp_id = card_obj.get("grpId") if isinstance(card_obj, dict) else None
        drawn_card_name = None
        if grp_id:
            resolved = self.card_db.get_card_name(grp_id)
            if resolved and not str(resolved).startswith("Card #"):
                drawn_card_name = str(resolved)
        self._print_event(
            self._format_actor_event(
                "📥",
                owner_seat,
                f"drew [{drawn_card_name}]" if drawn_card_name else "drew a card",
                turn_override=event_turn,
            ),
            "draw",
        )
        stats = self._seat_stats(owner_seat)
        if stats is not None:
            stats["cards_drawn"] += 1
            # Removal-in-hand stats: only the player's draws are visible.
            if grp_id and owner_seat == self.game_state.player_seat_id:
                roles = self._card_roles(grp_id)
                if "removal" in roles or "threshold_wipe" in roles:
                    # A drawn conditional sweeper has no outcome to judge —
                    # counted as removal-in-hand (the conservative default).
                    stats["removal_drawn"] += 1
                if "wipe" in roles:
                    stats["wipes_drawn"] += 1
                if "bounce" in roles:
                    stats["bounces_drawn"] += 1
                if "counter" in roles:
                    stats["counters_drawn"] += 1
        if grp_id:
            try:
                seat_id = int(owner_seat)
            except (TypeError, ValueError):
                seat_id = None
            if seat_id in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
                card_name = self.card_db.get_card_name(grp_id)
                # A "Card #N" placeholder is only worth keeping when N is a
                # card the local card DB has yet to learn (the startup
                # backfill heals those). When the object behind the draw is
                # not a card at all — an ability object stood in for the
                # drawn card in the packet, its grpId an ability id — the
                # placeholder can never resolve and would sit in the deck
                # stats and the DB audit forever. Count the draw, skip the row.
                object_type = str(card_obj.get("type") or "")
                if str(card_name).startswith("Card #") and object_type != "GameObjectType_Card":
                    self._append_diagnostic_log(
                        "Tracker: draw recorded against a non-card object, skipped - "
                        f"type={object_type or '?'} grpId={grp_id} "
                        f"instance={card_obj.get('instanceId')} source={card_obj.get('objectSourceGrpId')}",
                        annotation,
                    )
                    return
                card_types = card_obj.get("cardTypes") or []
                type_category = self._get_card_type_category(card_types)
                if type_category == "Other":
                    type_category = self.card_db.get_card_type_category(grp_id) or "Other"
                draw_event = CardEvent(
                    card_name,
                    "player" if seat_id == self.game_state.player_seat_id else "opponent",
                    timestamp=self._now(),
                    card_type_category=type_category,
                )
                draw_event.turn_number = event_turn
                self.game_state.drawn_card_events.setdefault(seat_id, []).append(draw_event)

    def _handle_mill_zone_transfer(
        self,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
        source_id: Optional[int],
        affector_id: Optional[int],
    ) -> None:
        """Handle a mill zone transfer and update mill stats."""
        self._flush_pending_spell_cast_from_any([source_id, affector_id], game_objects_by_id)
        owner_seat = self._resolve_zone_transfer_seat(
            card_obj=card_obj,
            annotation=annotation,
            game_objects_by_id=game_objects_by_id,
            zone_src=zone_src,
            zone_dest=zone_dest,
            zones_by_id=zones_by_id,
        )
        if owner_seat not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
            return
        grp_id = card_obj.get("grpId") if isinstance(card_obj, dict) else None
        self._flush_pending_turn_header_for_seat(owner_seat)
        card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
        event_turn = self.game_state.turn_number if self.game_state.turn_number > 0 else None
        self._print_event(
            self._format_actor_event(
                "🌊",
                owner_seat,
                f"milled [{card_name}]" if grp_id else "milled a card",
                turn_override=event_turn,
            ),
            "zone",
        )
        stats = self._seat_stats(owner_seat)
        if stats is not None:
            stats["cards_milled"] += 1
        self._record_revealed_card(card_obj, owner_seat, "mill")

    def _record_revealed_card(
        self, card_obj: Dict[str, Any], owner_seat: Optional[int], kind: str
    ) -> None:
        """Remember a card made public without being played (milled,
        discarded, or exiled from a hidden zone) for the Opponent Deck stats."""
        g = self.game_state
        if owner_seat is None or owner_seat not in (g.player_seat_id, g.opponent_seat_id):
            return
        if not is_public_card_object(card_obj, opponent=owner_seat == g.opponent_seat_id):
            return
        grp_id = card_obj["grpId"]
        card_name = self.card_db.get_card_name(grp_id)
        if not is_known_card_name(card_name):
            return
        type_category = self._get_card_type_category(card_obj.get("cardTypes") or [])
        if type_category == "Other":
            resolve_type = getattr(self.card_db, "get_card_type_category", None)
            if callable(resolve_type):
                type_category = resolve_type(grp_id) or "Other"
        event = CardEvent(
            str(card_name),
            "player" if owner_seat == g.player_seat_id else "opponent",
            timestamp=self._now(),
            card_type_category=type_category,
            source=kind,
        )
        event.turn_number = g.turn_number if g.turn_number > 0 else None
        g.revealed_card_events.setdefault(int(owner_seat), []).append(event)

    def _handle_state_based_zone_transfer(
        self,
        category: str,
        instance_id: int,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
    ) -> bool:
        """Emit user-visible state-based zone transfers when recognized."""
        return self._emit_state_based_zone_transfer(
            category=str(category),
            instance_id=int(instance_id),
            card_obj=card_obj,
            annotation=annotation,
            game_objects_by_id=game_objects_by_id,
            zones_by_id=zones_by_id,
            zone_src=zone_src,
            zone_dest=zone_dest,
        )

    def _handle_removal_zone_transfer(
        self,
        category: str,
        instance_id: int,
        canonical_instance_id: int,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
        source_id: Optional[int],
        affector_id: Optional[int],
    ) -> None:
        """Handle destroy/exile/sacrifice/discard zone transfers and related stats."""
        self._flush_pending_spell_cast_from_any([source_id, affector_id], game_objects_by_id)
        self.game_state.pending_spell_roots.pop(canonical_instance_id, None)
        owner_seat = self._resolve_zone_transfer_seat(
            card_obj=card_obj,
            annotation=annotation,
            game_objects_by_id=game_objects_by_id,
            zone_src=zone_src,
            zone_dest=zone_dest,
            zones_by_id=zones_by_id,
        )
        if not (
            card_obj
            or owner_seat in (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
        ):
            return

        grp_id = card_obj.get("grpId") if card_obj else None
        card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
        card_types = (card_obj or {}).get("cardTypes") or []
        self._flush_pending_turn_header_for_seat(owner_seat)

        if category == "Destroy":
            icon = "💥"
            action = "destroyed"
        elif category == "Exile":
            icon = "🚫"
            action = "exiled"
        elif category == "Sacrifice":
            icon = "⚰️"
            action = "sacrificed"
        elif category == "Discard":
            icon = "🗑️"
            action = "discarded"
        else:
            icon = "💥"
            action = category.lower()
        event_turn = self.game_state.turn_number if self.game_state.turn_number > 0 else None
        is_stack_cost = (
            category in {"Discard", "Sacrifice", "Exile"}
            and affector_id is not None
            and isinstance(self.game_state.stack_items.get(self._stack_key(affector_id)), dict)
            and self.game_state.stack_items.get(self._stack_key(affector_id), {}).get("status")
            == "pending"
        )
        action_text = f"[{card_name}] was {action}"
        if is_stack_cost:
            action_text += " as cost"

        formatted_event = self._format_actor_event(
            icon,
            owner_seat,
            action_text,
            turn_override=event_turn,
        )
        if is_stack_cost:
            formatted_event = "\t" + formatted_event
        self._print_event(formatted_event, "zone")

        self._count_token_loss(card_obj, instance_id, category, owner_seat)
        if category == "Destroy" and "CardType_Land" in card_types:
            self._count_enemy_land_destruction(
                owner_seat, affector_id, source_id, game_objects_by_id
            )

        # Removal losses: destroyed permanents always count; exiled ones only
        # when leaving the battlefield (Exile also fires for impulse draws,
        # graveyard hate, foretell, ...); sacrifices only when forced by the
        # other seat's effect (edicts) — your own sac outlet is not removal.
        if not is_stack_cost and "CardType_Land" not in card_types:
            if category == "Destroy":
                self._count_permanent_removed(instance_id, card_types, owner_seat)
            elif category == "Exile":
                source_zone = (
                    (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
                )
                source_type = source_zone.get("type") if isinstance(source_zone, dict) else None
                if source_type == "ZoneType_Battlefield":
                    self._count_permanent_removed(instance_id, card_types, owner_seat)
            elif category == "Sacrifice":
                forcer_seat = None
                for candidate_id in (affector_id, source_id):
                    if candidate_id is None:
                        continue
                    candidate = self._lookup_object(candidate_id, game_objects_by_id)
                    forcer_seat = candidate.get("controllerSeatId") or candidate.get("ownerSeatId")
                    if forcer_seat is not None:
                        break
                if (
                    forcer_seat is not None
                    and owner_seat is not None
                    and int(forcer_seat) != int(owner_seat)
                ):
                    self._count_permanent_removed(instance_id, card_types, owner_seat)

        if category == "Exile":
            if owner_seat == self.game_state.player_seat_id:
                self.game_state.player_cards_exiled += 1
            elif owner_seat == self.game_state.opponent_seat_id:
                self.game_state.opponent_cards_exiled += 1
            stats = self._seat_stats(owner_seat)
            if stats is not None:
                stats["cards_exiled"] += 1
            if self._replay_zone_name(zone_src, zones_by_id) in HIDDEN_ZONES:
                self._record_revealed_card(card_obj, owner_seat, "exile")
            exiler_seat = None
            if source_id is not None:
                source_obj = self._lookup_object(source_id, game_objects_by_id)
                exiler_seat = source_obj.get("controllerSeatId")
                if exiler_seat is None:
                    exiler_seat = source_obj.get("ownerSeatId")
            if exiler_seat is None and self.game_state.active_player in (
                self.game_state.player_seat_id,
                self.game_state.opponent_seat_id,
            ):
                exiler_seat = self.game_state.active_player

            if (
                owner_seat == self.game_state.player_seat_id
                and exiler_seat == self.game_state.opponent_seat_id
            ):
                self.game_state.player_cards_exiled_by_opponent += 1
            elif (
                owner_seat == self.game_state.opponent_seat_id
                and exiler_seat == self.game_state.player_seat_id
            ):
                self.game_state.opponent_cards_exiled_by_player += 1
        elif category == "Discard":
            stats = self._seat_stats(owner_seat)
            if stats is not None:
                stats["cards_discarded"] += 1
            self._record_revealed_card(card_obj, owner_seat, "discard")

    def _count_token_creations(
        self,
        affected_ids: List[Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
    ) -> None:
        """Count new token instances for their controller (deduped per game)."""
        for raw_id in affected_ids or []:
            try:
                instance_id = int(raw_id)
            except (TypeError, ValueError):
                continue
            if instance_id in self.game_state.counted_token_creations:
                continue
            token_obj = self._lookup_object(instance_id, game_objects_by_id)
            if not isinstance(token_obj, dict) or not token_obj:
                continue
            controller_seat = token_obj.get("controllerSeatId") or token_obj.get("ownerSeatId")
            stats = self._seat_stats(controller_seat)
            if stats is None:
                continue
            self.game_state.counted_token_creations.add(instance_id)
            stats["tokens_created"] += 1

    def _count_token_loss(
        self,
        card_obj: Optional[Dict[str, Any]],
        instance_id: int,
        category: str,
        owner_seat: Optional[int],
    ) -> None:
        """Bucket a token leaving the battlefield by how it left."""
        if not isinstance(card_obj, dict) or card_obj.get("type") != "GameObjectType_Token":
            return
        key_by_category = {
            "Destroy": "tokens_destroyed",
            "SBA_Damage": "tokens_destroyed",
            "SBA_ZeroToughness": "tokens_destroyed",
            "SBA_Deathtouch": "tokens_destroyed",
            "Sacrifice": "tokens_sacrificed",
            "Exile": "tokens_exiled",
        }
        stat_key = key_by_category.get(str(category))
        if stat_key is None:
            return
        stats = self._seat_stats(owner_seat)
        if stats is None:
            return
        loss_key = (int(instance_id), stat_key)
        if loss_key in self.game_state.counted_token_losses:
            return
        self.game_state.counted_token_losses.add(loss_key)
        stats[stat_key] += 1

    def _count_permanent_removed(
        self,
        instance_id: int,
        card_types: List[str],
        owner_seat: Optional[int],
    ) -> None:
        """Count a nonland permanent lost to removal (wipes included)."""
        if "CardType_Land" in (card_types or []):
            return
        stats = self._seat_stats(owner_seat)
        if stats is None:
            return
        try:
            key = int(instance_id)
        except (TypeError, ValueError):
            return
        if key in self.game_state.counted_removal_losses:
            return
        self.game_state.counted_removal_losses.add(key)
        if "CardType_Creature" in (card_types or []):
            stats["creatures_removed"] += 1
        else:
            stats["noncreatures_removed"] += 1

    def _count_permanent_bounced(
        self,
        instance_id: Optional[int],
        card_types: List[str],
        owner_seat: Optional[int],
    ) -> None:
        """Count a permanent returned from the battlefield to a hand."""
        stats = self._seat_stats(owner_seat)
        if stats is None:
            return
        try:
            key = int(instance_id)
        except (TypeError, ValueError):
            return
        if key in self.game_state.counted_bounce_returns:
            return
        self.game_state.counted_bounce_returns.add(key)
        if "CardType_Creature" in (card_types or []):
            stats["creatures_bounced"] += 1
        else:
            stats["noncreatures_bounced"] += 1

    def _count_enemy_land_destruction(
        self,
        owner_seat: Optional[int],
        affector_id: Optional[int],
        source_id: Optional[int],
        game_objects_by_id: Dict[int, Dict[str, Any]],
    ) -> None:
        """Count a land destroyed by an enemy card, and arm the replacement watch.

        The interesting question after land destruction is whether the victim
        had a land to play again — so we watch for a land drop by the end of
        the victim's next turn (≈ two global turns out).
        """
        if owner_seat not in (1, 2):
            return
        destroyer_seat = None
        for candidate_id in (affector_id, source_id):
            if candidate_id is None:
                continue
            candidate = self._lookup_object(candidate_id, game_objects_by_id)
            destroyer_seat = candidate.get("controllerSeatId") or candidate.get("ownerSeatId")
            if destroyer_seat is not None:
                break
        if destroyer_seat is None or int(destroyer_seat) == int(owner_seat):
            return
        stats = self._seat_stats(owner_seat)
        if stats is None:
            return
        stats["lands_lost"] += 1
        deadline = (self.game_state.turn_number or 0) + 2
        self.game_state.pending_land_replacements.setdefault(int(owner_seat), []).append(deadline)

    def _check_land_replacement(self, seat_id: Optional[int]) -> None:
        """A land drop answers the oldest live destruction watch for this seat."""
        if seat_id not in (1, 2):
            return
        pending = self.game_state.pending_land_replacements.get(int(seat_id))
        if not pending:
            return
        current_turn = self.game_state.turn_number or 0
        # Expire watches whose window has passed (unreplaced stays unreplaced).
        live = [deadline for deadline in pending if deadline >= current_turn]
        replaced = False
        if live:
            live.sort()
            live.pop(0)
            replaced = True
        self.game_state.pending_land_replacements[int(seat_id)] = live
        if replaced:
            stats = self._seat_stats(seat_id)
            if stats is not None:
                stats["lands_replaced"] += 1

    def _handle_return_or_put_zone_transfer(
        self,
        category: str,
        canonical_instance_id: int,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
        source_id: Optional[int],
        affector_id: Optional[int],
    ) -> None:
        """Handle return/put zone transfers and combat-swap inference."""
        self.game_state.pending_spell_roots.pop(canonical_instance_id, None)
        if not card_obj:
            return
        # The silent replay move retains owner and face-down state. Its
        # identity is already filtered by _replay_card_payload.
        if category == "Return" and (
            card_obj.get("isFacedown")
            or card_obj.get("visibility") == "Visibility_Hidden"
            or (
                card_obj.get("visibility") == "Visibility_Private"
                and card_obj.get("ownerSeatId") != self.game_state.player_seat_id
            )
        ):
            return

        grp_id = card_obj.get("grpId")
        owner_seat = card_obj.get("ownerSeatId")
        controller_seat = card_obj.get("controllerSeatId")
        determining_seat = controller_seat if controller_seat is not None else owner_seat
        card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
        self._flush_pending_turn_header_for_seat(determining_seat)

        turn_for_display = self._turn_for_seat(determining_seat)
        # Mulligan/opening-hand setup can emit generic Return/Put zone transfers before
        # turn flow starts; suppress those so they are not misreported as battlefield actions.
        pre_turn_zone_noise = turn_for_display <= 0 and not self.game_state.combat_phase_active
        if category == "Return":
            if pre_turn_zone_noise:
                return
            source_obj = {}
            for candidate_id in (source_id, affector_id):
                if candidate_id is None:
                    continue
                source_obj = self._lookup_object(int(candidate_id), game_objects_by_id)
                if source_obj:
                    break
            is_bounce = (
                self._replay_zone_name(zone_src, zones_by_id) == "battlefield"
                and self._replay_zone_name(zone_dest, zones_by_id) == "hand"
            )
            if is_bounce and not source_obj and affector_id is not None:
                # A resolving trigger can be deleted in this very message.
                # Use the same permanent as the replay's move source.
                _, permanent = self._replay_affector(affector_id, game_objects_by_id)
                if (
                    permanent.get("visibility") == "Visibility_Public"
                    and not permanent.get("isFacedown")
                    and permanent.get("grpId")
                    and is_known_card_name(self.card_db.get_card_name(permanent["grpId"]))
                ):
                    source_obj = permanent
            source_seat = source_obj.get("controllerSeatId") if source_obj else None
            if source_seat is None and source_obj:
                source_seat = source_obj.get("ownerSeatId")
            source_name = (
                self._object_display_name(source_obj, source_obj.get("instanceId") or affector_id)
                if source_obj
                else None
            )
            # Bounce stats: only battlefield → hand returns count (Return also
            # fires for graveyard recursion); self-bounce paid as a cost of a
            # spell still on the stack is excluded below.
            source_key = self._stack_key(source_obj.get("instanceId") or affector_id)
            item = self.game_state.stack_items.get(source_key) or {}
            bounce_is_cost = (
                source_seat == determining_seat
                and item.get("kind") == "spell"
                and item.get("status") == "pending"
            )
            return_label = f"[{card_name}]"
            if is_bounce and card_obj.get("returned_from"):
                old_name = self.card_db.get_card_name(card_obj["returned_from"])
                if is_known_card_name(old_name) and old_name != card_name:
                    return_label = f"[{old_name}] as {return_label}"
            if is_bounce and not bounce_is_cost:
                self._count_permanent_bounced(
                    card_obj.get("instanceId") or canonical_instance_id,
                    card_obj.get("departure_types") or card_obj.get("cardTypes") or [],
                    determining_seat,
                )
            # Arena also files recursion to the battlefield (Yuna, Hope of Spira
            # returning an enchantment from the graveyard) under Return.
            return_dest_zone = (
                (zones_by_id or {}).get(int(zone_dest)) if zone_dest is not None else None
            )
            if (
                isinstance(return_dest_zone, dict)
                and return_dest_zone.get("type") == "ZoneType_Battlefield"
            ):
                named_source = bool(
                    source_obj
                    and source_name
                    and source_seat
                    in (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
                )
                self._print_event(
                    self._format_actor_event(
                        "↩️",
                        source_seat if named_source else determining_seat,
                        (
                            f"[{source_name}] returned [{card_name}] to battlefield"
                            if named_source
                            else f"returned [{card_name}] to battlefield"
                        ),
                        turn_override=turn_for_display,
                    ),
                    "zone",
                )
                return
            if (
                source_obj
                and source_name
                and source_seat
                in (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
            ):
                if bounce_is_cost:
                    message = f"returned {return_label} to hand as cost for [{source_name}]"
                else:
                    hand_owner = (
                        "your"
                        if determining_seat == self.game_state.player_seat_id
                        else "opponent's"
                    )
                    message = f"[{source_name}] returned {return_label} to {hand_owner} hand"
                self._print_event(
                    self._format_actor_event(
                        "↩️",
                        source_seat,
                        message,
                        turn_override=turn_for_display,
                    ),
                    "zone",
                )
            else:
                self._print_event(
                    self._format_actor_event(
                        "↩️",
                        determining_seat,
                        f"returned {return_label} to hand",
                        turn_override=turn_for_display,
                    ),
                    "zone",
                )
            if self.game_state.combat_phase_active:
                self.game_state.recent_combat_returns.append(
                    {
                        "seat_id": determining_seat,
                        "turn": turn_for_display,
                        "card_name": card_name,
                    }
                )
                self.game_state.recent_combat_returns = self.game_state.recent_combat_returns[-6:]
            return

        destination_zone = (
            (zones_by_id or {}).get(int(zone_dest)) if zone_dest is not None else None
        )
        destination_type = (
            destination_zone.get("type") if isinstance(destination_zone, dict) else None
        )
        if destination_type == "ZoneType_Hand":
            if pre_turn_zone_noise:
                return
            source_obj = {}
            for candidate_id in (source_id, affector_id):
                if candidate_id is None:
                    continue
                source_obj = self._lookup_object(int(candidate_id), game_objects_by_id)
                if source_obj:
                    break
            source_seat = source_obj.get("controllerSeatId") if source_obj else None
            if source_seat is None and source_obj:
                source_seat = source_obj.get("ownerSeatId")
            source_name = (
                self._object_display_name(source_obj, source_obj.get("instanceId") or affector_id)
                if source_obj
                else None
            )
            hand_owner = (
                "your" if determining_seat == self.game_state.player_seat_id else "opponent's"
            )
            if source_name and self._is_tracked_seat(source_seat):
                message = f"[{source_name}] put [{card_name}] into {hand_owner} hand"
                actor_seat = source_seat
            else:
                message = f"put [{card_name}] into {hand_owner} hand"
                actor_seat = determining_seat
            self._print_event(
                self._format_actor_event(
                    "",
                    actor_seat,
                    message,
                    turn_override=turn_for_display,
                ),
                "zone",
            )
            # Any card that leaves the library for a hand is a draw for
            # analytics purposes (explore, discover, impulse-to-hand, ...):
            # it must count toward drawn cards and flood/screw detection.
            source_zone = (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
            source_type = source_zone.get("type") if isinstance(source_zone, dict) else None
            if source_type == "ZoneType_Library":
                self._record_library_card_access(card_obj, determining_seat, turn_for_display)
            return

        # "Put" is a generic Arena category used for several destinations, including
        # the card bottomed after a London mulligan. Only describe it as entering the
        # battlefield when the destination is actually the battlefield (or unavailable
        # in older payloads that do not include zone metadata).
        if destination_type not in (None, "ZoneType_Battlefield"):
            return

        attack_state = str(card_obj.get("attackState", ""))
        put_in_attacking = "Attacking" in attack_state or bool(card_obj.get("attackInfo"))
        # A card put onto the battlefield from the opening hand before turn 1
        # (Leyline Axe) is no setup noise: the board starts with it.
        source_zone = (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
        pregame_entry = (
            destination_type == "ZoneType_Battlefield"
            and self.game_state.last_turn_announced == 0
            and isinstance(source_zone, dict)
            and source_zone.get("type") == "ZoneType_Hand"
        )
        if pre_turn_zone_noise and not put_in_attacking and not pregame_entry:
            return
        matched_return = None
        if put_in_attacking and self.game_state.recent_combat_returns:
            for idx in range(len(self.game_state.recent_combat_returns) - 1, -1, -1):
                prev = self.game_state.recent_combat_returns[idx]
                if prev.get("seat_id") == determining_seat and prev.get("turn") == turn_for_display:
                    matched_return = self.game_state.recent_combat_returns.pop(idx)
                    break
        if matched_return:
            self._print_event(
                self._format_actor_event(
                    "🥷",
                    determining_seat,
                    f"Combat swap: returned [{matched_return['card_name']}] and put [{card_name}] onto battlefield attacking (possible Ninjutsu/Sneak)",
                    turn_override=turn_for_display,
                ),
                "attack",
            )
        else:
            put_suffix = " onto battlefield attacking" if put_in_attacking else " onto battlefield"
            self._print_event(
                self._format_actor_event(
                    "✨",
                    determining_seat,
                    f"put [{card_name}]{put_suffix}",
                    turn_override=turn_for_display,
                ),
                "zone",
            )

        # A card pulled from the player's own LIBRARY straight onto the
        # battlefield — ramp/search (Lumbering Worldwagon fetching a basic),
        # a creature cheated into play, etc. — was accessed from the deck
        # exactly like a draw, so it must count toward cards/lands seen and
        # the draw-quality math. This mirrors the library → hand rule above;
        # without it, lands ramped into play vanish from every land count.
        source_zone = (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
        source_type = source_zone.get("type") if isinstance(source_zone, dict) else None
        if source_type == "ZoneType_Library" and self._is_tracked_seat(determining_seat):
            self._record_library_card_access(
                card_obj, determining_seat, turn_for_display, to_battlefield=True
            )

    def _record_library_card_access(
        self,
        card_obj: Dict[str, Any],
        owner_seat: Optional[int],
        turn_for_display: int,
        *,
        to_battlefield: bool = False,
    ) -> None:
        """Count a non-draw library access (to hand or straight to the
        battlefield) as a drawn card, so ramped/tutored/explored cards feed
        the drawn-cards table and flood/screw math.

        A land forced from the library straight onto the battlefield
        (to_battlefield=True) is tagged source="ramp": it still counts toward
        Lands Seen, but the flood side of the flood/screw math excludes it,
        because it was searched out on purpose, not drawn."""
        if owner_seat not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
            return
        stats = self._seat_stats(owner_seat)
        if stats is not None:
            stats["cards_drawn"] += 1
        grp_id = card_obj.get("grpId") if isinstance(card_obj, dict) else None
        if not grp_id:
            return
        try:
            seat_id = int(owner_seat)
        except (TypeError, ValueError):
            return
        card_name = self.card_db.get_card_name(grp_id)
        card_types = card_obj.get("cardTypes") or []
        type_category = self._get_card_type_category(card_types)
        if type_category == "Other":
            resolve_type = getattr(self.card_db, "get_card_type_category", None)
            if callable(resolve_type):
                type_category = resolve_type(grp_id) or "Other"
        # A land searched from the library straight onto the battlefield is
        # "ramp": still counted in Lands Seen, but kept out of the flood math.
        # Restricted to lands (as the historical backfill is) so non-land
        # library cheats keep counting as ordinary accesses.
        source = "ramp" if (to_battlefield and type_category == "Land") else None
        draw_event = CardEvent(
            card_name,
            "player" if seat_id == self.game_state.player_seat_id else "opponent",
            timestamp=self._now(),
            card_type_category=type_category,
            source=source,
        )
        draw_event.turn_number = turn_for_display if turn_for_display > 0 else None
        self.game_state.drawn_card_events.setdefault(seat_id, []).append(draw_event)

    def _card_name_from_game_object(self, card_obj: Dict[str, Any]) -> str:
        """Resolve a display card name from DB, overlay ID, or embedded log fields."""
        grp_id = card_obj.get("grpId")
        card_name_from_log = None
        for name_field in ["name", "cardName", "titleId", "displayName", "title", "cardTitle"]:
            if name_field in card_obj:
                potential_name = card_obj.get(name_field)
                if (
                    potential_name
                    and isinstance(potential_name, str)
                    and not potential_name.isdigit()
                    and len(potential_name) > 1
                ):
                    card_name_from_log = potential_name
                    break

        card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
        if card_name.startswith("Card #") and card_name_from_log:
            card_name = card_name_from_log
            if grp_id:
                self.card_db.cache[grp_id] = card_name
                self.card_db._save_cache()
                if hasattr(self.card_db, "log_cache"):
                    self.card_db.log_cache[grp_id] = card_name

        if card_name.startswith("Card #") and card_obj:
            overlay_grp_id = card_obj.get("overlayGrpId")
            if overlay_grp_id is not None:
                try:
                    overlay_id_int = int(overlay_grp_id)
                    overlay_name = self.card_db.get_card_name(overlay_id_int)
                    if overlay_name and not overlay_name.startswith("Card #"):
                        card_name = overlay_name
                        if grp_id:
                            self.card_db.cache[grp_id] = card_name
                            self.card_db._save_cache()
                            if hasattr(self.card_db, "log_cache"):
                                self.card_db.log_cache[grp_id] = card_name
                        self.card_db.cache[overlay_id_int] = card_name
                        self.card_db._save_cache()
                except (ValueError, TypeError):
                    pass

        if card_name.startswith("Card #") and card_obj:
            for name_field in ["name", "cardName", "titleId", "displayName", "title", "cardTitle"]:
                if name_field in card_obj:
                    potential_name = card_obj.get(name_field)
                    if (
                        potential_name
                        and isinstance(potential_name, str)
                        and not potential_name.isdigit()
                        and len(potential_name) > 1
                    ):
                        card_name = potential_name
                        if grp_id:
                            self.card_db.cache[grp_id] = card_name
                            self.card_db._save_cache()
                            if hasattr(self.card_db, "log_cache"):
                                self.card_db.log_cache[grp_id] = card_name
                        break
        return card_name

    def _format_target_suffix(
        self,
        target_id: Optional[int],
        target_obj: Dict[str, Any],
        target_objs: List[Dict[str, Any]],
    ) -> str:
        """Return the target suffix used by cast/play log lines."""
        if target_objs:
            target_names = []
            for t_obj in target_objs:
                target_names.append(
                    f"[{self._object_display_label(t_obj, t_obj.get('instanceId'))}]"
                )
            return f" -> {', '.join(target_names)}"
        if target_obj:
            return f" -> [{self._object_display_label(target_obj, target_obj.get('instanceId'))}]"
        if target_id:
            if target_id == self.game_state.player_seat_id:
                return " -> [you]"
            if target_id == self.game_state.opponent_seat_id:
                return " -> [opponent]"
            return f" -> [{self._register_unresolved_target(target_id)}]"
        return ""

    def _track_name_for_card(
        self, card_name: str, type_str: str, card_types: List[str], card_obj: Dict[str, Any]
    ) -> str:
        """Return summary/display track name for a played card."""
        if "CardType_Creature" in card_types:
            power = self._stat_label(card_obj, "power")
            toughness = self._stat_label(card_obj, "toughness")
            return f"{card_name} ({type_str} {power}/{toughness})"
        return f"{card_name} ({type_str})"

    def _handle_cast_play_zone_transfer(
        self,
        category: str,
        instance_id: int,
        canonical_instance_id: int,
        card_obj: Dict[str, Any],
        target_id: Optional[int],
        target_obj: Dict[str, Any],
        target_objs: List[Dict[str, Any]],
        deferred_spell_instance_ids: Optional[Set[int]] = None,
        cast_from: Optional[str] = None,
    ) -> bool:
        """Handle cast/play/land/resolve zone transfers.

        ``cast_from`` is the Arena zone type the card left (``ZoneType_Exile``),
        when the message describes it. The card goes into the card list of the
        seat that owns it (``_file_played_card``); the line prints for the seat
        that played it.

        Returns True when the caller should stop processing the annotation immediately.
        """
        if not card_obj:
            return False

        owner_seat = card_obj.get("ownerSeatId")
        controller_seat = card_obj.get("controllerSeatId")
        determining_seat = controller_seat if controller_seat is not None else owner_seat
        card_name = self._card_name_from_game_object(card_obj)
        player = self._seat_label(determining_seat)
        self._flush_pending_turn_header_for_seat(determining_seat)

        card_types = card_obj.get("cardTypes", [])
        type_str = self._format_card_type(card_types)
        target_str = self._format_target_suffix(target_id, target_obj, target_objs)
        if category in ["CastSpell", "PlaySpell"] and "CardType_Land" not in card_types:
            turn_for_display = (
                self.game_state.last_player_turn_number
                if determining_seat == self.game_state.player_seat_id
                else (
                    self.game_state.last_opponent_turn_number or self.game_state.last_turn_announced
                )
            )
            turn_for_display = self._event_turn_number(determining_seat, turn_for_display)
            track_name = self._track_name_for_card(card_name, type_str, card_types, card_obj)
            deferred_ids = deferred_spell_instance_ids or set()
            if not target_str and (
                int(instance_id) in deferred_ids or int(canonical_instance_id) in deferred_ids
            ):
                self.game_state.pending_spell_roots[int(canonical_instance_id)] = {
                    "seat": determining_seat,
                    "name": card_name,
                    "from": cast_from,
                }
                return True
            self._print_event(
                self._format_actor_event(
                    ">",
                    determining_seat,
                    f"cast [{track_name}]{target_str}",
                    turn_override=turn_for_display,
                ),
                "cast",
            )
            self._register_stack_item(
                canonical_instance_id,
                seat_id=determining_seat,
                label=f"[{track_name}]{target_str}",
                kind="spell",
                turn_override=turn_for_display,
            )
            self._record_played_card_once(
                instance_id=int(instance_id),
                canonical_instance_id=int(canonical_instance_id),
                seat_id=determining_seat,
                track_name=track_name,
                card_types=card_types,
                grp_id=card_obj.get("grpId"),
                card_obj=card_obj,
                cast_from=cast_from,
            )
            return True

        turn_for_display = (
            self.game_state.last_player_turn_number
            if owner_seat == self.game_state.player_seat_id
            else (self.game_state.last_opponent_turn_number or self.game_state.last_turn_announced)
        )
        if (
            category == "PlayLand"
            and determining_seat
            in (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
            and self.game_state.active_player
            in (self.game_state.player_seat_id, self.game_state.opponent_seat_id)
            and determining_seat != self.game_state.active_player
            and self.game_state.turn_number > 1
        ):
            turn_for_display = self.game_state.turn_number - 1
        turn_for_display = self._event_turn_number(determining_seat, turn_for_display)
        late_marker = ""

        if category == "PlayLand":
            self._check_land_replacement(determining_seat)
            chosen = self._chosen_land_type(card_obj)
            chosen_suffix = f" as {chosen_article(chosen)} {chosen}" if chosen else ""
            self._print_event(
                self._format_actor_event(
                    "⛰️",
                    determining_seat,
                    f"{late_marker}played [{card_name} ({type_str})]{chosen_suffix}",
                    turn_override=turn_for_display,
                ),
                "land",
            )
        elif "CardType_Creature" in card_types:
            power = self._stat_label(card_obj, "power")
            toughness = self._stat_label(card_obj, "toughness")
            self._print_event(
                self._format_actor_event(
                    ">",
                    determining_seat,
                    f"{late_marker}cast [{card_name} ({type_str} {power}/{toughness})]{target_str}",
                    turn_override=turn_for_display,
                ),
                "cast",
            )
        else:
            self._print_event(
                self._format_actor_event(
                    ">",
                    determining_seat,
                    f"{late_marker}cast [{card_name} ({type_str})]{target_str}",
                    turn_override=turn_for_display,
                ),
                "cast",
            )

        track_name = self._track_name_for_card(card_name, type_str, card_types, card_obj)
        type_category = self._get_card_type_category(card_types)
        event = CardEvent(track_name, player.lower(), card_type_category=type_category)
        self._file_played_card(event, determining_seat, card_obj, cast_from=cast_from)
        self.game_state.seen_instance_ids.add(instance_id)
        self.game_state.seen_instance_ids.add(canonical_instance_id)
        self.game_state.pending_spell_roots.pop(canonical_instance_id, None)
        return False

    def _note_spell_left_stack(
        self,
        category: Optional[str],
        canonical_instance_id: int,
        zone_src: Optional[int],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
    ) -> None:
        """Close a pending spell from Arena's own move off the stack.

        "Resolve" means it resolved: Arena can skip the ResolutionStart the
        stack code waits for (a creature spell with only ResolutionComplete).
        "nil" with no resolution means it fizzled: its targets all became
        illegal (Arena names real counters "Countered"). Either way the spell
        otherwise stayed pending until a later cleanup printed it, turns late,
        as an inferred stack exit.
        """
        if category == "Resolve":
            status = "resolved"
        elif category == "Exile":
            status = "exiled"
        elif category in (None, "", "nil"):
            status = "fizzled_targets"
        else:
            return
        item = self.game_state.stack_items.get(self._stack_key(canonical_instance_id))
        if not isinstance(item, dict) or item.get("status") != "pending":
            return
        if item.get("kind") != "spell":
            return
        if self._replay_zone_name(zone_src, zones_by_id) != "stack":
            return
        if status == "exiled":
            # The move already explains the departure in the feed and replay.
            item["status"] = status
        else:
            self._emit_stack_item_status(canonical_instance_id, status)

    def _known_zone_transfer_category(self, category: Optional[str]) -> bool:
        """Return True when the zone-transfer category is intentionally handled."""
        return category in {
            "CastSpell",
            "PlaySpell",
            "PlayLand",
            "Resolve",
            "Return",
            "Put",
            "Destroy",
            "Exile",
            "Sacrifice",
            "Discard",
            "Countered",
            "Draw",
            "Mill",
        }

    def _process_pre_object_annotation(
        self,
        ann_type: List[Any],
        affected_ids: List[int],
        details: List[Dict[str, Any]],
        affector_id: Optional[int],
        annotation: Dict[str, Any],
        game_objects: List[Dict[str, Any]],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        life_total_seats_in_payload: Optional[Set[int]],
        user_action_instance_ids: Optional[Set[int]],
    ) -> bool:
        """Handle annotations that do not require the primary card lookup."""
        if "AnnotationType_AttackerDeclared" in ann_type:
            self._handle_attacker_declared(affected_ids, game_objects)
            return True
        if "AnnotationType_BlockerDeclared" in ann_type:
            self._handle_blocker_declared(affected_ids, annotation, game_objects)
            return True
        if "AnnotationType_Damage" in ann_type or "AnnotationType_DamageDealt" in ann_type:
            self._handle_damage(affected_ids, annotation, game_objects)
            return True
        if "AnnotationType_AbilityInstanceCreated" in ann_type:
            self._handle_ability_instance_created(
                affected_ids,
                affector_id,
                game_objects_by_id,
                user_action_instance_ids,
            )
            return True
        if "AnnotationType_ResolutionComplete" in ann_type:
            # Prowess and other triggers may complete without a ResolutionStart.
            # The status handler accepts only pending items. Spell exits have
            # their own zone-transfer evidence, including counters and exiles.
            for instance in affected_ids or []:
                item = self.game_state.stack_items.get(self._stack_key(instance))
                if item and item.get("kind") == "ability":
                    self._emit_stack_item_status(instance, "resolved")
            return True
        if "AnnotationType_AbilityInstanceDeleted" in ann_type:
            self._handle_ability_instance_deleted(affected_ids)
            return True
        if "AnnotationType_UserActionTaken" in ann_type:
            self._handle_user_action_taken(affected_ids, details, game_objects_by_id)
            return True
        if "AnnotationType_TappedUntappedPermanent" in ann_type:
            self._handle_tapped_untapped_permanent(affected_ids, annotation, game_objects_by_id)
            return True
        if (
            "AnnotationType_AbilityActivated" in ann_type
            or "AnnotationType_ActivatedAbility" in ann_type
        ):
            self._handle_ability_activated(affected_ids, annotation, game_objects)
            return True
        if "AnnotationType_TriggeredAbility" in ann_type or "AnnotationType_Triggered" in ann_type:
            self._handle_triggered_ability(affected_ids, annotation, game_objects)
            return True
        if "AnnotationType_PhaseOrStepModified" in ann_type:
            return True
        if "AnnotationType_ChoiceResult" in ann_type:
            self._note_choice_result(affector_id, details)
            return True
        if "AnnotationType_ModifiedLife" in ann_type:
            self._handle_modified_life(
                affected_ids,
                annotation,
                game_objects_by_id,
                life_total_seats_in_payload=life_total_seats_in_payload or set(),
            )
            return True
        return self._is_ignored_diagnostic_annotation(ann_type)

    def _target_objects_for_annotation(
        self,
        target_ids: List[int],
        game_objects_by_id: Dict[int, Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Resolve unique target objects from annotation target ids."""
        target_objs = []
        seen_targets = set()
        for target_id in target_ids:
            if target_id in seen_targets:
                continue
            seen_targets.add(target_id)
            target_obj = self._lookup_object(target_id, game_objects_by_id)
            if target_obj:
                target_objs.append(target_obj)
        return target_objs

    def _process_zone_transfer_annotation(self, **kwargs: Any) -> bool:
        """Process zone-transfer annotations and return True when handled.

        Replay: the move fact (root id, zones, reason) is built once here and
        attached to the line the category handler prints, or written as a
        silent row when the console shows nothing (resolutions, deferred
        casts, hidden or suppressed moves). Cast moves are absorbed by the
        spell's ``stack_push`` fact instead."""
        fact = self._replay_move_fact(
            kwargs.get("category"),
            kwargs["instance_id"],
            kwargs.get("card_obj"),
            kwargs.get("annotation") or {},
            kwargs.get("game_objects_by_id") or {},
            kwargs.get("zones_by_id"),
            kwargs.get("zone_src"),
            kwargs.get("zone_dest"),
        )
        start = self._replay_begin()
        self._replay_state().ambient = fact
        try:
            return self._dispatch_zone_transfer_annotation(**kwargs)
        finally:
            self._replay_settle_move(fact, start)
            self._replay_end()

    def _dispatch_zone_transfer_annotation(
        self,
        *,
        category: Optional[str],
        instance_id: int,
        card_obj: Dict[str, Any],
        annotation: Dict[str, Any],
        game_objects_by_id: Dict[int, Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[str],
        zone_dest: Optional[str],
        source_id: Optional[int],
        affector_id: Optional[int],
        target_id: Optional[int],
        target_obj: Optional[Dict[str, Any]],
        target_objs: List[Dict[str, Any]],
        deferred_spell_instance_ids: Optional[Set[int]] = None,
    ) -> bool:
        """Route one zone transfer to its category handler."""
        canonical_instance_id = self._canonical_instance_id(instance_id) or int(instance_id)
        if self._replay_zone_name(zone_src, zones_by_id) == "battlefield":
            role = self.game_state.combat_roles.pop(canonical_instance_id, None)
            if (
                role
                and category in ("SBA_Damage", "SBA_Deathtouch")
                and canonical_instance_id in self.game_state.combat_hits
            ):
                stats = self._seat_stats(role[1])
                if stats is not None:
                    stats[role[0]] += 1
            self.game_state.combat_hits.discard(canonical_instance_id)
        self._observe_library_zone_transfer(card_obj, annotation, zones_by_id, zone_src, zone_dest)
        self._note_spell_left_stack(category, canonical_instance_id, zone_src, zones_by_id)
        if category == "Copy" and self._replay_zone_name(zone_dest, zones_by_id) == "stack":
            # The Copy line records the spell. Its Resolve must not synthesize a deck play.
            self.game_state.seen_instance_ids.add(canonical_instance_id)
        if (
            self._replay_zone_name(zone_dest, zones_by_id) == "command"
            and self.game_state.turn_number
        ):
            owner = card_obj.get("ownerSeatId")
            if (
                owner in (1, 2)
                and card_obj.get("grpId")
                and not card_obj.get("isFacedown")
                and card_obj.get("visibility") not in ("Visibility_Private", "Visibility_Hidden")
            ):
                name = self._object_display_name(card_obj, instance_id)
                action = f"[{name}] returned to the command zone"
            else:
                action = "A card moved to the command zone"
            self._print_event(self._format_actor_event("", owner, action), "zone")
            return True

        if (
            category in ["CastSpell", "PlaySpell", "PlayLand", "Resolve"]
            and instance_id not in self.game_state.seen_instance_ids
            and canonical_instance_id not in self.game_state.seen_instance_ids
        ):
            source_zone = (zones_by_id or {}).get(int(zone_src)) if zone_src is not None else None
            return self._handle_cast_play_zone_transfer(
                str(category),
                int(instance_id),
                int(canonical_instance_id),
                card_obj,
                target_id,
                target_obj,
                target_objs,
                deferred_spell_instance_ids,
                cast_from=source_zone.get("type") if isinstance(source_zone, dict) else None,
            )

        if self._handle_extra_zone_transfer(
            category,
            card_obj,
            annotation,
            game_objects_by_id,
            zones_by_id,
            zone_src,
            zone_dest,
            affector_id,
        ):
            return True

        if category in ["Return", "Put"]:
            self._handle_return_or_put_zone_transfer(
                str(category),
                int(canonical_instance_id),
                card_obj,
                annotation,
                game_objects_by_id,
                zones_by_id,
                zone_src,
                zone_dest,
                source_id,
                affector_id,
            )
            return True

        if category in ["Destroy", "Exile", "Sacrifice", "Discard"]:
            self._handle_removal_zone_transfer(
                str(category),
                int(instance_id),
                int(canonical_instance_id),
                card_obj,
                annotation,
                game_objects_by_id,
                zones_by_id,
                zone_src,
                zone_dest,
                source_id,
                affector_id,
            )
            return True

        if category == "Countered":
            self._handle_countered_zone_transfer(
                int(instance_id),
                int(canonical_instance_id),
                card_obj,
            )
            return True

        if category == "Draw":
            self._handle_draw_zone_transfer(
                card_obj,
                annotation,
                game_objects_by_id,
                zones_by_id,
                zone_src,
                zone_dest,
            )
            return True

        if category == "Mill":
            self._handle_mill_zone_transfer(
                card_obj,
                annotation,
                game_objects_by_id,
                zones_by_id,
                zone_src,
                zone_dest,
                source_id,
                affector_id,
            )
            return True

        return self._handle_state_based_zone_transfer(
            str(category),
            int(instance_id),
            card_obj,
            annotation,
            game_objects_by_id,
            zones_by_id,
            zone_src,
            zone_dest,
        )
