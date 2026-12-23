"""Cards revealed without moving: a hand shown to Stinging Vitriol or Duress.

Arena reveals through proxy objects (``GameObjectType_RevealedCard``), one
``RevealedCardCreated`` annotation each, sitting in the zone of the card they
show. The replay already records them; this prints one line per message:
"Opponent: revealed [A], [B] from hand". Your own hand revealed to the
opponent arrives without card names and prints nothing.
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Dict, List, Optional

from .annotations import AnnotationDetails
from .revealed_cards import is_known_card_name


class TrackerRevealsMixin:
    """Console lines for revealed cards."""

    def _movement_category(self, move, zones):
        """A new category can still describe a known physical movement."""
        category = move.category
        if (
            not self._known_zone_transfer_category(category)
            and self._replay_zone_name(move.zone_src, zones) == "battlefield"
            and self._replay_zone_name(move.zone_dest, zones) == "hand"
        ):
            return "Return"
        return category

    def _return_departures(self, annotations, objects, zones) -> Dict[int, dict]:
        """Pair visible battlefield departures with their new hand ids for this batch only.

        Arena can omit the destination object and supply a reveal proxy instead.
        Never install that identity in a hand snapshot or reuse it on another move.
        """
        returns = [
            a
            for a in annotations
            if "AnnotationType_ZoneTransfer" in (a.get("type") or [])
            and self._movement_category(AnnotationDetails.from_annotation(a), zones) == "Return"
            and a.get("affectedIds")
        ]
        if not returns:
            return {}
        departures = {}
        for ann in annotations:
            if "AnnotationType_ObjectIdChanged" in (ann.get("type") or []):
                ids = AnnotationDetails.from_annotation(ann)
                departures[ids.new_instance_id] = objects.get(ids.orig_instance_id)
        cards = {}
        proxies = Counter()
        # A double-faced permanent can return on its other face. Only a
        # same-batch reveal to the local seat can identify that face.
        faces = {}
        for a in annotations:
            if "AnnotationType_RevealedCardCreated" not in (a.get("type") or []):
                continue
            for proxy_id in a.get("affectedIds") or []:
                proxy = objects.get(proxy_id) or {}
                other = proxy.get("othersideGrpId")
                if (
                    other
                    and proxy.get("grpId")
                    and proxy.get("type") == "GameObjectType_RevealedCard"
                    and not proxy.get("isFacedown")
                    and (
                        proxy.get("visibility") == "Visibility_Public"
                        or (
                            proxy.get("visibility") == "Visibility_Private"
                            and self._is_tracked_seat(self.game_state.player_seat_id)
                            and isinstance(proxy.get("viewers"), list)
                            and self.game_state.player_seat_id in proxy["viewers"]
                        )
                    )
                ):
                    key = proxy.get("ownerSeatId"), proxy.get("zoneId"), other
                    faces.setdefault(key, []).append((proxy_id, proxy))
        paired = set()
        for ann in returns:
            move = AnnotationDetails.from_annotation(ann)
            new = ann["affectedIds"][0]
            old = departures.get(new)
            if not old or self._replay_zone_name(move.zone_src, zones) != "battlefield":
                continue
            if self._replay_zone_name(move.zone_dest, zones) != "hand":
                continue
            owner = old.get("ownerSeatId")
            if old.get("isFacedown") or old.get("visibility") == "Visibility_Hidden":
                cards[new] = {"ownerSeatId": owner, "controllerSeatId": owner, "isFacedown": True}
                continue
            grp = old.get("grpId")
            if (
                old.get("visibility") != "Visibility_Public"
                or not grp
                or not self._is_tracked_seat(owner)
                or old.get("type") != "GameObjectType_Card"
            ):
                continue
            candidates = faces.get((owner, move.zone_dest, grp))
            destination = (objects.get(new) or {}).get("grpId")
            if (
                candidates
                and old.get("othersideGrpId") == candidates[-1][1]["grpId"]
                and destination in (None, 0, old["othersideGrpId"])
            ):
                proxy_id, face = candidates.pop()
                paired.add(proxy_id)
                grp = face["grpId"]
                # Keep the permanent's battlefield types for bounce statistics.
                old = dict(
                    old,
                    grpId=grp,
                    returned_from=old["grpId"],
                    departure_types=old.get("cardTypes"),
                    cardTypes=face.get("cardTypes"),
                    power=face.get("power"),
                    toughness=face.get("toughness"),
                )
            if destination not in (None, 0, grp):
                continue
            cards[new] = dict(old, instanceId=new, zoneId=move.zone_dest, controllerSeatId=owner)
            if "returned_from" not in old:
                proxies[owner, move.zone_dest, grp] += 1

        # Consume at most one matching proxy per return, independent of order.
        # Keep unrelated hand reveals in the same message, including other copies.
        if proxies or paired:
            for index in range(len(annotations) - 1, -1, -1):
                ann = annotations[index]
                if "AnnotationType_RevealedCardCreated" not in (ann.get("type") or []):
                    continue
                ids = ann.get("affectedIds") or []
                if len(ids) != 1:
                    continue
                if ids[0] in paired:
                    annotations.pop(index)
                    continue
                proxy = objects.get(ids[0]) or {}
                key = (proxy.get("ownerSeatId"), proxy.get("zoneId"), proxy.get("grpId"))
                if proxy.get("type") == "GameObjectType_RevealedCard" and proxies[key]:
                    proxies[key] -= 1
                    annotations.pop(index)
        return cards

    def _note_revealed_cards(
        self, affected_ids: List[Any], game_objects_by_id: Dict[int, Dict[str, Any]]
    ) -> None:
        """Buffer this message's reveals; ``_flush_revealed_cards`` prints them."""
        pending = getattr(self, "_pending_reveals", None)
        if pending is None:
            pending = self._pending_reveals = []
        for raw_id in affected_ids or []:
            try:
                instance_id = int(raw_id)
            except (TypeError, ValueError):
                continue
            if instance_id in self.game_state.logged_reveal_ids:
                continue
            # A reused ID or an old viewer list is not evidence of a reveal.
            obj = game_objects_by_id.get(instance_id) or {}
            seat = self._normalize_seat_id(obj.get("ownerSeatId"))
            grp_id = obj.get("grpId")
            if (
                not self._is_tracked_seat(seat)
                or not isinstance(grp_id, int)
                or grp_id <= 0
                or obj.get("isFacedown")
                or obj.get("visibility") == "Visibility_Hidden"
            ):
                continue
            if obj.get("visibility") == "Visibility_Private":
                viewers = obj.get("viewers")
                player = self.game_state.player_seat_id
                if (
                    obj.get("type") != "GameObjectType_RevealedCard"
                    or not self._is_tracked_seat(player)
                    or not isinstance(viewers, list)
                    or player not in viewers
                ):
                    continue
                # Private to us. Only this reveal may use the face. Do not
                # change the original object or weaken normal move filtering.
                obj = dict(obj)
                obj.pop("visibility")
            self.game_state.logged_reveal_ids.add(instance_id)
            self._replay_reveal(instance_id, obj)
            name = self.card_db.get_card_name(grp_id)
            if is_known_card_name(name):
                pending.append((seat, obj.get("zoneId"), name))

    def _flush_revealed_cards(self, zones_by_id: Optional[Dict[int, Dict[str, Any]]]) -> None:
        """Print one line per seat and zone for the reveals buffered this message."""
        pending = getattr(self, "_pending_reveals", None)
        if not pending:
            return
        self._pending_reveals = []
        groups: Dict[tuple, List[str]] = {}
        for seat, zone_id, name in pending:
            groups.setdefault((seat, zone_id), []).append(f"[{name}]")
        event_turn = self.game_state.turn_number if self.game_state.turn_number > 0 else None
        for (seat, zone_id), names in groups.items():
            zone = self._replay_zone_name(zone_id, zones_by_id)
            where = f" from {zone}" if zone in ("hand", "library", "graveyard", "exile") else ""
            self._flush_pending_turn_header_for_seat(seat)
            self._print_event(
                self._format_actor_event(
                    "", seat, f"revealed {', '.join(names)}{where}", turn_override=event_turn
                ),
                "zone",
            )
