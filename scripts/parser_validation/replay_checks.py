"""Cross-check public board changes without retaining private object data."""

from collections import Counter


FACE = "Replay change · "
RETURN = "Battlefield to hand · "
BOARD_CHECKS = (FACE, RETURN)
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
        for obj in state.get("gameObjects", []):
            iid = obj.get("instanceId")
            if not iid:
                continue
            if obj.get("zoneId") != self.battlefield:
                if obj.get("zoneId") is not None:
                    self.faces.pop(iid, None)
                continue
            if obj.get("visibility") != "Visibility_Public" or obj.get("isFacedown"):
                continue
            base = obj.get("grpId")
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

        # Count a missing cast only with a request before a gap and a matching
        # completed resolution from the stack. Never count a known cast or copy twice.
        complete = {}
        resolved = set()
        for ann in state.get("annotations", []):
            ids = ann.get("affectedIds", [])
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
    except (ReplayUnavailable, KeyError, ValueError, TypeError, IndexError, AttributeError):
        # One incomplete replay must not stop future comparisons.
        return {PROBLEMS: 1}
    if problems:
        return {PROBLEMS: len(problems)}
    facts = Counter({PROBLEMS: 0, ORPHANS: 0})
    exile = {}
    for event in stream["events"]:
        arena = stream["cards"].get(event.get("card"), {}).get("arena_id")
        if event["kind"] == "identity" and event.get("types"):
            facts[
                _face(
                    event["turn"], arena, event["types"], event.get("power"), event.get("toughness")
                )
            ] += 1
        if event["kind"] == "move":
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
    return facts
