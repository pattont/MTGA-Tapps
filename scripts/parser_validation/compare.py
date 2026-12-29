"""Compare committed game facts. Every handle here is read-only, including the candidate."""

from __future__ import annotations

import json
import re
import sqlite3
from collections import Counter
from contextlib import contextmanager
from difflib import SequenceMatcher

from .replay_checks import BOARD_CHECKS, CAST, ORPHANS, PROBLEMS, only_game_end, replay_facts


@contextmanager
def read_db(path):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.4)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        yield db
    finally:
        db.close()


def latest(db):
    return db.execute("SELECT COALESCE(MAX(rowid),0) FROM games").fetchone()[0]


def additions(db, after):
    return db.execute(
        """SELECT g.rowid,g.id,m.raw_match_id,g.game_number FROM games g
           LEFT JOIN matches m ON m.id=g.match_id WHERE g.rowid>? ORDER BY g.rowid""",
        (after,),
    )


def heartbeat(db):
    row = db.execute("SELECT updated_at,in_game FROM live_status WHERE id=1").fetchone()
    return dict(row) if row else {}


def snapshot(db, game):
    g = db.execute(
        """SELECT g.*,m.format,m.best_of FROM games g
                JOIN matches m ON m.id=g.match_id WHERE g.id=?""",
        (game,),
    ).fetchone()
    if not g:
        return None
    facts = {
        "Result": g["outcome"],
        "Turns": g["total_turns"],
        "Format": g["format"],
        "Best of": g["best_of"],
    }
    if "replay_version" in g.keys() and g["replay_version"]:
        facts.update(replay_facts(db, game))
    roles = {}
    for p in db.execute("SELECT * FROM participants WHERE game_id=?", (game,)):
        roles[p["seat_id"]] = p["role"]
        label = "You" if p["role"] == "player" else "Opponent"
        if label == "You":
            facts["Local seat"] = p["seat_id"]
            facts["Deck name"] = p["deck_name"]
        for field in (
            "ending_life",
            "starting_life",
            "went_first",
            "mulligans",
            "opening_hand_size",
        ):
            facts[label + " · " + field.replace("_", " ")] = p[field]
        stats = db.execute(
            "SELECT * FROM game_participant_stats WHERE participant_id=? AND game_id=?",
            (p["id"], game),
        ).fetchone()
        if stats:
            for field in stats.keys():
                if field not in ("id", "participant_id", "game_id", "combat_evidence"):
                    facts[label + " · " + field.replace("_", " ")] = stats[field]
    for label, table, order in (
        ("Opening hand", "game_opening_hand_cards", "hand_position"),
        ("Your draws", "game_drawn_cards", "draw_position"),
    ):
        facts[label] = tuple(
            r[0]
            for r in db.execute(
                f"""SELECT c.display_name FROM {table} c JOIN participants p ON p.id=c.participant_id
                WHERE c.game_id=? AND p.role='player' ORDER BY c.{order}""",
                (game,),
            )
        )
    for zone, label in (("deck", "Main deck"), ("sideboard", "Sideboard")):
        facts[label] = {
            str(r[0]): r[1]
            for r in db.execute(
                """SELECT arena_id,SUM(quantity) FROM game_deck_cards WHERE game_id=? AND deck_zone=?
               GROUP BY arena_id ORDER BY arena_id""",
                (game, zone),
            )
        }
    events = []
    types = Counter()
    unassigned = 0
    wrong = 0
    for r in db.execute(
        """SELECT turn_number,event_type,text,actor_role,controller_seat,seat_id
             FROM game_events WHERE game_id=? AND visible=1 ORDER BY id""",
        (game,),
    ):
        kind = r["event_type"]
        types[kind] += 1
        if kind == "attack" and (
            r["actor_role"] not in ("player", "opponent")
            or (r["controller_seat"] and roles.get(r["controller_seat"]) != r["actor_role"])
        ):
            unassigned += 1
        if (
            kind in ("combat_damage", "damage")
            and r["controller_seat"]
            and (
                r["controller_seat"] != r["seat_id"]
                or roles.get(r["controller_seat"]) != r["actor_role"]
            )
        ):
            wrong += 1
        text = re.sub(r"^\s*\[[\d:]+\]\s*", "", r["text"] or "")
        events.append((r["turn_number"], kind, text, r["actor_role"]))
    for kind, label in EVENT_FIELDS.items():
        facts[label] = types[kind]
    facts["Missing or incorrect attack actor"] = unassigned
    facts["Missing or incorrect damage actor"] = wrong
    # Unknown ability exits are silent. They share the fizzle subtype with
    # definite failures, but only an uncertain outcome warrants inspection.
    facts["Unknown stack outcomes"] = db.execute(
        """SELECT COUNT(*) FROM game_events WHERE game_id=? AND event_subtype='stack_fizzle'
           AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.uncertain')=1 ELSE 0 END""",
        (game,),
    ).fetchone()[0]
    quality = json.loads(g["capture_json"] or "{}") if "capture_json" in g.keys() else {}
    return dict(
        id=game,
        at=g["started_at"],
        facts=facts,
        events=events,
        quality=quality,
        end_only=not events and g["total_turns"] == 0 and only_game_end(db, game),
    )


EVENT_FIELDS = {
    "cast": "Casts",
    "land": "Land plays",
    "draw": "Draws",
    "attack": "Attacks",
    "block": "Blocks",
    "scry": "Scries",
}
COMBAT = {"blocking creatures", "attackers lost", "blockers lost"}
ACTORS = {"Missing or incorrect attack actor", "Missing or incorrect damage actor"}


def source_facts(counts):
    raw = {}
    if counts.get("before_deal"):
        raw["Ended before deal"] = True
    if "seat" in counts:
        raw["Local seat"] = counts["seat"]
    for outcome in ("win", "loss", "draw"):
        if counts.get(outcome):
            raw["Result"] = outcome
    if "deck" in counts:
        raw["Main deck"] = {str(k): v for k, v in counts["deck"].items()}
    if "sideboard" in counts:
        raw["Sideboard"] = {str(k): v for k, v in counts["sideboard"].items()}
    if "turns" in counts:
        raw["Turns"] = counts["turns"]
        for key, label in (
            ("CastSpell", "Casts"),
            ("PlayLand", "Land plays"),
            ("Draw", "Draws"),
            ("attacks", "Attacks"),
            ("pairs", "Blocks"),
            ("scries", "Scries"),
        ):
            raw[label] = counts.get(key, 0)
        raw["Casts"] += counts.get("recovered_casts", 0)
        raw.update({k: v for k, v in counts.items() if k.startswith(BOARD_CHECKS)})
    return raw


def classify(name, old, new, raw):
    if name == "Unknown stack outcomes":
        return "match" if old == new else "expected"
    if name in raw:
        if raw[name] == new:
            return "match" if old == new else "improved"
        return "regression" if old == raw[name] else "review"
    if old == new:
        return "match"
    if name in ACTORS:
        return "improved" if new == 0 else "review"
    if (
        name in {"Result", "Turns", "Opening hand", "Main deck", "Your draws", "Local seat"}
        and old
        and not new
    ):
        return "regression"
    field = name.split(" · ")[-1]
    if field in COMBAT and not old and new and raw.get("Blocks"):
        return "expected"
    if field in ("scries", "scry cards", "scry top", "scry bottom") and raw.get("Scries"):
        return "expected"
    return "review"


def event_changes(before, after, metrics):
    """Align repeated actions in order. Keep all changed lines, including removed actions."""
    changes = []
    # Changes of actor do not break the alignment of a whole combat.
    matcher = SequenceMatcher(None, [r[:3] for r in before], [r[:3] for r in after], autojunk=False)
    for op, i, j, k, l in matcher.get_opcodes():
        for n in range(max(j - i, l - k)):
            a = before[i + n] if i + n < j else None
            b = after[k + n] if k + n < l else None
            if a == b:
                continue
            status = "review"
            if (
                op == "equal"
                and b[1] in ("attack", "combat_damage", "damage")
                and b[3] in ("player", "opponent")
            ):
                if (
                    metrics.get(
                        "Missing or incorrect attack actor"
                        if b[1] == "attack"
                        else "Missing or incorrect damage actor"
                    )
                    == "improved"
                ):
                    status = "improved"
            elif b and not a and metrics.get(EVENT_FIELDS.get(b[1])) == "improved":
                status = "improved"
            elif (
                b
                and a
                and b[0] == a[0]
                and b[1] == a[1]
                and "?" in a[2]
                and a[2].replace("?", "0") == b[2]
            ):
                status = "expected"
            changes.append(dict(old=a, new=b, status=status))
    return changes


def display(value):
    if isinstance(value, dict):
        return f"{sum(value.values())} cards"
    if isinstance(value, tuple):
        return " · ".join(value) or "None"
    return value


def compare(old, new, raw):
    left, right = old["facts"], new["facts"]
    raw = raw.copy()
    before_deal = (
        raw.pop("Ended before deal", False)
        and raw.get("Turns") == 0
        and raw.get("Result") in ("win", "loss")
        and new.get("end_only")
        and not right.get("Opening hand")
    )
    rows = []
    checks = {}
    notes = []
    cast_evidence = any(k.startswith(CAST) for k in raw)
    for name in dict.fromkeys([*raw, *left, *right]):
        a, b = left.get(name), right.get(name)
        if name.startswith(BOARD_CHECKS):
            a, b = a or 0, b or 0
        if name.startswith(CAST):
            # Old readers did not save the stack instance. Never claim
            # agreement or regression against a missing baseline.
            if not cast_evidence:
                continue
            a = None
            status = "match" if raw.get(name, 0) == b else "review"
        else:
            status = classify(name, a, b, raw)
        if name in (PROBLEMS, ORPHANS):
            status = "review" if b else ("improved" if a else "match")
        required = name == "Main deck" or (name == "Opening hand" and not before_deal)
        if required and not b and status == "match":
            status = "review"
        if name in ACTORS and b:
            status = "review"
        checks[name] = status
        row = dict(
            label=name, old=display(a), new=display(b), raw=display(raw.get(name)), status=status
        )
        if isinstance(b, dict) and status != "match":
            keys = sorted(set(a or {}) | set(b) | set(raw.get(name, {})))
            for key in keys:
                counts = [v.get(key, 0) if v is not None else None for v in (a, b, raw.get(name))]
                if len(set(x for x in counts if x is not None)) > 1:
                    rows.append(
                        dict(
                            label=f"{name} · Arena #{key}",
                            old=counts[0],
                            new=counts[1],
                            raw=counts[2],
                            status=status,
                        )
                    )
        rows.append(row)
    changes = event_changes(old["events"], new["events"], checks)
    unresolved = sum(1 for change in changes if change["status"] == "review")
    if unresolved:
        notes.append(
            f"Review {unresolved} changed action{'s' if unresolved!=1 else ''} in Action changes."
        )
    results = set(checks.values()) | {c["status"] for c in changes}
    quality = new["quality"]
    if any(
        quality.get(key)
        for key in ("disabled", "dropped", "fact_errors", "write_errors", "incomplete")
    ):
        results.add("review")
    if not {"Turns", "Result", "Local seat", "Main deck"} <= raw.keys():
        notes.append("Incomplete Arena evidence. Check the result, seat, turns and deck.")
        results.add("review")
    if before_deal and not old["events"] and not new["events"]:
        notes.append("The game ended by concession before either hand was dealt.")
    elif not new["events"]:
        notes.append("No visible actions were saved.")
        results.add("regression" if old["events"] else "review")
    if "regression" in results:
        status = "regression"
    elif "review" in results:
        status = "review"
    elif results & {"expected", "improved"}:
        status = "improved" if "improved" in results else "expected"
    else:
        status = "match"
    return dict(
        status=status,
        rows=rows,
        changes=changes,
        notes=notes,
        sizes=[len(old["events"]), len(new["events"])],
    )
