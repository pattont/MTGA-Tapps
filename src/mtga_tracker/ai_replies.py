"""A Second Opinion reply, read and checked before it is shown or saved.

``parse_reply`` strips ``<think>`` blocks and code fences, takes the first
``{`` through its matching ``}`` and reads it as JSON, then checks it against
the game:

- a moment's turn must fall from 1 to the game's total turns;
- a moment naming a card that is not in the game is dropped (and listed);
- an assessment outside good / mistake / unclear / unlucky becomes "unclear";
- at most 6 moments and 3 takeaways.

A reply that is text but not JSON is kept as ``plain`` (shown as written,
with "turn N" linked). An empty reply or an unclosed ``<think>`` block gives
None: nothing usable, nothing is saved. There is no retry.
"""

import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Set

from .sideboard_plans import clean_card_name

MAX_MOMENTS = 6
MAX_TAKEAWAYS = 3
ASSESSMENTS = ("good", "mistake", "unclear", "unlucky")
CONFIDENCE = ("high", "medium", "low")
#: The longest piece of text kept from one field.
MAX_FIELD_CHARS = 2000

_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_FENCE = re.compile(r"^\s*```[a-zA-Z0-9_-]*\s*$", re.MULTILINE)
_TURN = re.compile(r"^\s*(?:turn|t)?\s*(\d{1,3})\s*$", re.IGNORECASE)


@dataclass(frozen=True)
class ParsedReply:
    status: str  # 'structured' | 'plain'
    data: Optional[dict]
    text: str
    dropped: List[str] = field(default_factory=list)


def strip_thinking(raw: Optional[str]) -> Optional[str]:
    """The reply without its reasoning; None when a ``<think>`` block never
    closes (the model ran out of room before answering)."""
    text = _THINK_BLOCK.sub("", str(raw or ""))
    lower = text.lower()
    if "<think>" in lower:
        return None
    # Some servers drop the opening tag and send only "</think>".
    closing = lower.rfind("</think>")
    if closing >= 0:
        text = text[closing + len("</think>") :]
    return text.strip()


def _json_object(text: str) -> Optional[dict]:
    start = text.find("{")
    if start < 0:
        return None
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return _loads(text[start : index + 1])
    end = text.rfind("}")
    return _loads(text[start : end + 1]) if end > start else None


def _loads(text: str) -> Optional[dict]:
    try:
        value = json.loads(text)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _text(value: Any) -> Optional[str]:
    if value is None or isinstance(value, (dict, list, bool)):
        return None
    text = " ".join(str(value).split())
    if not text or text.lower() in ("null", "none", "n/a"):
        return None
    return text[:MAX_FIELD_CHARS]


def _turn(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    match = _TURN.match(str(value or ""))
    return int(match.group(1)) if match else None


def _card_key(name: str) -> str:
    return clean_card_name(name).strip().casefold()


def card_keys(names: Iterable[str]) -> Set[str]:
    """Every way a card in the game can be named: the whole name and each face."""
    keys: Set[str] = set()
    for name in names:
        if not name:
            continue
        key = _card_key(str(name))
        keys.add(key)
        keys.update(face.strip() for face in key.split(" // ") if face.strip())
    return keys


def _game(
    data: Dict[str, Any], total_turns: Optional[int], known: Optional[Set[str]]
) -> Dict[str, Any]:
    dropped: List[str] = []
    moments: List[Dict[str, Any]] = []
    raw_moments = data.get("moments")
    for raw in raw_moments if isinstance(raw_moments, list) else []:
        if not isinstance(raw, dict):
            continue
        turn = _turn(raw.get("turn"))
        title = _text(raw.get("title")) or ""
        if turn is None or turn < 1 or (total_turns and turn > int(total_turns)):
            dropped.append(f"a moment at turn {raw.get('turn')!s} ({title or 'untitled'})")
            continue
        card = _text(raw.get("card"))
        if card and known is not None and _card_key(card) not in known:
            dropped.append(f"a moment naming {card}, which is not in this game")
            continue
        assessment = str(raw.get("assessment") or "").strip().lower()
        moments.append(
            {
                "turn": turn,
                "title": title,
                "card": card,
                "what_happened": _text(raw.get("what_happened")) or "",
                "assessment": assessment if assessment in ASSESSMENTS else "unclear",
                "advice": _text(raw.get("advice")),
            }
        )
    if len(moments) > MAX_MOMENTS:
        dropped.append(f"{len(moments) - MAX_MOMENTS} moments past the first {MAX_MOMENTS}")
        moments = moments[:MAX_MOMENTS]
    raw_takeaways = data.get("takeaways")
    takeaways = [
        text
        for text in (
            _text(item) for item in (raw_takeaways if isinstance(raw_takeaways, list) else [])
        )
        if text
    ][:MAX_TAKEAWAYS]
    confidence = str(data.get("confidence") or "").strip().lower()
    return {
        "verdict": _text(data.get("verdict")) or "",
        "answer": _text(data.get("answer")),
        "moments": moments,
        "takeaways": takeaways,
        "confidence": confidence if confidence in CONFIDENCE else None,
        "limits": _text(data.get("limits")),
        "dropped": dropped,
    }


def _usable_game(data: Dict[str, Any]) -> bool:
    return bool(data["verdict"] or data["answer"] or data["moments"] or data["takeaways"])


def parse_reply(
    raw: Optional[str],
    kind: str,
    *,
    total_turns: Optional[int] = None,
    known_cards: Optional[Set[str]] = None,
    decklist: Optional[dict] = None,
) -> Optional[ParsedReply]:
    """The reply as ``structured`` (checked JSON in ``data``) or ``plain``
    (its text); None when nothing usable came back. ``known_cards`` are the
    card names in the game (any spelling ``card_keys`` accepts);
    ``decklist`` is for the sideboard kind (stage 4)."""
    del decklist  # read by the sideboard kind's checks
    text = strip_thinking(raw)
    if not text:
        return None
    unfenced = _FENCE.sub("", text).strip()
    if not unfenced:
        return None
    data = _json_object(unfenced)
    if data is None:
        return ParsedReply("plain", None, unfenced, [])
    if kind == "game":
        known = card_keys(known_cards) if known_cards is not None else None
        checked = _game(data, total_turns, known)
        if not _usable_game(checked):
            return ParsedReply("plain", None, unfenced, [])
        return ParsedReply("structured", checked, unfenced, list(checked["dropped"]))
    return ParsedReply("structured", data, unfenced, [])
