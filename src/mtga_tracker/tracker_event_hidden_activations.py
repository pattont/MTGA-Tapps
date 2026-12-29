"""The player's activation whose reply Arena logged only as a summary.

Cracking your own fetch land (Flooded Strand, Prismatic Vista, Evolving Wilds)
makes Arena answer the activation with one event holding the ability, the tap,
the life paid, the sacrifice and a search that shows the player's whole
library. Over 50 objects, so the log keeps only "Message summarized because
..." and none of it reached the tracker: no activation line, the land never
left the battlefield in the replay, and the fetch's life merged into the next
life change (issue #69). An opponent's fetch shows us no library and logs in
full.

The client's own request is logged before the reply
(``PerformActionResp`` with ``ActionType_Activate``: the card and the ability),
and the next game-state message shows what came of it: the card gone from the
battlefield listing, or the ability (an id no message introduced) resolving.
Only observed effects are restored. An old ID in limbo establishes a
departure but does not identify the new object's zone or prove sacrifice.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from .replay_capture import ReplayFact

HIDDEN_ACTIVATION_MESSAGES = 4


def _types(annotation: Dict[str, Any]) -> List[str]:
    kinds = annotation.get("type") or []
    return kinds if isinstance(kinds, list) else [kinds]


def _detail(annotation: Dict[str, Any], key: str) -> Optional[int]:
    for detail in annotation.get("details") or []:
        if isinstance(detail, dict) and detail.get("key") == key:
            values = detail.get("valueInt32") or []
            if isinstance(values, list) and values and isinstance(values[0], int):
                return int(values[0])
    return None


class TrackerHiddenActivationsMixin:
    """Recover the player's activation from a summarized reply."""

    def _note_client_activation(self, payload: Dict[str, Any]) -> None:
        """Remember the ability the player just asked Arena to activate."""
        actions = (payload.get("performActionResp") or {}).get("actions")
        g = self.game_state
        g.client_activation = None
        for action in actions if isinstance(actions, list) else []:
            if not isinstance(action, dict) or action.get("actionType") != "ActionType_Activate":
                continue
            instance_id = action.get("instanceId")
            ability_grp_id = action.get("abilityGrpId")
            if isinstance(instance_id, int) and isinstance(ability_grp_id, int):
                g.client_activation = {
                    "instance_id": instance_id,
                    "grp_id": action.get("grpId"),
                    "ability_grp_id": ability_grp_id,
                }
                return

    def _note_summarized_reply(self) -> None:
        """The reply to the player's last request was only summarized."""
        g = self.game_state
        self._replay_summary()
        if g.client_activation is not None and g.in_match and not g.match_complete:
            g.hidden_activation = g.client_activation
        g.client_activation = None

    def _reveal_hidden_activation(self, data: Dict[str, Any]) -> None:
        """Write a summarized activation once the next game-state message shows it.

        Runs before the message's life totals and annotations, so the life it
        paid prints apart from the message's own life change and the ability's
        moves name the card as their source. A game-state message after the
        player's request means the reply was logged in full (the normal path
        handled it). After a summary, messages that show nothing (a prompt
        between the search and its answer: pay 2 life for Steam Vents?) keep
        the wait; the card still listed on the battlefield, a new turn or
        ``HIDDEN_ACTIVATION_MESSAGES`` messages end it.
        """
        g = self.game_state
        g.client_activation = None
        hidden, g.hidden_activation = g.hidden_activation, None
        if not hidden or g.player_seat_id is None:
            return
        if self._hidden_activation_shown(hidden, data):
            return
        hidden["seen"] = int(hidden.get("seen", 0)) + 1
        turn = (data.get("turnInfo") or {}).get("turnNumber")
        if (
            hidden["seen"] < HIDDEN_ACTIVATION_MESSAGES
            and turn in (None, g.turn_number)
            and self._listed_on_battlefield(data, int(hidden["instance_id"])) is not True
        ):
            g.hidden_activation = hidden

    def _hidden_activation_shown(self, hidden: Dict[str, Any], data: Dict[str, Any]) -> bool:
        """Write the activation when this message shows it; True when written or
        when it can never be written (the card is unknown or not the player's)."""
        g = self.game_state
        source_id = int(hidden["instance_id"])
        ability_grp_id = int(hidden["ability_grp_id"])
        source = self._lookup_object(source_id)
        grp_id = source.get("grpId")
        if not grp_id or (hidden.get("grp_id") and int(hidden["grp_id"]) != int(grp_id)):
            return True
        seat = g.player_seat_id
        controller = source.get("controllerSeatId") or source.get("ownerSeatId")
        if self._normalize_seat_id(controller) != seat:
            return True
        if (data.get("turnInfo") or {}).get("turnNumber") not in (None, g.turn_number):
            return True
        departed = self._listed_on_battlefield(data, source_id) is False
        ability_id = self._hidden_ability_id(data, source_id, ability_grp_id)
        annotations = data.get("annotations") or []
        # A summarized search can show the selected card and retire the
        # source before Arena identifies its ability. Require both observations.
        retired = any(
            z.get("type") == "ZoneType_Limbo" and source_id in (z.get("objectInstanceIds") or [])
            for z in data.get("zones") or []
        )
        if not ability_id and departed and retired:
            moves = {
                a.get("affectorId")
                for a in annotations
                if "AnnotationType_ZoneTransfer" in _types(a)
                and self._replay_zone_name(_detail(a, "zone_src")) == "library"
                and self._replay_zone_name(_detail(a, "zone_dest")) == "battlefield"
            }
            if len(moves) == 1:
                candidate = moves.pop()
                if (
                    isinstance(candidate, int)
                    and candidate > 2
                    and candidate not in g.ability_instance_sources
                    and candidate not in g.deleted_ability_sources
                    and candidate not in g.instance_roots
                    and candidate not in g.object_snapshots
                    and not any(
                        o.get("instanceId") == candidate for o in data.get("gameObjects") or []
                    )
                ):
                    ability_id = candidate
        if not ability_id:
            return any("AnnotationType_UserActionTaken" in _types(a) for a in annotations)
        g.ability_instance_sources[ability_id] = source_id
        self._emit_stack_ability(ability_id, seat, ability_grp_id, source, activated=True)
        if (
            departed
            and retired
            and not any(
                _detail(a, "orig_id") == source_id or source_id in (a.get("affectedIds") or [])
                for a in annotations
            )
        ):
            payload = {"reason": "unknown", "inferred": True}
            arena_id = self._replay_card_payload(source, payload)
            fact = ReplayFact(
                "move",
                object_id=self._replay_root(source_id),
                arena_id=arena_id,
                seat_id=source.get("ownerSeatId") or seat,
                controller_seat=seat,
                zone_from="battlefield",
                zone_to="limbo",
                payload=payload,
            )
            self._record_silent_event(fact)
            self._replay_note_move(self._replay_state(), fact)
        # The ordinary life reader owns the authoritative total. Any
        # unexplained part of a drop cannot safely be counted as payment.
        for player in data.get("players") or []:
            total = player.get("lifeTotal")
            if (
                player.get("systemSeatNumber") == seat
                and isinstance(total, int)
                and isinstance(g.player_life, int)
            ):
                known = sum(
                    _detail(a, "life") or 0
                    for a in annotations
                    if "AnnotationType_ModifiedLife" in _types(a)
                    and seat in (a.get("affectedIds") or [])
                )
                if total < g.player_life + known:
                    self._seat_stats(seat)["life_paid_unknown"] = True
        return True

    @staticmethod
    def _listed_on_battlefield(data: Dict[str, Any], instance_id: int) -> Optional[bool]:
        """Whether this message lists the object on the battlefield; None when it
        lists no battlefield. An old id moved to Limbo has left its zone."""
        found: Optional[bool] = None
        for zone in data.get("zones") or []:
            if not isinstance(zone, dict):
                continue
            ids = zone.get("objectInstanceIds") or []
            if zone.get("type") == "ZoneType_Battlefield":
                found = instance_id in ids if found is None else found and instance_id in ids
            elif zone.get("type") == "ZoneType_Limbo" and instance_id in ids:
                return False
        return found

    def _hidden_ability_id(
        self,
        data: Dict[str, Any],
        source_id: int,
        ability_grp_id: int,
    ) -> Optional[int]:
        """The id of the ability the summary created, as this message names it.

        Arena deletes it naming its source, resolves it naming its ability, or
        moves cards with it as the affector: an id no logged message introduced.
        """
        annotations = [a for a in data.get("annotations") or [] if isinstance(a, dict)]
        for annotation in annotations:
            kinds = _types(annotation)
            affected = annotation.get("affectedIds") or []
            if (
                "AnnotationType_AbilityInstanceDeleted" in kinds
                and annotation.get("affectorId") == source_id
                and affected
                and isinstance(affected[0], int)
            ):
                return int(affected[0])
            if (
                "AnnotationType_ResolutionStart" in kinds
                or "AnnotationType_ResolutionComplete" in kinds
            ) and _detail(annotation, "grpid") == ability_grp_id:
                affector = annotation.get("affectorId")
                if isinstance(affector, int):
                    return affector
        return None
