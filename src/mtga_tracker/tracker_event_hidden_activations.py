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
With that, the activation, the life paid and a sacrifice of the card itself
are written as Arena would have logged them. Without it nothing is written.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Set

from .replay_capture import ReplayFact

_PAY_LIFE_RE = re.compile(r"\bPay (\d+) life\b", re.IGNORECASE)
# The card paying with itself: "Sacrifice this land", "Sacrifice CARDNAME",
# older text "Sacrifice Flooded Strand". Never "Sacrifice a creature".
_SACRIFICE_SELF_RE = r"\bSacrifice (?:this\b|CARDNAME\b|{name}(?![\w']))"
# Game-state messages a summarized activation waits for a sign of itself.
HIDDEN_ACTIVATION_MESSAGES = 4
# Annotations whose affector is not an object (a payment's made-up affector).
_NOT_OBJECT_AFFECTORS = {"AnnotationType_ModifiedLife", "AnnotationType_SyntheticEvent"}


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
        text = self._ability_text_for(grp_id, ability_grp_id)
        if not self._should_log_ability_text(source, text):
            return True

        game_objects = {
            obj.get("instanceId"): obj
            for obj in data.get("gameObjects") or []
            if isinstance(obj, dict) and obj.get("instanceId") is not None
        }
        on_battlefield = self._listed_on_battlefield(data, source_id)
        ability_id = self._hidden_ability_id(data, source_id, ability_grp_id, game_objects)
        card_name = self.card_db.get_card_name(int(grp_id))
        cost = str(text).split(":", 1)[0] if ":" in str(text) else ""
        sacrifices_self = bool(
            re.search(_SACRIFICE_SELF_RE.format(name=re.escape(card_name)), cost, re.IGNORECASE)
        )
        if ability_id is None and not (sacrifices_self and on_battlefield is False):
            return False

        self._print_hidden_activation(seat, source_id, card_name, text, ability_id, ability_grp_id)
        if sacrifices_self and on_battlefield is not True:
            self._print_hidden_sacrifice(seat, source_id, source, card_name)
        paid = _PAY_LIFE_RE.search(cost)
        if paid and int(paid.group(1)) > 0:
            self._pay_hidden_life(seat, int(paid.group(1)), source_id)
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
        game_objects: Dict[Any, Dict[str, Any]],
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
        g = self.game_state
        unknown: Set[int] = set()
        for annotation in annotations:
            affector = annotation.get("affectorId")
            if not isinstance(affector, int) or affector in (1, 2):
                continue
            if _NOT_OBJECT_AFFECTORS.intersection(_types(annotation)):
                continue
            if (
                affector in game_objects
                or affector in g.object_snapshots
                or affector in g.ability_instance_sources
                or affector in g.deleted_ability_sources
                or affector in g.instance_roots
            ):
                continue
            unknown.add(affector)
        return unknown.pop() if len(unknown) == 1 else None

    def _print_hidden_activation(
        self,
        seat: int,
        source_id: int,
        card_name: str,
        text: Optional[str],
        ability_id: Optional[int],
        ability_grp_id: int,
    ) -> None:
        """The activation line, as an activation logged in full prints it."""
        g = self.game_state
        normalized = self._normalize_ability_text(text)
        active_turn_override = self._flush_pending_active_turn_header()
        if active_turn_override is None:
            self._flush_pending_turn_header_for_seat(seat)
        turn_override = active_turn_override or self._ability_turn_override(seat)
        label = f"[{card_name}] - {normalized}"
        self._print_event(
            self._format_actor_event("", seat, label, turn_override=turn_override), "ability"
        )
        if ability_id is None:
            return
        g.ability_instance_sources[ability_id] = source_id
        g.ability_instance_action_texts[ability_id] = normalized
        g.logged_ability_actions.add((ability_id, ability_grp_id, source_id))
        if self._replay_capturing():
            self._replay_state().user_action_ids = {ability_id}
        self._register_stack_item(
            ability_id, seat_id=seat, label=label, kind="ability", turn_override=turn_override
        )

    def _print_hidden_sacrifice(
        self, seat: int, source_id: int, source: Dict[str, Any], card_name: str
    ) -> None:
        """The card paying for its own ability, as a logged sacrifice prints it."""
        fact = None
        if self._replay_capturing():
            payload: Dict[str, Any] = {"reason": "sacrifice"}
            arena_id = self._replay_card_payload(source, payload)
            fact = ReplayFact(
                "move",
                object_id=self._replay_root(source_id),
                arena_id=arena_id,
                controller_seat=seat,
                seat_id=self._normalize_seat_id(source.get("ownerSeatId")) or seat,
                zone_from="battlefield",
                zone_to="graveyard",
                payload=payload,
            )
        turn = self.game_state.turn_number if self.game_state.turn_number > 0 else None
        line = "\t" + self._format_actor_event(
            "⚰️", seat, f"[{card_name}] was sacrificed as cost", turn_override=turn
        )
        self._print_event_fact(line, "zone", fact)
        if fact is not None:
            self._replay_note_move(self._replay_state(), fact)

    def _pay_hidden_life(self, seat: int, amount: int, source_id: int) -> None:
        """The life the activation's cost paid; the next life total counts from it."""
        g = self.game_state
        if seat == g.player_seat_id:
            g.player_life -= amount
            life = g.player_life
        else:
            g.opponent_life -= amount
            life = g.opponent_life
        stats = self._seat_stats(seat)
        if stats is not None:
            stats["life_paid"] += amount
        self._emit_life_change(seat, -amount, life, source_object_id=source_id)
