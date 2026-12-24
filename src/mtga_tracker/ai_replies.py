"""An AI Coach reply, read and checked before it is shown or saved.

``parse_reply`` strips ``<think>`` blocks and code fences, takes the first
``{`` through its matching ``}`` and reads it as JSON, then checks it against
the game:

- a moment's turn must fall from 1 to the game's total turns;
- a moment naming a card that is not in the game is dropped (and listed);
- an assessment outside good / mistake / unclear / unlucky becomes "unclear";
- at most 6 moments and 3 takeaways.

A sideboard plan is checked against the deck's newest list (``decklist``):

- a card brought in must be in the sideboard, a card taken out in the main
  deck (by name, either face, case aside), written back as the list spells it;
- a card's lines on one side add up, and more copies than the list holds
  drops the line;
- a card on both sides is dropped from both;
- a watch-for card the opponent was never seen with is dropped;
- every dropped line is listed; the totals in and out are kept as they are
  (``in_total``, ``out_total``), never evened out.

A losses review is checked against the losses sent (``letters``: A, B, C...):

- a pattern's game letter that is not one of them is dropped (and listed);
- a pattern's kind outside play / deck / matchup / luck becomes null (shown
  without a kind);
- at most 5 patterns and 3 next steps.

A reply that is text but not JSON is kept as ``plain`` (shown as written,
with "turn N" linked). An empty reply, an unclosed ``<think>`` block or a broken
JSON answer gives None. Nothing is saved. There is no retry.
"""

import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from .sideboard_plans import clean_card_name

MAX_MOMENTS = 6
MAX_TAKEAWAYS = 3
ASSESSMENTS = ("good", "mistake", "unclear", "unlucky")
CONFIDENCE = ("high", "medium", "low")
#: The longest piece of text kept from one field.
MAX_FIELD_CHARS = 2000
#: A sideboard plan's lines on one side at most (``sideboard_plans.MAX_LINES``
#: is 40; a sideboard holds 15 cards).
MAX_SWAP_LINES = 15
MAX_WATCH_FOR = 3
MAX_PATTERNS = 5
MAX_NEXT_STEPS = 3
PATTERN_KINDS = ("play", "deck", "matchup", "luck")

_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_FENCE = re.compile(r"^\s*```[a-zA-Z0-9_-]*\s*$", re.MULTILINE)
_TURN = re.compile(r"^\s*(?:turn|t)?\s*(\d{1,3})\s*$", re.IGNORECASE)
_LETTER = re.compile(r"^\s*(?:game\s+)?([a-z]{1,2})\s*[.)]?\s*$", re.IGNORECASE)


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


def incomplete_reason(raw: str) -> Optional[str]:
    """Catch interrupted output even from a server that reports a normal stop."""
    text = strip_thinking(raw)
    if not text:
        return "thinking without an answer"
    unfenced = _FENCE.sub("", text).strip()
    if not unfenced:
        return "empty response"
    if _starts_object(unfenced) and _json_object(unfenced) is None:
        return "incomplete JSON"
    return None


def _starts_object(text: str) -> bool:
    # Allow an introduction before a JSON answer and mana symbols in prose.
    return bool(re.search(r'^\s*\{\s*(?:"|\Z)', text, re.MULTILINE))


def _json_object(text: str) -> Optional[dict]:
    start = text.find("{")
    if start < 0:
        return None
    try:
        # Accept prose after the first complete object, never a partial one.
        value, _ = json.JSONDecoder().raw_decode(text, start)
    except (ValueError, RecursionError):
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


def _event_index(value, size):
    """Accept the prompt's E12 or the requested integer 12."""
    match = re.fullmatch(r"[Ee]?([0-9]{1,9})", str(value).strip())
    index = int(match[1]) if match else 0
    return index if 1 <= index <= size else None


def _decision(raw, turn, card, anchors, events, dropped):
    """Resolve a citation in the exact game log after cuts and merging."""
    lines = anchors.get(turn)
    if not lines:
        dropped.append(f"Turn {turn} has no detailed record")
        return None
    decision = _event_index(raw.get("decision"), len(events))
    if not decision or events[decision - 1][0] != turn:
        dropped.append(f"Turn {turn} has no matching decision event")
        return None
    _, text, row_id = events[decision - 1]
    extra = {"row_id": row_id}
    if raw.get("prior") is not None:
        prior = _event_index(raw["prior"], len(events))
        if not prior or prior >= decision:
            dropped.append(f"Turn {turn} cites evidence unavailable before the decision")
            return None
        earlier, _, earlier_id = events[prior - 1]
        if earlier > turn or (
            earlier_id is not None and row_id is not None and earlier_id >= row_id
        ):
            dropped.append(f"Turn {turn} cites evidence out of order")
            return None
        if earlier_id is not None:
            extra.update(prior_row_id=earlier_id, prior_turn=earlier)
    if card:
        pattern = re.compile(r"(?<!\w)" + re.escape(_card_key(card)) + r"(?!\w)")
        if not pattern.search(text.casefold()):
            dropped.append(f"{card} does not match the cited action on turn {turn}")
            return None
        matches = {i for line, i in lines if pattern.search(line.casefold())}
        observations = [
            line[8:] for line, i in lines if line.startswith("Replay: ") and i in matches
        ]
        if observations:
            extra["observations"] = observations[:6]
    return extra


def _game(
    data: Dict[str, Any],
    total_turns: Optional[int],
    known: Optional[Set[str]],
    anchors=None,
    kept_lands=None,
    opener=False,
) -> Dict[str, Any]:
    dropped: List[str] = []
    moments: List[Dict[str, Any]] = []
    events = [(turn, line, row) for turn, lines in (anchors or {}).items() for line, row in lines]
    raw_moments = data.get("moments")
    for raw in raw_moments if isinstance(raw_moments, list) else []:
        if not isinstance(raw, dict):
            continue
        turn = _turn(raw.get("turn"))
        title = _text(raw.get("title")) or ""
        card = _text(raw.get("card"))
        # A provider may number the opening decision zero. The timeline
        # and replay link it to the first turn, never to later actions.
        opening = (
            opener
            and turn in (0, 1)
            and not card
            and raw.get("decision") is None
            and raw.get("prior") is None
            and re.search(r"\b(?:hand|open(?:er|ing)|keep|kept|mulligan|bottom)\b", title, re.I)
        )
        if opening:
            turn = 1
        if turn is None or turn < 1 or (total_turns is not None and turn > int(total_turns)):
            dropped.append(f"a moment at turn {raw.get('turn')!s} ({title or 'untitled'})")
            continue
        if card and known is not None and _card_key(card) not in known:
            dropped.append(f"a moment naming {card}, which is not in this game")
            continue
        extra = {}
        if opening:
            extra["opener"] = True
        elif anchors is not None:
            extra = _decision(raw, turn, card, anchors, events, dropped)
            if extra is None:
                continue
        if (
            turn == 1
            and kept_lands is not None
            and re.search(
                r"\b(?:zero|one|two|three|four|five|six|seven|[0-7])[ -]lands?\b", title, re.I
            )
            and re.search(r"open|keep|kept|hand", title, re.I)
        ):
            title = f"Opening hand · {kept_lands} land" + ("s" if kept_lands != 1 else "")
        for field in ("alternative", "tradeoff"):
            if _text(raw.get(field)):
                extra[field] = _text(raw[field])
        assessment = str(raw.get("assessment") or "").strip().lower()
        if raw.get("highlight") is True and assessment in ("good", "mistake") and title:
            extra["highlight"] = True
        moments.append(
            {
                **extra,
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


def _check_highlights(checked):
    """Never invent a ranking. Resolve ambiguity across the entire checked match."""
    for assessment in ("good", "mistake"):
        picks = [
            m for m in checked["moments"] if m.get("highlight") and m["assessment"] == assessment
        ]
        if len(picks) > 1:
            for moment in picks:
                moment.pop("highlight")


def _usable_game(data: Dict[str, Any]) -> bool:
    return bool(data["verdict"] or data["answer"] or data["moments"] or data["takeaways"])


def _count(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    text = str(value or "").strip().lower().rstrip("x").strip()
    return int(text) if text.isdigit() else None


def _pool(lines: Any) -> Dict[str, Tuple[str, int]]:
    """A list's cards by every key a reply may name them by: card key -> (the
    list's spelling, copies). ``lines`` is ``[{name, quantity}]`` or ``{name: copies}``."""
    items = (
        lines.items()
        if isinstance(lines, dict)
        else (
            (line.get("name"), line.get("quantity"))
            for line in lines or []
            if isinstance(line, dict)
        )
    )
    copies: Dict[str, int] = {}
    for name, quantity in items:
        if name:
            spelled = clean_card_name(str(name))
            copies[spelled] = copies.get(spelled, 0) + int(quantity or 0)
    pool: Dict[str, Tuple[str, int]] = {}
    for name, count in copies.items():
        for key in card_keys([name]):
            pool.setdefault(key, (name, count))
    return pool


def _swap_side(
    raw_lines: Any, pool: Dict[str, Tuple[str, int]], where: str, dropped: List[str]
) -> List[Dict[str, Any]]:
    """One side's lines, checked against ``pool`` (the sideboard or the main deck)."""
    merged: Dict[str, Dict[str, Any]] = {}
    for raw in raw_lines if isinstance(raw_lines, list) else []:
        if not isinstance(raw, dict):
            continue
        card = _text(raw.get("card") or raw.get("name"))
        if not card:
            continue
        count = _count(raw.get("count", raw.get("quantity")))
        if count is None or count < 1:
            dropped.append(f"{card}: no number of copies")
            continue
        found = pool.get(_card_key(card))
        if found is None:
            dropped.append(f"{count} {card}, which is not in your {where}")
            continue
        name, _copies = found
        line = merged.get(name)
        if line is None:
            merged[name] = {"card": name, "count": count, "why": _text(raw.get("why"))}
        else:
            line["count"] += count
            line["why"] = line["why"] or _text(raw.get("why"))
    kept = []
    for name, line in merged.items():
        copies = pool[_card_key(name)][1]
        if line["count"] > copies:
            dropped.append(f"{line['count']} {name}: your {where} has {copies}")
            continue
        kept.append(line)
    if len(kept) > MAX_SWAP_LINES:
        dropped.append(f"{len(kept) - MAX_SWAP_LINES} lines past the first {MAX_SWAP_LINES}")
        kept = kept[:MAX_SWAP_LINES]
    return kept


def _sideboard(
    data: Dict[str, Any], decklist: Optional[dict], known: Optional[Set[str]]
) -> Dict[str, Any]:
    dropped: List[str] = []
    decklist = decklist or {}
    cards_in = _swap_side(data.get("in"), _pool(decklist.get("sideboard")), "sideboard", dropped)
    cards_out = _swap_side(data.get("out"), _pool(decklist.get("main")), "main deck", dropped)
    both = {line["card"] for line in cards_in} & {line["card"] for line in cards_out}
    for name in sorted(both):
        dropped.append(f"{name}, which it put both in and out")
    cards_in = [line for line in cards_in if line["card"] not in both]
    cards_out = [line for line in cards_out if line["card"] not in both]
    watch: List[Dict[str, Any]] = []
    raw_watch = data.get("watch_for")
    for raw in raw_watch if isinstance(raw_watch, list) else []:
        if isinstance(raw, dict):
            card, why = _text(raw.get("card")), _text(raw.get("why"))
        else:
            card, why = None, _text(raw)
        if not card and not why:
            continue
        if card and known is not None and _card_key(card) not in known:
            dropped.append(f"watching for {card}, which they were never seen with")
            continue
        watch.append({"card": card, "why": why})
    if len(watch) > MAX_WATCH_FOR:
        dropped.append(
            f"{len(watch) - MAX_WATCH_FOR} watch-for notes past the first {MAX_WATCH_FOR}"
        )
        watch = watch[:MAX_WATCH_FOR]
    confidence = str(data.get("confidence") or "").strip().lower()
    return {
        "summary": _text(data.get("summary")) or "",
        "in": cards_in,
        "out": cards_out,
        "in_total": sum(line["count"] for line in cards_in),
        "out_total": sum(line["count"] for line in cards_out),
        "on_play_vs_draw": _text(data.get("on_play_vs_draw")),
        "watch_for": watch,
        "confidence": confidence if confidence in CONFIDENCE else None,
        "dropped": dropped,
    }


def _usable_sideboard(data: Dict[str, Any]) -> bool:
    return bool(data["summary"] or data["in"] or data["out"])


def _letters(raw: Any, title: str, known: Optional[Set[str]], dropped: List[str]) -> List[str]:
    """A pattern's game letters, upper case, each once, only those sent."""
    out: List[str] = []
    items = raw if isinstance(raw, list) else [raw] if isinstance(raw, str) else []
    for item in items:
        if isinstance(item, (dict, list)) or item is None:
            continue
        match = _LETTER.match(str(item))
        value = match.group(1).upper() if match else str(item).strip()
        if not match or (known is not None and value not in known):
            dropped.append(
                f"game {value or '?'} in {title or 'a pattern'}, which is not one of these losses"
            )
            continue
        if value not in out:
            out.append(value)
    return out


def _losses(data: Dict[str, Any], letters: Optional[Sequence[str]], metrics=None) -> Dict[str, Any]:
    dropped: List[str] = []
    known = {str(letter).upper() for letter in letters} if letters is not None else None
    patterns: List[Dict[str, Any]] = []
    raw_patterns = data.get("patterns")
    for raw in raw_patterns if isinstance(raw_patterns, list) else []:
        if not isinstance(raw, dict):
            continue
        title = _text(raw.get("title")) or ""
        explanation = _text(raw.get("explanation")) or ""
        if not title and not explanation:
            continue
        kind = str(raw.get("kind") or "").strip().lower()
        games = _letters(raw.get("games"), title, known, dropped)
        metric = raw.get("metric")
        extra = {}
        if metrics is not None:
            if isinstance(metric, str) and metric in metrics:
                extra["metric"] = metric
                games = [g for g in games if g in metrics[metric]["letters"]]
            if len(games) < 2:
                dropped.append(f"{title or 'Pattern'} lacks two supporting games")
                continue
        elif not games and known is not None:
            continue
        patterns.append(
            {
                "title": title,
                **extra,
                "games": games,
                "explanation": explanation,
                "kind": kind if kind in PATTERN_KINDS else None,
                "advice": _text(raw.get("advice")),
            }
        )
    if len(patterns) > MAX_PATTERNS:
        dropped.append(f"{len(patterns) - MAX_PATTERNS} patterns past the first {MAX_PATTERNS}")
        patterns = patterns[:MAX_PATTERNS]
    raw_steps = data.get("next_steps")
    steps = [
        text
        for text in (_text(item) for item in (raw_steps if isinstance(raw_steps, list) else []))
        if text
    ][:MAX_NEXT_STEPS]
    confidence = str(data.get("confidence") or "").strip().lower()
    return {
        "summary": _text(data.get("summary")) or "",
        "patterns": patterns,
        "luck_note": _text(data.get("luck_note")),
        "next_steps": steps,
        "confidence": confidence if confidence in CONFIDENCE else None,
        "dropped": dropped,
    }


def _usable_losses(data: Dict[str, Any]) -> bool:
    return bool(data["summary"] or data["patterns"] or data["luck_note"] or data["next_steps"])


def parse_reply(
    raw: Optional[str],
    kind: str,
    *,
    total_turns: Optional[int] = None,
    known_cards: Optional[Set[str]] = None,
    decklist: Optional[dict] = None,
    letters: Optional[Sequence[str]] = None,
    anchors=None,
    kept_lands=None,
    log_gap=None,
    opener=False,
    metrics=None,
    match_scope=None,
) -> Optional[ParsedReply]:
    """The reply as ``structured`` (checked JSON in ``data``) or ``plain``
    (its text); None when nothing usable came back. ``known_cards`` are the
    card names in the game (any spelling ``card_keys`` accepts), or for a
    sideboard plan the opponent's cards seen; ``decklist`` is the sideboard
    plan's list, ``{"main": [...], "sideboard": [...]}`` of ``{name, quantity}``;
    ``letters`` the losses review's game letters (A, B, ...)."""
    text = strip_thinking(raw)
    if not text:
        return None
    unfenced = _FENCE.sub("", text).strip()
    if not unfenced:
        return None
    data = _json_object(unfenced)
    if data is None:
        if _starts_object(unfenced):
            return None
        return ParsedReply("plain", None, unfenced, [])
    if kind == "match":
        checked = _match(data, match_scope) if match_scope else None
        return ParsedReply("structured", checked, unfenced, checked["dropped"]) if checked else None
    if kind == "game":
        known = card_keys(known_cards) if known_cards is not None else None
        checked = _game(data, total_turns, known, anchors, kept_lands, opener)
        _check_highlights(checked)
        if anchors is not None:
            checked["limits"] = log_gap
        if not _usable_game(checked):
            return None
        return ParsedReply("structured", checked, unfenced, list(checked["dropped"]))
    if kind == "sideboard":
        known = card_keys(known_cards) if known_cards is not None else None
        checked = _sideboard(data, decklist, known)
        for side in ("on_play", "on_draw"):
            variant = data.get(side)
            if isinstance(variant, dict) and (variant.get("in") or variant.get("out")):
                checked[side] = _sideboard(variant, decklist, known)
        if not _usable_sideboard(checked) and not any(k in checked for k in ("on_play", "on_draw")):
            return None
        return ParsedReply("structured", checked, unfenced, list(checked["dropped"]))
    if kind == "losses":
        checked = _losses(data, letters, metrics)
        if not _usable_losses(checked):
            return None
        return ParsedReply("structured", checked, unfenced, list(checked["dropped"]))
    return ParsedReply("structured", data, unfenced, [])


# Some models repeat their proposed card list at the end of the assessment.
# Keep the discussion of actual choices. Only structured arrays supply swaps.
_PROPOSED_SWAPS = re.compile(
    r"(?:^|(?<=[.!?])\s+)(?:(?:a |an |the |my )?(?:balanced |better |complete |suggested )?"
    r"(?:alternative|suggested swaps?|proposed swaps?)\b|"
    r"(?:there is|there['’]s) no need to (?:cut|remove|keep|bring in|board out)\b|"
    r"(?:(?:i(?: would|['’]d)?|you (?:could|should)) )?(?:bring in|board in|cut|add|take out|side in) "
    r"(?:[0-9]+|one|two|three|four)\b|(?:in|out)\s*[:+–-])",
    re.I,
)


def _match(data, scope):
    """Check each moment against its own game and every plan against its own list."""
    checked = _game(dict(data, moments=[]), None, None)
    checked["limits"] = " ".join(scope.get("log_gaps", [])) or None
    checked["boarding"] = []
    dropped = checked["dropped"]
    checks = scope["checks"]

    def swaps(raw, deck, label, *, required=True):
        parsed = _sideboard(dict(raw, watch_for=[]), deck, None)
        for side in ("in", "out"):
            lines = raw.get(side, [])
            if not isinstance(lines, list) or any(
                not isinstance(line, dict) or not _text(line.get("card") or line.get("name"))
                for line in lines
            ):
                parsed["dropped"].append(f"Invalid {side} list")
            elif any(not _text(line.get("why")) for line in lines):
                parsed["dropped"].append(f"Missing explanation for a card going {side}")
        if parsed["in_total"] != parsed["out_total"]:
            parsed["dropped"].append("Unequal numbers in and out")
        if required and not parsed["in_total"] and not parsed["dropped"]:
            parsed["dropped"].append("No card list to check")
        dropped.extend(f"{label}: {reason}" for reason in parsed["dropped"])
        return parsed

    seen = set()
    for field in ("moments", "boarding"):
        items = data.get(field)
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            n = _count(item.get("game"))
            if n not in checks:
                dropped.append("Unknown game in " + field)
                continue
            game = checks[n]
            if field == "moments":
                if len(checked[field]) >= MAX_MOMENTS:
                    dropped.append("Extra moment")
                    continue
                parsed = _game(
                    {"moments": [item]},
                    game["turns"],
                    card_keys(game["cards"]),
                    game["anchors"],
                    game.get("kept_lands"),
                    game.get("opener", False),
                )
                dropped.extend(f"G{n}: {reason}" for reason in parsed["dropped"])
                checked[field].extend(dict(m, game=n) for m in parsed["moments"])
            elif game["can_compare"] and n not in seen:
                seen.add(n)
                keep = item.get("keep") is True
                assessment = _text(item.get("assessment"))
                if assessment:
                    assessment = _PROPOSED_SWAPS.split(assessment, maxsplit=1)[0].strip() or None
                if keep and (item.get("in") or item.get("out") or not assessment):
                    dropped.append(f"G{n}: conflicting or unexplained advice to keep the list")
                    continue
                board = swaps(item, scope["original"], f"G{n}", required=not keep)
                # Do not present a partial alternative or let prose substitute for
                # a checked list. Actual changes come from the recorded decks.
                if not board["dropped"]:
                    board.update(
                        game=n, assessment=assessment, keep=keep, summary="", on_play_vs_draw=None
                    )
                    checked[field].append(board)
            else:
                dropped.append(f"G{n}: duplicate or unavailable sideboard comparison")
    for n, game in checks.items():
        if game["can_compare"] and n not in seen:
            dropped.append(f"G{n}: no sideboarding assessment returned")
    raw = data.get("plan")
    if isinstance(raw, dict) and scope.get("decklist"):
        variants = ("on_play", "on_draw")
        plan = swaps(
            raw,
            scope["decklist"],
            "Next time",
            required=not any(isinstance(raw.get(side), dict) for side in variants),
        )
        for side in variants:
            if isinstance(raw.get(side), dict):
                variant = swaps(raw[side], scope["decklist"], side.replace("_", " ").capitalize())
                if variant["in"] or variant["out"]:
                    plan[side] = variant
        if plan["in"] or plan["out"] or any(k in plan for k in variants):
            checked["plan"] = plan
    _check_highlights(checked)
    return checked if _usable_game(checked) or checked["boarding"] or checked.get("plan") else None
