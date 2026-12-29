"""Compare local ranked encounters to the dated, per-queue ladder sample."""

from collections import defaultdict
from datetime import datetime, time
from functools import lru_cache
from pathlib import Path
import sqlite3

from . import dashboard, deck_names, deck_names_file, deck_names_games, match_results
from .format_normalizer import deck_pool, normalize_match_format
from . import personal_meta as meta


@lru_cache(maxsize=1)
def _bundled():
    try:
        path = Path(__file__).parent / "assets" / "ladder_reference.json"
        return deck_names.parse_bytes(path.read_bytes())
    except (OSError, deck_names.DeckFileError):
        return None


def _sample(fmt, best_of):
    candidates = []
    for source in (deck_names_file.current(), _bundled()):
        if source and fmt in source.formats:
            candidates.extend(s for s in source.formats[fmt].ladder if s.best_of == best_of)
    return max(candidates, key=lambda s: datetime.fromisoformat(s.through), default=None)


def scope(db_path, days, fmt, best_of, today, rank, deck, raw_format, since, until):
    """One source window and one Game 1 per encounter, including the unnamed editor."""
    if raw_format:
        fmt = deck_pool(raw_format)
        best_of = normalize_match_format(raw_format).best_of
        if fmt not in meta.FORMATS or not dashboard._is_constructed_ranked_format(raw_format):
            return {"message": "Choose a ranked constructed queue in the page filters."}
    fmt, best_of = fmt or "standard", best_of or 1
    base = dict(format=fmt, best_of=best_of)
    sample = _sample(fmt, best_of)
    if not sample or (rank and rank not in deck_names.LADDER_RANKS):
        return dict(base, message="No ladder sample is available for this selection.")
    first, last = meta._bounds(today, days, since, until)
    start, end = (
        datetime.fromisoformat(value).astimezone().replace(tzinfo=None)
        for value in (sample.start, sample.through)
    )
    if first:
        start = max(start, datetime.combine(first, time.min))
    if last:
        end = min(end, datetime.combine(last, time.max))
    if start > end:
        return dict(
            base,
            message="Your page dates fall outside the ladder sample. Clear the date filters to compare.",
        )
    where, params = dashboard._games_filter(
        deck, raw_format, None, start.isoformat(), end.isoformat(), db_path=db_path
    )
    where = f"({where}) AND matches_rank(g.session_id, g.started_at)"
    if best_of == 3:
        where += " AND g.game_number = 1"
    return dict(
        base,
        sample=sample,
        where=where,
        params=params,
        since=start.date().isoformat(),
        until=end.date().isoformat(),
        ranks=(rank,) if rank else deck_names.LADDER_RANKS,
    )


def _matches(conn, where, params, fmt, best_of):
    if best_of == 1:
        yield from meta._facts(conn, where, params, fmt, "ranked", 1)
        return

    # Game 1 sets rank and scope. Read all siblings for a result on older databases.
    flags = deck_names_games.name_sql_flags(conn)
    name = deck_names_games.shown_name_sql("po", *flags)
    source = deck_names_games.shown_source_sql("po", *flags)
    result = match_results.stored_column("m", match_results.columns_ready(conn))
    for raw, size, deck, opponent, origin, stored, wins, losses in conn.execute(
        f"""
        SELECT m.format, COALESCE(m.best_of, 1), pp.deck_name, {name}, {source}, {result},
               SUM(s.outcome = 'win'), SUM(s.outcome = 'loss')
        FROM games g
        CROSS JOIN matches m ON m.id = g.match_id
        CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
        CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        CROSS JOIN games s ON s.match_id = g.match_id
        WHERE {where}
        GROUP BY m.id
        """,
        params,
    ):
        if meta._matches_format(raw, size, fmt, "ranked", 3):
            outcome = match_results.match_outcome(stored, wins, losses)
            yield deck, opponent, origin, 1, int(outcome == "win"), int(outcome == "loss"), raw


def comparison(db_path, days, fmt, queue, best_of, today, rank, *, deck, raw_format, since, until):
    context = scope(db_path, days, fmt, best_of, today, rank, deck, raw_format, since, until)
    if "message" in context:
        return context
    sample = context.pop("sample")
    ranks = context.pop("ranks")
    with sqlite3.connect(meta._db_uri(db_path), uri=True) as conn:
        conn.execute("BEGIN")
        meta._rank_filter(conn, ranks)
        facts = list(
            _matches(
                conn,
                context.pop("where"),
                context.pop("params"),
                context["format"],
                context["best_of"],
            )
        )
        renames = deck_names_games.renames(conn)
    labels = meta._labels([facts])
    rows = {}

    def group_row(group):
        return rows.setdefault(
            group.casefold(),
            dict(
                group=group,
                names=set(),
                ladder=None,
                current=meta._record(),
                decks=defaultdict(meta._record),
            ),
        )

    total = other = 0
    for name, counts in sample.counts.items():
        count = sum(n for tier, n in zip(deck_names.LADDER_RANKS, counts) if tier in ranks)
        if not count:
            continue
        total += count
        if not name:
            other += count
            continue
        renamed = renames.get(deck_names_games.fold(name))
        shown = renamed or name
        row = group_row(deck_names.group_of(shown, "renamed" if renamed else "list"))
        row["names"].add(shown)
        row["ladder"] = (row["ladder"] or 0) + count
    if not rows:
        return dict(context, message="No named archetypes were reported for this rank.")
    current = meta._record()
    unnamed = 0
    for own, name, _, games, wins, losses, raw in facts:
        meta._add(current, games, wins, losses)
        if not name:
            unnamed += games
            continue
        row = group_row(labels[name])
        row["names"].add(name)
        meta._add(row["current"], games, wins, losses)
        meta._add(row["decks"][own or "(unknown)"], games, wins, losses)
        row.setdefault("formats", set()).add(raw)
    for row in rows.values():
        row["names"] = sorted(row["names"])
        formats = sorted(row.pop("formats", ()))
        row["decks"] = [
            dict(deck=name, formats=formats, **record)
            for name, record in sorted(
                row["decks"].items(), key=lambda item: (-item[1]["games"], item[0])
            )
        ]
        row["share"] = meta._share(row["current"]["games"], current["games"])
        count = row["ladder"]
        row["ladder_share"] = meta._share(count, total) if count else None
        row["difference"] = (
            round(100 * (row["current"]["games"] / current["games"] - count / total), 1)
            if current["games"] and count
            else None
        )
    return dict(
        context,
        current=current,
        unnamed=unnamed,
        other=other,
        ladder_total=total,
        start=sample.start,
        through=sample.through,
        rows=list(rows.values()),
        min_decided=meta.MIN_DECIDED,
    )
