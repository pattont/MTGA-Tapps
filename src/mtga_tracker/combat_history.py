"""Recover confirmed combat evidence without rewriting replay IDs or text."""

import json
from collections import Counter


def payload(raw):
    try:
        value = json.loads(raw or "{}")
    except (TypeError, ValueError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def recover(conn):
    """Migration 56. Only recorded games contain stable root IDs.

    Do not infer a combat death from participation. Require an observed hit
    followed by an SBA death of the same permanent in the same combat.
    """
    for (game,) in conn.execute("SELECT id FROM games WHERE replay_version BETWEEN 1 AND 3"):
        people = {
            seat: (pid, role)
            for seat, pid, role in conn.execute(
                "SELECT seat_id,id,role FROM participants WHERE game_id=?", (game,)
            )
        }
        if set(people) != {1, 2}:
            continue
        counts = Counter()
        roles = {}
        hits = set()
        blockers = set()
        corrections = []
        ended = False
        bad = False
        for row, kind, obj, target, controller, raw, source, dest, text, visible in conn.execute(
            """SELECT id,event_subtype,object_id,target_object_id,controller_seat,
                      payload_json,zone_from,zone_to,text,visible
               FROM game_events WHERE game_id=? AND event_subtype IN
                 ('turn','phase','attack','block','damage','move','game_end') ORDER BY id""",
            (game,),
        ):
            if kind in ("turn", "phase"):
                roles.clear()
                hits.clear()
                blockers.clear()
            elif kind == "game_end":
                ended = True
            elif kind == "move" and source == "battlefield" and dest != source:
                role = roles.pop(obj, None)
                if (
                    role
                    and obj in hits
                    and dest == "graveyard"
                    and payload(raw).get("reason") == "sba"
                    and ("(lethal damage)" in text or "(deathtouch)" in text)
                ):
                    counts[role] += 1
                hits.discard(obj)
            elif kind == "damage" and target is not None:
                if payload(raw).get("combat") is True:
                    hits.add(target)
                else:
                    hits.discard(target)
            elif kind == "attack":
                if controller in people and obj is not None:
                    roles[obj] = (controller, "attackers_lost")
                else:
                    bad = True
            elif kind == "block":
                pairs = payload(raw).get("pairs")
                if controller not in people or not isinstance(pairs, list) or not pairs:
                    bad = True
                    continue
                for pair in pairs:
                    if (
                        not isinstance(pair, dict)
                        or type(pair.get("blocker")) is not int
                        or type(pair.get("attacker")) is not int
                    ):
                        bad = True
                        continue
                    root = pair["blocker"]
                    roles[root] = (controller, "blockers_lost")
                    if root not in blockers:
                        counts[controller, "blocking_creatures"] += 1
                        blockers.add(root)
            if visible and kind in ("attack", "block", "damage") and controller in people:
                pid, role = people[controller]
                corrections.append((controller, pid, role, row))
        conn.executemany(
            "UPDATE game_events SET seat_id=?,participant_id=?,actor_role=? WHERE id=?", corrections
        )
        if ended and not bad:
            for seat, (participant, _) in people.items():
                conn.execute(
                    """UPDATE game_participant_stats SET combat_evidence=1,
                     blocking_creatures=?,attackers_lost=?,blockers_lost=?
                     WHERE game_id=? AND participant_id=? AND combat_evidence IS NULL""",
                    (
                        counts[seat, "blocking_creatures"],
                        counts[seat, "attackers_lost"],
                        counts[seat, "blockers_lost"],
                        game,
                        participant,
                    ),
                )


def observed(column, columns, alias="s"):
    """Old schemas have no evidence marker. Preserve measured positive counts."""
    key = f"{alias}.{column}"
    if "combat_evidence" not in columns:
        return f"NULLIF({key}, 0)"
    return f"CASE WHEN {alias}.combat_evidence = 1 OR {key} > 0 THEN {key} END"
