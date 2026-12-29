"""Replay observations independent of printed actions and card-specific rules."""

from __future__ import annotations

from .annotations import AnnotationDetails
from .replay_capture import ReplayFact, replay_safe


class ReplayFidelityMixin:
    @replay_safe()
    def _replay_cast_request(self, payload):
        """Client actions describe intent only. Wait for a summary and a matching result."""
        state = self._replay_state()
        state.cast_request = None
        actions = (payload.get("performActionResp") or {}).get("actions") or []
        casts = [a for a in actions if a.get("actionType") == "ActionType_Cast"]
        if len(casts) != 1:
            return
        state.cast_gap = None
        action = casts[0]
        origin = action.get("instanceId")
        root = self._replay_root(origin)
        grp = action.get("grpId")
        if state.zone_of.get(root) == "exile" and grp and state.latest.get(root) == origin:
            state.cast_request = (origin, root, grp, self.game_state.turn_number)

    @replay_safe()
    def _replay_summary(self):
        state = self._replay_state()
        if state.cast_request:
            state.cast_gap = (state.cast_request, 6)
        state.cast_request = None

    @replay_safe()
    def _replay_check_gap(self, data, zones, snapshots):
        state = self._replay_state()
        state.cast_request = state.resolving = None
        if not state.cast_gap:
            return
        request, left = state.cast_gap
        origin, root, grp, turn = request
        state.cast_gap = None
        if (
            not left
            or turn
            != ((data.get("turnInfo") or {}).get("turnNumber") or self.game_state.turn_number)
            or data.get("type") == "GameStateType_Full"
            or state.zone_of.get(root) != "exile"
            or any(
                z.get("type") == "ZoneType_Exile" and origin in (z.get("objectInstanceIds") or [])
                for z in zones.values()
            )
        ):
            return
        state.cast_gap = (request, left - 1)
        # A missing stack update can leave a permanent apparently untapped
        # both before and after a real untap. Keep Arena's explicit effect.
        complete = {}
        deleted = {}
        for ann in data.get("annotations") or []:
            kinds = ann.get("type") or []
            affected = ann.get("affectedIds") or []
            if "AnnotationType_TappedUntappedPermanent" in kinds and any(
                d.get("key") == "tapped" and d.get("valueInt32") == [0]
                for d in ann.get("details") or []
            ):
                for iid in affected:
                    obj = self._replay_root(iid)
                    snapshot = snapshots.get(iid) or {}
                    seat = self._normalize_seat_id(
                        snapshot.get("controllerSeatId") or snapshot.get("ownerSeatId")
                    )
                    if (
                        state.zone_of.get(obj) == "battlefield"
                        and seat
                        and not snapshot.get("isTapped")
                        and snapshot.get("zoneId") == (self.game_state.battlefield_zone_id or 28)
                    ):
                        state.tapped.discard(obj)
                        pending = state.pending_untaps.setdefault(seat, [])
                        if obj not in pending:
                            pending.append(obj)
            elif "AnnotationType_ResolutionComplete" in kinds:
                complete[ann.get("affectorId")] = AnnotationDetails.from_annotation(ann).grpid
            elif "AnnotationType_AbilityInstanceDeleted" in kinds:
                for ability in affected:
                    deleted[ability] = ann.get("affectorId")
        if len(complete) != 1:
            return
        ability, ability_id = next(iter(complete.items()))
        source = deleted.get(ability)
        if (
            not source
            or not ability_id
            or not any(
                z.get("type") == "ZoneType_Stack" and source in (z.get("objectInstanceIds") or [])
                for z in zones.values()
            )
        ):
            return
        text = self.card_db.get_card_ability_text(grp, ability_id)
        if self.card_db.is_activated_ability(ability_id) is False:
            state.resolving = {
                "source": source,
                "ability": ability_id,
                "text": self._normalize_ability_text(text) or "Triggered ability",
            }

    @replay_safe()
    def _replay_confirm_cast(self, instance, root, grp, controller, payload):
        state = self._replay_state()
        if not state.cast_gap:
            return
        (origin, old, expected, _), _left = state.cast_gap
        if controller != self.game_state.player_seat_id or grp != expected:
            return
        state.cast_gap = None
        if (
            instance == root
            and root not in state.zone_of
            and state.zone_of.get(old) == "exile"
            and state.latest.get(old) == origin
        ):
            payload["cast_origin"] = old

    @replay_safe()
    def _replay_payment(self, source, color, objects):
        if source in (None, 1, 2) or type(color) is not int or not self._replay_capturing():
            return
        obj = self._lookup_object(source, objects)
        if not obj or obj.get("visibility") != "Visibility_Public" or obj.get("isFacedown"):
            return
        root = self._replay_root(source)
        state = self._replay_state()
        if root is not None and state.zone_of.get(root) == "battlefield":
            state.payments.setdefault(root, []).append(color)

    @replay_safe()
    def _replay_face(self, state, root, obj, seat):
        """Keep the physical card and its current appearance separate."""
        base = obj.get("grpId")
        types = obj.get("cardTypes")
        if (
            not base
            or not types
            or obj.get("isFacedown")
            or obj.get("visibility") != "Visibility_Public"
            or not self._replay_capturing()
        ):
            return
        previous = state.faces.get(root)
        # A partial snapshot with no overlay field is not a confirmed reversion.
        if previous and previous[0] == base and previous[1] != base and "overlayGrpId" not in obj:
            return
        overlay = obj.get("overlayGrpId") or base
        current = (base, overlay, tuple(sorted(types)))
        state.faces[root] = current
        if current == previous:
            return
        # Changes of the printed face itself already have an identity row.
        if overlay == base and (previous is None or previous[0] != base):
            return
        if state.zone_of.get(root) != "battlefield":
            return
        payload = {"types": [t.removeprefix("CardType_") for t in types]}
        self._replay_card_payload(dict(obj, grpId=overlay), payload)
        if overlay != base:
            payload.update(base_id=base, base_name=self.card_db.get_card_name(base))
        # The identity event carries the new totals, including zero.
        state.pt.pop(root, None)
        self._record_silent_event(
            ReplayFact(
                "identity",
                object_id=root,
                arena_id=overlay,
                seat_id=seat,
                controller_seat=seat,
                payload=payload,
            )
        )

    @replay_safe()
    def _replay_ability_detail(self, state, root, ids, previous, payload):
        """Look up only changed abilities, once per ID. Unknown text stays unknown."""
        initial = state.initial_abilities.setdefault(root, ids)
        if previous is None:
            return
        added = set(ids) - set(previous)
        lost = set(previous) - set(ids)
        cache = self.__dict__.setdefault("_replay_ability_texts", {})
        for aid in added | lost:
            if aid not in cache:
                lookup = getattr(self.card_db, "get_ability_text", None)
                cache[aid] = self._normalize_ability_text(lookup(aid)) if lookup else ""
        for key, changed in (("gained", added), ("lost", lost)):
            texts = [cache[i] for i in sorted(changed) if cache[i] and len(cache[i]) <= 160]
            if texts:
                payload[key] = texts
        extra = [
            cache[i]
            for i in ids
            if i not in initial and cache.get(i) and self._is_mana_ability_text(cache[i])
        ]
        if extra:
            payload["mana_options"] = extra
