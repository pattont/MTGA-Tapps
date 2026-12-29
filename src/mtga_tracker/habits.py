"""On-demand schedule breakdowns for the Overview's current filters."""

import sqlite3
from pathlib import Path
from urllib.parse import urlencode

from . import dashboard
from .format_normalizer import normalize_match_format

# Shared with the Overview tables. A 1am game belongs to the new calendar day.
WEEKDAY = "CAST(strftime('%w', COALESCE(g.started_at, g.ended_at)) AS INTEGER)"
TIME_BUCKET = """
    CASE
      WHEN CAST(strftime('%H', COALESCE(g.started_at, g.ended_at)) AS INTEGER) BETWEEN 5 AND 11 THEN 0
      WHEN CAST(strftime('%H', COALESCE(g.started_at, g.ended_at)) AS INTEGER) BETWEEN 12 AND 16 THEN 1
      WHEN CAST(strftime('%H', COALESCE(g.started_at, g.ended_at)) AS INTEGER) BETWEEN 17 AND 21 THEN 2
      ELSE 3
    END"""
COUNTS = """
    COUNT(*) AS games,
    COUNT(CASE WHEN outcome = 'win' THEN 1 END) AS wins,
    COUNT(CASE WHEN outcome = 'loss' THEN 1 END) AS losses"""


def _playing_time(conn, where, params):
    """Minutes already played at the start of a game, excluding time between games."""
    return dashboard._dict_rows(
        conn.execute(
            f"""
            WITH timed AS (
              SELECT g.id, g.outcome, g.started_at AS start_at,
                     date(g.started_at) AS day,
                     COALESCE(julianday(g.ended_at),
                              julianday(g.started_at) + g.duration_seconds / 86400.0) AS end_at,
                     COALESCE(g.duration_seconds,
                              ROUND((julianday(g.ended_at) - julianday(g.started_at)) * 86400)) AS seconds
              FROM games g WHERE {where} AND g.started_at IS NOT NULL
            ), gaps AS (
              SELECT *, LAG(end_at) OVER (PARTITION BY day ORDER BY start_at, id) AS previous_end
              FROM timed
            ), sittings AS (
              SELECT *, SUM(previous_end IS NULL OR
                     ROUND((julianday(start_at) - previous_end) * 86400, 3)
                        >= {dashboard.SITTING_GAP_MINUTES * 60})
                     OVER (PARTITION BY day ORDER BY start_at, id) AS sitting
              FROM gaps
            ), played AS (
              SELECT outcome, COALESCE(SUM(seconds) OVER (
                PARTITION BY day, sitting ORDER BY start_at, id
                ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
              ), 0) AS elapsed
              FROM sittings
            )
            SELECT MIN(4, CAST(elapsed / 1800 AS INTEGER)) AS bucket, {COUNTS}
            FROM played GROUP BY bucket ORDER BY bucket
            """,
            params,
        )
    )


def read(db_path, cell=None, deck=None, fmt=None, days=None, since=None, until=None):
    where, params = dashboard._games_filter(deck, fmt, days, since, until, db_path=db_path)
    with sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True) as conn:
        if cell is not None:
            rows = dashboard._dict_rows(
                conn.execute(
                    f"""
                    SELECT g.id AS game_id, COALESCE(g.started_at, g.ended_at) AS started_at,
                           g.outcome, g.duration_seconds, p.deck_name, m.format, m.best_of
                    FROM games g
                    LEFT JOIN matches m ON m.id = g.match_id
                    LEFT JOIN participants p ON p.game_id = g.id AND p.role = 'player'
                    WHERE {where} AND {WEEKDAY} = ? AND {TIME_BUCKET} = ?
                    ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
                    """,
                    [*params, *cell],
                )
            )
            for row in rows:
                row["format_label"] = normalize_match_format(
                    row.pop("format"), default_best_of=row.pop("best_of") or 1
                ).label
            return {"games": rows}

        conn.execute("BEGIN")
        cells = dashboard._dict_rows(
            conn.execute(
                f"""
                SELECT {WEEKDAY} AS weekday, {TIME_BUCKET} AS bucket, {COUNTS}
                FROM games g WHERE {where} AND COALESCE(g.started_at, g.ended_at) IS NOT NULL
                GROUP BY weekday, bucket ORDER BY weekday, bucket
                """,
                params,
            )
        )
        return {"cells": cells, "playing": _playing_time(conn, where, params)}


def handle_get(path, query, db_path):
    common = dashboard._parse_common_filters(query)
    cell = None
    if "weekday" in query or "bucket" in query:
        try:
            cell = (int(query["weekday"][0]), int(query["bucket"][0]))
            if cell[0] not in range(7) or cell[1] not in range(4):
                raise ValueError
        except (KeyError, ValueError):
            return 400, b'{"error":"Choose a weekday and time of day."}'
    return 200, dashboard.cached_response(
        db_path,
        path,
        urlencode(dict(common, cell=cell)),
        lambda: dashboard.render_snapshot_json(read(db_path, cell, **common)),
    )
