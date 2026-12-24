"""Forward-only observations for Coach. Never resolve identities from a later row."""

import json
import sqlite3
from collections import defaultdict
from contextlib import closing
from pathlib import Path

from .card_database import REPLAY_KEYWORD_ABILITY_IDS

PUBLIC = {"battlefield", "graveyard", "stack", "command", "command_zone"}


def read_evidence(path, game_id, focus=False, notes=False):
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        marks = []
        if focus and "replay_bookmarks" in tables:
            marks = [
                (int(t), note if notes else None)
                for t, note in conn.execute(
                    "SELECT turn,note FROM replay_bookmarks WHERE game_id=? AND turn>0 ORDER BY turn,id",
                    (game_id,),
                )
            ]
        columns = {r[1] for r in conn.execute("PRAGMA table_info(game_events)")}
        if "event_subtype" not in columns:
            return {}, marks
        rows = conn.execute(
            """SELECT id,turn_number,phase,step,actor_role,event_subtype,
            object_id,target_object_id,zone_from,zone_to,amount,payload_json,visible
            FROM game_events WHERE game_id=? AND event_subtype IS NOT NULL ORDER BY id""",
            (game_id,),
        )
        return observations(rows), marks


def observations(rows):
    names = {}
    hand_entries = {}
    returned = {}
    result = defaultdict(list)
    for row in rows:
        turn = int(row["turn_number"] or 0)
        kind = row["event_subtype"]
        obj, target = row["object_id"], row["target_object_id"]
        src, dst = row["zone_from"], row["zone_to"]
        try:
            p = json.loads(row["payload_json"] or "{}")
        except ValueError:
            continue
        if not isinstance(p, dict):
            continue
        mine = row["actor_role"] == "player"
        name = p.get("name")
        # A move out of a hidden zone must itself disclose the card. In
        # particular never look up a draw or a face-down exile by object id.
        if p.get("face_down") or (
            kind in ("identity", "move")
            and not mine
            and dst not in PUBLIC
            and not (src in PUBLIC and dst in ("hand", "library"))
        ):
            names.pop(obj, None)
            hand_entries.pop(obj, None)
            continue
        if name and obj is not None:
            names[obj] = name
        card = names.get(obj)
        amount = row["amount"]
        text = None
        key = False
        if obj is not None and kind == "move":
            if mine and dst == "hand" and name:
                hand_entries[obj] = "opening hand" if p.get("opening") else f"hand on turn {turn}"
            else:
                hand_entries.pop(obj, None)
            if mine and name and dst == "library":
                returned[name] = (obj, turn)
        if kind == "move" and name and src and dst and not p.get("opening"):
            by = names.get(p.get("by"))
            if not row["visible"] or by:
                text = (
                    f"[{by}] moved [{name}] from {src} to {dst}." if by else f"[{name}] {src}→{dst}"
                )
                key = src != "stack" or bool(by)
                if dst == "battlefield" and p.get("power") is not None:
                    text += f" {p['power']}/{p.get('toughness','?')}"
        elif kind == "stack_push" and mine and card and src == "hand" and obj is not None:
            entry = hand_entries.pop(obj, None)
            last = returned.get(card)
            if last and last[0] != obj:
                origin = f" (from your {entry})" if entry else ""
                text = f"You cast a different copy of [{card}]{origin} than the one returned to the library on turn {last[1]}."
                key = True
            elif entry:
                text = f"You cast [{card}] from your {entry}."
            if names.get(target):
                text = (text or f"[{card}]") + f" Target: [{names[target]}]."
                key = True
        elif kind == "stack_push" and card and names.get(target):
            text, key = f"[{card}] targets [{names[target]}]", True
        elif kind in ("tap", "untap", "sick", "unsick", "attack"):
            cards = [names[i] for i in p.get("object_ids", []) if i in names]
            if cards:
                text = kind + " " + ", ".join(cards)
                key = kind == "attack"
        elif kind == "block":
            pairs = [
                f"{names[b['blocker']]} blocks {names[b['attacker']]}"
                for b in p.get("pairs", [])
                if b.get("blocker") in names and b.get("attacker") in names
            ]
            text, key = ", ".join(pairs), True
        elif kind == "damage" and card and names.get(target):
            text, key = f"{card} deals {amount} to {names[target]}", True
        elif kind == "attach" and card and names.get(target):
            text, key = f"{card} attached to {names[target]}", True
        elif kind == "counter" and card:
            text = f"{card} {p.get('type','counter')} total {p.get('total','?')}"
        elif kind == "pt" and card:
            text, key = f"{card} now {p.get('power','?')}/{p.get('toughness','?')}", True
        elif kind == "abilities" and card:
            abilities = [
                REPLAY_KEYWORD_ABILITY_IDS[i]
                for i in p.get("ability_ids", [])
                if i in REPLAY_KEYWORD_ABILITY_IDS
            ]
            if abilities:
                text = card + " " + ", ".join(abilities)
        elif kind == "phase":
            text = " ".join(s.split("_")[-1] for s in (row["phase"], row["step"]) if s)
        if turn and text:
            result[turn].append((text, key, row["id"]))
        if kind == "move" and dst in ("hand", "library") and not mine:
            names.pop(obj, None)
    return dict(result)


def log_gap(timeline, total_turns):
    """Check recorded turn numbers before any cuts. A final turn needs no
    special end event (for example, a concession after drawing)."""
    numbers = sorted({r["turn_number"] for r in timeline if (r.get("turn_number") or 0) > 0})
    if not numbers:
        return "No numbered turns were recorded."
    notes = []
    missing = [
        str(a + 1) if b == a + 2 else f"{a + 1}–{b - 1}"
        for a, b in zip([0] + numbers, numbers)
        if b > a + 1
    ]
    if missing:
        notes.append(
            "No log entries for turn"
            + (" " if len(missing) == 1 and missing[0].isdigit() else "s ")
            + ", ".join(missing)
            + "."
        )
    if total_turns and numbers[-1] < total_turns:
        notes.append(f"The log ends on turn {numbers[-1]} of {total_turns}.")
    elif total_turns and numbers[-1] > total_turns:
        notes.append(
            f"The log reaches turn {numbers[-1]} but the recorded game ends on turn {total_turns}."
        )
    return " ".join(notes) or None


def interleave(timeline, evidence, focus, level):
    """Keep each move next to its cause. Printed and silent rows share one id space."""
    if not evidence:
        return timeline
    ordered = []
    for row in timeline:
        if row.get("id") is not None:
            ordered.append((row["id"], row))
    for t, items in evidence.items():
        for text, key, i in items:
            if key or level < 3 or t in focus:
                ordered.append(
                    (i, dict(id=i, turn_number=t, event_type="observation", text="Replay: " + text))
                )
    return [row for _, row in sorted(ordered, key=lambda pair: pair[0])]
