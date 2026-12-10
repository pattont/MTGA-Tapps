"""The Review page's data: the losses (or the wins) of a period, which are
reviewed, the reasons the player gave, and what the tracker saw without any
tagging.

``GET /api/review?days=|since=&until=&deck=&format=[&result=win]`` goes through
``dashboard.cached_response`` and is read-only. The games are the dashboard's
own filter (``dashboard._games_filter``: "last N days" are calendar days); no
period is all time. Each loss is the deck report's loss row
(``coach_report._loss_rows``) with the review fields added; the flood /
screw / land streak counts follow the pages' Draw Status
(``dashboard._draw_summary_batch``, ``review_store.draw_status``).

The period before is the same number of calendar days ending the day before
the period starts (none for all time). "By week" counts are 7-day buckets
counted back from the period's last day, so the newest bucket is the last 7
days and the oldest may be shorter. "This week" is the last 7 calendar days
(today and the 6 before it).

A sitting is a run of games each starting less than
``dashboard.SITTING_GAP_MINUTES`` after the previous one ended (the Days
table's rule, without its break at midnight). It is the player's whole run:
every decided or drawn game counts, whatever deck or format filter is on; the
filters choose which losses are counted.

No display name of either player is in the payload. Opponent deck names and
tags pass through the deck report's name rule; the player's note is given as
stored, because the page edits it.

Storage and writes are in ``review_store``; without its tables the payload
is ``ready: false`` and every tracker figure is still filled.

``result=win`` gives the same payload over the wins (``result: "win"``), with
the win side's reasons, no suggestion, and the wins' own tracker figures
(``_tracker_saw_wins``). Wins are never owed: the page offers the ones worth
a look (``worth_a_look`` on each row, ``_worth_a_look``), not a backlog.
Without the parameter the payload is the losses', exactly as before it.
"""

from __future__ import annotations

import json
import sqlite3
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urlencode

from . import dashboard, deck_names_games, replay_bookmarks, review_store
from .colors import colors_in_name
from .format_normalizer import deck_pool

PATH = "/api/review"

#: A loss that ended by this turn is a quick concession ("left before
#: anything happened"): counted, folded into one row by the page.
QUICK_TURNS = 1
#: "Conceded by turn 6".
EARLY_CONCEDE_TURNS = 6
#: A win at this life or less is "Won at N life", worth a look.
LOW_LIFE = 5
#: The toughest matchup (the deck lost to most in the period) needs this many
#: losses before a win against it is worth a look.
TOUGHEST_MIN_LOSSES = 3
#: The outcome a result reads, and the text a concession on that side starts with.
RESULTS = {"loss": "You conceded", "win": "Opponent conceded"}
#: Losses with a note and no reason offered for a reason, newest first.
NOTES_OFFERED = 3
#: A tag goes under a shorter one it contains when that one folds to at
#: least this many characters ("shufflerscrewed" under "shuffler").
TAG_PARENT_MIN = 4
WEEK_DAYS = 7


def _today() -> date:
    # Through the dashboard's clock, which the payload dump pins.
    return dashboard.datetime.now().date()


def _day(text: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(text)[:10])
    except (TypeError, ValueError):
        return None


def _rate(part: int, whole: int) -> Optional[float]:
    return round(100.0 * part / whole, 1) if whole else None


# --- the period ----------------------------------------------------------------


def _period(
    days: Optional[int], since: Optional[str], until: Optional[str], today: date
) -> Dict[str, Any]:
    """The period's first and last day (None for an open start) and the
    period before it (None for all time)."""
    first: Optional[date] = None
    last = today
    if days:
        first = today - timedelta(days=days - 1)
    else:
        if since:
            first = _day(since)
        if until:
            last = _day(until) or today
    before = None
    if first is not None and last >= first:
        length = (last - first).days + 1
        before = {
            "first": (first - timedelta(days=length)).isoformat(),
            "last": (first - timedelta(days=1)).isoformat(),
        }
    if days == 1:
        label = "today"
    elif days:
        label = f"the last {days} days"
    elif first is None and not until:
        label = "all time"
    elif first is None:
        label = f"until {last.isoformat()}"
    else:
        label = f"{first.isoformat()} to {last.isoformat()}"
    return {
        "days": days,
        "since": since,
        "until": until,
        "first": first.isoformat() if first else None,
        "last": last.isoformat(),
        "label": label,
        "before": before,
    }


def _weeks(first: Optional[date], last: date) -> List[Dict[str, str]]:
    """7-day buckets from ``first`` to ``last``, oldest first, the newest
    ending on ``last`` and the oldest starting on ``first`` (maybe shorter)."""
    if first is None or first > last:
        return []
    out = []
    end = last
    while end >= first:
        start = max(first, end - timedelta(days=WEEK_DAYS - 1))
        out.append({"first": start.isoformat(), "last": end.isoformat()})
        end = start - timedelta(days=1)
    return out[::-1]


def _by_week(days: List[Optional[date]], weeks: List[Dict[str, str]]) -> List[int]:
    counts = [0] * len(weeks)
    if not weeks:
        return counts
    last = date.fromisoformat(weeks[-1]["last"])
    for day in days:
        if day is None:
            continue
        index = len(weeks) - 1 - (last - day).days // WEEK_DAYS
        if 0 <= index < len(weeks) and day <= last:
            counts[index] += 1
    return counts


# --- reading the losses --------------------------------------------------------


def _loss_facts(
    conn: sqlite3.Connection, where: str, params: List[Any], outcome: str = "loss"
) -> List[Dict[str, Any]]:
    """What the counts need of every loss (or win) in view, newest first, in a
    fixed number of statements: the turn, how it ended (``conceded``: the
    side that lost conceded), play or draw, mulligans, the player's final
    life, the opponent deck's shown name, the note and tags as stored, and
    the pages' Draw Status. A game where the opponent's Brawl commander is
    known counts under its commander(s) instead (names joined " / ",
    ``commander`` true, ``colors`` the row's colours), so a Brawl history has
    a matchup to lose to most."""
    has_columns, has_renames = deck_names_games.name_sql_flags(conn)
    shown_sql = deck_names_games.shown_name_sql("po", has_columns, has_renames)
    has_notes = dashboard._table_exists(conn, "game_annotations")
    notes_join = "LEFT JOIN game_annotations a ON a.game_id = g.id" if has_notes else ""
    notes_columns = "a.note, a.tags" if has_notes else "NULL, NULL"
    rows = conn.execute(
        f"""
        SELECT
          g.id,
          COALESCE(g.started_at, g.ended_at),
          g.total_turns,
          g.outcome_reason,
          m.format,
          p.id,
          p.deck_size,
          p.went_first,
          p.mulligans,
          p.ending_life,
          {shown_sql},
          {notes_columns}
        FROM games g
        CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        LEFT JOIN matches m ON m.id = g.match_id
        LEFT JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
        {notes_join}
        WHERE {where} AND g.outcome = '{outcome}'
        ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
        """,
        params,
    ).fetchall()
    from .coach_report import commanders_by_game

    conceded = RESULTS[outcome]
    summaries, _computed = dashboard._draw_summary_batch(conn, [(row[5], row[6]) for row in rows])
    commanders = {
        game_id: theirs
        for game_id, (_mine, theirs) in commanders_by_game(conn, (row[0] for row in rows)).items()
        if theirs
    }
    letters = dashboard._opponent_letters(conn, commanders) if commanders else {}
    out = []
    for (
        game_id,
        started_at,
        total_turns,
        reason,
        raw_format,
        participant_id,
        _deck_size,
        went_first,
        mulligans,
        life,
        shown,
        note,
        tags,
    ) in rows:
        summary = summaries.get(participant_id)
        status = (
            review_store.draw_status(summary._asdict())
            if summary is not None and summary.cards_seen
            else "normal"
        )
        pool = deck_pool(raw_format) if raw_format else None
        fact = {
            "game_id": str(game_id),
            "day": _day(started_at),
            "total_turns": total_turns,
            "conceded": dashboard._normalize_outcome_reason(reason).startswith(conceded),
            "went_first": went_first,
            "mulligans": int(mulligans or 0),
            "life": life,
            "opponent_deck": shown if pool is not None and pool != "brawl" else None,
            "noted": bool(str(note or "").strip() or str(tags or "").strip()),
            "note": str(note or "").strip(),
            "status": status,
        }
        theirs = commanders.get(str(game_id))
        if theirs:
            revealed, commander = letters.get(str(game_id), ("", ""))
            fact["opponent_deck"] = " / ".join(theirs)
            fact["commander"] = True
            fact["colors"] = dashboard._display_opponent_colors(raw_format, revealed, commander)
        out.append(fact)
    return out


def _matchup_key(fact: Dict[str, Any]) -> Tuple[Any, bool]:
    """What a loss or win counts under: the opponent deck's name, or its
    Brawl commander(s) (never the same key as a deck of that name)."""
    return fact["opponent_deck"], bool(fact.get("commander"))


def _after_two_losses(conn: sqlite3.Connection, from_day: Optional[str], db_path: Path) -> Set[str]:
    """Losses whose two games before them in the same sitting were losses.
    The run is every decided or drawn game the dashboard shows (the deck and
    format filters do not cut it), from a day before ``from_day``."""
    where, params = dashboard._games_filter(None, None, None, db_path=db_path)
    if from_day:
        start = date.fromisoformat(from_day) - timedelta(days=1)
        where += " AND COALESCE(g.started_at, g.ended_at) >= ?"
        params = params + [start.isoformat() + "T00:00:00"]
    gap = dashboard.SITTING_GAP_MINUTES
    order = "ORDER BY start_at, id"
    rows = conn.execute(
        f"""
        WITH run AS (
          SELECT
            g.id,
            g.outcome,
            COALESCE(g.started_at, g.ended_at) AS start_at,
            COALESCE(g.ended_at, g.started_at) AS end_at
          FROM games g
          WHERE {where} AND g.outcome IN ('win', 'loss', 'draw')
            AND COALESCE(g.started_at, g.ended_at) IS NOT NULL
        ),
        marked AS (
          SELECT
            id,
            outcome,
            start_at,
            LAG(outcome, 1) OVER ({order}) AS outcome_1,
            LAG(start_at, 1) OVER ({order}) AS start_1,
            LAG(end_at, 1) OVER ({order}) AS end_1,
            LAG(outcome, 2) OVER ({order}) AS outcome_2,
            LAG(end_at, 2) OVER ({order}) AS end_2
          FROM run
        )
        SELECT id FROM marked
        WHERE outcome = 'loss' AND outcome_1 = 'loss' AND outcome_2 = 'loss'
          AND ROUND((julianday(start_at) - julianday(end_1)) * 86400) < {gap * 60}
          AND ROUND((julianday(start_1) - julianday(end_2)) * 86400) < {gap * 60}
        """,
        params,
    ).fetchall()
    return {str(row[0]) for row in rows}


def _side_rates(
    conn: sqlite3.Connection, where: str, params: List[Any], outcome: str = "loss"
) -> Dict[str, Any]:
    """Games and losses (or wins) on the play and on the draw (decided games)."""
    count = "losses" if outcome == "loss" else "wins"
    out = {side: {"games": 0, count: 0} for side in ("play", "draw")}
    for went_first, games, hits in conn.execute(
        f"""
        SELECT p.went_first, COUNT(*), SUM(g.outcome = '{outcome}')
        FROM games g
        CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        WHERE {where} AND g.outcome IN ('win', 'loss') AND p.went_first IS NOT NULL
        GROUP BY p.went_first
        """,
        params,
    ):
        side = out["play" if went_first else "draw"]
        side["games"] += int(games or 0)
        side[count] += int(hits or 0)
    for side in out.values():
        side["loss_rate" if outcome == "loss" else "win_rate"] = _rate(side[count], side["games"])
    return out


def _second_opinions(conn: sqlite3.Connection, game_ids: List[str]) -> Set[str]:
    """Games among these with a saved game review (only while Settings → AI
    and Game review are on)."""
    from . import ai_settings, ai_store, deck_llm

    if not game_ids or not ai_settings.feature_enabled("game", deck_llm.settings_path()):
        return set()
    if not ai_store.tables_ready(conn):
        return set()
    found: Set[str] = set()
    for marks, chunk in dashboard._in_chunks(game_ids):
        found.update(
            str(row[0])
            for row in conn.execute(
                f"SELECT DISTINCT game_id FROM {ai_store.REVIEWS_TABLE} "
                f"WHERE kind = 'game' AND game_id IN ({marks})",
                chunk,
            )
        )
    return found


# --- the figures ---------------------------------------------------------------

#: The tracker's own findings, each a test on a loss's facts.
_SAW = (
    ("after_two_losses", lambda loss, after_two: loss["game_id"] in after_two),
    (
        "conceded_by_turn_6",
        lambda loss, _after: loss["conceded"]
        and loss["total_turns"] is not None
        and loss["total_turns"] <= EARLY_CONCEDE_TURNS,
    ),
    ("after_mulligan", lambda loss, _after: loss["mulligans"] >= 1),
    ("mana_screw", lambda loss, _after: loss["status"] == "screw"),
    ("flood", lambda loss, _after: loss["status"] == "flood"),
    ("land_streak", lambda loss, _after: loss["status"] == "streak"),
)


def _tracker_saw(
    current: List[Dict[str, Any]],
    before: Optional[List[Dict[str, Any]]],
    after_two: Set[str],
    weeks: List[Dict[str, str]],
    sides: Tuple[Dict[str, Any], Optional[Dict[str, Any]]],
    loss_rows: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, test in _SAW:
        hits = [loss for loss in current if test(loss, after_two)]
        out[key] = {
            "count": len(hits),
            "before": (
                None if before is None else sum(1 for loss in before if test(loss, after_two))
            ),
            "by_week": _by_week([loss["day"] for loss in hits], weeks),
        }
    out["after_mulligan"]["to_five_or_fewer"] = sum(1 for loss in current if loss["mulligans"] >= 2)
    out["after_mulligan"]["to_five_or_fewer_before"] = (
        None if before is None else sum(1 for loss in before if loss["mulligans"] >= 2)
    )
    now_sides, before_sides = sides
    for side in ("play", "draw"):
        out[side] = dict(now_sides[side])
        out[side]["before"] = None if before_sides is None else dict(before_sides[side])
    out["lost_to_most"] = _lost_to_most(current, before, weeks, loss_rows)
    return out


def _lost_to_most(
    current: List[Dict[str, Any]],
    before: Optional[List[Dict[str, Any]]],
    weeks: List[Dict[str, str]],
    loss_rows: Dict[str, Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """The named constructed opponent deck, or Brawl commander(s), with the
    most losses (a tie goes to the one lost to most recently). A commander's
    answer carries ``commander: True``."""
    counts = Counter(_matchup_key(loss) for loss in current if loss["opponent_deck"])
    if not counts:
        return None
    newest = {}
    for loss in current:  # newest first
        newest.setdefault(_matchup_key(loss), loss)
    key = max(counts, key=lambda deck: (counts[deck], str(newest[deck]["day"] or ""), deck))
    name, is_commander = key
    hits = [loss for loss in current if _matchup_key(loss) == key]
    row = loss_rows.get(newest[key]["game_id"]) or {}
    if is_commander:
        colors = row.get("colors") or newest[key].get("colors") or ""
    else:
        colors = colors_in_name(name) or row.get("colors") or ""
    out = {
        "opponent_deck": name,
        "colors": colors,
        "count": len(hits),
        "before": (
            None if before is None else sum(1 for loss in before if _matchup_key(loss) == key)
        ),
        "by_week": _by_week([loss["day"] for loss in hits], weeks),
    }
    if is_commander:
        out["commander"] = True
    return out


#: The tracker's own findings on wins, each a test on a win's facts.
_SAW_WINS = (
    (
        "opponent_conceded_by_turn_6",
        lambda win: win["conceded"]
        and win["total_turns"] is not None
        and win["total_turns"] <= EARLY_CONCEDE_TURNS,
    ),
    ("after_mulligan", lambda win: win["mulligans"] >= 1),
    ("won_at_low_life", lambda win: win["life"] is not None and win["life"] <= LOW_LIFE),
)


def _tracker_saw_wins(
    current: List[Dict[str, Any]],
    before: Optional[List[Dict[str, Any]]],
    weeks: List[Dict[str, str]],
    sides: Tuple[Dict[str, Any], Optional[Dict[str, Any]]],
    win_rows: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """The wins' mirror of ``_tracker_saw``: the deck beaten most, opponents
    who conceded by turn 6, wins after a mulligan, wins at 5 life or less,
    and the win rates on the play and on the draw."""
    out: Dict[str, Any] = {}
    for key, test in _SAW_WINS:
        hits = [win for win in current if test(win)]
        out[key] = {
            "count": len(hits),
            "before": None if before is None else sum(1 for win in before if test(win)),
            "by_week": _by_week([win["day"] for win in hits], weeks),
        }
    out["after_mulligan"]["to_five_or_fewer"] = sum(1 for win in current if win["mulligans"] >= 2)
    out["after_mulligan"]["to_five_or_fewer_before"] = (
        None if before is None else sum(1 for win in before if win["mulligans"] >= 2)
    )
    now_sides, before_sides = sides
    for side in ("play", "draw"):
        out[side] = dict(now_sides[side])
        out[side]["before"] = None if before_sides is None else dict(before_sides[side])
    out["beat_most"] = _lost_to_most(current, before, weeks, win_rows)
    return out


def _toughest_matchup(losses: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The deck lost to most in the period (``_lost_to_most``'s rule), when it
    has at least ``TOUGHEST_MIN_LOSSES`` losses: a win against it is worth a
    look."""
    top = _lost_to_most(losses, None, [], {})
    if top is None or top["count"] < TOUGHEST_MIN_LOSSES:
        return None
    out = {"opponent_deck": top["opponent_deck"], "colors": top["colors"], "losses": top["count"]}
    if top.get("commander"):
        out["commander"] = True
    return out


def _worth_a_look(win: Dict[str, Any], toughest: Optional[Dict[str, Any]]) -> List[str]:
    """Why the tracker hands a win over for a look, in this order:
    ``low_life`` (won at ``LOW_LIFE`` life or less), ``mulligan`` (after a
    mulligan), ``toughest_matchup`` (against the deck lost to most). None
    for a quick win: the opponent left before anything happened."""
    if win["total_turns"] is not None and win["total_turns"] <= QUICK_TURNS:
        return []
    out = []
    if win["life"] is not None and win["life"] <= LOW_LIFE:
        out.append("low_life")
    if win["mulligans"] >= 1:
        out.append("mulligan")
    if (
        toughest
        and win["opponent_deck"]
        and _matchup_key(win) == (toughest["opponent_deck"], bool(toughest.get("commander")))
    ):
        out.append("toughest_matchup")
    return out


def _you_said(
    options: List[Dict[str, Any]],
    reasons: Dict[str, List[str]],
    current: List[Dict[str, Any]],
    before: Optional[List[Dict[str, Any]]],
    weeks: List[Dict[str, str]],
) -> List[Dict[str, Any]]:
    """Each reason given on a loss of the period or of the period before:
    its losses now, before, and by week; most losses first."""
    known = {review_store.fold(option["label"]): option for option in options}
    order = {review_store.fold(option["label"]): index for index, option in enumerate(options)}
    rows: Dict[str, Dict[str, Any]] = {}

    def entry(label: str) -> Dict[str, Any]:
        key = review_store.fold(label)
        if key not in rows:
            option = known.get(key) or {"label": label, "own": True, "hidden": True}
            rows[key] = {
                "label": option["label"],
                "own": option["own"],
                "hidden": option["hidden"],
                "count": 0,
                "before": None if before is None else 0,
                "days": [],
            }
        return rows[key]

    for loss in current:
        for label in reasons.get(loss["game_id"], []):
            row = entry(label)
            row["count"] += 1
            row["days"].append(loss["day"])
    for loss in before or []:
        for label in reasons.get(loss["game_id"], []):
            entry(label)["before"] += 1
    out = []
    for key, row in rows.items():
        days = row.pop("days")
        row["by_week"] = _by_week(days, weeks)
        out.append((key, row))
    out.sort(
        key=lambda item: (-item[1]["count"], -(item[1]["before"] or 0), order.get(item[0], 99))
    )
    return [row for _key, row in out]


def _tag_groups(conn: sqlite3.Connection, options: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The older free-text tags on losses, grouped for "Add as a reason":
    tags equal once folded share a group, and a tag goes under a shorter one
    it contains (folded to at least ``TAG_PARENT_MIN`` characters). A group's
    label is the reason its folded form names, else its shortest spelling. A
    tag whose losses all hold that reason is no longer offered."""
    losses = review_store.losses_with_tags(conn)
    if not losses:
        return []
    games_by_tag: Dict[str, Set[str]] = {}
    for game_id, tags in losses:
        for tag in tags:
            if review_store.fold(tag):
                games_by_tag.setdefault(tag, set()).add(game_id)
    forms = sorted({review_store.fold(tag) for tag in games_by_tag}, key=lambda f: (len(f), f))
    root: Dict[str, str] = {}
    for form in forms:
        parents = [
            other
            for other in forms
            if len(other) >= TAG_PARENT_MIN and len(other) < len(form) and other in form
        ]
        root[form] = root[min(parents, key=lambda f: (len(f), f))] if parents else form
    by_label = {review_store.fold(option["label"]): option["label"] for option in options}
    picked = review_store.reasons_by_game(
        conn, {g for games in games_by_tag.values() for g in games}
    )
    groups: Dict[str, Dict[str, Any]] = {}
    for tag in sorted(games_by_tag, key=lambda t: (len(t), t.casefold(), t)):
        groups.setdefault(root[review_store.fold(tag)], {"tags": []})["tags"].append(tag)
    out = []
    for form, group in groups.items():
        reason = by_label.get(form)
        label = reason or group["tags"][0]
        key = review_store.fold(label)
        tags = []
        games: Set[str] = set()
        for tag in group["tags"]:
            tag_games = games_by_tag[tag]
            lacking = [
                game_id
                for game_id in tag_games
                if key not in {review_store.fold(r) for r in picked.get(game_id, [])}
            ]
            if not lacking:
                continue
            tags.append({"tag": tag, "games": len(tag_games)})
            games.update(tag_games)
        if not tags:
            continue
        to_add = sum(
            1
            for game_id in games
            if key not in {review_store.fold(r) for r in picked.get(game_id, [])}
        )
        out.append(
            {"label": label, "reason": reason, "tags": tags, "games": len(games), "to_add": to_add}
        )
    out.sort(key=lambda group: (-group["games"], group["label"].casefold()))
    return out


def _reviewed_this_week(
    conn: sqlite3.Connection, where: str, params: List[Any], since: str, outcome: str = "loss"
) -> Tuple[int, Optional[str]]:
    """Losses (or wins; any date, the page's deck and format) given a reason,
    marked nothing to learn, noted or bookmarked since ``since``, and the newest
    such mark."""
    has_notes = dashboard._table_exists(conn, "game_annotations")
    bookmarks = (
        f"""
        UNION ALL
        SELECT game_id, created_at FROM {replay_bookmarks.TABLE}
        """
        if replay_bookmarks.table_ready(conn)
        else ""
    )
    notes = (
        """
        UNION ALL
        SELECT game_id, replace(datetime(updated_at, 'localtime'), ' ', 'T')
        FROM game_annotations
        WHERE COALESCE(note, '') != '' OR COALESCE(tags, '') != ''
        """
        if has_notes
        else ""
    )
    count, newest = conn.execute(
        f"""
        WITH marks AS (
          SELECT game_id, created_at AS at FROM {review_store.REASONS_TABLE}
          UNION ALL
          SELECT game_id, updated_at FROM {review_store.STATE_TABLE} WHERE nothing_to_learn = 1
          {notes}
          {bookmarks}
        )
        SELECT COUNT(DISTINCT CASE WHEN marks.at >= ? THEN g.id END), MAX(marks.at)
        FROM marks
        CROSS JOIN games g ON g.id = marks.game_id
        WHERE {where} AND g.outcome = '{outcome}'
        """,
        [since] + params,
    ).fetchone()
    return int(count or 0), newest


# --- the payload ---------------------------------------------------------------


def review_payload(
    db_path: Path,
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    result: str = "loss",
) -> Dict[str, Any]:
    """``GET /api/review``'s body (see ``docs/plans/REVIEW_PAGE.md``). A period
    with no losses (or wins, ``result="win"``) answers zeros, not an error."""
    from .coach_report import _loss_rows

    if result not in RESULTS:
        raise ValueError(f"result must be loss or win, not {result!r}")
    wins = result == "win"
    side = review_store.WIN if wins else review_store.LOSS

    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    today = _today()
    period = _period(days, since, until, today)
    where, params = dashboard._games_filter(deck, fmt, days, since, until, db_path=db_path)
    before_where: Optional[Tuple[str, List[Any]]] = None
    if period["before"]:
        before_where = dashboard._games_filter(
            deck,
            fmt,
            None,
            period["before"]["first"],
            period["before"]["last"],
            db_path=db_path,
        )
    week_start = (today - timedelta(days=WEEK_DAYS - 1)).isoformat() + "T00:00:00"
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        ready = review_store.tables_ready(conn)
        options = review_store.reason_options(conn, side)
        rows = _loss_rows(conn, where, params, True, with_reasons=False, outcome=result)
        current = _loss_facts(conn, where, params, result)
        before = _loss_facts(conn, *before_where, result) if before_where else None
        oldest_day = period["before"]["first"] if period["before"] else period["first"]
        # Two losses in a row is a loss fact: a win never carries it.
        after_two = set() if wins else _after_two_losses(conn, oldest_day, db_path)
        toughest = _toughest_matchup(_loss_facts(conn, where, params)) if wins else None
        sides = (
            _side_rates(conn, where, params, result),
            _side_rates(conn, *before_where, result) if before_where else None,
        )
        ids = [loss["game_id"] for loss in current] + [loss["game_id"] for loss in before or []]
        reasons = review_store.reasons_by_game(conn, ids)
        flagged = review_store.nothing_to_learn(conn, [loss["game_id"] for loss in current])
        opinions = _second_opinions(conn, [loss["game_id"] for loss in current])
        replays = dashboard._replay_availability(conn, [loss["game_id"] for loss in current])
        # Bookmarks count only once the table exists: without it every row is
        # what it was, with no ``bookmarks`` key.
        has_bookmarks = replay_bookmarks.table_ready(conn)
        bookmarked = (
            replay_bookmarks.counts_by_game(conn, [loss["game_id"] for loss in current])
            if has_bookmarks
            else {}
        )
        # Turning older tags into reasons is offered on the losses only.
        older_tags = _tag_groups(conn, options) if ready and not wins else []
        deck_options, format_options = dashboard._filter_option_lists(conn)
        this_week, last_reviewed = (
            _reviewed_this_week(
                conn, *dashboard._games_filter(deck, fmt, None, db_path=db_path), week_start, result
            )
            if ready
            else (0, None)
        )

    first_day = period["first"]
    if first_day is None and current:
        first_day = min((loss["day"] for loss in current if loss["day"]), default=today).isoformat()
    weeks = _weeks(
        date.fromisoformat(first_day) if first_day else None, date.fromisoformat(period["last"])
    )
    facts = {loss["game_id"]: loss for loss in current}
    by_id = {row["game_id"]: row for row in rows}

    def state(loss: Dict[str, Any]) -> str:
        if reasons.get(loss["game_id"]):
            return "reason"
        if loss["game_id"] in flagged:
            return "nothing"
        if loss["noted"] or bookmarked.get(loss["game_id"]):
            # A bookmark reviews a game as a note does.
            return "note"
        if loss["total_turns"] is not None and loss["total_turns"] <= QUICK_TURNS:
            return "quick"
        return "to_review"

    states = {loss["game_id"]: state(loss) for loss in current}
    loss_games = []
    for row in rows:
        game_id = row["game_id"]
        fact = facts.get(game_id)
        if fact is None:
            continue
        entry = {
            **row,
            "note": fact["note"],
            "reasons": reasons.get(game_id, []),
            # The tracker suggests nothing on a win: it cannot see their draws.
            "suggested": [] if wins else review_store.suggested_for_status(fact["status"]),
            "nothing_to_learn": game_id in flagged,
            "state": states[game_id],
            "reviewed": states[game_id] in ("reason", "nothing", "note"),
            "quick": fact["total_turns"] is not None and fact["total_turns"] <= QUICK_TURNS,
            "after_two_losses": game_id in after_two,
            "has_second_opinion": game_id in opinions,
            "replay": replays.get(str(game_id), dict(dashboard._REPLAY_UNAVAILABLE)),
        }
        if has_bookmarks:
            entry["bookmarks"] = bookmarked.get(game_id, 0)
        if wins:
            entry["worth_a_look"] = _worth_a_look(fact, toughest)
        loss_games.append(entry)
    to_review = [loss for loss in loss_games if not loss["reviewed"]]
    noted_only = [
        {
            "game_id": loss["game_id"],
            "started_at": loss["started_at"],
            "note": loss["note"],
            "deck": loss["deck"],
            "opponent_deck": loss["opponent_deck"],
        }
        for loss in loss_games
        if loss["note"] and not loss["reasons"]
    ][:NOTES_OFFERED]
    body = {
        "ready": ready,
        "period": period,
        "weeks": weeks,
        "losses": len(loss_games),
        "reviewed": len(loss_games) - len(to_review),
        "to_review": len(to_review),
        "quick_to_review": sum(1 for loss in to_review if loss["quick"]),
        "nothing_to_learn": sum(1 for loss in loss_games if loss["nothing_to_learn"]),
        "with_reason": sum(1 for loss in loss_games if loss["reasons"]),
        "reviewed_this_week": this_week,
        "last_reviewed_at": last_reviewed,
        "oldest_unreviewed": (
            {"game_id": to_review[-1]["game_id"], "started_at": to_review[-1]["started_at"]}
            if to_review
            else None
        ),
        "strip": [
            {"game_id": loss["game_id"], "started_at": loss["started_at"], "state": loss["state"]}
            for loss in reversed(loss_games)
        ],
        "loss_games": loss_games,
        "reasons": options,
        "you_said": _you_said(options, reasons, current, before, weeks),
        "tracker_saw": (
            _tracker_saw_wins(current, before, weeks, sides, by_id)
            if wins
            else _tracker_saw(current, before, after_two, weeks, sides, by_id)
        ),
        "older_tags": older_tags,
        "notes_without_reason": noted_only,
        # The page's Deck and Format pickers, as the Overview offers them.
        "filter_options": {"decks": deck_options, "formats": format_options},
    }
    if wins:
        # Only the wins' payload says which it is: the losses' stays as it was.
        body["result"] = "win"
        body["worth_a_look_count"] = sum(
            1 for win in loss_games if win["worth_a_look"] and not win["reviewed"]
        )
        body["toughest_matchup"] = toughest
    return body


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, bytes]]:
    """``GET /api/review``: (status, JSON body) through
    ``dashboard.cached_response``; None for another path. Today's date is
    part of the cache key: "this week" and the period move at midnight."""
    if path != PATH:
        return None
    common = dashboard._parse_common_filters(query)
    asked = (query.get("result") or [""])[0].strip().lower()
    result = "win" if asked in ("win", "wins") else "loss"
    key = urlencode(
        sorted(
            (name, value)
            for name, value in {
                "deck": common["deck"],
                "format": common["fmt"],
                "days": common["days"],
                "since": common["since"],
                "until": common["until"],
                "today": _today().isoformat(),
                "result": "win" if result == "win" else None,
            }.items()
            if value is not None
        )
    )
    try:
        body = dashboard.cached_response(
            db_path,
            path,
            key,
            lambda: dashboard.render_snapshot_json(
                review_payload(
                    db_path,
                    deck=common["deck"],
                    fmt=common["fmt"],
                    days=common["days"],
                    since=common["since"],
                    until=common["until"],
                    result=result,
                )
            ),
        )
    except FileNotFoundError as exc:
        return 404, json.dumps({"error": str(exc)}).encode("utf-8")
    return 200, body
