"""The player's encountered constructed field, with equal calendar windows."""

from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
import json
import sqlite3
from urllib.parse import urlencode

from . import dashboard, deck_names, deck_names_games
from .format_normalizer import deck_pool, normalize_match_format

PATH = "/api/personal-meta"
UNNAMED_PATH = PATH + "/unnamed"
MAX_DAYS = 36500
MIN_DECIDED = 5
FORMATS = {
    "standard": "Standard",
    "explorer": "Pioneer",
    "historic": "Historic",
    "timeless": "Timeless",
    "alchemy": "Alchemy",
}


def _record():
    return {"games": 0, "wins": 0, "losses": 0}


def _add(record, games, wins, losses):
    record["games"] += games
    record["wins"] += wins or 0
    record["losses"] += losses or 0


def _share(games, total):
    return round(100 * games / total, 1) if total else None


def _matches_format(raw, size, fmt, queue, best_of):
    pool = deck_pool(raw)
    if pool not in FORMATS or (fmt and pool != fmt):
        return False
    normalized = normalize_match_format(raw, default_best_of=size)
    ranked = dashboard._is_constructed_ranked_format(raw)
    if (queue == "ranked" and not ranked) or (queue == "casual" and ranked):
        return False
    return not best_of or normalized.best_of == best_of


def _facts(conn, where, params, fmt, queue, best_of, games_seen=None):
    flags = deck_names_games.name_sql_flags(conn)
    name = deck_names_games.shown_name_sql("po", *flags)
    source = deck_names_games.shown_source_sql("po", *flags)
    more = ", g.started_at, po.id" if games_seen is not None else ""
    group = ", po.id" if games_seen is not None else ""
    for raw, size, deck, opponent, origin, games, wins, losses, *detail in conn.execute(
        f"""
        SELECT m.format, COALESCE(m.best_of, 1), pp.deck_name,
               {name}, {source}, COUNT(*), SUM(g.outcome = 'win'), SUM(g.outcome = 'loss'){more}
        FROM games g
        CROSS JOIN matches m ON m.id = g.match_id
        CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
        CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        WHERE {where}
        GROUP BY 1, 2, 3, 4, 5{group}
        """,
        params,
    ):
        if _matches_format(raw, size, fmt, queue, best_of):
            if games_seen is not None:
                bo3 = normalize_match_format(raw, default_best_of=size).best_of == 3
                games_seen.append((*detail, opponent, deck, bo3))
            yield deck, opponent, origin, games, wins, losses, raw


def _rank_filter(conn, rank):
    """Use only a player's known pregame rank within this tracker session.

    Rank changes frequently arrive after the match. Never apply one to the
    game that earned it or carry a stale snapshot across a session break.
    """
    times = defaultdict(list)
    ranks = defaultdict(list)
    for session, captured, tier in conn.execute(
        "SELECT session_id, captured_at, rank_class FROM rank_snapshots "
        "WHERE rank_format = 'constructed' ORDER BY captured_at, id"
    ):
        times[session].append(captured)
        ranks[session].append(tier)

    def matches(session, started):
        index = bisect_right(times.get(session, ()), started) if started else 0
        known = ranks[session][index - 1] if index else "unknown"
        return int(known in rank if isinstance(rank, tuple) else known == rank)

    conn.create_function("matches_rank", 2, matches)


def _bounds(today, days, since, until, *, default_days=None):
    """Intersect the page’s date and trailing-day filters before comparing periods."""
    first = date.fromisoformat(since) if since else None
    last = date.fromisoformat(until) if until else None
    if days:
        cutoff = today - timedelta(days=days - 1)
        first = max(cutoff, first) if first else cutoff
    if default_days:
        last = last or today
        first = first or last - timedelta(days=default_days - 1)
    if first and last and first > last:
        raise ValueError("From date must precede or equal To date")
    return first, last


def _scoped_where(db_path, deck, raw_format, start, end, rank):
    where, params = dashboard._games_filter(
        deck,
        raw_format,
        None,
        start.isoformat() if start else None,
        end.isoformat() if end else None,
        db_path=db_path,
    )
    if rank:
        where = f"({where}) AND matches_rank(g.session_id, g.started_at)"
    return where, params


def _db_uri(db_path):
    if not db_path.exists():
        raise FileNotFoundError("Tracker database not found")
    return db_path.resolve().as_uri() + "?mode=ro"


def _labels(periods):
    # Choose the same source for each name across both windows, so a source change
    # alone cannot move that name from one group to another.
    sources = defaultdict(Counter)
    for facts in periods:
        for _, name, origin, games, _, _, _ in facts:
            if name:
                sources[name][origin] += games
    rank = {source: i for i, source in enumerate(dashboard._MATCHUP_SOURCES)}
    labels = {}
    for name, counts in sorted(sources.items(), key=lambda item: (-sum(item[1].values()), item[0])):
        source = min(counts, key=lambda key: (-counts[key], rank.get(key, len(rank))))
        group = deck_names.group_of(name, source)
        labels[name] = group
    return labels


def personal_meta(
    db_path: Path,
    days=None,
    fmt=None,
    queue="all",
    best_of=None,
    today=None,
    rank=None,
    *,
    deck=None,
    raw_format=None,
    since=None,
    until=None,
    insights=False,
):
    today = today or dashboard.datetime.now().date()
    first, last = _bounds(today, days, since, until, default_days=30)
    duration = (last - first).days + 1
    before_end = first - timedelta(days=1)
    before_start = first - timedelta(days=duration)
    windows = [(first, last), (before_start, before_end)]
    with sqlite3.connect(_db_uri(db_path), uri=True) as conn:
        conn.execute("BEGIN")
        games_seen = [] if insights else None
        _, formats = dashboard._filter_option_lists(conn)
        if rank:
            queue = "ranked"
            _rank_filter(conn, rank)
        periods = []
        for start, end in windows:
            where, params = _scoped_where(db_path, deck, raw_format, start, end, rank)
            periods.append(list(_facts(conn, where, params, fmt, queue, best_of, games_seen)))

        labels = _labels(periods)
        if insights:
            from . import meta_insights

            weeks, extras = meta_insights.collect(conn, games_seen, labels, windows)

    spelling = {}
    for group in labels.values():
        spelling.setdefault(group.casefold(), group)

    field = {}
    totals = [_record(), _record()]
    for index, facts in enumerate(periods):
        for deck, name, _, games, wins, losses, raw in facts:
            key = labels[name].casefold() if name else None
            row = field.setdefault(
                key,
                {
                    "group": spelling.get(key),
                    "names": set(),
                    "name_formats": [defaultdict(set), defaultdict(set)],
                    "deck_formats": defaultdict(set),
                    "current": _record(),
                    "previous": _record(),
                    "decks": defaultdict(_record),
                },
            )
            if name:
                row["names"].add(name)
                row["name_formats"][index][name].add(raw)
            _add(totals[index], games, wins, losses)
            _add(row["current" if index == 0 else "previous"], games, wins, losses)
            if index == 0:
                _add(row["decks"][deck or "(unknown)"], games, wins, losses)
                row["deck_formats"][deck or "(unknown)"].add(raw)

    rows = []
    for key, row in field.items():
        if insights:
            row.update(extras[key])
        current, previous = row["current"], row["previous"]
        share = _share(current["games"], totals[0]["games"])
        prior_share = _share(previous["games"], totals[1]["games"])
        name_formats = row.pop("name_formats")
        deck_formats = row.pop("deck_formats")
        row.update(
            matchups=[
                {"name": name, "format": raw, "previous": raw not in name_formats[0].get(name, ())}
                for name in sorted(row["names"])
                for raw in sorted(
                    name_formats[0].get(name, set()) | name_formats[1].get(name, set())
                )
            ],
            share=share,
            previous_share=prior_share,
            change=(
                round(share - prior_share, 1)
                if share is not None and prior_share is not None
                else None
            ),
            names=sorted(row["names"]),
            decks=sorted(
                (
                    dict(deck=deck, formats=sorted(deck_formats[deck]), **record)
                    for deck, record in row["decks"].items()
                ),
                key=lambda record: (-record["games"], record["deck"]),
            ),
        )
        rows.append(row)
    rows.sort(key=lambda row: (-row["current"]["games"], row["group"] or ""))
    return {
        "period": {
            "first": first.isoformat(),
            "last": last.isoformat(),
            "previous_first": before_start.isoformat(),
            "previous_last": before_end.isoformat(),
        },
        "current": totals[0],
        "previous": totals[1],
        "rows": rows,
        "formats": [
            {"id": pool, "label": label}
            for pool, label in FORMATS.items()
            if any(deck_pool(option["raw_format"]) == pool for option in formats)
        ],
        "raw_formats": [option for option in formats if deck_pool(option["raw_format"]) in FORMATS],
        "min_decided": MIN_DECIDED,
        **({"weeks": weeks} if insights else {}),
    }


def _seen_cards(conn, ids):
    """Public evidence, with nonland plays first and duplicate display names merged."""
    cards = defaultdict(Counter)
    types = defaultdict(dict)
    columns = dashboard._table_columns(conn, "game_card_summary")
    counts = ["played_count", "drawn_count", "discarded_count", "milled_count", "exiled_count"]
    seen = " + ".join(f"COALESCE(s.{key}, 0)" for key in counts if key in columns)
    for placeholders, chunk in dashboard._in_chunks(ids):
        for game_id, display_name, kind, count in conn.execute(
            f"""
            SELECT s.game_id, s.display_name, s.type_category, s.played_count
            FROM game_card_summary s
            JOIN participants po ON po.id = s.participant_id AND po.role = 'opponent'
            WHERE s.game_id IN ({placeholders}) AND ({seen}) > 0
            """,
            chunk,
        ):
            name = dashboard._clean_card_name(display_name)
            if name and not name.startswith("Card #"):
                cards[game_id][name] += count or 0
                known = types[game_id]
                if dashboard.is_land_row({"display_name": display_name, "type_category": kind}):
                    known[name] = "Land"
                elif kind and kind != "Other":
                    known.setdefault(name, kind)
    ordered = {}
    for game_id, counts in cards.items():
        known = types[game_id]
        ordered[game_id] = sorted(
            counts,
            key=lambda name: (known.get(name) == "Land", -counts[name], name.casefold(), name),
        )
    return ordered, types


def unnamed_games(
    db_path,
    days=None,
    fmt=None,
    queue="all",
    best_of=None,
    today=None,
    rank=None,
    *,
    deck=None,
    raw_format=None,
    since=None,
    until=None,
    ladder=False,
):
    """Games belonging to the unnamed Matchups row, newest first."""
    today = today or dashboard.datetime.now().date()
    if ladder:
        from .ladder_meta import scope

        context = scope(db_path, days, fmt, best_of, today, rank, deck, raw_format, since, until)
        if "message" in context:
            return {"games": []}
        where, params = context["where"], context["params"]
        fmt, best_of, rank = context["format"], context["best_of"], context["ranks"]
    else:
        start, end = _bounds(today, days, since, until)
        where, params = _scoped_where(db_path, deck, raw_format, start, end, rank)
    with sqlite3.connect(_db_uri(db_path), uri=True) as conn:
        if rank:
            queue = "ranked"
            _rank_filter(conn, rank)
        flags = deck_names_games.name_sql_flags(conn)
        name = deck_names_games.shown_name_sql("po", *flags)
        games = []
        for game_id, started, own_deck, raw, size, outcome in conn.execute(
            f"""
            SELECT g.id, COALESCE(g.started_at, g.ended_at), COALESCE(pp.deck_name, '(unknown)'),
                   m.format, COALESCE(m.best_of, 1), g.outcome
            FROM games g
            CROSS JOIN matches m ON m.id = g.match_id
            CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
            CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            WHERE ({where}) AND ({name}) IS NULL
            ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
            """,
            params,
        ):
            if not _matches_format(raw, size, fmt, queue, best_of):
                continue
            games.append(
                dict(
                    game_id=game_id,
                    started_at=started or "",
                    deck=own_deck,
                    format=raw,
                    format_label=normalize_match_format(raw, default_best_of=size).label,
                    outcome=outcome or "unknown",
                    editable=flags[0],
                )
            )
        ids = [game["game_id"] for game in games]
        colors = dashboard._opponent_letters(conn, ids)
        cards, types = _seen_cards(conn, ids)
        for game in games:
            game_id = game["game_id"]
            revealed, commander = colors.get(game_id, ("", ""))
            game["colors"] = dashboard._display_opponent_colors(game["format"], revealed, commander)
            game["cards"] = cards.get(game_id, [])
            game["card_types"] = types.get(game_id, {})
    return {"games": games}


def handle_get(path, query, db_path):
    if path not in (PATH, UNNAMED_PATH):
        return None

    def asked(name):
        return (query.get(name) or [""])[0]

    common = dashboard._parse_common_filters(query)
    days = common["days"]
    if days is not None and days > MAX_DAYS:
        return 400, json.dumps({"error": "Period is too long"}).encode("utf-8")
    fmt = asked("format") if asked("format") in FORMATS else None
    queue = asked("queue") if asked("queue") in ("ranked", "casual") else "all"
    best_of = int(asked("best_of")) if asked("best_of") in ("1", "3") else None
    today = dashboard.datetime.now().date()
    rank = asked("rank") if queue == "ranked" else None
    if rank not in dashboard._CONSTRUCTED_RANK_ORDER and rank != "unknown":
        rank = None
    # The meta windows compare complete local calendar days. The unnamed route
    # applies the same supplied dates, and without a period it reads all time.
    deck = common["deck"]
    raw_format = asked("raw_format") or None
    since = asked("since").strip() or None
    until = asked("until").strip() or None
    scope = dict(deck=deck, raw_format=raw_format, since=since, until=until)
    key = urlencode(
        dict(
            days=days or "",
            format=fmt or "",
            queue=queue,
            rank=rank or "",
            best_of=best_of or "",
            today=today.isoformat(),
            **{name: value or "" for name, value in scope.items()},
        )
    )
    read = unnamed_games if path == UNNAMED_PATH else personal_meta
    if asked("comparison") == "ladder":
        from . import deck_names_file, ladder_meta

        key += "&" + urlencode(dict(comparison="ladder", version=deck_names_file.version()))
        if path == UNNAMED_PATH:
            scope["ladder"] = True
        else:
            read = ladder_meta.comparison
    elif path == PATH and asked("insights") == "1":
        from .matchup_overview import plan_version

        scope["insights"] = True
        key += "&" + urlencode(dict(insights=1, plans=plan_version(db_path)))
    try:
        body = dashboard.cached_response(
            db_path,
            path,
            key,
            lambda: dashboard.render_snapshot_json(
                read(db_path, days, fmt, queue, best_of, today, rank, **scope)
            ),
        )
    except FileNotFoundError as exc:
        return 404, json.dumps({"error": str(exc)}).encode("utf-8")
    except (ValueError, OverflowError):
        return 400, json.dumps({"error": "Invalid calendar period"}).encode("utf-8")
    return 200, body
