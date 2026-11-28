#!/usr/bin/env python3
"""What the deck matcher names in a tracker database, without writing to it.

    venv/bin/python scripts/deck_names_report.py --db data/mtga_tracker.sqlite3 \\
        --file /tmp/deck_names.json --since 2026-09-29

Each match is named the way the tracker names it (``deck_names_games``): the
opponent's nonland cards over every game of the match, the deck pool from
``matches.format``, the period from the start of the match's first game, and in
Brawl the commanders' colours. Names stored in the database are never read, so
a database without the ``deck_match`` columns works the same.

Counts are per game: a Bo3 match's name counts for each of its games. Games
whose format has no deck pool (limited, an unknown queue) are counted on one
"no pool" line and left out of the shares. ``--since`` (YYYY-MM-DD) keeps the
games that started on that local day or later; a match is still named from all
its games. Without ``--file`` the file the tracker uses is read.

The database is opened read-only (``mode=ro`` URI and ``query_only``).
"""

import argparse
import sqlite3
import sys
from collections import Counter
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from mtga_tracker import deck_names, deck_names_file, deck_names_games  # noqa: E402
from mtga_tracker.deck_names import DeckFile  # noqa: E402
from mtga_tracker.format_normalizer import deck_pool, normalize_match_format  # noqa: E402

#: What named a game, in rank order; ``none`` is a game nothing named.
SOURCES = ("list", "rule", "role", "makeup", "none")
SOURCE_LABELS = {"none": "not named"}
#: Nonland cards seen over the match, as (label, lowest count).
CARD_BUCKETS = (("0-2", 0), ("3-4", 3), ("5-7", 5), ("8+", 8))
TOP_NAMES = 15


def open_read_only(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True)
    conn.execute("PRAGMA query_only = ON")
    return conn


def _bucket(cards: int) -> str:
    label = CARD_BUCKETS[0][0]
    for name, lowest in CARD_BUCKETS:
        if cards >= lowest:
            label = name
    return label


def _tally() -> Dict[str, Any]:
    return {"games": 0, "sources": {source: 0 for source in SOURCES}}


def _name_match(
    conn: sqlite3.Connection,
    deck_file: DeckFile,
    pool: str,
    opponents: List[str],
    first_start: Optional[str],
) -> Tuple[Optional[deck_names.Match], int]:
    """``name_match`` without the write: the name (or None) and the nonland
    cards seen over the match."""
    seen, colours, info = deck_names_games.evidence(conn, opponents)
    if pool == "brawl":
        colours = deck_names_games._commander_colours(conn, opponents) or colours
    started = deck_names_games.game_start(first_start)
    return deck_names.match(deck_file, pool, seen, colours, started, info), len(seen)


def build_report(db_path: Path, deck_file: DeckFile, since: Optional[str] = None) -> Dict[str, Any]:
    """Count what the matcher names, per game. ``since`` is a YYYY-MM-DD date
    compared with each game's stored (local) start."""
    conn = open_read_only(db_path)
    try:
        rows = conn.execute(
            "SELECT g.id, g.match_id, g.started_at, m.format, p.id "
            "FROM participants p JOIN games g ON g.id = p.game_id "
            "LEFT JOIN matches m ON m.id = g.match_id "
            "WHERE p.role = 'opponent'"
        ).fetchall()
        # Every opponent row of a match, in game order, for the evidence and
        # the first game's start; the games counted are those since ``since``.
        matches: Dict[Any, Dict[str, Any]] = {}
        no_pool = 0
        for game_id, match_id, started_at, raw_format, opponent_id in rows:
            counted = since is None or (started_at or "")[:10] >= since
            pool = deck_pool(raw_format) if match_id is not None else None
            if pool is None:
                no_pool += counted
                continue
            entry = matches.setdefault(
                match_id, {"format": raw_format, "pool": pool, "games": [], "counted": 0}
            )
            entry["games"].append((started_at or "", str(game_id), str(opponent_id)))
            entry["counted"] += counted

        pools: Dict[str, Dict[str, Any]] = {}
        queues: Dict[str, Dict[str, Dict[str, Any]]] = {}
        cards_seen: Dict[str, Dict[str, Dict[str, Any]]] = {}
        names: Counter = Counter()
        for entry in matches.values():
            if not entry["counted"]:
                continue
            pool = entry["pool"]
            has_data = deck_names_games.has_data(deck_file, pool)
            ordered = sorted(entry["games"])
            opponents = [opponent for _start, _game, opponent in ordered]
            if has_data:
                result, cards = _name_match(conn, deck_file, pool, opponents, ordered[0][0])
            else:
                # The tracker leaves such a match untried; count the cards only.
                result, cards = None, len(deck_names_games.evidence(conn, opponents)[0])
            source = result.source if result else "none"
            games = entry["counted"]
            if pool not in pools:
                pools[pool] = dict(_tally(), has_data=has_data)
            tallies = (
                pools[pool],
                queues.setdefault(pool, {}).setdefault(entry["format"], _tally()),
                cards_seen.setdefault(pool, {}).setdefault(_bucket(cards), _tally()),
            )
            for tally in tallies:
                tally["games"] += games
                tally["sources"][source] += games
            if result is not None:
                names[result.name] += games
    finally:
        conn.close()

    top_pool = min(pools, key=lambda pool: (-pools[pool]["games"], pool)) if pools else None
    top_queues = queues.get(top_pool, {})
    return {
        "games": sum(pool["games"] for pool in pools.values()) + no_pool,
        "no_pool": no_pool,
        "pools": pools,
        "top_pool": top_pool,
        "queues": [
            {
                "format": raw,
                "label": normalize_match_format(raw).label,
                "games": tally["games"],
                "sources": tally["sources"],
            }
            for raw, tally in sorted(
                top_queues.items(), key=lambda item: (-item[1]["games"], str(item[0]))
            )
        ],
        "cards_seen": (
            {
                label: cards_seen.get(top_pool, {}).get(label, _tally())
                for label, _lowest in CARD_BUCKETS
            }
            if top_pool
            else {}
        ),
        "names": sorted(names.items(), key=lambda item: (-item[1], item[0]))[:TOP_NAMES],
    }


def _games(count: int) -> str:
    return f"{count} game" if count == 1 else f"{count} games"


def _shares(tally: Dict[str, Any]) -> str:
    total = tally["games"]
    parts = []
    for source in SOURCES:
        count = tally["sources"][source]
        share = 100.0 * count / total if total else 0.0
        parts.append(f"{SOURCE_LABELS.get(source, source)} {share:.1f}% ({count})")
    return "  ".join(parts)


def format_report(report: Dict[str, Any]) -> str:
    lines = [f"{_games(report['games'])}; no pool: {_games(report['no_pool'])}", ""]
    for pool, tally in sorted(
        report["pools"].items(), key=lambda item: (-item[1]["games"], item[0])
    ):
        note = "" if tally["has_data"] else "  (the file has no data for this pool)"
        lines.append(f"{pool}: {_games(tally['games'])}{note}")
        lines.append(f"  {_shares(tally)}")
    top = report["top_pool"]
    if top:
        lines += ["", f"{top} by queue:"]
        for row in report["queues"]:
            lines.append(f"  {row['format']} ({row['label']}): {_games(row['games'])}")
            lines.append(f"    {_shares(row)}")
        lines += ["", f"{top} by nonland cards seen:"]
        for label, tally in report["cards_seen"].items():
            lines.append(f"  {label}: {_games(tally['games'])}")
            lines.append(f"    {_shares(tally)}")
    lines += ["", f"Most given names (top {TOP_NAMES}):"]
    if not report["names"]:
        lines.append("  none")
    for name, count in report["names"]:
        lines.append(f"  {count:6d}  {name}")
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--db", required=True, type=Path, help="tracker database (read only)")
    parser.add_argument("--file", type=Path, help="deck-names file (default: the one in use)")
    parser.add_argument("--since", help="count games started on this local date or later")
    args = parser.parse_args(argv)

    if args.since is not None:
        try:
            date.fromisoformat(args.since)
        except ValueError:
            print(
                f"error: --since must be a date (YYYY-MM-DD), got {args.since!r}", file=sys.stderr
            )
            return 2
    if not args.db.is_file():
        print(f"error: no database at {args.db}", file=sys.stderr)
        return 2
    if args.file is not None:
        try:
            deck_file = deck_names.parse_bytes(args.file.read_bytes())
        except (OSError, deck_names.DeckFileError) as exc:
            print(f"error: cannot read {args.file}: {exc}", file=sys.stderr)
            return 2
    else:
        deck_file = deck_names_file.current()
        if deck_file is None:
            print("error: no deck-names file in use; pass --file", file=sys.stderr)
            return 2

    report = build_report(args.db, deck_file, args.since)
    print(f"Database: {args.db}  file built {deck_file.built}")
    if args.since:
        print(f"Games started on {args.since} or later")
    print(format_report(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
