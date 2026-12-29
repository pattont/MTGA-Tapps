"""Public opponent cards and deck identity from the match on screen."""

import re
import sqlite3
from typing import Any, Dict, NamedTuple, Optional

from . import deck_names_games
from .analytics_persistence import analytics_card_base_name
from .colors import colors_in_name, normalize_colors
from .format_normalizer import normalize_match_format


# tracker_event_reveals prints a public hand or library reveal without a
# zone change. Only the opponent's own reveal lines qualify.
_PUBLIC = re.compile(r"^(?:\[[0-9:]+\] )?Opponent: revealed (\[.+\])(?: from \w+)?$")


class PreviousDeck(NamedTuple):
    name: Optional[str] = None
    source: Optional[str] = None
    colors: str = ""


def _bo3(conn, source):
    match = conn.execute(
        "SELECT format, best_of FROM matches WHERE id = ?", (source["match_id"],)
    ).fetchone()
    return (
        match
        and normalize_match_format(
            match[0] or source.get("format") or "", default_best_of=int(match[1] or 1)
        ).best_of
        == 3
    )


def previous_deck(conn, source, rules) -> PreviousDeck:
    """Newest known opponent deck, even if the intervening game showed nothing."""
    from .dashboard import _opponent_letters

    number = source.get("game_number")
    if number not in (2, 3) or not source.get("match_id"):
        return PreviousDeck()
    try:
        if not _bo3(conn, source):
            return PreviousDeck()
        names = (
            "p.deck_match, p.deck_match_source"
            if deck_names_games.columns_ready(conn)
            else "NULL, NULL"
        )
        rows = conn.execute(
            f"""
            SELECT g.id, {names}, p.deck_archetype
            FROM games g JOIN participants p ON p.game_id = g.id AND p.role = 'opponent'
            WHERE g.match_id = ? AND g.game_number BETWEEN 1 AND ?
            ORDER BY g.game_number DESC
            """,
            (source["match_id"], number - 1),
        ).fetchall()
        name = origin = None
        for _, matched, kind, ai in rows:
            name, origin = deck_names_games.shown_name(matched, kind, ai, rules)
            if name:
                break
        colors = colors_in_name(name)
        if not colors:
            letters = _opponent_letters(conn, [row[0] for row in rows])
            colors = normalize_colors("".join(pair[0] for pair in letters.values()))
        return PreviousDeck(name, origin, colors)
    except sqlite3.Error:
        return PreviousDeck()


def _explicit_reveals(conn, scope):
    lines = conn.execute(
        """
        SELECT g.game_number, e.text
        FROM games g CROSS JOIN game_events e ON e.game_id = g.id
        WHERE g.match_id = ? AND g.game_number BETWEEN 1 AND ?
          AND (g.game_number < ? OR g.id = ?)
          AND e.visible = 1 AND e.text LIKE '%Opponent: revealed [%'
        ORDER BY g.game_number, e.id
        """,
        scope,
    )
    names = {}
    for game, text in lines:
        match = _PUBLIC.fullmatch(text.strip())
        if match:
            for name in re.findall(r"\[([^\]]+)\]", match[1]):
                names.setdefault(name, set()).add(game)
    if not names:
        return []
    # A single game can reveal a large library. Keep the lookup bounded.
    labels = list(names)
    metadata = {}
    for start in range(0, len(labels), 500):
        batch = labels[start : start + 500]
        marks = ",".join("?" for _ in batch)
        for name, category, cost, value in conn.execute(
            f"SELECT name, primary_type, mana_cost, mana_value FROM cards WHERE name IN ({marks})",
            batch,
        ):
            metadata[name] = (category, cost, value)
    return [
        (game, name, *metadata.get(name, (None, None, None)), 0)
        for name, numbers in names.items()
        for game in numbers
    ]


def opponent_history(conn: sqlite3.Connection, source: Dict[str, Any], *, frozen: bool) -> dict:
    match_id = source.get("match_id")
    number = source.get("game_number")
    if not match_id or not isinstance(number, int) or not 1 <= number <= 3:
        return {}
    if number == 1 and not frozen:
        return {}
    try:
        if not _bo3(conn, source):
            return {}
        # Never infer copies from reveals. A discarded card might later have
        # been played. Keep that name only once, with its actual play count.
        scope = (match_id, number if frozen else number - 1, number, source.get("game_id"))
        rows = conn.execute(
            """
            SELECT g.game_number, s.display_name, s.type_category, c.mana_cost,
                   c.mana_value, s.played_count
            FROM games g
            CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'opponent'
            CROSS JOIN game_card_summary s ON s.game_id = g.id AND s.participant_id = p.id
            LEFT JOIN cards c ON c.id = s.card_id
            WHERE g.match_id = ? AND g.game_number BETWEEN 1 AND ?
              AND (g.game_number < ? OR g.id = ?)
              AND (s.played_count > 0 OR s.discarded_count > 0 OR s.milled_count > 0
                   OR s.exiled_count > 0 OR s.drawn_count > 0)
            ORDER BY g.game_number, s.played_count DESC, s.display_name
            """,
            scope,
        ).fetchall()
        rows.extend(_explicit_reveals(conn, scope))
    except sqlite3.Error:
        # A dashboard can be reading a database from before reveal tracking.
        return {}
    games: Dict[int, Dict[str, dict]] = {}
    for game, label, category, cost, value, count in rows:
        name = analytics_card_base_name(label)
        if not name or name.startswith("Card #"):
            continue
        cards = games.setdefault(game, {})
        card = cards.setdefault(
            name,
            dict(name=name, type=category or "Other", mana_cost=cost, mana_value=value, count=0),
        )
        card["count"] += count or 0
    # At sideboarding the latest game still has its normal card list.
    revealed = [c for c in games.pop(number, {}).values() if not c["count"]]
    result = {}
    if revealed:
        result["opponent_revealed"] = revealed
    if games:
        result["opponent_history"] = [
            {"game": game, "cards": list(cards.values())} for game, cards in sorted(games.items())
        ]
    return result
