"""Optional art, recent results and sideboard status for the Overview's Decks grid."""

import sqlite3
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlencode

from . import dashboard, deck_names_games, matchup_sideboard, sideboard_plans
from .format_normalizer import deck_pool, normalize_match_format


def _lists(conn, decks):
    """Batch the guide's newest registered list rule, independent of the page filters."""
    if not decks or not dashboard._table_exists(conn, "game_deck_cards"):
        return {}
    deck_id = "p.deck_id" if "deck_id" in dashboard._table_columns(conn, "participants") else "NULL"
    newest = {}
    for marks, chunk in dashboard._in_chunks(sorted(decks)):
        for name, pid, arena_id in conn.execute(
            f"""
            SELECT p.deck_name, p.id, {deck_id}
            FROM participants p
            CROSS JOIN games g ON g.id = p.game_id
            CROSS JOIN game_deck_cards d ON d.participant_id = p.id AND d.deck_zone = 'deck'
            WHERE p.role = 'player' AND p.deck_name IN ({marks})
            GROUP BY p.id
            ORDER BY COALESCE(g.game_number, 1) = 1 DESC,
                     COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
            """,
            chunk,
        ):
            newest.setdefault(name, (pid, arena_id))
    lists, _ = matchup_sideboard._decklists(conn, [pid for pid, _ in newest.values()])
    return {
        name: (arena_id, matchup_sideboard.list_digest(lists[pid]) if pid in lists else None)
        for name, (pid, arena_id) in newest.items()
    }


def _plans(conn, decks):
    """No notes or card choices. Prefer an exact key, then a rename by Arena id."""
    by_name, by_id = {}, {}
    if not sideboard_plans.table_ready(conn):
        return None
    for name, arena_id, group, digest in conn.execute(
        """SELECT own_deck, own_deck_id, opponent, decklist_digest FROM sideboard_plans
           WHERE opponent_kind = 'group' AND side = 'any' ORDER BY updated_at, id"""
    ):
        key = deck_names_games.fold(group)
        by_name[name, key] = digest
        if arena_id:
            by_id[arena_id, key] = digest
    candidates = {name for name, _ in by_name}
    if by_id and "deck_id" in dashboard._table_columns(conn, "participants"):
        for marks, chunk in dashboard._in_chunks({arena_id for arena_id, _ in by_id}):
            candidates.update(
                row[0]
                for row in conn.execute(
                    f"SELECT DISTINCT deck_name FROM participants "
                    f"WHERE role = 'player' AND deck_id IN ({marks})",
                    chunk,
                )
            )
    current = _lists(conn, candidates & decks)

    def status(deck, group, bo3):
        arena_id, digest = current.get(deck, (None, None))
        key = deck_names_games.fold(group)
        if (deck, key) in by_name:
            saved = by_name[deck, key]
        elif (arena_id, key) in by_id:
            saved = by_id[arena_id, key]
        else:
            return "missing" if bo3 else None
        return "changed" if saved and digest and saved != digest else "saved"

    return status


def _cards(conn, opponents):
    """One vote per nonland card per game, including when two printings were played."""
    counts = defaultdict(Counter)
    for marks, chunk in dashboard._in_chunks(list(opponents)):
        seen = set()
        for pid, display in conn.execute(
            f"""
            SELECT participant_id, display_name FROM game_card_summary
            WHERE participant_id IN ({marks}) AND played_count > 0
              AND COALESCE(type_category, 'Other') != 'Land' AND display_name NOT LIKE '%(Land)'
            """,
            chunk,
        ):
            name = dashboard._clean_card_name(display)
            if name and not name.startswith("Card #") and (pid, name) not in seen:
                seen.add((pid, name))
                counts[opponents[pid]][name] += 1
    return {
        key: min(cards, key=lambda name: (-cards[name], name.casefold(), name))
        for key, cards in counts.items()
    }


def overview(db_path, grouped=True, deck=None, fmt=None, days=None, since=None, until=None):
    where, params = dashboard._games_filter(deck, fmt, days, since, until, db_path=db_path)
    with sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True) as conn:
        conn.execute("BEGIN")
        info = dashboard._matchup_deck_info(conn, where, params)
        groups = {item["opponent_deck"]: item["group"] for item in info}
        shown = deck_names_games.shown_name_sql("po", *deck_names_games.name_sql_flags(conn))
        opponents, rows, formats = {}, {}, {}
        pairs = defaultdict(dict)
        decks = set()
        games = conn.execute(
            f"""
            SELECT po.id, {shown}, COALESCE(pp.deck_name, '(unknown)'), m.format,
                   COALESCE(m.best_of, 1), g.outcome
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
            CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            WHERE {where}
            ORDER BY g.started_at DESC, g.id DESC
            """,
            params,
        )
        for pid, name, own, raw, size, outcome in games:
            if name not in groups:
                continue
            if (raw, size) not in formats:
                pool = deck_pool(raw)
                formats[raw, size] = (
                    normalize_match_format(raw, default_best_of=int(size)).best_of
                    if pool not in (None, "brawl")
                    else None
                )
            if not formats[raw, size]:
                continue
            key = groups[name] if grouped else name
            opponents[pid] = key
            decks.add(own)
            pairs[key][own] = pairs[key].get(own, False) or formats[raw, size] == 3
            row = rows.setdefault(key, {"names": set(), "recent": [], "plans": {}})
            row["names"].add(name)
            if len(row["recent"]) < 5 and outcome in ("win", "loss", "draw"):
                row["recent"].append(outcome)

        cards = _cards(conn, opponents)
        status = _plans(conn, decks)
        for key, row in rows.items():
            row["names"] = sorted(row["names"])
            row["card"] = cards.get(key)
            if status:
                group = groups[row["names"][0]]
                for own, bo3 in pairs[key].items():
                    state = status(own, group, bo3)
                    if state:
                        row["plans"][own] = state
    return {"rows": list(rows.values())}


def plan_version(db_path):
    # Plan writes deliberately leave the main dashboard response cache intact.
    with sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True) as conn:
        version = (
            conn.execute("SELECT COUNT(*), MAX(updated_at) FROM sideboard_plans").fetchone()
            if sideboard_plans.table_ready(conn)
            else None
        )
    return version, sideboard_plans.generation()


def handle_get(path, query, db_path):
    common = dashboard._parse_common_filters(query)
    grouped = query.get("grouping", [""])[0] != "exact"
    view = query.get("view", [""])[0]
    if view in ("colors", "people"):
        from . import matchup_tabs

        return 200, dashboard.cached_response(
            db_path,
            path,
            urlencode(dict(common, view=view)),
            lambda: dashboard.render_snapshot_json(matchup_tabs.read(db_path, view, **common)),
        )
    key = urlencode(dict(common, grouped=grouped, plans=plan_version(db_path)))
    return 200, dashboard.cached_response(
        db_path,
        path,
        key,
        lambda: dashboard.render_snapshot_json(overview(db_path, grouped, **common)),
    )
