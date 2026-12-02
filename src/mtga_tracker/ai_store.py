"""The AI tables: the usage log and the saved answers (migration 45).

- ``ai_usage``: one row per AI request (Deck AI's automatic call and every
  Second Opinion request), with the provider's own token counts, the prices
  used and the cost. It is a spending log: a reset keeps it
  (``RESET_KEPT_TABLES``) and a backup merge skips it.
- ``ai_reviews``: the saved Second Opinion answers. A reset empties it
  (``RESET_TABLES``) because the answers describe games a reset deletes; a
  backup merge adds the backup's answers this database lacks
  (``ai_reviews.merge_reviews``).

Both are created by migration 45 and the schema baseline (each statement is
idempotent). The dashboard never migrates: readers check ``tables_ready``
and without the tables every page and payload is what it was.
"""

import sqlite3

USAGE_TABLE = "ai_usage"
REVIEWS_TABLE = "ai_reviews"

SCHEMA_STATEMENTS = (
    """
    CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        local INTEGER NOT NULL,
        input_chars INTEGER,
        input_tokens INTEGER,
        output_tokens INTEGER,
        reasoning_tokens INTEGER,
        cached_tokens INTEGER,
        reported INTEGER NOT NULL,
        input_price REAL,
        output_price REAL,
        cost_usd REAL,
        ok INTEGER NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at)",
    """
    CREATE TABLE IF NOT EXISTS ai_reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        game_id TEXT,
        own_deck TEXT,
        own_deck_id TEXT,
        opponent TEXT COLLATE NOCASE,
        question TEXT,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_version INTEGER NOT NULL,
        input_chars INTEGER,
        cut_level INTEGER,
        status TEXT NOT NULL,
        reply_json TEXT,
        reply_text TEXT NOT NULL,
        scope_json TEXT,
        usage_id INTEGER,
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_ai_reviews_game ON ai_reviews(game_id)",
    "CREATE INDEX IF NOT EXISTS idx_ai_reviews_deck ON ai_reviews(kind, own_deck, opponent)",
)

NOT_READY = "This database has no AI tables yet. Open the tracker once, then try again."


def create_tables(conn: sqlite3.Connection) -> None:
    """Migration 45 and the schema baseline: both tables and their indexes."""
    for statement in SCHEMA_STATEMENTS:
        conn.execute(statement)


def tables_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when both AI tables exist (migration 45)."""
    try:
        found = {
            str(row[0])
            for row in conn.execute(
                f"SELECT name FROM {schema}.sqlite_master WHERE type = 'table' "
                "AND name IN (?, ?)",
                (USAGE_TABLE, REVIEWS_TABLE),
            )
        }
    except sqlite3.Error:
        return False
    return found == {USAGE_TABLE, REVIEWS_TABLE}
