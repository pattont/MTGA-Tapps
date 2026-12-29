"""Read replay row details and reconnect confirmed casts across omitted updates."""

from __future__ import annotations
import json
from typing import Any, Dict, List, Optional


def _payload(row: Dict[str, Any]) -> Dict[str, Any]:
    raw = row.get("payload_json")
    if not raw:
        return {}
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _int(value: Any) -> Optional[int]:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _obj(value: Any) -> Optional[str]:
    number = _int(value)
    return str(number) if number is not None else None


def _named_objects(row: Dict[str, Any]) -> List[str]:
    """Every object id a row names, in any column or payload field."""
    payload = _payload(row)
    values: List[Any] = [
        row.get("object_id"),
        row.get("target_object_id"),
        payload.get("target_object_id"),
        payload.get("source_object_id"),
        payload.get("by"),
        payload.get("with"),
        *(payload.get("object_ids") or []),
        *(payload.get("targets") or []),
        *(payload.get("payments") or {}),
    ]
    for pair in payload.get("pairs") or []:
        if isinstance(pair, dict):
            values.extend((pair.get("blocker"), pair.get("attacker")))
    return [obj for obj in (_obj(value) for value in values) if obj is not None]


def _renamed(row: Dict[str, Any], old: str, new: str) -> Dict[str, Any]:
    """``row`` with object id ``old`` replaced by ``new`` everywhere it appears."""

    def swap(value: Any) -> Any:
        return int(new) if _obj(value) == old else value

    out = dict(row)
    for column in ("object_id", "target_object_id"):
        out[column] = swap(row.get(column))
    payload = _payload(row)
    if payload:
        fixed = dict(payload)
        for key in ("target_object_id", "source_object_id", "by", "with"):
            if key in fixed:
                fixed[key] = swap(fixed[key])
        for key in ("object_ids", "targets"):
            if isinstance(fixed.get(key), list):
                fixed[key] = [swap(value) for value in fixed[key]]
        if isinstance(fixed.get("payments"), dict):
            fixed["payments"] = {str(swap(k)): v for k, v in fixed["payments"].items()}
        if isinstance(fixed.get("pairs"), list):
            fixed["pairs"] = [
                (
                    {
                        **pair,
                        "blocker": swap(pair.get("blocker")),
                        "attacker": swap(pair.get("attacker")),
                    }
                    if isinstance(pair, dict)
                    else pair
                )
                for pair in fixed["pairs"]
            ]
        out["payload_json"] = json.dumps(fixed)
    return out


def _restore_summarized_casts(rows):
    """Bridge a confirmed local exile cast only on explicit capture evidence.

    Leave the real row ids alone for bookmarks. No name-based matching,
    payment simulation, or mutation of the tracker's live object map.
    """
    for end in range(len(rows) - 1, -1, -1):
        row = rows[end]
        if row.get("zone_from") != "stack" or row.get("event_subtype") != "move":
            continue
        detail = _payload(row)
        old, new = _obj(detail.get("cast_origin")), _obj(row.get("object_id"))
        if not old or not new or new == old or detail.get("reason") != "resolve":
            continue
        earlier = rows[:end]
        origin = next(
            (
                r
                for r in reversed(earlier)
                if _obj(r.get("object_id")) == old
                and r.get("event_subtype") in ("move", "stack_push")
                and _payload(r).get("stack_kind", "spell") == "spell"
            ),
            None,
        )
        if (
            not origin
            or origin.get("zone_to") != "exile"
            or not origin.get("arena_id")
            or origin["arena_id"] != row.get("arena_id")
            or any(new in _named_objects(r) for r in earlier)
        ):
            continue
        start = end
        effect = None
        for i in range(end - 1, -1, -1):
            r = rows[i]
            if r.get("turn_number") != row.get("turn_number") or r.get("event_subtype") not in (
                "untap",
                "abilities",
                "pt",
                "sick",
                "unsick",
                "identity",
            ):
                break
            resolving = _payload(r).get("resolving")
            if isinstance(resolving, dict) and _obj(resolving.get("source")) == new:
                effect = resolving
                start = i
            elif effect and r.get("event_time") == rows[start].get("event_time"):
                start = i
        # Keep the original cast line once, on the real row. The temporary
        # stack entries have no log lines or independent bookmark anchors.
        base = dict(
            row,
            id=None,
            visible=0,
            text="",
            object_id=int(old),
            event_subtype="stack_push",
            zone_from="exile",
            zone_to="stack",
            elapsed_seconds=rows[start].get("elapsed_seconds"),
        )
        spell = {
            "stack_kind": "spell",
            "stack_id": f"gap-{new}",
            "name": detail.get("name"),
            "inferred": True,
        }
        before = [dict(base, payload_json=json.dumps(spell))]
        after = []
        if effect:
            ability = {
                "stack_kind": "trigger",
                "stack_id": f"trigger-{new}",
                "text": effect.get("text"),
                "name": detail.get("name"),
            }
            before.append(
                dict(base, zone_from=None, zone_to=None, payload_json=json.dumps(ability))
            )
            after.append(
                dict(
                    base,
                    event_subtype="stack_resolve",
                    zone_from=None,
                    zone_to=None,
                    payload_json=json.dumps({"stack_id": ability["stack_id"]}),
                )
            )
        tail = [_renamed(r, new, old) if new in _named_objects(r) else r for r in rows[end:]]
        rows = rows[:start] + before + rows[start:end] + after + tail
    return rows
