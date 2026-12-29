"""Public zone counts for the opponent rail. Never infer draws from a shrinking library."""

from typing import Optional


def observe_zones(tracker, zones, objects):
    game = tracker.game_state
    for zone in zones:
        kind = zone.get("type")
        if kind not in ("ZoneType_Hand", "ZoneType_Graveyard"):
            continue
        seat = tracker._normalize_seat_id(zone.get("ownerSeatId"))
        ids = zone.get("objectInstanceIds", [])
        if seat not in (1, 2) or not isinstance(ids, list):
            continue
        counts = game.overlay_zones.setdefault(seat, {})
        before = counts.copy()
        if kind == "ZoneType_Hand":
            counts["hand"] = len(ids)
        else:
            counts["graveyard"] = len(ids)
            try:
                counts["graveyard_mv"] = _graveyard_value(tracker, ids, objects)
            except Exception:
                # Optional local card metadata must never interrupt game tracking.
                counts["graveyard_mv"] = None
        if before != counts:
            tracker._live_status_dirty = True


def _graveyard_value(tracker, ids, objects) -> Optional[float]:
    total = 0
    for instance in ids:
        if not isinstance(instance, int):
            return None
        obj = tracker._lookup_object(instance, objects)
        group = obj.get("grpId")
        if not isinstance(group, int) or group <= 0:
            return None
        name = tracker.card_db.get_card_name(group)
        _, value = tracker._live_card_cost(name)
        if value is None:
            if tracker.card_db.get_card_type_category(group) == "Land":
                continue
            return None
        total += value
    return total


def with_opponent_zones(tracker, state):
    game = tracker.game_state
    seat = game.opponent_seat_id
    if seat in (1, 2) and seat != game.player_seat_id:
        counts = dict(game.overlay_zones.get(seat, {}))
        remaining = tracker._final_library_size(seat)
        if remaining is not None:
            counts["library"] = remaining
            size = game.observed_starting_deck_total_by_seat.get(seat)
            if size:
                counts["size"] = size
        if counts:
            state["opponent_zones"] = counts
    return state
