"""Cross-check public board changes without retaining private object data."""

from collections import Counter


FACE = "Replay change · "
RETURN = "Battlefield to hand · "
CONTROL = "Control change · "
TARGETED = "Targeted trigger resolved · "
CAST = "Cast instance · "
BOARD_CHECKS = (FACE, RETURN, CONTROL, TARGETED, CAST)
PROBLEMS = "Replay stream problems"
ORPHANS = "Possible missed casts from exile"


def _face(turn, arena, types, power, toughness):
    label = f"{FACE}T{turn} · #{arena} {'/'.join(sorted(types))}"
    if power is not None and toughness is not None:
        label += f" {power}/{toughness}"
    return label


class BoardEvidence:
    def __init__(self):
        self.faces = {}
        self.controllers = {}
        self.stack_abilities = set()
        self.targeted = set()
        self.activated = set()
        self.battlefield = 28
        self.stack = 27
        self.hands = set()
        self.request = self.gap = None
        self.known_spells = set()

    def summary(self):
        if self.request:
            self.gap = self.request, 6
        self.request = None

    def observe(self, state, turn, counts):
        self.request = None
        for zone in state.get("zones", []):
            if zone.get("type") == "ZoneType_Battlefield":
                self.battlefield = zone["zoneId"]
            if zone.get("type") == "ZoneType_Hand":
                self.hands.add(zone["zoneId"])
            if zone.get("type") == "ZoneType_Stack":
                self.stack = zone["zoneId"]
        for iid in state.get("diffDeletedInstanceIds") or []:
            self.controllers.pop(iid, None)
        # Clear previous meaning before an ID is reused, including when
        # Arena skipped its deletion. A fresh target can arrive in this state.
        for ann in state.get("annotations", []):
            if "AnnotationType_AbilityInstanceCreated" in ann.get("type", []):
                for iid in ann.get("affectedIds", []):
                    self.activated.discard(iid)
                    self.targeted.discard(iid)
                    self.stack_abilities.discard(iid)
        for obj in state.get("gameObjects", []):
            iid = obj.get("instanceId")
            if not iid:
                continue
            if obj.get("zoneId") == self.stack and obj.get("type") == "GameObjectType_Ability":
                self.stack_abilities.add(iid)
            if obj.get("zoneId") != self.battlefield:
                if obj.get("zoneId") is not None:
                    self.faces.pop(iid, None)
                    self.controllers.pop(iid, None)
                continue
            if obj.get("visibility") != "Visibility_Public" or obj.get("isFacedown"):
                self.controllers.pop(iid, None)
                continue
            base = obj.get("grpId")
            seat = obj.get("controllerSeatId")
            owner = obj.get("ownerSeatId")
            if base and seat in (1, 2) and owner in (1, 2):
                prior = self.controllers.get(iid)
                if prior and prior[:2] == (base, owner) and prior[2] != seat:
                    counts[f"{CONTROL}T{turn} · seat {seat}"] += 1
                self.controllers[iid] = (base, owner, seat)
            types = sorted(t.removeprefix("CardType_") for t in obj.get("cardTypes") or [])
            if not base or not types:
                continue
            current = (base, obj.get("overlayGrpId") or base, types)
            old = self.faces.get(iid)
            self.faces[iid] = current
            if current == old or (current[1] == base and (not old or old[0] != base)):
                continue

            def stat(key):
                if "Creature" in types and isinstance(obj.get(key), dict):
                    return obj[key].get("value", 0)

            counts[_face(turn, current[1], types, stat("power"), stat("toughness"))] += 1

        # A targeted ability with a resolution but no user action is a
        # trigger. Remember IDs only, never the identities of its targets.
        for ann in state.get("persistentAnnotations") or []:
            if "AnnotationType_TargetSpec" in ann.get("type", []) and ann.get("affectedIds"):
                self.targeted.add(ann.get("affectorId"))
        for ann in state.get("annotations", []):
            if "AnnotationType_UserActionTaken" in ann.get("type", []):
                self.activated.update(ann.get("affectedIds", []))
        # Count a missing cast only with a request before a gap and a matching
        # completed resolution from the stack. Never count a known cast or copy twice.
        complete = {}
        resolved = set()
        for ann in state.get("annotations", []):
            ids = ann.get("affectedIds", [])
            kinds = ann.get("type", [])
            if "AnnotationType_ResolutionComplete" in kinds:
                for iid in ids:
                    if (
                        iid in self.stack_abilities
                        and iid in self.targeted
                        and iid not in self.activated
                    ):
                        counts[f"{TARGETED}T{turn}"] += 1
                    self.targeted.discard(iid)
                    self.stack_abilities.discard(iid)
            details = {
                d["key"]: d["valueInt32"][0] for d in ann.get("details", []) if d.get("valueInt32")
            }
            if (
                "AnnotationType_ResolutionComplete" in ann.get("type", [])
                and ann.get("affectorId") in ids
            ):
                complete[ann["affectorId"]] = details.get("grpid")
            if "AnnotationType_ZoneTransfer" not in ann.get("type", []):
                continue
            if (
                details.get("zone_src") == self.battlefield
                and details.get("zone_dest") in self.hands
            ):
                counts[f"{RETURN}T{turn}"] += len(ids)
            if details.get("zone_dest") == self.stack:
                self.known_spells.update(ids)
            if details.get("zone_src") == self.stack and any(
                d.get("key") == "category" and d.get("valueString") == ["Resolve"]
                for d in ann.get("details", [])
            ):
                resolved.update(ids)
        if self.gap:
            (grp, requested_turn), left = self.gap
            self.gap = None
            if turn == requested_turn and state.get("type") != "GameStateType_Full":
                matches = [i for i in resolved if complete.get(i) == grp]
                if len(matches) == 1 and matches[0] not in self.known_spells:
                    counts["recovered_casts"] += 1
                elif not matches and left > 1:
                    self.gap = (grp, requested_turn), left - 1
        self.known_spells.update(resolved)


def only_game_end(db, game):
    """Positive evidence of a saved ending with no intervening gameplay."""
    rows = db.execute(
        "SELECT event_subtype, visible FROM game_events WHERE game_id=? LIMIT 2", (game,)
    ).fetchall()
    return len(rows) == 1 and tuple(rows[0]) == ("game_end", 0)


def replay_facts(db, game):
    # The launcher selects the isolated data directory before importing tracker modules.
    from mtga_tracker.replay_builder import build_recorded, load_replay_rows
    from mtga_tracker.replay_stream import ReplayUnavailable, validate_stream

    rows = load_replay_rows(db, game)
    if not rows or not rows["games"][0].get("replay_version"):
        return {}
    try:
        stream = build_recorded(rows)
        problems = validate_stream(stream)
        # A bad hand balance does not erase independently verified actions.
        facts = stream_facts(rows["game_events"], stream)
        facts[PROBLEMS] += len(problems)
        return facts
    except (ReplayUnavailable, KeyError, ValueError, TypeError, IndexError, AttributeError):
        # One incomplete replay must not stop future comparisons.
        return {PROBLEMS: 1}


def stream_facts(rows, stream):
    """Cross-check the displayed board and stack against structured evidence."""
    from mtga_tracker.replay_cast_recovery import _payload

    facts = Counter({PROBLEMS: 0, ORPHANS: 0})
    targeted = set()
    endings = set()
    resolved_ids = set()
    triggers = set()
    updates = {}
    pushes = {}
    seen = set()

    def targets(data):
        return ([str(v) for v in data.get("targets", [])], data.get("target_seats", []))

    for row in rows:
        if row["event_subtype"] == "game_end":
            endings.add(row["id"])
        elif row["event_subtype"] == "stack_resolve":
            resolved_ids.add(_payload(row).get("stack_id"))
        elif row["event_subtype"] == "stack_push":
            payload = _payload(row)
            if (
                payload.get("stack_kind") == "spell"
                and payload.get("instance")
                and row.get("arena_id")
                and not payload.get("proposed")
            ):
                facts[
                    f"{CAST}T{row['turn_number']} · seat {row['controller_seat']} · {payload['instance']} · #{row['arena_id']}"
                ] += 1
            pushes[payload.get("stack_id")] = (targets(payload), row.get("controller_seat"))
            if payload.get("stack_kind") == "trigger":
                triggers.add(payload.get("stack_id"))
            if payload.get("stack_kind") == "trigger" and (
                payload.get("targets") or payload.get("target_seats")
            ):
                targeted.add(payload.get("stack_id"))
        elif row["event_subtype"] == "stack_targets":
            payload = _payload(row)
            updates[row["id"]] = (payload.get("stack_id"), targets(payload))
            if payload.get("stack_id") in triggers and (
                payload.get("targets") or payload.get("target_seats")
            ):
                targeted.add(payload["stack_id"])
    controllers = {}
    exile = {}
    for event in stream["events"]:
        arena = stream["cards"].get(event.get("card"), {}).get("arena_id")
        if event["kind"] == "identity" and event.get("types"):
            facts[
                _face(
                    event["turn"], arena, event["types"], event.get("power"), event.get("toughness")
                )
            ] += 1
        if event["kind"] == "stack_resolve":
            if event.get("row_id") in endings or (
                event["stack_id"] in pushes and event["stack_id"] not in resolved_ids
            ):
                facts[PROBLEMS] += 1
            if event["stack_id"] in targeted:
                facts[f"{TARGETED}T{event['turn']}"] += 1
        if event["kind"] == "stack_targets":
            if updates.pop(event.get("row_id"), None) != (event["stack_id"], targets(event)):
                facts[PROBLEMS] += 1
        if event["kind"] == "stack_push":
            stack = event["stack_id"]
            if stack in pushes:
                expected, controller = pushes[stack]
                seen.add(stack)
                if expected != targets(event) or (
                    controller and controller != event.get("controller")
                ):
                    facts[PROBLEMS] += 1
        if event["kind"] == "attack":
            for obj in event["objs"]:
                if obj in controllers and controllers[obj] != event["seat"]:
                    facts[PROBLEMS] += 1
        if event["kind"] == "move":
            obj = event["obj"]
            if event["to"] == "battlefield":
                if event["from"] == "battlefield" and controllers.get(obj) != event["controller"]:
                    facts[f"{CONTROL}T{event['turn']} · seat {event['controller']}"] += 1
                controllers[obj] = event["controller"]
            else:
                controllers.pop(obj, None)
            if event["from"] == "battlefield" and event["to"] == "hand" and not event["inferred"]:
                facts[f"{RETURN}T{event['turn']}"] += 1
            key = (event["owner"], arena)
            exile.pop(event["obj"], None)
            if event["to"] == "exile" and arena:
                exile[event["obj"]] = key
            if (
                event["to"] == "stack"
                and event["from"] == "limbo"
                and event["inferred"]
                and key in exile.values()
            ):
                facts[ORPHANS] += 1
    facts[PROBLEMS] += len(updates) + len(pushes.keys() - seen)
    return facts
