"""What an AI sideboard plan sends: one own deck against one opponent deck.

``build_sideboard_prompt`` reads the Sideboard guide's own evidence
(``matchup_sideboard.matchup_sideboard``, over every game, no page filter):
the deck's newest registered main deck (with its mana curve line) and
sideboard, its Best-of-3 record against the opponent deck before and after
boarding, and the swaps of each finished match with their results. To that it adds the opponent's cards seen
across every constructed game against that deck (any of the player's decks:
what they play does not depend on what the player brought), read from
``game_card_summary`` one statement per slice of names (``_in_chunks``), the
player's saved plan when there is one, and the rules text of the player's
nonland cards, the sideboard and the opponent's cards (Arena's local card
database, never online).

Names. As in the game prompt, nothing structured carries a name: card names
come from decklists and the card table, counts and dates from the games. The
free text is the own deck's name, the opponent deck's name (the player can
rename either) and the saved plan's note. Each passes through
``name_scrub.scrub`` with every display name of the games behind the prompt
(both seats; the tracker's "Opponent"/"You" placeholders are not names) and
is then checked with ``find_names``: a name still there raises ``NameLeft``
and nothing is sent.

Budget. Cut levels 0 to ``MAX_CUT_LEVEL`` (4) until it fits: their lands
left out; swaps of the newest 5 matches and cards shown once left out;
shorter card text; no card text for the main deck. Each level also lists
fewer of their cards (``OPPONENT_CARDS``, most games first). Past the last
level ``fits`` is False.
"""

import re
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .ai_prompts import (
    _BASICS,
    SYSTEM_SIDEBOARD,
    Prompt,
    _card_line,
    _card_texts,
    _check_names,
    _free_text,
    _mana_only_land,
    _real_names,
    mana_curve_line,
    tokens_for,
)
from .format_normalizer import PIONEER_LABEL, deck_pool

#: The deepest cut; past it the request is "too long for this model".
MAX_CUT_LEVEL = 4
#: Matches whose swaps are sent: all of them up to this many, newest first...
SWAP_MATCHES = 20
#: ...and this many from cut level 2.
SWAP_MATCHES_CUT = 5
#: Opponent cards listed at most, by cut level (most games first).
OPPONENT_CARDS = (60, 40, 30, 20, 15)
#: A card's text from cut level 3 (characters).
SHORT_TEXT = 110
_UNKNOWN_CARD = re.compile(r"card #\d+\b", re.IGNORECASE)
_SUFFIX = re.compile(r"\s+\([^()]*\)$")
_POOL_WORDS = {
    "standard": "Standard",
    "explorer": PIONEER_LABEL,
    "historic": "Historic",
    "timeless": "Timeless",
    "alchemy": "Alchemy",
}


class NoDecklist(ValueError):
    """The deck has no recorded list, or its newest list has no sideboard."""


def _plain(name: str) -> str:
    return _SUFFIX.sub("", str(name)).strip() or str(name)


def _asked(group_or_names: Any) -> Tuple[Optional[str], List[str]]:
    """(group, names): a string is a group by its name, a sequence exact names."""
    if isinstance(group_or_names, str):
        return " ".join(group_or_names.split()) or None, []
    names = [str(name) for name in group_or_names or [] if str(name or "").strip()]
    return None, names


def _opponent_side(
    conn: sqlite3.Connection,
    scopes: Sequence[Tuple[str, List[Any]]],
    shown_sql: str,
    deck: str,
) -> Dict[str, Any]:
    """Every constructed game against the opponent deck (the scopes): how
    many, each seat's display names, the format and shown name most played
    with ``deck``, and the opponent's cards with the games each was seen in
    and its plays."""
    constructed: Dict[Any, bool] = {}

    def keeps(raw_format: Any) -> bool:
        if raw_format not in constructed:
            pool = deck_pool(raw_format)
            constructed[raw_format] = pool is not None and pool != "brawl"
        return constructed[raw_format]

    games = 0
    opponent_names: Dict[str, None] = {}
    player_names: Dict[str, None] = {}
    pools: Dict[str, int] = {}
    shown: Dict[str, int] = {}
    cards: Dict[str, Dict[str, Any]] = {}
    for where, params in scopes:
        for raw_format, opp_name, own_name, own_deck, name, count in conn.execute(
            f"""
            SELECT m.format, po.display_name, pp.display_name, pp.deck_name, {shown_sql},
                   COUNT(*)
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
            CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            WHERE {where}
            GROUP BY 1, 2, 3, 4, 5
            """,
            params,
        ):
            if not keeps(raw_format):
                continue
            games += int(count or 0)
            for value, found in ((opp_name, opponent_names), (own_name, player_names)):
                for real in _real_names(value):
                    found[real] = None
            if own_deck == deck:
                pool = deck_pool(raw_format) or ""
                pools[pool] = pools.get(pool, 0) + int(count or 0)
            if name:
                shown[str(name)] = shown.get(str(name), 0) + int(count or 0)
        for raw_format, display_name, type_category, game_rowids, plays, post, last in conn.execute(
            f"""
            SELECT m.format, s.display_name, s.type_category,
                   GROUP_CONCAT(DISTINCT g.rowid), SUM(s.played_count), COUNT(DISTINCT CASE WHEN g.game_number>1 THEN g.id END), MAX(g.started_at)
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            CROSS JOIN game_card_summary s ON s.participant_id = po.id AND s.game_id = g.id
            WHERE {where}
            GROUP BY m.format, s.display_name, s.type_category
            """,
            params,
        ):
            if not keeps(raw_format) or not display_name:
                continue
            if _UNKNOWN_CARD.search(str(display_name)):
                continue
            card_name = _plain(str(display_name))
            card = cards.setdefault(
                card_name, {"name": card_name, "type": None, "games": set(), "plays": 0}
            )
            card["games"].update(str(game_rowids or "").split(","))
            card.setdefault("pools", set()).add(deck_pool(raw_format))
            card["last"] = max(card.get("last", ""), str(last or "")[:10])
            card["post"] = card.get("post", 0) + int(post)
            card["plays"] += int(plays or 0)
            if type_category and card["type"] in (None, "Other"):
                card["type"] = str(type_category)
            if "(Land)" in str(display_name) and card["type"] in (None, "Other"):
                card["type"] = "Land"
    pool = max(pools, key=pools.get) if pools else None
    ranked = sorted(
        cards.values(),
        key=lambda card: (
            pool not in card["pools"],
            -card["post"],
            -len(card["games"]),
            tuple(-ord(c) for c in card["last"].ljust(10)),
            -card["plays"],
            card["name"].casefold(),
        ),
    )
    return {
        "games": games,
        "opponent_names": list(opponent_names),
        "player_names": list(player_names),
        "pool": max(pools, key=lambda pool: pools[pool]) if pools else None,
        "shown": shown,
        "cards": [
            {
                "name": card["name"],
                "type": card["type"],
                "games": len(card["games"]),
                "plays": card["plays"],
                "post": card["post"],
                "last": card["last"],
                "same": pool in card["pools"],
            }
            for card in ranked
        ],
    }


def sideboard_facts(db_path: Path, deck: str, group_or_names: Any) -> Dict[str, Any]:
    """Everything the prompt is made of, read from the database (no names
    in it but the display-name lists the scrub reads). Raises LookupError
    when no game is against the opponent deck and ``NoDecklist`` when the
    deck has no list or no sideboard."""
    from . import sideboard_plans
    from .dashboard import _games_filter, _matchup_deck_info, _matchup_scopes
    from .matchup_sideboard import matchup_sideboard

    db_path = Path(db_path).expanduser()
    group, names = _asked(group_or_names)
    deck = str(deck or "").strip() and str(deck)
    if not deck:
        raise NoDecklist("Say which of your decks: deck.")
    evidence = matchup_sideboard(db_path, names, deck=deck, group=group)
    decklist = evidence["decklist"]
    if not decklist["main"]:
        raise NoDecklist(f"No decklist recorded for {deck} yet.")
    if not decklist["sideboard"]:
        raise NoDecklist(f"Your newest list for {deck} has no sideboard.")
    where, params = _games_filter(None, None, None, None, None, db_path=db_path)
    with sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        group_text, wanted, shown_sql, scopes = _matchup_scopes(
            conn, group or "", names, where, params
        )
        side = _opponent_side(conn, scopes, shown_sql, deck)
        info = {
            entry["opponent_deck"]: entry
            for named_where, named_params in scopes
            for entry in _matchup_deck_info(conn, named_where, named_params)
        }
        plan = sideboard_plans.read_plan(
            conn, deck, evidence["plan_group"], deck_id=evidence.get("deck_id")
        )
    most = max(side["shown"], key=lambda name: side["shown"][name], default=None)
    colors = (info.get(most) or {}).get("colors") if most else None
    return {
        "deck": deck,
        "group": group_text or None,
        "names": wanted,
        "evidence": evidence,
        "side": side,
        "colors": colors or "",
        "plan": plan,
    }


def _count_text(lines: Sequence[Dict[str, Any]], key: str = "quantity") -> str:
    return "; ".join(f"{int(line[key])} {_plain(line['name'])}" for line in lines)


def _wl(record: Dict[str, int]) -> str:
    return f"{record['wins']}-{record['losses']}"


def _split_text(split: Dict[str, Dict[str, int]]) -> str:
    parts = [_wl(split["all"])]
    sides = [
        f"{label} {_wl(split[key])}"
        for key, label in (("play", "on the play"), ("draw", "on the draw"))
        if split[key]["wins"] + split[key]["losses"]
    ]
    return parts[0] + (f" ({', '.join(sides)})" if sides else "")


def _record_lines(evidence: Dict[str, Any]) -> List[str]:
    record = evidence["record"]
    matches = int(evidence["bo3_matches"])
    if matches == 0:
        return [
            "Record: no finished Best-of-3 match with this deck against it yet; "
            "the plan rests on the cards seen only."
        ]
    lines = [
        f"Record over {matches} finished Best-of-3 match{'es' if matches != 1 else ''}: "
        f"game 1 {_split_text(record['game1'])}; games 2-3 {_split_text(record['post'])}; "
        f"matches {_wl(record['matches'])}."
    ]
    if matches < 3:
        lines.append(f"Only {matches} match{'es' if matches != 1 else ''}: thin evidence.")
    return lines


def _result_word(outcome: Any) -> str:
    return {"win": "won", "loss": "lost"}.get(str(outcome or ""), "result not known")


def _swaps_lines(evidence: Dict[str, Any], limit: int) -> Tuple[List[str], int]:
    """The swaps of each finished match, newest first: each later game's
    cards in and out against game 1 of its match, with its result."""
    lines: List[str] = []
    sent = 0
    for match in evidence["matches"]:
        later = [
            game
            for game in match["games"]
            if (game.get("number") or 0) >= 2 and (game["in"] or game["out"])
        ]
        if not later:
            continue
        if sent >= limit:
            break
        sent += 1
        date = str(match.get("date") or "")[:10] or "date not known"
        parts = []
        for game in later:
            side = {True: ", on the play", False: ", on the draw"}.get(game.get("on_play"), "")
            parts.append(
                f"game {game['number']} ({_result_word(game['outcome'])}{side}): "
                f"in {_count_text(game['in']) or 'nothing'}; out {_count_text(game['out']) or 'nothing'}"
            )
        result = {"win": "match won", "loss": "match lost"}.get(str(match.get("result")), "match")
        lines.append(f"{date}, {result}: " + " | ".join(parts))
    return lines, sent


def _main_curve(main: Sequence[Dict[str, Any]], texts: Dict[str, Any]) -> Optional[str]:
    """The newest list's mana curve line (``mana_curve_line``): each line's
    cost as the evidence read it (``_card_mana_map``), a land stored with
    the type Land or with the card text's ``land``."""

    def is_land(line: Dict[str, Any]) -> bool:
        text = texts.get(_plain(line["name"]))
        return str(line.get("type")) == "Land" or bool(text is not None and text.land)

    return mana_curve_line(
        {
            "quantity": line.get("quantity"),
            "land": is_land(line),
            "mana_value": line.get("mana_value"),
        }
        for line in main
    )


def _seen_cards(cards: Sequence[Dict[str, Any]], level: int) -> List[Dict[str, Any]]:
    """The opponent cards listed at a cut level, most games first."""
    kept = []
    for card in cards:
        if len(kept) >= OPPONENT_CARDS[min(level, len(OPPONENT_CARDS) - 1)]:
            break
        if level >= 1 and card["type"] == "Land":
            continue
        if level >= 2 and card["games"] <= 1 and not card["plays"]:
            continue
        kept.append(card)
    return kept


def _seen_line(card: Dict[str, Any]) -> str:
    kind = f" ({card['type']})" if card["type"] and card["type"] != "Other" else ""
    games = f"{card['games']} game{'s' if card['games'] != 1 else ''}"
    plays = f"{card['plays']} play{'s' if card['plays'] != 1 else ''}"
    return f"{card['name']}{kind}: {games}, {plays}" + (
        f", post-board {card['post']}, last {card['last']}"
        + ("" if card["same"] else " (other pool)")
        if "post" in card
        else ""
    )


def _short(line: str) -> str:
    if len(line) <= SHORT_TEXT:
        return line
    cut = line[:SHORT_TEXT].rsplit(" ", 1)[0]
    return f"{cut} …"


def _glossary(
    texts: Dict[str, Any],
    main: Sequence[str],
    side: Sequence[str],
    opponent: Sequence[str],
    level: int,
) -> List[str]:
    lines: List[str] = []
    seen: set = set()

    def add(name: str, *, short: bool = False, lands: bool = False) -> None:
        text = texts.get(name)
        if text is None or name in seen or text.name in _BASICS:
            return
        if text.land and (not lands or _mana_only_land(text)):
            return
        seen.add(name)
        line = _card_line(text)
        lines.append(_short(line) if short else line)

    if level < 4:
        for name in main:
            add(name, short=level >= 3)
    for name in side:
        add(name, lands=True)
    for name in opponent:
        add(name, short=level >= 3, lands=True)
    return lines


def _cut_text(level: int, swaps_cut: bool) -> Optional[str]:
    if level <= 0:
        return None
    shown = OPPONENT_CARDS[min(level, len(OPPONENT_CARDS) - 1)]
    pieces = [f"their {shown} most seen cards without lands"]
    if level >= 2:
        pieces.append("cards they showed only once left out")
        if swaps_cut:
            pieces.append(f"swaps from your {SWAP_MATCHES_CUT} newest matches only")
    if level >= 3:
        pieces.append(
            "card text only for your sideboard and their cards, shortened"
            if level >= 4
            else "shorter card text"
        )
    text = "; ".join(pieces)
    return text[0].upper() + text[1:]


def build_sideboard_prompt(
    db_path: Path,
    deck: str,
    group_or_names: Any,
    *,
    budget_tokens: int,
    chars_per_token: float,
    max_tokens: int,
    level: Optional[int] = None,
    include_notes=True,
) -> Prompt:
    """The prompt for ``deck`` against the opponent deck, cut until it fits
    ``budget_tokens``; ``level`` builds that cut level only."""
    facts = sideboard_facts(db_path, deck, group_or_names)
    if not include_notes and facts["plan"]:
        facts["plan"] = dict(facts["plan"], note="")
    return sideboard_prompt_from_facts(
        facts,
        budget_tokens=budget_tokens,
        chars_per_token=chars_per_token,
        max_tokens=max_tokens,
        level=level,
    )


def sideboard_prompt_from_facts(
    facts: Dict[str, Any],
    *,
    budget_tokens: int,
    chars_per_token: float,
    max_tokens: int,
    level: Optional[int] = None,
) -> Prompt:
    evidence = facts["evidence"]
    side = facts["side"]
    decklist = evidence["decklist"]
    plan = facts["plan"]
    opponent_names = side["opponent_names"]
    player_names = side["player_names"]

    parts: List[Tuple[str, str]] = []

    def free(value: Any, label: str) -> str:
        part = _free_text(value, opponent=opponent_names, player=player_names, label=label)
        parts.append(part)
        return part[1]

    own_deck = free(facts["deck"], "your deck's name")
    opponent_label = facts["group"] or ", ".join(facts["names"])
    opp_deck = free(opponent_label, "the opponent's deck name")
    if plan:
        plan = dict(plan)
        for direction, zone in (("cards_in", "sideboard"), ("cards_out", "main")):
            allowed = {_plain(c["name"]) for c in decklist[zone]}
            plan[direction] = [line for line in plan.get(direction, []) if line["name"] in allowed]
    note = free((plan or {}).get("note") or "", "your plan's note") if plan else ""
    _check_names(parts, opponent_names + player_names)

    colors = str(facts.get("colors") or "").strip()
    pool = _POOL_WORDS.get(str(side.get("pool") or ""), "")
    matchup = [
        "MATCHUP",
        f"Your deck: {own_deck or 'not named'}"
        + (f" ({pool})" if pool else "")
        + f", against {opp_deck or 'an unnamed deck'}"
        + " (an opponent deck name from the tracker, not certain"
        + (f"; colours {colors}" if colors else "")
        + ").",
        *_record_lines(evidence),
    ]
    main_total = sum(int(line["quantity"]) for line in decklist["main"])
    side_total = sum(int(line["quantity"]) for line in decklist["sideboard"])
    main_names = [
        _plain(line["name"]) for line in decklist["main"] if str(line.get("type")) != "Land"
    ]
    side_names = [_plain(line["name"]) for line in decklist["sideboard"]]
    cards = side["cards"]
    texts = _card_texts(sorted({*main_names, *side_names, *(card["name"] for card in cards)}))
    curve = _main_curve(decklist["main"], texts)
    lists = (
        f"YOUR MAIN DECK ({main_total})\n{_count_text(decklist['main'])}\n"
        + (f"{curve}\n" if curve else "")
        + f"YOUR SIDEBOARD ({side_total})\n{_count_text(decklist['sideboard'])}"
    )
    plan_block = None
    if plan:
        plan_lines = [
            "YOUR SAVED PLAN (suggest changes to it)",
            f"In: {_count_text(plan.get('cards_in') or []) or 'nothing'}",
            f"Out: {_count_text(plan.get('cards_out') or []) or 'nothing'}",
        ]
        if note.strip():
            plan_lines.append(f"Note: {note.strip()}")
        plan_block = "\n".join(plan_lines)

    match_ids = [str(match["match_id"]) for match in evidence["matches"]]
    swap_matches = sum(
        1
        for match in evidence["matches"]
        if any((g.get("number") or 0) >= 2 and (g["in"] or g["out"]) for g in match["games"])
    )
    best: Optional[Prompt] = None
    levels = range(0, MAX_CUT_LEVEL + 1) if level is None else [int(level)]
    for level in levels:
        listed = _seen_cards(cards, level)
        seen = [_seen_line(card) for card in listed]
        limit = SWAP_MATCHES_CUT if level >= 2 else SWAP_MATCHES
        swaps, sent = _swaps_lines(evidence, limit)
        glossary = _glossary(
            texts, main_names, side_names, [card["name"] for card in listed], level
        )
        blocks = [
            "\n".join(matchup),
            lists,
            f"OPPONENT CARDS SEEN in {side['games']} games against this deck "
            f"(games seen in, times played) — {len(listed)} of {len(cards)} distinct cards\n"
            + ("\n".join(seen) if seen else "none recorded"),
            "SWAPS YOU MADE BEFORE (each later game against game 1 of its match)\n"
            + ("\n".join(swaps) if swaps else "none recorded"),
        ]
        if plan_block:
            blocks.append(plan_block)
        blocks.append("CARD TEXT\n" + ("\n".join(glossary) if glossary else "none"))
        user = "\n\n".join(blocks) + "\n"
        fits = tokens_for(len(user), chars_per_token) <= budget_tokens
        best = Prompt(
            system=SYSTEM_SIDEBOARD,
            user=user,
            input_chars=len(SYSTEM_SIDEBOARD) + len(user),
            cut_level=level,
            cut_text=_cut_text(level, swap_matches > SWAP_MATCHES_CUT),
            fits=fits,
            max_tokens=max_tokens,
            scope={
                "plan_group": evidence["plan_group"],
                "deck_id": evidence.get("deck_id"),
                "asked": {"group": facts["group"]} if facts["group"] else {"names": facts["names"]},
                "decklist_digest": decklist.get("digest"),
                "match_ids": match_ids,
                "bo3_matches": int(evidence["bo3_matches"]),
                "post_games": int(evidence["post_games"]),
                "games": int(side["games"]),
                "cards_seen": len(cards),
                "cards_sent": len(listed),
                "swap_matches_sent": sent,
                "had_plan": bool(plan),
                # Read by the reply check, never stored.
                "decklist": {
                    "main": [
                        {"name": line["name"], "quantity": line["quantity"]}
                        for line in decklist["main"]
                    ],
                    "sideboard": [
                        {"name": line["name"], "quantity": line["quantity"]}
                        for line in decklist["sideboard"]
                    ],
                },
                "opponent_cards": [card["name"] for card in listed],
            },
        )
        if fits:
            break
    assert best is not None
    return best


#: Scope keys the reply check reads that are not stored with the answer.
PRIVATE_SCOPE = ("anchors", "cards", "decklist", "opponent_cards")

__all__ = [
    "MAX_CUT_LEVEL",
    "NoDecklist",
    "PRIVATE_SCOPE",
    "build_sideboard_prompt",
    "sideboard_facts",
    "sideboard_prompt_from_facts",
]
