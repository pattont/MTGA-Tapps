"""The deck report's data: one deck (or every deck) over one period, for the
PDF the dashboard makes in the browser. No AI: every line is computed.

``GET /api/coach-report?deck=&format=&days=&since=&until=&hide_names=1|0&reviews=1|0``
``&results=losses|wins|both&newest=10|25|50|100`` goes through ``dashboard.cached_response``.
The games are the dashboard's own
filter (``dashboard._games_filter``: "last N days" are calendar days), and the
figures come from the readers the pages use, so the report never disagrees
with them: the record and the game length are the deck page's
(``_games_summary``, ``_games_profile``), the matchups are the Matchups rows
(``_matchup_rows``), the flood / screw games are the deck page's land split
(``_deck_land_profile``), and each loss's draw numbers are Game Detail's
(``_draw_quality_batch``). ``results`` (losses when left out) adds the wins:
``win_games``, read as the losses are, and their saved game reviews; without
it the payload is what it was before wins could be asked for. ``newest`` (one
of ``NEWEST``) makes the report the deck's newest N games of all time instead
of a period: those games are picked first and every reader reads only them.

No player name is ever in the payload. With ``hide_names`` (the default) each
loss's note, tags and opponent deck name pass through ``name_scrub.scrub``
with that game's two display names; without it the player's own name is still
taken out, as the Share dialog does.
"""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

from . import dashboard, deck_names_games, review_store
from . import match_results as match_rules
from .format_normalizer import format_label
from .name_scrub import scrub

PATH = "/api/coach-report"

_QUEUE_TAG = re.compile(r"\s*\((?:Ranked|Unranked)\)$")

#: Matchup rows the report lists; the rest are summed in ``matchups_rest``.
MATCHUP_ROWS = 6
#: The fewest decided games a matchup needs to be called best or worst.
STANDOUT_MATCHUP_GAMES = 2
#: The play / draw standout: a gap of this many points, over this many decided games a side.
PLAY_DRAW_GAP = 10.0
PLAY_DRAW_GAMES = 10
#: Under this many decided games a standout matchup says it is a small sample.
SMALL_SAMPLE = 5
MAX_STANDOUTS = 3
#: Which games the report lists: its losses (the default), its wins, or both.
RESULTS = ("losses", "wins", "both")
#: ``newest=``: the report holds the newest N games of all time instead of a period.
NEWEST = (10, 25, 50, 100)
#: What ``_loss_rows(with_match=True)`` adds to a listed game: its match, so
#: the report can group a Best-of-3 (the Review page's rows go without).
MATCH_FIELDS = ("match_id", "match_games", "match_wins", "match_losses", "match_result")


def _record(wins: int, losses: int) -> Dict[str, Any]:
    return {"wins": wins, "losses": losses, "win_rate": dashboard._win_rate(wins, losses)}


def _wl(row: Dict[str, Any]) -> str:
    return f"{row['wins']}–{row['losses']}"


def _title_end(text: str) -> str:
    """A standout's title runs into a lower-case remark and stops before a sentence."""
    return "," if text[:1].islower() else "."


def _pct(rate: Optional[float]) -> str:
    return "–" if rate is None else f"{rate:g}%"


def _split_rows(conn: sqlite3.Connection, where: str, params: List[Any]) -> List[Tuple[Any, ...]]:
    """Wins and losses by queue, on the play and on the draw, and the first
    and last game, grouped by format (a short list)."""
    return conn.execute(
        f"""
        SELECT
          m.format,
          COALESCE(m.best_of, 1),
          SUM(g.outcome = 'win'),
          SUM(g.outcome = 'loss'),
          SUM(g.outcome = 'win' AND p.went_first = 1),
          SUM(g.outcome = 'loss' AND p.went_first = 1),
          SUM(g.outcome = 'win' AND p.went_first = 0),
          SUM(g.outcome = 'loss' AND p.went_first = 0),
          MIN(COALESCE(g.started_at, g.ended_at)),
          MAX(COALESCE(g.started_at, g.ended_at))
        FROM games g
        CROSS JOIN participants p ON p.game_id = g.id AND p.role = 'player'
        LEFT JOIN matches m ON m.id = g.match_id
        WHERE {where}
        GROUP BY m.format, COALESCE(m.best_of, 1)
        """,
        params,
    ).fetchall()


def _matchups(rows: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """The Matchups rows merged over the player's decks, most faced first (a
    deck with no name last), the first ``MATCHUP_ROWS`` and the rest summed."""
    merged: Dict[Optional[str], Dict[str, Any]] = {}
    for row in rows:
        entry = merged.setdefault(
            row["opponent_deck"],
            {"opponent_deck": row["opponent_deck"], "games": 0, "wins": 0, "losses": 0},
        )
        for key in ("games", "wins", "losses"):
            entry[key] += int(row.get(key) or 0)
    ordered = sorted(
        merged.values(),
        key=lambda row: (
            row["opponent_deck"] is None,
            -row["games"],
            (row["opponent_deck"] or "").casefold(),
        ),
    )
    for row in ordered:
        row["win_rate"] = dashboard._win_rate(row["wins"], row["losses"])
    shown, rest = ordered[:MATCHUP_ROWS], ordered[MATCHUP_ROWS:]
    return shown, {
        "decks": len(rest),
        "games": sum(row["games"] for row in rest),
        "wins": sum(row["wins"] for row in rest),
        "losses": sum(row["losses"] for row in rest),
    }


def _standouts(
    play: Dict[str, Any],
    draw: Dict[str, Any],
    matchups: List[Dict[str, Any]],
    losses: int,
    flood_losses: int,
    screw_losses: int,
) -> List[Dict[str, str]]:
    """At most three computed lines: a play / draw gap, the best and the worst
    matchup, and what mana did to the losses."""
    out: List[Dict[str, str]] = []
    play_games = play["wins"] + play["losses"]
    draw_games = draw["wins"] + draw["losses"]
    if (
        play_games >= PLAY_DRAW_GAMES
        and draw_games >= PLAY_DRAW_GAMES
        and play["win_rate"] is not None
        and draw["win_rate"] is not None
        and abs(play["win_rate"] - draw["win_rate"]) >= PLAY_DRAW_GAP
    ):
        better_draw = draw["win_rate"] > play["win_rate"]
        first, second = ("draw", "play") if better_draw else ("play", "draw")
        rates = {"play": play["win_rate"], "draw": draw["win_rate"]}
        counts = {"play": play_games, "draw": draw_games}
        out.append(
            {
                "kind": "play_draw",
                "title": f"Better on the {first}.",
                "text": (
                    f"{_pct(rates[first])} on the {first} against {_pct(rates[second])} on the "
                    f"{second}, over {counts[first]} and {counts[second]} games."
                ),
            }
        )
    named = [
        row
        for row in matchups
        if row["opponent_deck"] and row["wins"] + row["losses"] >= STANDOUT_MATCHUP_GAMES
    ]
    most_faced = named[0]["opponent_deck"] if named else None
    if named:
        best_rate = max(row["win_rate"] for row in named)
        worst_rate = min(row["win_rate"] for row in named)
        best = sorted(
            (row for row in named if row["win_rate"] == best_rate), key=lambda row: -row["games"]
        )[0]
        if best_rate >= 50:
            if best["opponent_deck"] == most_faced:
                text = "the most-faced deck."
            elif best["wins"] + best["losses"] < SMALL_SAMPLE:
                text = "A small sample."
            else:
                text = f"Your best matchup over {best['games']} games."
            out.append(
                {
                    "kind": "best_matchup",
                    "title": f"{_wl(best)} against {best['opponent_deck']}{_title_end(text)}",
                    "text": text,
                }
            )
        if worst_rate < 50 and worst_rate < best_rate:
            worst = sorted(
                (row for row in named if row["win_rate"] == worst_rate),
                key=lambda row: -row["games"],
            )
            same = [row for row in worst if _wl(row) == _wl(worst[0])][:2]
            names = " and ".join(row["opponent_deck"] for row in same)
            small = all(row["wins"] + row["losses"] < SMALL_SAMPLE for row in same)
            if same[0]["opponent_deck"] == most_faced:
                text = "the most-faced deck."
            elif small:
                text = "Small samples." if len(same) > 1 else "A small sample."
            else:
                text = f"Your toughest matchup over {same[0]['games']} games."
            out.append(
                {
                    "kind": "worst_matchup",
                    "title": f"{_wl(same[0])} against {names}{_title_end(text)}",
                    "text": text,
                }
            )
    if losses:
        mana = flood_losses + screw_losses
        if mana:
            parts = []
            if flood_losses:
                parts.append(f"flood in {flood_losses}")
            if screw_losses:
                parts.append(f"mana screw in {screw_losses}")
            out.append(
                {
                    "kind": "mana",
                    "title": f"Mana in {mana} of {losses} loss{'es' if losses != 1 else ''}:",
                    "text": " and ".join(parts) + ".",
                }
            )
        else:
            out.append(
                {
                    "kind": "mana",
                    "title": "No flood or screw",
                    "text": f"in any of the {losses} loss{'es' if losses != 1 else ''}.",
                }
            )
    return out[:MAX_STANDOUTS]


def _loss_rows(
    conn: sqlite3.Connection,
    where: str,
    params: List[Any],
    hide_names: bool,
    names: Optional[Dict[str, Tuple[List[str], List[str]]]] = None,
    with_reasons: bool = True,
    outcome: str = "loss",
    with_match: bool = False,
) -> List[Dict[str, Any]]:
    """Every loss in view (or every win, ``outcome="win"``: the Review page's
    wins), newest first, with its notes and its draw numbers.
    ``names`` collects each game's names to take out (opponent's, player's).
    ``tags`` holds the game's tags, then the reasons picked on the Review page
    that no tag already says (``review_store.tags_with_reasons``), through the
    same name rule; ``with_reasons=False`` leaves the reasons out.
    ``with_match`` (the deck report's list, which groups a Best-of-3) adds the
    game's match: ``match_id`` (the tracker's id), ``match_games``,
    ``match_wins``, ``match_losses`` (every recorded game of the match, listed
    or not) and ``match_result`` (``match_results.match_outcome``: the stored
    result, else two game wins, else None). Without it, as the Review page
    and the AI losses review read it, the rows are what they were.
    A game where either seat has a Brawl commander also carries
    ``commanders`` (the player's commander card names, in the order stored)
    and ``opponent_commanders`` (the opponent's), either possibly empty; every
    other row is what it was (``commanders_by_game``)."""
    has_columns, has_renames = deck_names_games.name_sql_flags(conn)
    shown_sql = deck_names_games.shown_name_sql("po", has_columns, has_renames)
    has_notes = dashboard._table_exists(conn, "game_annotations")
    notes_join = "LEFT JOIN game_annotations a ON a.game_id = g.id" if has_notes else ""
    # Tags that became reasons (review_tags.py) are no longer read as tags.
    notes_columns = f"a.note, {review_store.live_tags_sql(conn)}" if has_notes else "NULL, NULL"
    if outcome not in ("loss", "win"):
        raise ValueError(f"outcome must be loss or win, not {outcome!r}")
    rows = conn.execute(
        f"""
        SELECT
          g.id,
          COALESCE(g.started_at, g.ended_at),
          g.total_turns,
          g.outcome_reason,
          m.format,
          COALESCE(m.best_of, 1),
          g.game_number,
          p.id,
          p.deck_size,
          COALESCE(p.deck_name, '(unknown)'),
          p.went_first,
          p.mulligans,
          p.ending_life,
          po.ending_life,
          {shown_sql},
          p.display_name,
          po.display_name,
          {notes_columns},
          g.match_id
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
    if not rows:
        return []
    letters = dashboard._opponent_letters(conn, (row[0] for row in rows))
    quality = dashboard._draw_quality_batch(conn, [(row[7], row[8]) for row in rows])
    picked = review_store.reasons_by_game(conn, (row[0] for row in rows)) if with_reasons else {}
    tallies = _match_tallies(conn, (row[-1] for row in rows)) if with_match else {}
    commanders = commanders_by_game(conn, (row[0] for row in rows))
    out: List[Dict[str, Any]] = []
    for (
        game_id,
        started_at,
        total_turns,
        reason,
        raw_format,
        best_of,
        game_number,
        participant_id,
        _deck_size,
        deck_name,
        went_first,
        mulligans,
        player_life,
        opponent_life,
        opponent_deck,
        player_name,
        opponent_name,
        note,
        tags,
        match_id,
    ) in rows:
        opponents = [str(opponent_name)] if hide_names and opponent_name else []
        players = [str(player_name)] if player_name else []
        if names is not None:
            names[str(game_id)] = (opponents, players)

        def clean(text: Any) -> str:
            return scrub(str(text or ""), opponent_names=opponents, player_names=players)

        revealed, commander = letters.get(str(game_id), ("", ""))
        draw = quality.get(participant_id)
        seen = draw if draw and draw.get("total_cards_seen") else None
        flags = []
        if seen:
            flags = [
                flag
                for flag, key in (
                    ("flood", "is_flood"),
                    ("screw", "is_screw"),
                    ("land_streak", "is_land_streak"),
                )
                if seen.get(key)
            ]
        row = {
            "game_id": str(game_id),
            "started_at": started_at,
            "deck": deck_name,
            "format_label": format_label(raw_format, default_best_of=int(best_of or 1)),
            "game_number": game_number,
            "best_of": int(best_of or 1),
            "opponent_deck": (clean(opponent_deck) or None) if opponent_deck else None,
            "colors": dashboard._display_opponent_colors(raw_format, revealed, commander),
            "went_first": None if went_first is None else bool(went_first),
            "mulligans": int(mulligans or 0),
            "total_turns": total_turns,
            "outcome_reason": dashboard._normalize_outcome_reason(reason),
            "player_life": player_life,
            "opponent_life": opponent_life,
            "lands_seen": seen.get("lands_seen") if seen else None,
            "total_cards_seen": seen.get("total_cards_seen") if seen else None,
            "expected_lands_seen": seen.get("expected_lands_seen") if seen else None,
            "flags": flags,
            "note": clean(note).strip(),
            "tags": [
                clean(tag).strip()
                for tag in review_store.tags_with_reasons(
                    [tag for tag in str(tags or "").split(",") if tag.strip()],
                    picked.get(str(game_id), []),
                )
            ],
        }
        if str(game_id) in commanders:
            mine, theirs = commanders[str(game_id)]
            row["commanders"] = mine
            row["opponent_commanders"] = theirs
        if with_match:
            games, wins, losses, stored = tallies.get(str(match_id), (0, 0, 0, None))
            row.update(
                {
                    "match_id": str(match_id) if match_id else None,
                    "match_games": games,
                    "match_wins": wins,
                    "match_losses": losses,
                    "match_result": match_rules.match_outcome(stored, wins, losses),
                }
            )
        out.append(row)
    return out


def commanders_by_game(
    conn: sqlite3.Connection, game_ids: Any
) -> Dict[str, Tuple[List[str], List[str]]]:
    """``{game_id: (player's commanders, opponent's commanders)}`` for the
    games where either seat has a ``participant_commanders`` row (Brawl), card
    names in the order stored; other games are left out. One statement per
    slice of ids, starting from the commander rows (few in most histories);
    nothing without the table."""
    ids = sorted({str(game_id) for game_id in game_ids if game_id})
    if not ids or not dashboard._table_exists(conn, "participant_commanders"):
        return {}
    found: Dict[str, Tuple[List[str], List[str]]] = {}
    for marks, chunk in dashboard._in_chunks(ids):
        for game_id, role, name in conn.execute(
            f"""
            SELECT p.game_id, p.role, pc.card_name
            FROM participant_commanders pc
            CROSS JOIN participants p ON p.id = pc.participant_id
            WHERE p.game_id IN ({marks}) AND p.role IN ('player', 'opponent')
            ORDER BY p.game_id, pc.id
            """,
            chunk,
        ):
            text = str(name or "").strip()
            if not text:
                continue
            mine, theirs = found.setdefault(str(game_id), ([], []))
            (mine if role == "player" else theirs).append(text)
    return found


def _match_tallies(
    conn: sqlite3.Connection, match_ids: Any
) -> Dict[str, Tuple[int, int, int, Optional[str]]]:
    """``{match_id: (games, game wins, game losses, stored result)}`` over every
    recorded game of each match, one grouped statement per slice of ids; the
    stored result is None on a database without the result columns."""
    ids = sorted({str(match_id) for match_id in match_ids if match_id})
    if not ids:
        return {}
    has_columns = match_rules.columns_ready(conn)
    stored = "MAX(m.match_result)" if has_columns else "NULL"
    join = "LEFT JOIN matches m ON m.id = g.match_id" if has_columns else ""
    found: Dict[str, Tuple[int, int, int, Optional[str]]] = {}
    for marks, chunk in dashboard._in_chunks(ids):
        for match_id, games, wins, losses, result in conn.execute(
            f"""
            SELECT g.match_id, COUNT(*), SUM(g.outcome = 'win'), SUM(g.outcome = 'loss'),
              {stored}
            FROM games g
            {join}
            WHERE g.match_id IN ({marks})
            GROUP BY g.match_id
            """,
            chunk,
        ):
            found[str(match_id)] = (
                int(games or 0),
                int(wins or 0),
                int(losses or 0),
                str(result) if result else None,
            )
    return found


def coach_report(
    db_path: Path,
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    hide_names: bool = True,
    reviews: bool = False,
    results: str = "losses",
    newest: Optional[int] = None,
) -> Dict[str, Any]:
    """The deck report's payload. A period with no games gives zeros, not an
    error, so the dialog can say so. ``reviews`` asks for the saved game
    reviews of the losses in view (only while Settings → AI and Game review
    are on; ``reviews_available`` counts them either way) and, for one deck,
    its newest losses review against every opponent (only while Losses review
    is on; ``losses_review_available`` says there is one either way). Both
    counts are left out when there is nothing, so a history without saved
    answers reads exactly as before.

    ``results`` "wins" or "both" adds ``results``, ``win_games`` (every win in
    view, newest first, read by the same reader as the losses, so with the
    same name rule, draw numbers and tags with picked reasons) and, with the
    feature on, ``win_reviews`` (asked for with ``reviews``) and
    ``win_reviews_available`` (left out at 0). "losses" adds nothing.

    ``newest`` (one of ``NEWEST``) replaces the period: the newest N games of
    all time with the deck and format, whatever their result, are picked first
    (``days`` / ``since`` / ``until`` are ignored) and every figure is over
    them. ``period`` then adds ``newest`` (N) and ``of`` (every game with the
    deck and format), so the page can say when nothing was left out. Without
    it the payload is what it was before.

    ``deck_list`` (one deck with a registered list in view, else left out) is
    the deck's cards (``_deck_list``); ``interaction`` (left out with no stats
    row) is the deck page's Combat & Resources averages
    (``dashboard._interaction_deck_profile``, with its ``damage_basis``), over
    the same games, for one deck or every deck."""
    from . import ai_settings, deck_llm

    if results not in RESULTS:
        raise ValueError(f"results must be one of {RESULTS}, not {results!r}")
    if newest is not None and newest not in NEWEST:
        raise ValueError(f"newest must be one of {NEWEST}, not {newest!r}")
    with_wins = results != "losses"
    if newest:
        days = since = until = None

    reviews_on = ai_settings.feature_enabled("game", deck_llm.settings_path())
    losses_on = ai_settings.feature_enabled("losses", deck_llm.settings_path())
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, params = dashboard._games_filter(deck, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        newest_of: Optional[int] = None
        if newest:
            newest_of = int(
                conn.execute(f"SELECT COUNT(*) FROM games g WHERE {where}", params).fetchone()[0]
                or 0
            )
            where = _newest_where(where, newest)
        summary = dashboard._games_summary(conn, where, params)
        profile = dashboard._games_profile(conn, where, params)
        split_rows = _split_rows(conn, where, params)
        matchup_rows = dashboard._matchup_rows(conn, where, params)
        land = dashboard._deck_land_profile(conn, where, params)
        loss_land = dashboard._deck_land_profile(conn, f"{where} AND g.outcome = 'loss'", params)
        names: Dict[str, Tuple[List[str], List[str]]] = {}
        losses = _loss_rows(conn, where, params, hide_names, names, with_match=True)
        saved = _saved_reviews(conn, losses, names) if reviews_on else []
        # Not ``wins``: the split rows' loop below takes that name.
        win_rows = (
            _loss_rows(conn, where, params, hide_names, names, outcome="win", with_match=True)
            if with_wins
            else []
        )
        saved_wins = _saved_reviews(conn, win_rows, names) if reviews_on and win_rows else []
        losses_review = _saved_losses_review(conn, deck, hide_names) if losses_on and deck else None
        deck_colors = dashboard._deck_color_map(conn, [deck]).get(deck, "") if deck else ""
        deck_list = _deck_list(conn, where, params, deck) if deck else None
        interaction = dashboard._interaction_deck_profile(conn, where, params)

    ranked = [0, 0]
    unranked = [0, 0]
    play = [0, 0]
    draw = [0, 0]
    labels = set()
    first: Optional[str] = None
    last: Optional[str] = None
    for raw_format, best_of, wins, losses_count, pw, pl, dw, dl, start, end in split_rows:
        side = ranked if dashboard._is_constructed_ranked_format(raw_format) else unranked
        side[0] += int(wins or 0)
        side[1] += int(losses_count or 0)
        play[0] += int(pw or 0)
        play[1] += int(pl or 0)
        draw[0] += int(dw or 0)
        draw[1] += int(dl or 0)
        labels.add(format_label(raw_format, default_best_of=int(best_of or 1)))
        if start and (first is None or start < first):
            first = start
        if end and (last is None or end > last):
            last = end
    if fmt:
        labels = {format_label(fmt)}
    if len(labels) > 1:
        # Ranked and casual games of one format: the format alone.
        labels = {_QUEUE_TAG.sub("", text) for text in labels}
    label = next(iter(labels)) if len(labels) == 1 else None

    play_record = _record(*play)
    draw_record = _record(*draw)
    matchups, matchups_rest = _matchups(matchup_rows)
    flood_losses = int(loss_land.get("flood_games") or 0)
    screw_losses = int(loss_land.get("screw_games") or 0)
    payload = {
        "deck": deck,
        "deck_colors": deck_colors,
        "format": fmt,
        "format_label": label,
        "period": _period(since, until, days, first, last, newest, newest_of),
        "games": summary["games"],
        "wins": summary["wins"],
        "losses": summary["losses"],
        "draws": summary["draws"],
        "win_rate": summary["win_rate"],
        "ranked": _record(*ranked),
        "unranked": _record(*unranked),
        "play": play_record,
        "draw": draw_record,
        "flood_games": int(land.get("flood_games") or 0),
        "screw_games": int(land.get("screw_games") or 0),
        "normal_games": int(land.get("normal_games") or 0),
        "classified_games": int(land.get("classified_games") or 0),
        "flood_losses": flood_losses,
        "screw_losses": screw_losses,
        # The deck's land count from its newest registered list (one deck only).
        "deck_lands": land.get("lands") if deck else None,
        "deck_size": land.get("deck_size") if deck else None,
        "avg_turns": profile["avg_turns"],
        "standouts": _standouts(
            play_record,
            draw_record,
            matchups,
            summary["losses"],
            flood_losses,
            screw_losses,
        ),
        "matchups": matchups,
        "matchups_rest": matchups_rest,
        "loss_games": losses,
        "reviews": saved if reviews else [],
    }
    if deck_list:
        payload["deck_list"] = deck_list
    if interaction:
        payload["interaction"] = interaction
    if saved:
        # Losses in view with a saved game review, while the feature is on (left
        # out at 0, so a history without any reads exactly as before).
        payload["reviews_available"] = len(saved)
    if losses_review:
        payload["losses_review_available"] = 1
        if reviews:
            payload["losses_review"] = losses_review
    if with_wins:
        payload["results"] = results
        payload["win_games"] = win_rows
        payload["win_reviews"] = saved_wins if reviews else []
        if saved_wins:
            payload["win_reviews_available"] = len(saved_wins)
    return payload


def _deck_list(
    conn: sqlite3.Connection, where: str, params: List[Any], deck: str
) -> Optional[Dict[str, Any]]:
    """The deck's cards as the deck page's Copy Arena Deck has them: the newest
    registered list among the games in view (``dashboard._deck_export_snapshot``),
    the Brawl commander(s) added back (``_deck_commanders``, as the game
    page's Your Deck adds them), each card with its type as stored with the list
    and its mana cost and mana value from ``_card_mana_map`` (the deck page's
    ``card_mana``; null when the card table has none). None without a list.
    Card names only: nothing here can hold a player's name."""
    export = dashboard._deck_export_snapshot(conn, where, params, deck)
    if not export.get("available"):
        return None
    cards: List[Dict[str, Any]] = []
    for commander in dashboard._deck_commanders(conn, where, params):
        card = dashboard._commander_card(conn, commander["card_name"])
        if card is not None:
            card.pop("arena_id", None)
            cards.append(card)
    for zone, section in (("deck", "main_deck"), ("sideboard", "sideboard")):
        for row in export.get(section) or []:
            cards.append(
                {
                    "display_name": str(row["display_name"]),
                    "quantity": int(row.get("quantity") or 0),
                    "type_category": str(row.get("type_category") or "Other"),
                    "deck_zone": zone,
                }
            )
    dashboard._place_other_types(cards, {})
    mana = dashboard._card_mana_map(conn, (card["display_name"] for card in cards))
    for card in cards:
        cost = mana.get(card["display_name"]) or {}
        card["mana_cost"] = cost.get("mana_cost")
        card["mana_value"] = cost.get("mana_value")
    return {"source_game_id": export.get("source_game_id"), "cards": cards}


def _newest_where(where: str, newest: int) -> str:
    """The filter of the newest ``newest`` games that ``where`` holds, newest
    first as the listed games are ordered. A subquery, not an id list: it
    binds no parameter per game, and each statement starts from those games.
    Its ``g`` is its own (the inner alias hides the outer one), so ``where``
    reads as it does anywhere else; ``newest`` is one of ``NEWEST``."""
    if newest not in NEWEST:
        raise ValueError(f"newest must be one of {NEWEST}, not {newest!r}")
    return f"""g.id IN (
          SELECT g.id FROM games g
          WHERE {where}
          ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
          LIMIT {int(newest)}
        )"""


def _period(
    since: Optional[str],
    until: Optional[str],
    days: Optional[int],
    first: Optional[str],
    last: Optional[str],
    newest: Optional[int],
    newest_of: Optional[int],
) -> Dict[str, Any]:
    """The payload's ``period``; ``newest`` and ``of`` only when they were asked for."""
    period: Dict[str, Any] = {
        "since": since,
        "until": until,
        "days": days,
        "first": first,
        "last": last,
    }
    if newest:
        period["newest"] = newest
        period["of"] = newest_of or 0
    return period


def _saved_losses_review(
    conn: sqlite3.Connection, deck: str, hide_names: bool
) -> Optional[Dict[str, Any]]:
    """The deck's newest losses review against every opponent, its words
    through the name rule with the names of the losses it read, and those
    losses by letter (A newest), read as the report reads its losses."""
    from . import ai_reviews
    from .ai_losses import letter

    review = ai_reviews.latest_losses(conn, deck)
    if review is None:
        return None
    scope = review.get("scope") or {}
    game_ids = [str(game_id) for game_id in scope.get("game_ids") or []]
    names: Dict[str, Tuple[List[str], List[str]]] = {}
    rows: Dict[str, Dict[str, Any]] = {}
    for marks, chunk in dashboard._in_chunks(game_ids):
        for row in _loss_rows(conn, f"g.id IN ({marks})", list(chunk), hide_names, names):
            rows[row["game_id"]] = row
    opponents = sorted({name for pair in names.values() for name in pair[0]})
    players = sorted({name for pair in names.values() for name in pair[1]})

    def clean(text: Any) -> str:
        return scrub(str(text or ""), opponent_names=opponents, player_names=players).strip()

    reply = review.get("reply") or {}
    structured = review.get("status") == "structured" and bool(reply)
    return {
        "provider": review["provider"],
        "provider_label": review["provider_label"],
        "model": review["model"],
        "created_at": review["created_at"],
        "status": review["status"],
        "losses_sent": len(game_ids),
        "losses_total": scope.get("losses_total"),
        "summary": clean(reply.get("summary")) if structured else None,
        "patterns": [
            {
                "title": clean(pattern.get("title")),
                "games": [str(item) for item in pattern.get("games") or []],
                "explanation": clean(pattern.get("explanation")),
                "kind": pattern.get("kind"),
                "advice": clean(pattern.get("advice")) or None,
            }
            for pattern in (reply.get("patterns") or [] if structured else [])
        ],
        "luck_note": (clean(reply.get("luck_note")) or None) if structured else None,
        "next_steps": [
            clean(item) for item in (reply.get("next_steps") or [] if structured else [])
        ],
        "text": None if structured else clean(review.get("text")),
        "games": [
            {
                "letter": letter(index),
                "game_id": game_id,
                "started_at": (rows.get(game_id) or {}).get("started_at"),
                "opponent_deck": (rows.get(game_id) or {}).get("opponent_deck"),
                "colors": (rows.get(game_id) or {}).get("colors") or "",
                "went_first": (rows.get(game_id) or {}).get("went_first"),
                "total_turns": (rows.get(game_id) or {}).get("total_turns"),
                "outcome_reason": (rows.get(game_id) or {}).get("outcome_reason"),
            }
            for index, game_id in enumerate(game_ids)
        ],
    }


def _saved_reviews(
    conn: sqlite3.Connection,
    losses: List[Dict[str, Any]],
    names: Dict[str, Tuple[List[str], List[str]]],
) -> List[Dict[str, Any]]:
    """The newest saved game review of each loss (or win), in the games' order
    (newest first), its words through the same name rule as the notes."""
    from . import ai_reviews

    found = ai_reviews.latest_for_games(conn, [loss["game_id"] for loss in losses])
    out: List[Dict[str, Any]] = []
    for loss in losses:
        review = found.get(loss["game_id"])
        if review is None:
            continue
        opponents, players = names.get(loss["game_id"], ([], []))

        def clean(text: Any) -> str:
            return scrub(str(text or ""), opponent_names=opponents, player_names=players).strip()

        reply = review.get("reply") or {}
        structured = review.get("status") == "structured" and bool(reply)
        out.append(
            {
                "game_id": loss["game_id"],
                "started_at": loss["started_at"],
                "opponent_deck": loss["opponent_deck"],
                "colors": loss["colors"],
                "provider": review["provider"],
                "provider_label": review["provider_label"],
                "model": review["model"],
                "created_at": review["created_at"],
                "status": review["status"],
                "question": clean(review.get("question")) or None,
                "verdict": clean(reply.get("verdict")) if structured else None,
                "answer": clean(reply.get("answer")) or None if structured else None,
                "moments": [
                    {
                        "turn": moment.get("turn"),
                        "title": clean(moment.get("title")),
                        "what_happened": clean(moment.get("what_happened")),
                        "assessment": moment.get("assessment"),
                        "advice": " ".join(clean(moment.get(k)) for k in ("advice","alternative","tradeoff") if moment.get(k)) or None,
                    }
                    for moment in (reply.get("moments") or [] if structured else [])
                ],
                "takeaways": [
                    clean(item) for item in (reply.get("takeaways") or [] if structured else [])
                ],
                "text": None if structured else clean(review.get("text")),
            }
        )
    return out


def _flag(query: Dict[str, List[str]], key: str, default: bool) -> bool:
    value = (query.get(key) or [""])[0].strip().lower()
    if value in ("0", "false", "no", "off"):
        return False
    if value in ("1", "true", "yes", "on"):
        return True
    return default


def _results(query: Dict[str, List[str]]) -> str:
    """``results=``: wins, both, anything else the losses (as before it existed)."""
    value = (query.get("results") or [""])[0].strip().lower()
    if value in ("win", "wins"):
        return "wins"
    return "both" if value == "both" else "losses"


def _newest(query: Dict[str, List[str]]) -> Optional[int]:
    """``newest=``: one of ``NEWEST``; anything else is no cut (a period, as before it existed)."""
    value = (query.get("newest") or [""])[0].strip()
    return int(value) if value in {str(n) for n in NEWEST} else None


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, bytes]]:
    """``GET /api/coach-report``: (status, JSON body), the body cached by
    ``dashboard.cached_response`` like the other read pages; None for another path."""
    if path != PATH:
        return None
    common = dashboard._parse_common_filters(query)
    hide_names = _flag(query, "hide_names", True)
    reviews = _flag(query, "reviews", False)
    results = _results(query)
    newest = _newest(query)
    # The newest N are of all time: a period beside them is ignored, in the key too.
    days, since, until = (
        (None, None, None) if newest else (common["days"], common["since"], common["until"])
    )
    key = urlencode(
        sorted(
            (name, value)
            for name, value in {
                "deck": common["deck"],
                "format": common["fmt"],
                "days": days,
                "since": since,
                "until": until,
                "newest": newest,
                "hide_names": int(hide_names),
                "reviews": int(reviews),
                # The losses' key is the one it had before wins could be asked for.
                "results": None if results == "losses" else results,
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
                coach_report(
                    db_path,
                    deck=common["deck"],
                    fmt=common["fmt"],
                    days=days,
                    since=since,
                    until=until,
                    hide_names=hide_names,
                    reviews=reviews,
                    results=results,
                    newest=newest,
                )
            ),
        )
    except FileNotFoundError as exc:
        return 404, json.dumps({"error": str(exc)}).encode("utf-8")
    return 200, body
