"""On-demand Overview details. Only People needs player display names."""

from collections import Counter, defaultdict
from pathlib import Path
import sqlite3

from . import dashboard, deck_names_games, match_results
from .colors import colors_in_name
from .format_normalizer import deck_pool


def color_groups(conn, where, params):
    """Break down the same observed colors as the grid, never a name's implied colors."""
    shown = deck_names_games.shown_name_sql("po", *deck_names_games.name_sql_flags(conn))
    groups = {
        item["opponent_deck"]: item["group"]
        for item in dashboard._matchup_deck_info(conn, where, params)
    }
    totals = dashboard._opponent_color_tallies(conn, where, params, (shown,))
    records = defaultdict(dict)
    for (raw, letters, commander, outcome, name), count in (totals or {}).items():
        if name not in groups or deck_pool(raw) in (None, "brawl"):
            continue
        colors = dashboard._display_opponent_colors(raw, letters, commander)
        if not colors:
            continue
        group = groups[name]
        entry = records[colors].setdefault(
            group, dict(group=group, games=0, wins=0, losses=0, names=set())
        )
        entry["names"].add(name)
        entry["games"] += count
        if outcome in ("win", "loss"):
            entry["wins" if outcome == "win" else "losses"] += count
    result = {}
    for colors, rows in records.items():
        for row in rows.values():
            row["names"] = sorted(row["names"])
        result[colors] = sorted(rows.values(), key=lambda row: (-row["games"], row["group"]))
    return {"colors": result}


def people(conn, where, params):
    """Keep the summary's match scoring, with results ordered by most recent game."""
    shown = deck_names_games.shown_name_sql("po", *deck_names_games.name_sql_flags(conn))
    stored = "m.match_result" if match_results.columns_ready(conn) else "NULL"
    games = conn.execute(
        f"""
        SELECT po.display_name, g.match_id, g.started_at, g.id, g.outcome,
               {stored}, m.format, {shown}
        FROM games g
        CROSS JOIN matches m ON m.id = g.match_id
        CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
        CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        WHERE {where} AND po.display_name NOT IN ('', 'Opponent')
        ORDER BY g.started_at DESC, g.id DESC
        """,
        params,
    )
    opponents = {}
    matches = {}
    latest = {}
    for name, mid, started, gid, outcome, result, raw, label in games:
        opponents.setdefault(
            name,
            dict(opponent_name=name, games=0, wins=0, losses=0, last_played=started, recent=[]),
        )
        if label and name not in latest and deck_pool(raw) not in (None, "brawl"):
            latest[name] = (gid, raw, label)
        _, counts = matches.setdefault((name, mid), (result, Counter()))
        counts[outcome] += 1
    for (name, _), (stored, counts) in matches.items():
        row = opponents[name]
        row["games"] += 1
        result = match_results.stored_or_ahead(stored, counts["win"], counts["loss"])
        row["wins"] += int(result == "win")
        row["losses"] += int(result == "loss")
        if not result and counts["draw"] and not counts["win"] and not counts["loss"]:
            result = "draw"
        if result and len(row["recent"]) < 5:
            row["recent"].append(result)
    letters = dashboard._opponent_letters(conn, (gid for gid, _, _ in latest.values()))
    for name, row in opponents.items():
        row["win_rate"] = dashboard._win_rate(row["wins"], row["losses"])
        if name in latest:
            gid, raw, label = latest[name]
            row["last_deck"] = label
            row["colors"] = colors_in_name(label) or dashboard._display_opponent_colors(
                raw, *letters.get(gid, ("", ""))
            )
    return {
        "people": sorted(opponents.values(), key=lambda row: (-row["games"], row["opponent_name"]))
    }


def read(db_path, view, deck=None, fmt=None, days=None, since=None, until=None):
    where, params = dashboard._games_filter(deck, fmt, days, since, until, db_path=db_path)
    with sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True) as conn:
        conn.execute("BEGIN")
        return (people if view == "people" else color_groups)(conn, where, params)
