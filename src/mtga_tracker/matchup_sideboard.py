"""The Sideboard guide's evidence (``GET /api/matchup/sideboard``): what the
player actually boarded with one of their decks against an opponent deck, and
the Best-of-3 record before and after boarding.

The opponent deck is read as the matchup page reads it (``dashboard._matchup_asked``
and ``_matchup_scopes``: one exact name, several, or an archetype group by its
name), over the page's filters except its deck filter, which picks the own
deck here instead. Only constructed Best-of-3 games count.

A match counts only when it is over, by ``match_results``' one rule: its stored
result (Arena's own, or settled from its games once it is certainly over), else
two game wins. A concession of one game does not end a Best-of-3 (game 2 often
follows game 1's "Opponent conceded"); a concession of the match does, and Arena
says so. Every other match is left out of the record, the swaps and the "made"
counts, and counted in ``left_out``; ``inferred_matches`` counts the matches in
the record whose result was settled from a match that stopped one game ahead.

A match is judged on all of its saved games, not only those in view: the
matches with a game in view (the opponent's shown name, the page's filters and
the own deck) are picked first, then every game of them is read. A later game's
swaps are its submitted main deck against game 1's of the same match (by
``games.game_number``, never by position); a match whose game 1 was not saved,
or a game without a decklist, counts in the record and adds no swaps.

Every read is one statement per slice of names, match ids or participant ids
(``_in_chunks``), never one per game or match.
"""

import hashlib
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

from . import match_results
from .format_normalizer import deck_pool, normalize_match_format

_EMPTY = {"wins": 0, "losses": 0}


def _record() -> Dict[str, int]:
    return dict(_EMPTY)


def _tally(record: Dict[str, int], outcome: Optional[str]) -> None:
    if outcome == "win":
        record["wins"] += 1
    elif outcome == "loss":
        record["losses"] += 1


def _split() -> Dict[str, Dict[str, int]]:
    return {"play": _record(), "draw": _record(), "all": _record()}


def _tally_split(split: Dict[str, Dict[str, int]], outcome: Optional[str], went_first: Any) -> None:
    _tally(split["all"], outcome)
    if went_first == 1:
        _tally(split["play"], outcome)
    elif went_first == 0:
        _tally(split["draw"], outcome)


def match_result(games: Sequence[Dict[str, Any]], stored: Optional[str] = None) -> Optional[str]:
    """How a Bo3 match ended (``match_results.match_outcome``): its stored
    result, else two game wins, else None. A conceded game alone does not end
    the match (Arena plays game 2 after an opponent concedes game 1)."""
    wins = sum(1 for game in games if game["outcome"] == "win")
    losses = sum(1 for game in games if game["outcome"] == "loss")
    return match_results.match_outcome(stored, wins, losses)


def match_finished(games: Sequence[Dict[str, Any]], stored: Optional[str] = None) -> bool:
    """The match is over by ``match_result``'s rule."""
    return match_result(games, stored) is not None


def swaps_between(
    first: Dict[str, int], later: Dict[str, int]
) -> Tuple[Dict[str, int], Dict[str, int]]:
    """Cards in and out of ``later``'s main deck against ``first``'s, by name."""
    cards_in = {name: count - first.get(name, 0) for name, count in later.items()}
    cards_out = {name: count - later.get(name, 0) for name, count in first.items()}
    return (
        {name: count for name, count in cards_in.items() if count > 0},
        {name: count for name, count in cards_out.items() if count > 0},
    )


def _lines(cards: Dict[str, int]) -> List[Dict[str, Any]]:
    return [
        {"name": name, "quantity": count}
        for name, count in sorted(cards.items(), key=lambda item: (-item[1], item[0].casefold()))
    ]


def _decklists(
    conn: sqlite3.Connection, participant_ids: Sequence[str]
) -> Tuple[Dict[str, Dict[str, Dict[str, int]]], Dict[str, str]]:
    """Each participant's submitted main deck and sideboard by cleaned card
    name (a card's names, "Opt" and "Opt (Instant)", add up once), and each
    name's type, in one statement per slice of ids."""
    from .dashboard import _clean_card_name, _in_chunks, _table_exists

    decks: Dict[str, Dict[str, Dict[str, int]]] = {}
    types: Dict[str, str] = {}
    if not participant_ids or not _table_exists(conn, "game_deck_cards"):
        return decks, types
    for marks, chunk in _in_chunks(sorted(set(participant_ids))):
        for participant_id, zone, display_name, type_category, quantity in conn.execute(
            f"""
            SELECT participant_id, deck_zone, display_name, type_category, quantity
            FROM game_deck_cards
            WHERE participant_id IN ({marks}) AND deck_zone IN ('deck', 'sideboard')
            """,
            chunk,
        ):
            name = _clean_card_name(str(display_name or "")) or ""
            if not name:
                continue
            zones = decks.setdefault(str(participant_id), {"deck": {}, "sideboard": {}})
            zones[zone][name] = zones[zone].get(name, 0) + int(quantity or 0)
            if type_category and name not in types:
                types[name] = str(type_category)
    return decks, types


def list_digest(zones: Dict[str, Dict[str, int]]) -> str:
    """The same cleaned main and sideboard quantities identify a list on both pages."""
    text = "\n".join(
        f"{zone}|{name}|{quantity}"
        for zone in ("deck", "sideboard")
        for name, quantity in sorted(zones[zone].items())
    )
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _newest_decklist(conn: sqlite3.Connection, deck: str, has_deck_id: bool) -> Dict[str, Any]:
    """The deck's newest submitted list, from any game with it (filters do
    not apply): a game 1 first, since a later game's main deck is boarded.
    Each line carries its type, Arena id and cost (``_card_mana_map``), and
    the list a digest that changes with any line."""
    from .dashboard import _card_mana_map, _clean_card_name, _table_exists

    empty = {"main": [], "sideboard": [], "main_count": 0, "digest": None, "deck_id": None}
    if not _table_exists(conn, "game_deck_cards"):
        return empty
    deck_id_sql = "p.deck_id" if has_deck_id else "NULL"
    source = conn.execute(
        f"""
        SELECT p.id, {deck_id_sql}
        FROM participants p
        CROSS JOIN games g ON g.id = p.game_id
        WHERE p.role = 'player' AND p.deck_name = ?
          AND EXISTS (
            SELECT 1 FROM game_deck_cards d
            WHERE d.participant_id = p.id AND d.deck_zone = 'deck'
          )
        ORDER BY COALESCE(g.game_number, 1) = 1 DESC,
                 COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
        LIMIT 1
        """,
        (deck,),
    ).fetchone()
    if source is None:
        return empty
    grouped: Dict[str, Dict[str, Dict[str, Any]]] = {"deck": {}, "sideboard": {}}
    for zone, display_name, type_category, quantity, arena_id in conn.execute(
        """
        SELECT deck_zone, display_name, type_category, quantity, arena_id
        FROM game_deck_cards
        WHERE participant_id = ? AND deck_zone IN ('deck', 'sideboard')
        ORDER BY id
        """,
        (source[0],),
    ):
        name = _clean_card_name(str(display_name or "")) or ""
        if not name:
            continue
        line = grouped[zone].setdefault(
            name,
            {"name": name, "quantity": 0, "type": type_category or "Other", "arena_id": arena_id},
        )
        line["quantity"] += int(quantity or 0)
    costs = _card_mana_map(conn, [*grouped["deck"], *grouped["sideboard"]])
    for zone in grouped.values():
        for name, line in zone.items():
            cost = costs.get(name) or {}
            line["mana_cost"] = cost.get("mana_cost")
            line["mana_value"] = cost.get("mana_value")
    quantities = {
        zone: {name: line["quantity"] for name, line in lines.items()}
        for zone, lines in grouped.items()
    }
    main = list(grouped["deck"].values())
    return {
        "main": main,
        "sideboard": list(grouped["sideboard"].values()),
        "main_count": sum(line["quantity"] for line in main),
        "digest": list_digest(quantities),
        "deck_id": str(source[1]) if source[1] else None,
    }


def matchup_sideboard(
    db_path: Path,
    opponent_deck: Union[str, Sequence[str]] = "",
    deck: Optional[str] = None,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
    group: Optional[str] = None,
) -> Dict[str, Any]:
    """The tab's evidence for the opponent deck (as ``matchup_detail`` reads
    it) and the own deck ``deck``:

    - ``decks``: every own deck with constructed games against it under the
      filters (the deck filter aside), with its ``games`` and ``bo3_games``,
      most games first: the tab's deck picker;
    - ``plan_group``: the archetype group a plan is keyed by (the group asked
      for, or the group of the names in view);
    - ``decklist``: ``deck``'s newest submitted list (``_newest_decklist``);
    - ``record``: ``game1`` and ``post`` (games 2–3), each split ``play`` /
      ``draw`` / ``all``, then ``game2``, ``game3`` and ``matches`` (each
      match once), over finished matches;
    - ``matches``: newest first, each with its games' swaps against game 1;
    - ``swaps``: per card and direction, the most copies moved, the games it
      was made in and their wins and losses;
    - ``inferred_matches`` (matches counted from a settled 1-0, see the module
      docstring);
    - ``post_games`` (later games with swaps known), ``left_out`` (unfinished
      matches).

    Raises ``LookupError`` as ``matchup_detail`` does when no game in view
    is against the opponent deck.
    """
    from .dashboard import (
        _deck_group,
        _games_filter,
        _in_chunks,
        _matchup_asked,
        _matchup_deck_info,
        _matchup_scopes,
        _table_columns,
    )

    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    group_text, wanted = _matchup_asked(opponent_deck, group)
    where, filter_params = _games_filter(None, fmt, days, since, until, db_path=db_path)
    own = str(deck or "").strip() and str(deck)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        group_text, wanted, _shown_sql, scopes = _matchup_scopes(
            conn, group_text, wanted, where, filter_params
        )
        has_deck_id = "deck_id" in _table_columns(conn, "participants")
        constructed: Dict[Any, bool] = {}
        best_of_three: Dict[Tuple[Any, int], bool] = {}

        def keeps(raw_format: Any, best_of: int) -> Tuple[bool, bool]:
            """(constructed, Bo3) for a match format, remembered."""
            if raw_format not in constructed:
                pool = deck_pool(raw_format)
                constructed[raw_format] = pool is not None and pool != "brawl"
            key = (raw_format, int(best_of))
            if key not in best_of_three:
                best_of_three[key] = (
                    normalize_match_format(raw_format, default_best_of=int(best_of)).best_of == 3
                )
            return constructed[raw_format], best_of_three[key]

        per_deck: Dict[str, Dict[str, Any]] = {}
        for named_where, params in scopes:
            for own_deck, raw_format, best_of, games, newest in conn.execute(
                f"""
                SELECT pp.deck_name, m.format, COALESCE(m.best_of, 1), COUNT(*),
                       MAX(COALESCE(g.started_at, g.ended_at))
                FROM games g
                CROSS JOIN matches m ON m.id = g.match_id
                CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
                CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                WHERE {named_where} AND pp.deck_name IS NOT NULL AND pp.deck_name != ''
                GROUP BY pp.deck_name, m.format, COALESCE(m.best_of, 1)
                """,
                params,
            ):
                is_constructed, bo3 = keeps(raw_format, best_of)
                if not is_constructed:
                    continue
                entry = per_deck.setdefault(
                    str(own_deck),
                    {"deck_name": str(own_deck), "games": 0, "bo3_games": 0, "last_played": None},
                )
                entry["games"] += int(games or 0)
                if bo3:
                    entry["bo3_games"] += int(games or 0)
                if newest and (entry["last_played"] is None or str(newest) > entry["last_played"]):
                    entry["last_played"] = str(newest)
        if group_text:
            plan_group = group_text
        else:
            info = [
                entry
                for named_where, params in scopes
                for entry in _matchup_deck_info(conn, named_where, params)
            ]
            by_name = {entry["opponent_deck"]: entry for entry in info}
            first = next((by_name[name] for name in wanted if name in by_name), None)
            plan_group = first["group"] if first else _deck_group(wanted[0], None)
        if not per_deck:
            raise LookupError(f"No recorded games against opponent deck: {wanted[0]}")

        games: Dict[str, Dict[str, Any]] = {}
        if own:
            # The matches with a game in view: the opponent's shown name, the
            # filters and the own deck, constructed Bo3 only.
            in_view: Dict[str, None] = {}
            for named_where, params in scopes:
                for match_id, fmt_raw, bo in conn.execute(
                    f"""
                    SELECT DISTINCT g.match_id, m.format, COALESCE(m.best_of, 1)
                    FROM games g
                    CROSS JOIN matches m ON m.id = g.match_id
                    CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
                    CROSS JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
                    WHERE {named_where} AND pp.deck_name = ?
                    """,
                    [*params, own],
                ):
                    is_constructed, bo3 = keeps(fmt_raw, bo)
                    if is_constructed and bo3 and match_id:
                        in_view[str(match_id)] = None
            # Then every saved game of them, in view or not: a match is judged
            # on all of its games.
            for marks, chunk in _in_chunks(sorted(in_view)):
                for row in conn.execute(
                    f"""
                    SELECT g.id, g.match_id, g.game_number, g.outcome, g.outcome_reason,
                           COALESCE(g.started_at, g.ended_at), pp.id, pp.went_first
                    FROM games g
                    CROSS JOIN participants pp ON pp.game_id = g.id AND pp.role = 'player'
                    WHERE g.match_id IN ({marks})
                    """,
                    chunk,
                ):
                    (game_id, match_id, number, outcome, reason, started, pid, first) = row
                    games[str(game_id)] = {
                        "game_id": str(game_id),
                        "match_id": str(match_id),
                        "number": int(number) if number is not None else None,
                        "outcome": outcome,
                        "outcome_reason": reason,
                        "started_at": str(started) if started else None,
                        "participant_id": str(pid),
                        "went_first": first,
                    }
        by_match: Dict[str, List[Dict[str, Any]]] = {}
        for game in games.values():
            by_match.setdefault(game["match_id"], []).append(game)
        # Stored results (Arena's, or settled), one statement per id slice.
        stored = match_results.stored_results(conn, by_match)
        finished = {
            match_id: sorted(
                found, key=lambda game: (game["number"] or 0, game["started_at"] or "")
            )
            for match_id, found in by_match.items()
            if match_finished(found, (stored.get(match_id) or (None, None))[0])
        }
        inferred = sum(
            1
            for match_id in finished
            if (stored.get(match_id) or (None, None))[1] == match_results.INFERRED
        )
        left_out = len(by_match) - len(finished)
        decks, types = _decklists(
            conn,
            [game["participant_id"] for found in finished.values() for game in found],
        )
        decklist = (
            _newest_decklist(conn, own, has_deck_id)
            if own
            else {"main": [], "sideboard": [], "main_count": 0, "digest": None, "deck_id": None}
        )

    record = {
        "game1": _split(),
        "post": _split(),
        "game2": _record(),
        "game3": _record(),
        "matches": _record(),
    }
    swaps: Dict[Tuple[str, str], Dict[str, Any]] = {}
    match_rows: List[Dict[str, Any]] = []
    post_games = 0
    for match_id, found in finished.items():
        result = match_result(found, (stored.get(match_id) or (None, None))[0])
        _tally(record["matches"], result)
        first = next((game for game in found if game["number"] == 1), None)
        first_main = (decks.get(first["participant_id"]) or {}).get("deck") if first else None
        rows = []
        for game in found:
            entry: Dict[str, Any] = {
                "number": game["number"],
                "outcome": game["outcome"],
                "on_play": None if game["went_first"] is None else bool(game["went_first"]),
                "in": [],
                "out": [],
            }
            if game["number"] == 1:
                _tally_split(record["game1"], game["outcome"], game["went_first"])
            elif game["number"] in (2, 3):
                _tally_split(record["post"], game["outcome"], game["went_first"])
                _tally(record[f"game{game['number']}"], game["outcome"])
                later_main = (decks.get(game["participant_id"]) or {}).get("deck")
                if first_main and later_main:
                    post_games += 1
                    cards_in, cards_out = swaps_between(first_main, later_main)
                    entry["in"], entry["out"] = _lines(cards_in), _lines(cards_out)
                    for direction, cards in (("in", cards_in), ("out", cards_out)):
                        for name, count in cards.items():
                            swap = swaps.setdefault(
                                (name, direction),
                                {
                                    "name": name,
                                    "direction": direction,
                                    "type": types.get(name),
                                    "copies": 0,
                                    "games": 0,
                                    "wins": 0,
                                    "losses": 0,
                                },
                            )
                            swap["copies"] = max(swap["copies"], count)
                            swap["games"] += 1
                            _tally(swap, game["outcome"])
            rows.append(entry)
        match_rows.append(
            {
                "match_id": match_id,
                "date": min(
                    (game["started_at"] for game in found if game["started_at"]), default=None
                ),
                "result": result,
                "games": rows,
            }
        )
    match_rows.sort(key=lambda row: (row["date"] or "", row["match_id"]), reverse=True)
    swap_rows = sorted(
        swaps.values(),
        key=lambda swap: (-swap["games"], swap["direction"], swap["name"].casefold()),
    )
    from .dashboard import _card_mana_map

    if swap_rows:
        with sqlite3.connect(db_uri, uri=True) as conn:
            costs = _card_mana_map(conn, [swap["name"] for swap in swap_rows])
        for swap in swap_rows:
            swap["mana_cost"] = (costs.get(swap["name"]) or {}).get("mana_cost")
    decks_list = sorted(
        per_deck.values(),
        key=lambda entry: (-entry["games"], entry["deck_name"].casefold(), entry["deck_name"]),
    )
    return {
        "opponent_deck": group_text or wanted[0],
        "group": group_text or None,
        "names": wanted,
        "plan_group": plan_group,
        "deck": own or None,
        "deck_id": decklist.pop("deck_id"),
        "decks": decks_list,
        "decklist": decklist,
        "record": record,
        "matches": match_rows,
        "swaps": swap_rows,
        "bo3_matches": len(finished),
        "post_games": post_games,
        "left_out": left_out,
        "inferred_matches": inferred,
    }
