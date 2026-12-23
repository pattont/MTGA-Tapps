"""State, object snapshot, and lookup CardTracker mixin methods."""

from __future__ import annotations

import sqlite3
from typing import Any, Dict, List, Optional, Set

from .annotations import _first_int
from .replay_capture import ReplayFact, replay_safe, stat_value

#: ``ChoiceResult`` domain for "choose a basic land type" (seen live on Multiversal Passage).
CHOICE_DOMAIN_LAND_TYPE = 9
BASIC_LAND_TYPES = ("Plains", "Island", "Swamp", "Mountain", "Forest")


class TrackerStateLookupMixin:
    """Extracted helpers used by CardTracker."""

    @staticmethod
    def _is_arena_seat(seat_id: Any) -> bool:
        """Return True only for concrete MTGA player seats."""
        return seat_id in (1, 2)

    def _is_tracked_seat(self, seat_id: Any) -> bool:
        """Return True when a concrete seat maps to player or opponent."""
        return self._is_arena_seat(seat_id) and seat_id in (
            self.game_state.player_seat_id,
            self.game_state.opponent_seat_id,
        )

    @staticmethod
    def _extract_stat_value(value: Any) -> Optional[int]:
        """Extract integer stat value from MTGA stat objects.

        Arena drops zero-valued fields, so a 0-power creature arrives as
        ``"power": {}``: an empty stat object means 0, not unknown.
        """
        if isinstance(value, int):
            return value
        if isinstance(value, dict):
            inner = value.get("value", 0)
            if isinstance(inner, int):
                return inner
        return None

    def _snapshot_game_objects(self, game_objects: List[Dict[str, Any]]) -> None:
        """Persist latest known gameObject fields for later combat/summary lookups."""
        max_snapshots = 4000
        trim_batch = 200
        # Replay: tap and P/T changes ride the same loop (no second pass).
        # (getattr: this mixin is also used standalone by lightweight stubs.)
        replay_capturing = getattr(self, "_replay_capturing", None)
        capturing = bool(game_objects) and replay_capturing is not None and replay_capturing()
        for obj in game_objects:
            if not isinstance(obj, dict):
                continue
            instance_id = obj.get("instanceId")
            if instance_id is None:
                continue
            previous = self.game_state.object_snapshots.get(instance_id, {}).copy()
            # A rollback can reuse a stack spell's id as an unrelated mana ability.
            # Neither its old face nor its stack root belongs to the new object.
            if (
                obj.get("type")
                and previous.get("type")
                and (
                    obj["type"] != previous["type"]
                    and "GameObjectType_Ability" in (obj["type"], previous["type"])
                )
            ):
                previous = {}
                self.game_state.instance_roots.pop(instance_id, None)
            snap = previous.copy()
            snap.update({k: v for k, v in obj.items() if v is not None})
            self._maybe_log_identity_change(int(instance_id), previous, snap)
            self.game_state.object_snapshots[instance_id] = snap
            if capturing:
                self._replay_observe_object(int(instance_id), obj)
        # Keep snapshot map bounded across long sessions.
        if len(self.game_state.object_snapshots) > max_snapshots:
            for old_id in list(self.game_state.object_snapshots.keys())[:trim_batch]:
                self.game_state.object_snapshots.pop(old_id, None)
        if self.game_state.unresolved_target_ids:
            self._resolve_pending_target_names()

    def _register_unresolved_target(self, instance_id: Any) -> str:
        """Remember a target we can only print as "[ID: N]" — the object was
        still hidden when the line logged (e.g. a graveyard card Arena had
        only listed by id). Once the object's identity arrives, the recorded
        lines are patched in place (see _resolve_pending_target_names)."""
        token = f"ID: {instance_id}"
        try:
            self.game_state.unresolved_target_ids[int(instance_id)] = token
        except (TypeError, ValueError):
            pass
        return token

    def _resolve_pending_target_names(self) -> None:
        """Fill in "[ID: N]" placeholders whose objects have since revealed."""
        for instance_id, token in list(self.game_state.unresolved_target_ids.items()):
            obj = self._lookup_object(instance_id)
            if not obj:
                continue
            label = self._object_display_label(obj, instance_id)
            if not label or label.startswith("ID "):
                continue
            self.game_state.unresolved_target_ids.pop(instance_id, None)
            self._patch_recorded_target(token, label)

    def _patch_recorded_target(self, token: str, label: str) -> None:
        """Rewrite an "[ID: N]" placeholder to the real card name everywhere
        it was recorded: pending stack-item labels (so a later resolve line
        prints correctly) and the persisted timeline/console rows."""
        needle = f"[{token}]"
        replacement = f"[{label}]"
        for item in self.game_state.stack_items.values():
            if isinstance(item, dict) and needle in str(item.get("label") or ""):
                item["label"] = str(item["label"]).replace(needle, replacement)
        # Rows not yet flushed from the per-message buffer get the same fix.
        patch_buffered = getattr(self, "_replay_patch_buffered_text", None)
        if patch_buffered is not None:
            patch_buffered(needle, replacement)
        try:
            game_id = self._current_game_id() if self.game_state.game_start_time else None
        except Exception:
            game_id = None
        if not game_id:
            return
        try:
            self._analytics_store().patch_event_texts(
                session_id=self.session_id,
                game_id=game_id,
                needle=needle,
                replacement=replacement,
            )
        except (AttributeError, OSError, sqlite3.Error):
            return

    def _remove_deleted_instances(self, deleted_instance_ids: Any) -> None:
        """Purge deleted object ids from snapshot and combat caches."""
        if not isinstance(deleted_instance_ids, list):
            return
        deleted_ids = {
            int(instance_id) for instance_id in deleted_instance_ids if isinstance(instance_id, int)
        }
        if not deleted_ids:
            return

        for instance_id in deleted_ids:
            self.game_state.object_snapshots.pop(instance_id, None)
            self.game_state.current_combat_attackers.pop(instance_id, None)
            self.game_state.current_combat_blockers.pop(instance_id, None)

        self.game_state.attackers = [
            instance_id
            for instance_id in self.game_state.attackers
            if instance_id not in deleted_ids
        ]
        self.game_state.blockers = {
            blocker_id: [
                attacker_id for attacker_id in attacker_ids if attacker_id not in deleted_ids
            ]
            for blocker_id, attacker_ids in self.game_state.blockers.items()
            if blocker_id not in deleted_ids
        }
        self.game_state.reported_attack_keys = {
            key
            for key in self.game_state.reported_attack_keys
            if not (isinstance(key, tuple) and len(key) > 1 and key[1] in deleted_ids)
        }
        self.game_state.reported_block_pairs = {
            key
            for key in self.game_state.reported_block_pairs
            if not (
                isinstance(key, tuple)
                and (
                    (len(key) > 1 and key[1] in deleted_ids)
                    or (len(key) > 2 and key[2] in deleted_ids)
                )
            )
        }
        self.game_state.seen_instance_ids -= deleted_ids

    def _canonical_instance_id(self, instance_id: Optional[int]) -> Optional[int]:
        """Resolve instance id to canonical root id across ObjectIdChanged events."""
        if instance_id is None:
            return None
        current = int(instance_id)
        seen: Set[int] = set()
        while current in self.game_state.instance_roots and current not in seen:
            seen.add(current)
            parent = self.game_state.instance_roots.get(current)
            if parent is None:
                break
            current = int(parent)
        return current

    def _record_object_id_change(
        self,
        orig_id: Optional[int],
        new_id: Optional[int],
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
    ) -> None:
        """Track object id remaps so cast/resolve stages can be deduped as one spell."""
        if orig_id is None or new_id is None:
            return
        orig_root = self._canonical_instance_id(orig_id) or int(orig_id)
        new_id = int(new_id)
        if self.game_state.instance_roots.get(new_id) != orig_root:
            # Arena can reuse an id whose object it never deleted (an ability
            # whose activation was undone): a snapshot under the new id belongs
            # to that earlier object. Keep only what this message says of it.
            current = (game_objects_by_id or {}).get(new_id)
            if isinstance(current, dict):
                self.game_state.object_snapshots[new_id] = {
                    k: v for k, v in current.items() if v is not None
                }
            else:
                self.game_state.object_snapshots.pop(new_id, None)
        self.game_state.instance_roots[int(orig_id)] = orig_root
        self.game_state.instance_roots[new_id] = orig_root

    def _object_display_name(self, obj: Dict[str, Any], instance_id: Optional[int]) -> str:
        """Return best-effort card/permanent display name for a game object."""
        grp_id = obj.get("grpId") or obj.get("overlayGrpId") or obj.get("objectSourceGrpId")
        if obj.get("type") == "GameObjectType_Ability" and obj.get("objectSourceGrpId"):
            # An ability's grpId is the ability itself ("Card #168506" for
            # Kaito's ninjutsu): name the card it comes from instead.
            grp_id = obj.get("objectSourceGrpId")
        if grp_id:
            name = self._refresh_fallback_name_text(self.card_db.get_card_name(grp_id))
            if name:
                return name
        return f"ID {instance_id}" if instance_id is not None else "Unknown"

    def _stat_label(self, obj: Dict[str, Any], key: str) -> str:
        value = self._extract_stat_value(obj.get(key))
        return "?" if value is None else str(value)

    def _object_pt(self, obj: Dict[str, Any]) -> str:
        """Return creature stats as P/T when available."""
        p = self._extract_stat_value(obj.get("power"))
        t = self._extract_stat_value(obj.get("toughness"))
        if p is not None and t is not None:
            return f"{p}/{t}"
        return "?/?"

    def _object_display_label(self, obj: Dict[str, Any], instance_id: Optional[int] = None) -> str:
        """Return card display text with P/T when the object is a creature."""
        name = self._object_display_name(obj, instance_id)
        if "CardType_Creature" in (obj.get("cardTypes") or []):
            pt = self._object_pt(obj)
            if pt != "?/?":
                return f"{name} ({pt})"
        return name

    @staticmethod
    def _object_identity_tuple(obj: Dict[str, Any]) -> tuple:
        """Return stable identity tuple used to detect permanent identity changes."""
        if not isinstance(obj, dict):
            return ()
        return (
            obj.get("grpId"),
            obj.get("overlayGrpId"),
            obj.get("objectSourceGrpId"),
        )

    def _maybe_log_identity_change(
        self, instance_id: int, previous: Dict[str, Any], current: Dict[str, Any]
    ) -> None:
        """Log when a live permanent changes visible identity, such as copy effects."""
        if not self.game_state.in_match or not previous or not current:
            return

        seat_id = current.get("controllerSeatId")
        if seat_id is None:
            seat_id = current.get("ownerSeatId")
        seat_id = self._normalize_seat_id(seat_id)
        if not self._is_tracked_seat(seat_id):
            return

        for snapshot in (previous, current):
            if snapshot.get("type") == "GameObjectType_Ability" or snapshot.get("isFacedown"):
                return
            if snapshot.get("zoneId") not in (None, self.game_state.battlefield_zone_id or 28):
                return
        prev_identity = self._object_identity_tuple(previous)
        new_identity = self._object_identity_tuple(current)
        if not prev_identity or prev_identity == new_identity:
            return

        prev_name = self._object_display_name(previous, instance_id)
        new_name = self._object_display_name(current, instance_id)
        if (
            not prev_name
            or not new_name
            or prev_name == new_name
            or prev_name.startswith("ID ")
            or new_name.startswith("ID ")
        ):
            return

        current_types = current.get("cardTypes") or []
        previous_types = previous.get("cardTypes") or []
        permanent_types = {
            "CardType_Creature",
            "CardType_Artifact",
            "CardType_Enchantment",
            "CardType_Planeswalker",
            "CardType_Land",
        }
        if not any(
            card_type in permanent_types for card_type in list(current_types) + list(previous_types)
        ):
            return

        dedupe_key = (int(instance_id), new_identity)
        if dedupe_key in self.game_state.logged_identity_changes:
            return
        self.game_state.logged_identity_changes.add(dedupe_key)

        if prev_name in new_name.split(" // "):
            # A Room cast as one door enters as the whole card ("[Unholy Annex]
            # became [Unholy Annex // Ritual Chamber]"): nothing changed in play.
            fact = self._replay_identity_fact(instance_id, current, seat_id)
            if fact is not None:
                self._record_silent_event(fact)
            return

        pt_suffix = ""
        if "CardType_Creature" in current_types:
            pt_suffix = f" ({self._object_pt(current)})"
        turn_override = self._turn_for_seat(seat_id)
        self._flush_pending_turn_header_for_seat(seat_id)
        self._print_event_fact(
            self._format_actor_event(
                "",
                seat_id,
                f"[{prev_name}] became [{new_name}]{pt_suffix}",
                turn_override=turn_override,
            ),
            "ability",
            self._replay_identity_fact(instance_id, current, seat_id),
        )

    @replay_safe()
    def _replay_identity_fact(
        self, instance_id: int, current: Dict[str, Any], seat_id: Optional[int]
    ) -> Optional[ReplayFact]:
        """``identity`` fact for a printed "[A] became [B]" line."""
        replay_capturing = getattr(self, "_replay_capturing", None)
        if replay_capturing is None or not replay_capturing():
            return None
        payload: Dict[str, Any] = {"face_down": bool(current.get("isFacedown"))}
        grp_id = self._replay_card_payload(current, payload)
        payload.pop("token", None)
        power = stat_value(current, "power")
        toughness = stat_value(current, "toughness")
        if "CardType_Creature" in (current.get("cardTypes") or []) and None not in (
            power,
            toughness,
        ):
            payload["power"] = power
            payload["toughness"] = toughness
        return ReplayFact(
            "identity",
            object_id=self._replay_root(instance_id),
            arena_id=grp_id,
            seat_id=seat_id,
            controller_seat=self._normalize_seat_id(current.get("controllerSeatId")) or seat_id,
            payload=payload,
        )

    def _highest_known_creature_snapshot(
        self, seat_id: Optional[int] = None
    ) -> Optional[Dict[str, Any]]:
        """Return highest P/T creature snapshot seen this game (optionally filtered by owner seat)."""
        if seat_id in (1, 2):
            observed = self.game_state.highest_creature_by_seat.get(int(seat_id))
            if isinstance(observed, dict):
                return observed
        best: Optional[Dict[str, Any]] = None
        for instance_id, obj in self.game_state.object_snapshots.items():
            if not isinstance(obj, dict):
                continue
            if seat_id in (1, 2) and obj.get("ownerSeatId") != seat_id:
                continue
            zone_id = obj.get("zoneId")
            if zone_id is not None and zone_id != 28:
                continue
            if obj.get("isFacedown"):
                continue
            card_types = obj.get("cardTypes")
            if isinstance(card_types, list):
                if "CardType_Creature" not in card_types:
                    continue
            else:
                # If card types are missing, skip to avoid false positives.
                continue
            p = self._extract_stat_value(obj.get("power"))
            t = self._extract_stat_value(obj.get("toughness"))
            if p is None or t is None:
                continue
            score = max(p, t)
            if best is None or score > best["score"]:
                best = {
                    "instance_id": instance_id,
                    "name": self._object_display_name(obj, instance_id),
                    "power": p,
                    "toughness": t,
                    "owner_seat": obj.get("ownerSeatId"),
                    "score": score,
                }
        return best

    def _record_observed_creature_snapshot(self, obj: Dict[str, Any]) -> None:
        """Remember the biggest live creature stats observed for a concrete seat."""
        if obj.get("isFacedown"):
            return
        card_types = obj.get("cardTypes")
        if not isinstance(card_types, list) or "CardType_Creature" not in card_types:
            return
        owner_seat = self._normalize_seat_id(obj.get("ownerSeatId"))
        if owner_seat not in (1, 2):
            return
        power = self._extract_stat_value(obj.get("power"))
        toughness = self._extract_stat_value(obj.get("toughness"))
        if power is None or toughness is None:
            return

        score = max(power, toughness)
        instance_id = obj.get("instanceId")
        candidate = {
            "instance_id": instance_id,
            "name": self._object_display_name(obj, instance_id),
            "power": power,
            "toughness": toughness,
            "owner_seat": owner_seat,
            "score": score,
        }
        best = self.game_state.highest_creature_by_seat.get(owner_seat)
        if best is None or score > best.get("score", -1):
            self.game_state.highest_creature_by_seat[owner_seat] = candidate

    def _observe_battlefield_creatures(self, data: Dict[str, Any]) -> None:
        """Track highest observed live battlefield creature stats by seat."""
        zones = data.get("zones", [])
        if not isinstance(zones, list):
            return
        battlefield_zone_ids = {
            zone.get("zoneId")
            for zone in zones
            if isinstance(zone, dict)
            and zone.get("type") == "ZoneType_Battlefield"
            and zone.get("zoneId") is not None
        }
        if not battlefield_zone_ids:
            return

        for obj in data.get("gameObjects", []) or []:
            if not isinstance(obj, dict):
                continue
            if obj.get("zoneId") not in battlefield_zone_ids:
                continue
            self._record_observed_creature_snapshot(obj)

    def _seat_stats(self, seat_id: Optional[int]) -> Optional[Dict[str, int]]:
        """Return mutable per-seat stats dict when seat is known."""
        if seat_id not in (1, 2):
            return None
        return self.game_state.match_stats[int(seat_id)]

    def _observe_player_poison(self, players: Optional[List[Dict[str, Any]]]) -> None:
        """Track each seat's poison total from the GRE player state.

        Arena omits zero-default fields, so the poison field only appears once
        a player actually has counters. Poison effectively never decreases
        (proliferate only adds), so the highest observed value IS the number
        of counters added. Field-name candidates cover protocol drift.
        """
        for player in players or []:
            if not isinstance(player, dict):
                continue
            stats = self._seat_stats(self._normalize_seat_id(player.get("systemSeatNumber")))
            if stats is None:
                continue
            for key in ("poisonCounters", "poisonCount", "poison"):
                value = player.get(key)
                if isinstance(value, int) and value > stats.get("poison_added", 0):
                    stats["poison_added"] = value
                    break

    def _observe_player_mulligans(self, players: Optional[List[Dict[str, Any]]]) -> None:
        """Track each seat's mulligan count from the GRE player state.

        Arena reports players[].mulliganCount for BOTH seats, so this is how
        the opponent's mulligans become known. The field is omitted while it
        is 0, so any seat present in the payload counts as observed; the
        count only ever grows within a game, so keep the highest value.
        """
        by_seat = self.game_state.mulligan_count_by_seat
        for player in players or []:
            if not isinstance(player, dict):
                continue
            seat_id = self._normalize_seat_id(player.get("systemSeatNumber"))
            if seat_id is None:
                continue
            value = player.get("mulliganCount")
            count = value if isinstance(value, int) and value > 0 else 0
            by_seat[int(seat_id)] = max(by_seat.get(int(seat_id), 0), count)
            observe_mulligan = getattr(self, "_replay_observe_mulligan", None)
            if count and observe_mulligan is not None:
                observe_mulligan(int(seat_id), count)

    def _opponent_mulligan_count(self) -> Optional[int]:
        """The opponent's mulligans for this game, or None when Arena never
        reported their seat (old logs, or a game that ended before the first
        player-state payload)."""
        seat_id = self.game_state.opponent_seat_id
        if seat_id is None:
            return None
        return self.game_state.mulligan_count_by_seat.get(int(seat_id))

    def _card_roles(self, grp_id):
        """Removal/wipe/bounce roles for a card, classified from rules text."""
        classifier = getattr(self, "_removal_classifier", None)
        if classifier is None:
            from .removal_classifier import RemovalClassifier

            classifier = RemovalClassifier(self.card_db)
            self._removal_classifier = classifier
        return classifier.roles_for(grp_id)

    @staticmethod
    def _zone_index(data: Dict[str, Any]) -> Dict[int, Dict[str, Any]]:
        """Map zone id to zone payload for the current update."""
        zones = data.get("zones", [])
        if not isinstance(zones, list):
            return {}
        return {
            int(zone.get("zoneId")): zone
            for zone in zones
            if isinstance(zone, dict) and zone.get("zoneId") is not None
        }

    def _observe_library_sizes(self, data: Dict[str, Any]) -> None:
        """Record each seat's library size from the zone list (Arena lists the
        hidden objects by instance id, so the count is exact)."""
        zones = data.get("zones", [])
        if not isinstance(zones, list):
            return
        for zone in zones:
            if not isinstance(zone, dict) or zone.get("type") != "ZoneType_Library":
                continue
            owner_seat = self._normalize_seat_id(zone.get("ownerSeatId"))
            obj_ids = zone.get("objectInstanceIds", [])
            if owner_seat not in (1, 2) or not isinstance(obj_ids, list):
                continue
            g = self.game_state
            if owner_seat == g.opponent_seat_id and (
                owner_seat in g.library_stale_seats
                or g.library_size_by_seat.get(owner_seat) != len(obj_ids)
            ):
                self._live_status_dirty = True
            g.library_size_by_seat[int(owner_seat)] = len(obj_ids)
            g.library_stale_seats.discard(int(owner_seat))
            g.library_ids_by_seat[int(owner_seat)] = frozenset(
                int(obj_id) for obj_id in obj_ids if isinstance(obj_id, int)
            )
            if zone.get("zoneId") is not None:
                g.library_zone_by_seat[int(owner_seat)] = int(zone["zoneId"])
            if owner_seat == g.player_seat_id and g.library_log_gap:
                # The size is current again; what the summary hid now shows
                # as cards the overlay cannot place (build_overlay_state).
                g.library_log_gap = False
                self._live_status_dirty = True

    def _note_summarized_message(self) -> None:
        """Arena logged a message as "Message summarized because ..." (over
        50 objects or annotations, e.g. half a library milled at once): no
        zones, objects or annotations reach the log. Until Arena next lists
        the player's library the overlay may be showing cards that are gone."""
        g = self.game_state
        if not g.in_match or g.match_complete or g.player_seat_id is None:
            return
        self._capture_issue("summarized")
        # Either library may have changed unseen (saved as unknown at game end
        # unless Arena lists it again first).
        g.library_stale_seats.update((1, 2))
        g.overlay_zones.clear()
        self._live_status_dirty = True
        if g.library_log_gap:
            return
        g.library_log_gap = True
        self._live_status_dirty = True

    def _observe_library_reveal(self, game_objects: Any) -> None:
        """Take the player's library from a message that shows all of it.

        A search ("search your library for ...") sends every library card
        to its owner as an object in the library zone. That is the exact
        library, so it replaces the running count: whatever left unseen
        before it (a mill Arena only summarized, a face-down exile) stops
        mattering. Runs after the message's own zone transfers, which the
        objects already reflect. A partial look (scry, top-N) matches fewer
        ids than the library holds and is ignored."""
        g = self.game_state
        seat = g.player_seat_id
        if seat is None or (g.turn_number or 0) < 1 or not isinstance(game_objects, list):
            return
        zone_id = g.library_zone_by_seat.get(int(seat))
        library_ids = g.library_ids_by_seat.get(int(seat))
        if zone_id is None or not library_ids:
            return
        shown: Dict[int, Dict[str, Any]] = {}
        for obj in game_objects:
            if not isinstance(obj, dict) or obj.get("zoneId") != zone_id:
                continue
            instance_id = obj.get("instanceId")
            if isinstance(instance_id, int) and obj.get("grpId"):
                shown[instance_id] = obj
        if not shown or set(shown) != set(library_ids):
            return
        snapshot: Dict[str, int] = {}
        for obj in shown.values():
            name = str(self._card_name_from_game_object(obj) or "").strip()
            if not name or name.startswith("Card #"):
                continue
            snapshot[name] = snapshot.get(name, 0) + 1
        g.library_snapshot = snapshot
        g.library_departures = {}
        g.library_returns = {}
        g.library_log_gap = False
        self._live_status_dirty = True

    def _observe_library_zone_transfer(
        self,
        card_obj: Optional[Dict[str, Any]],
        annotation: Optional[Dict[str, Any]],
        zones_by_id: Optional[Dict[int, Dict[str, Any]]],
        zone_src: Optional[int],
        zone_dest: Optional[int],
    ) -> None:
        """Count a card leaving or re-entering the PLAYER's library — the
        overlay's copies-left math. Runs before the category-specific
        handlers so draws, mills, tutors, ramp, exile-from-library, bounce
        to library and shuffle-backs all land in one place. Pre-game traffic
        (the mulligan re-deals and bottoms) is skipped: the kept opening hand
        is the overlay's starting point."""
        g = self.game_state
        if not g.opening_hand_capture_closed or g.player_seat_id is None:
            return
        if (g.turn_number or 0) < 1:
            # Still pre-game: the London-mulligan bottom arrives as a Put
            # into the library after the kept hand is finalized, and the
            # kept hand already excludes it.
            return
        if not isinstance(card_obj, dict) or not zones_by_id:
            return
        src = zones_by_id.get(int(zone_src)) if zone_src is not None else None
        dest = zones_by_id.get(int(zone_dest)) if zone_dest is not None else None

        def is_player_library(zone: Any) -> bool:
            return (
                isinstance(zone, dict)
                and zone.get("type") == "ZoneType_Library"
                and self._normalize_seat_id(zone.get("ownerSeatId")) == g.player_seat_id
            )

        leaving = is_player_library(src)
        entering = is_player_library(dest)
        if leaving == entering:
            return
        key = None
        if isinstance(annotation, dict) and annotation.get("id") is not None:
            key = (int(annotation["id"]), int(card_obj.get("instanceId") or 0))
            if key in g.library_seen_annotations:
                return
        name = str(self._card_name_from_game_object(card_obj) or "").strip()
        if not name or name.startswith("Card #"):
            return
        if key is not None:
            g.library_seen_annotations.add(key)
        # Arena can batch the London bottom with turn 1 upkeep. That Put
        # is by the seat itself. A spell's put-back still counts on turn 1.
        if (
            entering
            and g.turn_number == 1
            and g.mulligan_count
            and isinstance(src, dict)
            and src.get("type") == "ZoneType_Hand"
            and isinstance(annotation, dict)
            and annotation.get("affectorId") == g.player_seat_id
            and self._annotation_category(annotation) == "Put"
        ):
            return
        bucket = g.library_departures if leaving else g.library_returns
        bucket[name] = bucket.get(name, 0) + 1

    def _extract_hand_sizes(self, data: Dict[str, Any]) -> Dict[int, int]:
        """Return visible hand sizes by seat from the current state packet."""
        sizes: Dict[int, int] = {}
        zones = data.get("zones", [])
        if not isinstance(zones, list):
            return sizes
        for zone in zones:
            if not isinstance(zone, dict) or zone.get("type") != "ZoneType_Hand":
                continue
            owner_seat = self._normalize_seat_id(zone.get("ownerSeatId"))
            obj_ids = zone.get("objectInstanceIds", [])
            if owner_seat not in (1, 2) or not isinstance(obj_ids, list):
                continue
            sizes[int(owner_seat)] = len(obj_ids)
            # Replay: remember which instance ids sit in each hand.
            record_hand_ids = getattr(self, "_replay_record_hand_ids", None)
            if record_hand_ids is not None:
                record_hand_ids(int(owner_seat), obj_ids)
        return sizes

    def _resolve_zone_transfer_seat(
        self,
        *,
        card_obj: Optional[Dict[str, Any]] = None,
        annotation: Optional[Dict[str, Any]] = None,
        game_objects_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
        zone_src: Optional[int] = None,
        zone_dest: Optional[int] = None,
        zones_by_id: Optional[Dict[int, Dict[str, Any]]] = None,
        prefer_controller: bool = False,
    ) -> Optional[int]:
        """Infer which seat owns/controls a zone transfer event."""
        if isinstance(card_obj, dict):
            if prefer_controller:
                controller_seat = self._normalize_seat_id(card_obj.get("controllerSeatId"))
                if self._is_tracked_seat(controller_seat):
                    return controller_seat
            owner_seat = self._normalize_seat_id(card_obj.get("ownerSeatId"))
            if self._is_tracked_seat(owner_seat):
                return owner_seat

        for zone_id in (zone_src, zone_dest):
            zone = (zones_by_id or {}).get(int(zone_id)) if zone_id is not None else None
            if not isinstance(zone, dict):
                continue
            owner_seat = self._normalize_seat_id(zone.get("ownerSeatId"))
            if self._is_tracked_seat(owner_seat):
                return owner_seat

        if annotation is not None:
            return self._annotation_actor_seat(annotation, game_objects_by_id or {})
        return None

    def _note_choice_result(
        self, affector_id: Optional[int], details: List[Dict[str, Any]]
    ) -> None:
        """Remember an object that chose a basic land type (Multiversal Passage).

        Arena logs ``ChoiceResult`` from the choosing object with
        ``Choice_Domain`` 9 for basic land types, before the land enters; the
        entering object then carries the chosen type in its ``subtypes``.
        """
        if not isinstance(affector_id, int):
            return
        for detail in details or []:
            if (
                detail.get("key") == "Choice_Domain"
                and _first_int(detail) == CHOICE_DOMAIN_LAND_TYPE
            ):
                self.game_state.land_type_choosers.add(affector_id)
                return

    def _chosen_land_type(self, card_obj: Optional[Dict[str, Any]]) -> Optional[str]:
        """The basic land type an object chose as it entered ("Mountain"), or None."""
        if not isinstance(card_obj, dict):
            return None
        if card_obj.get("instanceId") not in self.game_state.land_type_choosers:
            return None
        chosen = [
            name
            for name in (str(t).replace("SubType_", "") for t in card_obj.get("subtypes") or [])
            if name in BASIC_LAND_TYPES
        ]
        return " ".join(chosen) or None

    def _format_card_type(self, card_types: List[str]) -> str:
        """Format card types for display."""
        if not card_types:
            return "Card"

        # Clean up and prioritize card types
        types = [t.replace("CardType_", "") for t in card_types]

        # Show main types
        main_types = []
        for t in [
            "Creature",
            "Instant",
            "Sorcery",
            "Enchantment",
            "Artifact",
            "Planeswalker",
            "Land",
        ]:
            if t in types:
                main_types.append(t)

        return ", ".join(main_types) if main_types else "Card"

    def _get_card_type_category(self, card_types: List[str]) -> str:
        """Return a single category for breakdown: Land, Creature, Instant, Sorcery, Enchantment, Artifact, Planeswalker, or Other."""
        if not card_types:
            return "Other"
        types = [t.replace("CardType_", "") for t in card_types]
        for cat in [
            "Land",
            "Creature",
            "Instant",
            "Sorcery",
            "Enchantment",
            "Artifact",
            "Planeswalker",
        ]:
            if cat in types:
                return cat
        return "Other"
