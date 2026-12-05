"""Stack-related CardTracker mixin methods."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from .analytics_persistence import analytics_card_base_name
from .replay_capture import replay_safe
from .state import CardEvent


class TrackerStackMixin:
    """Stack tracking helpers used by CardTracker."""

    def _seat_stack_stats(self, seat_id: Optional[int]) -> Optional[Dict[str, int]]:
        """Return mutable per-seat stack stats dict when seat is known."""
        if seat_id not in (1, 2):
            return None
        return self.game_state.stack_stats[int(seat_id)]

    def _stack_key(self, instance_id: Optional[int]) -> Optional[int]:
        """Return canonical key for a stack object or ability instance."""
        if instance_id is None:
            return None
        try:
            return self._canonical_instance_id(int(instance_id)) or int(instance_id)
        except (TypeError, ValueError):
            return None

    def _register_stack_item(
        self,
        instance_id: Optional[int],
        *,
        seat_id: Optional[int],
        label: str,
        kind: str,
        turn_override: Optional[int] = None,
    ) -> Optional[int]:
        """Record one spell/ability as currently pending on the stack."""
        stack_key = self._stack_key(instance_id)
        if stack_key is None:
            return None
        pending_keys = [
            key
            for key, existing in self.game_state.stack_items.items()
            if key != stack_key and isinstance(existing, dict) and existing.get("status") == "pending"
        ]
        for key in pending_keys:
            self.game_state.stack_items[key]["show_lifecycle"] = True
        item = self.game_state.stack_items.get(stack_key)
        if not isinstance(item, dict) or item.get("status") not in {"pending", "resolved", "countered", "fizzled"}:
            stats = self._seat_stack_stats(seat_id)
            if stats is not None:
                stats["put_on_stack"] += 1
        self.game_state.stack_items[stack_key] = {
            "seat": seat_id,
            "label": label,
            "kind": kind,
            "turn": self._event_turn_number(seat_id, turn_override),
            "status": "pending",
            "show_lifecycle": bool(pending_keys) or (isinstance(item, dict) and bool(item.get("show_lifecycle"))),
        }
        # Replay: the cast/ability line just printed becomes this item's
        # stack_push (stack id, source object, targets).
        self._replay_stack_push(instance_id, stack_key, seat_id=seat_id, kind=kind)
        return stack_key

    def _is_mana_ability_stack_item(self, item: Dict[str, Any]) -> bool:
        """Return True for mana abilities that should not produce stack failure noise."""
        if item.get("kind") != "ability":
            return False
        return self._is_mana_ability_text(str(item.get("label") or ""))

    def _emit_stack_item_status(
        self,
        instance_id: Optional[int],
        status: str,
        *,
        resolution_label: Optional[str] = None,
    ) -> bool:
        """Emit an indented stack lifecycle line for a tracked spell/ability."""
        stack_key = self._stack_key(instance_id)
        if stack_key is None:
            return False
        item = self.game_state.stack_items.get(stack_key)
        if not isinstance(item, dict) or item.get("status") != "pending":
            return False

        if status == "fizzled" and item.get("kind") == "ability":
            # An activated ability leaving the stack almost always resolved —
            # the "fizzled" inference is noise (dual-land mana taps, Soulstone
            # Sanctuary-style animations). Count it as resolved, silently.
            item["status"] = "resolved"
            stats = self._seat_stack_stats(item.get("seat"))
            if stats is not None:
                stats["resolved"] += 1
            self._record_replay_stack_status(stack_key, "resolved")
            return True

        seat_id = item.get("seat")
        label = resolution_label or item.get("label") or "stack item"
        if status == "resolved":
            status_text = "[resolved]"
            style = "stack_resolve"
            stat_key = "resolved"
        elif status == "countered":
            status_text = "[countered]"
            style = "stack_fail"
            stat_key = "countered"
        elif status == "fizzled":
            status_text = "[left stack without resolving - inferred]"
            style = "stack_fail"
            stat_key = "fizzled"
        elif status == "fizzled_targets":
            # Arena moved it off the stack unresolved: its targets were gone.
            status_text = "[fizzled]"
            style = "stack_fail"
            stat_key = "fizzled"
            status = "fizzled"
        else:
            return False

        item["status"] = status
        stats = self._seat_stack_stats(seat_id)
        if stats is not None:
            stats[stat_key] += 1
        if stat_key == "countered":
            match_stats = self._seat_stats(seat_id)
            if match_stats is not None:
                match_stats["spells_countered"] += 1
        if status == "resolved" and not item.get("show_lifecycle"):
            # Single-item resolves stay off the console; replay still needs them.
            self._record_replay_stack_status(stack_key, status)
            return True
        turn_prefix = self._turn_prefix_for_number(self._event_turn_number(seat_id, item.get("turn")))
        self._print_event_fact(
            f"\t{turn_prefix}Stack: {label} {status_text}",
            style,
            self._replay_stack_status_fact(stack_key, status),
        )
        return True

    @replay_safe()
    def _record_replay_stack_status(self, stack_key: Optional[int], status: str) -> None:
        """Silent stack_resolve/stack_fizzle/stack_countered row."""
        fact = self._replay_stack_status_fact(stack_key, status)
        if fact is not None:
            self._record_silent_event(fact)

    def _record_played_card_once(
        self,
        *,
        instance_id: int,
        canonical_instance_id: int,
        seat_id: Optional[int],
        track_name: str,
        card_types: List[str],
        grp_id: Optional[int] = None,
        card_obj: Optional[Dict[str, Any]] = None,
        cast_from: Optional[str] = None,
    ) -> None:
        """Count a card as played/cast exactly once, even if it later fails to resolve."""
        if instance_id in self.game_state.seen_instance_ids or canonical_instance_id in self.game_state.seen_instance_ids:
            return
        player = self._seat_label(seat_id).lower()
        type_category = self._get_card_type_category(card_types)
        event = CardEvent(track_name, player, card_type_category=type_category)
        self._file_played_card(event, seat_id, card_obj, cast_from=cast_from)
        self.game_state.seen_instance_ids.add(int(instance_id))
        self.game_state.seen_instance_ids.add(int(canonical_instance_id))
        self._count_played_card_roles(seat_id, grp_id)

    @staticmethod
    def _played_by_non_owner(seat_id: Any, card_obj: Optional[Dict[str, Any]]) -> bool:
        """True when a seat played a card the other seat owns (Arena's
        ``ownerSeatId`` on the card names another seat). An unknown owner is
        never a mismatch."""
        if not isinstance(card_obj, dict):
            return False
        try:
            owner = int(card_obj.get("ownerSeatId"))
            seat = int(seat_id)
        except (TypeError, ValueError):
            return False
        return owner in (1, 2) and seat in (1, 2) and owner != seat

    def _file_played_card(
        self,
        event: CardEvent,
        seat_id: Optional[int],
        card_obj: Optional[Dict[str, Any]],
        *,
        cast_from: Optional[str] = None,
    ) -> None:
        """File a card a seat cast or played under the seat that OWNS it.

        player_cards / opponent_cards hold a seat's own cards: they become
        game_card_summary rows, the live opponent list, colours and every
        deck guess. A card played by the seat that does not own it (cast from
        the other seat's exiled library, a stolen spell) goes to
        borrowed_card_events instead; the play still counts for the console
        and the play counters. When the player casts an opponent's card the
        tracker never saw (exiled face down, then cast), it is evidence of the
        opponent's deck: it is recorded as revealed for its owner."""
        g = self.game_state
        if self._played_by_non_owner(seat_id, card_obj):
            g.borrowed_card_events.setdefault(int(seat_id), []).append(event)
            owner = int(card_obj["ownerSeatId"])
            if owner == g.opponent_seat_id and cast_from == "ZoneType_Exile":
                self._reveal_borrowed_card(card_obj, owner)
        elif seat_id == g.player_seat_id:
            self.player_cards.append(event)
        else:
            self.opponent_cards.append(event)
        if seat_id == g.player_seat_id:
            self.session_player_cards_played += 1
        else:
            self.session_opponent_cards_played += 1

    def _reveal_borrowed_card(self, card_obj: Dict[str, Any], owner_seat: int) -> None:
        """Record an opponent's card the player cast from exile as revealed
        (exiled from a hidden zone), unless the opponent's cards already hold
        it: played by them, or milled, discarded or exiled face up."""
        grp_id = card_obj.get("grpId")
        if not grp_id:
            return
        name = str(self.card_db.get_card_name(grp_id) or "").strip()
        owned = list(self.opponent_cards) + list(
            self.game_state.revealed_card_events.get(int(owner_seat), []) or []
        )
        for known in owned:
            if analytics_card_base_name(str(getattr(known, "card_name", "") or "")) == name:
                return
        self._record_revealed_card(card_obj, owner_seat, "exile")

    def _cards_played(self, *, player: bool) -> List[CardEvent]:
        """Every card the player (or the opponent) cast or played this game,
        their own and borrowed: what the console summaries and play counts
        show."""
        g = self.game_state
        own = self.player_cards if player else self.opponent_cards
        seat_id = g.player_seat_id if player else g.opponent_seat_id
        borrowed: List[CardEvent] = []
        if seat_id in (1, 2):
            borrowed = (getattr(g, "borrowed_card_events", {}) or {}).get(int(seat_id), [])
        return list(own) + list(borrowed or [])

    def _count_played_card_roles(self, seat_id: Optional[int], grp_id: Optional[int]) -> None:
        """Bump removal/wipe/bounce played counters for a classified cast."""
        if grp_id is None:
            return
        stats = self._seat_stats(seat_id)
        if stats is None:
            return
        roles = self._card_roles(grp_id)
        if "removal" in roles:
            stats["removal_played"] += 1
        if "wipe" in roles:
            stats["wipes_played"] += 1
        if "threshold_wipe" in roles:
            # A conditional sweeper (Fire Magic, mass -X/-X, type-qualified
            # destruction) is judged by its OUTCOME: snapshot the board's
            # creatures now, decide wipe-vs-removal once the dust settles
            # (next turn header / game end). Design ruling 2026-08-29: a
            # wipe removes everything; killing part of the board is removal.
            self.game_state.pending_threshold_wipes.append(
                {
                    "seat_id": seat_id,
                    "turn": self.game_state.turn_number or 0,
                    "census": self._battlefield_creature_census(),
                }
            )
        if "bounce" in roles:
            stats["bounces_played"] += 1
        if "counter" in roles:
            stats["counters_played"] += 1

    def _battlefield_creature_census(self) -> set:
        """Instance ids of creatures currently on the battlefield."""
        battlefield = self.game_state.battlefield_zone_id
        census = set()
        for instance_id, snap in self.game_state.object_snapshots.items():
            if not isinstance(snap, dict):
                continue
            if battlefield is not None and snap.get("zoneId") != battlefield:
                continue
            if battlefield is None and snap.get("zoneId") is None:
                continue
            if "CardType_Creature" in (snap.get("cardTypes") or []):
                census.add(int(instance_id))
        return census

    def _settle_threshold_wipes(self, *, force: bool = False) -> None:
        """Resolve pending conditional sweepers into wipe or removal.

        Called at each new turn header (all of the previous turn's deaths
        have been processed by then) and at game end. Board cleared — every
        creature from the cast-time census gone — counts as a wipe;
        any survivor (or an empty board at cast) counts as removal.
        """
        if not self.game_state.pending_threshold_wipes:
            return
        current_turn = self.game_state.turn_number or 0
        still_pending = []
        for entry in self.game_state.pending_threshold_wipes:
            if not force and current_turn <= int(entry.get("turn") or 0):
                still_pending.append(entry)
                continue
            stats = self._seat_stats(entry.get("seat_id"))
            if stats is None:
                continue
            census = entry.get("census") or set()
            survivors = census & self._battlefield_creature_census()
            if census and not survivors:
                stats["wipes_played"] += 1
            else:
                stats["removal_played"] += 1
        self.game_state.pending_threshold_wipes = still_pending

    def _reconcile_deleted_stack_items(self, deleted_instance_ids: Any) -> None:
        """Infer unresolved stack exits after the payload's annotations have had a chance to resolve them."""
        if not isinstance(deleted_instance_ids, list):
            return
        for instance_id in deleted_instance_ids:
            stack_key = self._stack_key(instance_id)
            if stack_key is None:
                continue
            item = self.game_state.stack_items.get(stack_key)
            if isinstance(item, dict) and item.get("status") == "pending":
                self._emit_stack_item_status(stack_key, "fizzled")

    def _lookup_object(self, instance_id: Optional[int], game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None) -> Dict[str, Any]:
        """Get best-known object payload from current state + snapshot fallback."""
        if instance_id is None:
            return {}
        canonical_id = self._canonical_instance_id(instance_id)
        current_obj = (game_objects_by_id or {}).get(instance_id) or {}
        snapshot_obj = self.game_state.object_snapshots.get(instance_id) or {}
        if canonical_id is not None and canonical_id != instance_id:
            canonical_current = (game_objects_by_id or {}).get(canonical_id) or {}
            canonical_snapshot = self.game_state.object_snapshots.get(canonical_id) or {}
        else:
            canonical_current = {}
            canonical_snapshot = {}
        merged = canonical_snapshot.copy()
        merged.update(canonical_current)
        merged.update(snapshot_obj)
        merged.update(current_obj)
        return merged

    def _flush_pending_spell_cast(
        self,
        source_id: Optional[int],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
    ) -> bool:
        """Emit a deferred cast line before downstream spell effects log."""
        if source_id is None:
            return False
        canonical_source_id = self._canonical_instance_id(source_id) or int(source_id)
        if canonical_source_id in self.game_state.seen_instance_ids:
            return False
        pending = self.game_state.pending_spell_roots.get(canonical_source_id)
        if not isinstance(pending, dict):
            return False

        source_obj = self._lookup_object(source_id, game_objects_by_id)
        if not isinstance(source_obj, dict) or not source_obj:
            return False

        owner_seat = source_obj.get("ownerSeatId")
        controller_seat = source_obj.get("controllerSeatId")
        determining_seat = controller_seat if controller_seat is not None else owner_seat
        if determining_seat not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
            determining_seat = pending.get("seat")
        if determining_seat not in (self.game_state.player_seat_id, self.game_state.opponent_seat_id):
            return False

        grp_id = source_obj.get("grpId")
        card_name = pending.get("name")
        if not card_name:
            card_name = self.card_db.get_card_name(grp_id) if grp_id else "Unknown"
        card_types = source_obj.get("cardTypes", [])
        type_str = self._format_card_type(card_types)
        self._flush_pending_turn_header_for_seat(determining_seat)

        turn_for_display = (
            self.game_state.last_player_turn_number
            if determining_seat == self.game_state.player_seat_id
            else (self.game_state.last_opponent_turn_number or self.game_state.last_turn_announced)
        )
        turn_for_display = self._event_turn_number(determining_seat, turn_for_display)

        if "CardType_Creature" in card_types:
            power = source_obj.get("power", {}).get("value", "?")
            toughness = source_obj.get("toughness", {}).get("value", "?")
            track_name = f"{card_name} ({type_str} {power}/{toughness})"
        else:
            track_name = f"{card_name} ({type_str})"
        target_ids = self._target_ids_for_instance(source_id)
        target_id = target_ids[0] if target_ids else None
        target_obj = self._lookup_object(target_id, game_objects_by_id) if target_id else {}
        target_objs = self._target_objects_for_annotation(target_ids, game_objects_by_id or {}) if target_ids else []
        target_str = self._format_target_suffix(target_id, target_obj, target_objs)
        text = f"cast [{track_name}]{target_str}"
        self._print_event(
            self._format_actor_event(">", determining_seat, text, turn_override=turn_for_display),
            "cast",
        )
        self._register_stack_item(
            canonical_source_id,
            seat_id=determining_seat,
            label=f"[{track_name}]{target_str}",
            kind="spell",
            turn_override=turn_for_display,
        )

        self._record_played_card_once(
            instance_id=int(source_id),
            canonical_instance_id=canonical_source_id,
            seat_id=determining_seat,
            track_name=track_name,
            card_types=card_types,
            grp_id=source_obj.get("grpId"),
            card_obj=source_obj,
            cast_from=pending.get("from"),
        )
        self.game_state.pending_spell_roots.pop(canonical_source_id, None)
        return True

    def _flush_pending_spell_cast_from_any(
        self,
        source_ids: List[Optional[int]],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
    ) -> bool:
        """Emit a deferred cast line using the first matching source id."""
        for source_id in source_ids:
            if source_id is None:
                continue
            if self._flush_pending_spell_cast(source_id, game_objects_by_id):
                return True
        return False
