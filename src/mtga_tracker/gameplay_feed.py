"""Optional public details for both timelines, separate from the printed log.

Walk only the selected game's facts, in ID order. A later reveal must never
supply a face for an earlier action. No raw payload crosses the API boundary.
"""

from functools import lru_cache

from .combat_history import payload


@lru_cache(maxsize=1)
def _counter_names():
    from contextlib import closing
    from .card_database import CardDatabase

    try:
        cards = CardDatabase()
        path = cards._resolve_mtga_db_path()
        if path:
            with closing(cards._connect_mtga_db(path)) as db:
                facts = cards._counter_type_facts(db.cursor(), lambda text: str(text or "").strip())
                return {key.split(":")[1]: value["counter"] for key, value in facts.items()}
    except Exception:
        pass
    return {}


def public_details(conn, game_id, *, since=0, through=None):
    from .dashboard import _table_columns, _timeline_text_segments

    if not game_id or "controller_seat" not in _table_columns(conn, "game_events"):
        return []
    if (
        since
        and not conn.execute(
            "SELECT 1 FROM game_events WHERE game_id=? AND id>? LIMIT 1", (game_id, since)
        ).fetchone()
    ):
        return []
    seats = dict(conn.execute("SELECT seat_id,role FROM participants WHERE game_id=?", (game_id,)))
    cards = {}
    faces = {}
    result = []
    for row in conn.execute(
        """SELECT id,turn_number,elapsed_seconds,event_time,event_subtype,
            object_id,target_object_id,controller_seat,seat_id,actor_role,visible,zone_from,zone_to,amount,
            payload_json FROM game_events WHERE game_id=? AND id<=? AND event_subtype IN
            ('attack','block','move','identity','stack_push','damage','counter','pt','attach','shuffle','life')
            ORDER BY id""",
        (game_id, through if through is not None else 2**63 - 1),
    ):
        (
            key,
            turn,
            elapsed,
            at,
            kind,
            obj,
            target,
            controller,
            seat,
            role,
            visible,
            origin,
            dest,
            amount,
            raw,
        ) = row
        if (
            role
            and seat in (1, 2)
            and visible
            and kind in ("life", "attack", "stack_push", "block")
        ):
            seats[seat] = role
        data = payload(raw)
        reason = data.get("reason")
        name = data.get("name")
        if kind in ("move", "identity", "stack_push"):
            if kind == "move" and dest not in ("battlefield", "stack"):
                faces.pop(obj, None)
            elif data.get("face_down"):
                faces.pop(obj, None)
            elif (
                obj is not None
                and isinstance(name, str)
                and name
                and (
                    dest == "battlefield"
                    or kind == "identity"
                    or kind == "stack_push"
                    and data.get("stack_kind") == "spell"
                )
            ):
                faces[obj] = name
                cards[name] = data.get("type")
        if key <= since or visible or not turn:
            continue
        label = f"[{faces[obj]}]" if obj in faces else None
        actor = seats.get(controller, role if seat == controller else None) if controller else role
        if kind == "move" and reason == "token_create" and dest == "battlefield":
            kind = "token"
            text = f"Created {label or 'a token'}"
        elif (
            kind == "move"
            and reason == "unknown"
            and data.get("category")
            and origin != dest
            and origin
            in ("battlefield", "hand", "library", "graveyard", "exile", "stack", "command")
            and dest in ("battlefield", "graveyard", "exile", "command", "hand")
        ):
            kind = "zone"
            public = name if name and not data.get("face_down") else None
            if public:
                cards[public] = data.get("type")
            subject = f"[{public}]" if public else "A card"
            text = f"{subject} moved from {origin} to {dest}"
        elif kind == "counter" and label and amount:
            counter = str(data.get("type") or "")
            if counter.startswith("counter_"):
                counter = _counter_names().get(counter[8:], "")
            unit = (counter + " " if counter else "") + (
                "counter" if abs(amount) == 1 else "counters"
            )
            text = (
                f"Added {amount} {unit} to {label}"
                if amount > 0
                else f"Removed {-amount} {unit} from {label}"
            )
        elif (
            kind == "pt"
            and label
            and type(data.get("power")) is int
            and type(data.get("toughness")) is int
        ):
            text = f"{label} is now {data['power']}/{data['toughness']}"
        elif kind == "attach" and label:
            if target is not None and target not in faces:
                continue
            text = f"Attached {label} to [{faces[target]}]" if target else f"Detached {label}"
        elif kind == "shuffle":
            text = "Shuffled library"
        elif kind == "damage" and amount:
            who = seats.get(data.get("target_seat"))
            recipient = (
                f"[{faces[target]}]"
                if target in faces
                else {"player": "you", "opponent": "opponent"}.get(who)
            )
            if not recipient:
                continue
            source = label or ("Combat" if data.get("combat") else "An effect")
            text = f"{source} dealt {amount} damage to {recipient}"
            kind = "combat_damage" if data.get("combat") else "damage"
        elif kind == "block":
            parts = []
            pairs = data.get("pairs")
            if not isinstance(pairs, list):
                continue
            for pair in pairs:
                if isinstance(pair, dict) and all(
                    type(pair.get(k)) is int for k in ("blocker", "attacker")
                ):
                    blocker = faces.get(pair.get("blocker"), "creature")
                    attacker = faces.get(pair.get("attacker"), "attacker")
                    parts.append(f"[{blocker}] blocked [{attacker}]")
            if not parts:
                continue
            text = " · ".join(parts)
        else:
            continue
        if elapsed is not None:
            text = f"[{elapsed//60}:{elapsed%60:02d}] {text}"
        result.append(
            dict(
                id=key,
                at=at,
                turn_number=turn,
                phase=None,
                step=None,
                actor_role=actor,
                event_type=kind,
                text=text,
                text_segments=_timeline_text_segments(text, cards),
                player_life=None,
                opponent_life=None,
                detail=True,
            )
        )
    return result
