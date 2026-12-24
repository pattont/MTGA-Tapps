"""Keep one Deck AI fallback per constructed Bo3, independent of reply order.

The earliest named game is the best pre-sideboard evidence. Keep the raw
guess on rows we change (empty string for a game without a guess), so a
late answer or a backup merge can still resolve in game order. Manual names,
matcher results and rename rules stay in their own higher-priority layers.
All writes are part of the caller's transaction.
"""

import sqlite3
from itertools import groupby
from operator import itemgetter
from typing import Optional

from .deck_names import canonical_name
from .format_normalizer import deck_pool, normalize_match_format


def migrate(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(participants)")}
    if "deck_ai_original" not in columns:
        conn.execute("ALTER TABLE participants ADD COLUMN deck_ai_original TEXT")
    reconcile(conn)


def reconcile(conn: sqlite3.Connection, game_id: Optional[str] = None, *, merged=False) -> None:
    """Read one match by its index, or batch the history/merged matches once."""
    where = "g.match_id IS NOT NULL"
    params = ()
    if game_id is not None:
        where = "g.match_id = (SELECT match_id FROM games WHERE id = ?)"
        params = (game_id,)
    elif merged:
        where = (
            "g.match_id IN (SELECT match_id FROM games WHERE id IN (SELECT id FROM temp.new_games))"
        )
    rows = conn.execute(
        f"""
        SELECT g.match_id, m.format, m.best_of, p.id, p.deck_archetype, p.deck_ai_original
        FROM games g
        CROSS JOIN matches m ON m.id = g.match_id
        CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'opponent'
        WHERE {where}
        ORDER BY g.match_id, COALESCE(g.game_number, 1), g.started_at, g.id
        """,
        params,
    )
    changes = []
    for _, group in groupby(rows, itemgetter(0)):
        games = list(group)
        if len(games) < 2:
            continue
        _, fmt, best_of, *_ = games[0]
        if (
            deck_pool(fmt) in (None, "brawl")
            or normalize_match_format(fmt, default_best_of=int(best_of or 1)).best_of != 3
        ):
            continue
        guesses = [raw if raw is not None else name for _, _, _, _, name, raw in games]
        first = next((name for name in guesses if name and name.strip()), None)
        if first:
            label = canonical_name(first)
            for (_, _, _, participant, current, _), guess in zip(games, guesses):
                if current != label:
                    changes.append((label, guess or "", participant))
    if changes:
        conn.executemany(
            "UPDATE participants SET deck_archetype = ?, deck_ai_original = ? WHERE id = ?",
            changes,
        )
