"""What a losses review sends: the newest losses with one deck, read together.

``build_losses_prompt`` picks the newest ``n`` losses with the deck (against
every opponent, or against one opponent deck: an archetype group by its name
or exact names, read through the matchup page's own scopes, constructed games
only), then reads them in a fixed number of statements, however many there
are: the deck report's loss rows (``coach_report._loss_rows``: opponent deck,
colours, play or draw, mulligans, the end, life, lands seen against expected
and the flags, the note and tags), the cards both seats played
(``game_card_summary``) and the printed log's casts and life totals
(``game_events``, visible rows only). Every id list goes through
``_in_chunks``; nothing calls ``game_detail`` in a loop.

Under the head, once, the mana curve of the deck's newest registered list
(``newest_list_curve``: the deck report's ``_deck_list``, a constant number of
statements); nothing without a list or a known cost.

The losses are lettered A, B, C... newest first; ``scope["game_ids"]`` keeps
that order, so the page can put each letter back on its game.

Brawl. A loss with commanders (the rows' ``commanders`` /
``opponent_commanders``) is headed by the opponent's commander(s), "(commander)",
then its deck name when it has one, and says the player's commander; when any
loss sent has one the message carries ``BRAWL_NOTE`` once, under its head.
Commanders are card names, never free text.

Names. Nothing structured carries a name: actors are "You" and "Opponent",
card names come from the card table and the log's brackets, figures from the
games. The free text is the deck's name, the opponent deck's name asked for,
each loss's opponent deck name, how it ended, its note and its tags. Each
passes through ``name_scrub.scrub`` with every real display name of the losses
sent (both seats; the tracker's "Opponent"/"You" placeholders are not names)
and is then checked with ``find_names``: a name still there raises
``NameLeft`` and nothing is sent.

Budget. Cut levels 0 to ``MAX_CUT_LEVEL`` (3) until it fits: fewer life
points, spells and opponent cards per loss, then the final life only and
notes cut short, then no spell lists. Past the last level ``fits`` is False.
"""

import re
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .ai_prompts import (
    BRAWL_NOTE,
    SYSTEM_LOSSES,
    Prompt,
    _card_texts,
    _check_names,
    _free_text,
    _real_names,
    mana_curve_line,
    tokens_for,
)
from .format_normalizer import deck_pool

#: The losses a review may read (the page's choices) and the default.
LOSS_COUNTS = (5, 10, 20)
DEFAULT_LOSSES = 10
#: A review needs at least this many losses.
MIN_LOSSES = 3
#: The deepest cut; past it the request is "too long for this model".
MAX_CUT_LEVEL = 3
#: Per cut level: life points per loss (0: the final life only), spells listed,
#: opponent cards listed, and the longest note (None: whole).
LIFE_POINTS = (7, 4, 0, 0)
SPELLS = (12, 8, 5, 0)
OPPONENT_CARDS = (6, 5, 4, 3)
NOTE_CHARS: Tuple[Optional[int], ...] = (None, None, 300, 160)

_UNKNOWN_CARD = re.compile(r"card #\d+\b", re.IGNORECASE)
_SUFFIX = re.compile(r"\s+\([^()]*\)$")
_FLAG_WORDS = {"flood": "flood", "screw": "mana screw", "land_streak": "land streak"}


class TooFewLosses(ValueError):
    """Fewer than ``MIN_LOSSES`` losses in scope."""


def _plain(name: Any) -> str:
    text = str(name or "")
    return _SUFFIX.sub("", text).strip() or text


def letter(index: int) -> str:
    """A, B, ... Z, then AA, AB... (a review reads at most 20)."""
    if index < 26:
        return chr(65 + index)
    return letter(index // 26 - 1) + chr(65 + index % 26)


def asked(opponent: Any) -> Tuple[Optional[str], List[str]]:
    """(group, names): None for every opponent, a string for a group by its
    name, a sequence for exact names."""
    if opponent is None:
        return None, []
    if isinstance(opponent, str):
        return " ".join(opponent.split()) or None, []
    names = list(dict.fromkeys(str(name) for name in opponent if str(name or "").strip()))
    return None, names


def opponent_key(opponent: Any) -> Optional[str]:
    """What a saved review's ``opponent`` holds: the group, the exact name
    (several joined with " / "), or None for every opponent."""
    group, names = asked(opponent)
    if group:
        return group
    return " / ".join(names) if names else None


def _connect(db_path: Path) -> sqlite3.Connection:
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    conn = sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)
    conn.execute("PRAGMA query_only = ON")
    return conn


def scoped_games(
    conn: sqlite3.Connection, db_path: Path, deck: str, opponent: Any, filters=None
) -> Dict[str, Any]:
    """The deck's games in scope: ``{games, wins, losses, loss_ids}`` with the
    losses newest first. Against one opponent deck only constructed games
    count (the matchup page's games). Raises LookupError for a group with no
    name among the deck's games."""
    from .dashboard import _games_filter, _matchup_scopes

    where, params = _games_filter(deck, None, None, None, None, db_path=Path(db_path))
    from .ai_comparison import latest_games

    filters = filters or {}
    latest = latest_games(conn, where, params) if filters.get("latest") else None
    if filters:
        where, params = _games_filter(
            deck,
            filters.get("format"),
            filters.get("days"),
            filters.get("since"),
            filters.get("until"),
            db_path=Path(db_path),
        )
    win_ids = []
    group, names = asked(opponent)
    constructed_only = bool(group or names)
    scopes = [(where, params)]
    if constructed_only:
        _group, _names, _shown, scopes = _matchup_scopes(conn, group or "", names, where, params)
    kept: Dict[Any, bool] = {}

    def keeps(raw_format: Any) -> bool:
        if not constructed_only:
            return True
        if raw_format not in kept:
            pool = deck_pool(raw_format)
            kept[raw_format] = pool is not None and pool != "brawl"
        return kept[raw_format]

    games = wins = 0
    losses: List[Tuple[str, str]] = []
    seen = set()
    for scope_where, scope_params in scopes:
        for game_id, started, outcome, raw_format in conn.execute(
            f"""
            SELECT g.id, COALESCE(g.started_at, g.ended_at), g.outcome, m.format
            FROM games g
            LEFT JOIN matches m ON m.id = g.match_id
            LEFT JOIN participants po ON po.game_id = g.id AND po.role = 'opponent'
            WHERE {scope_where}
            """,
            scope_params,
        ):
            if (
                game_id in seen
                or not keeps(raw_format)
                or (latest is not None and game_id not in latest)
            ):
                continue
            seen.add(game_id)
            games += 1
            if outcome == "win":
                wins += 1
                win_ids.append((str(started or ""), str(game_id)))
            elif outcome == "loss":
                losses.append((str(started or ""), str(game_id)))
    losses.sort(reverse=True)
    return {
        "games": games,
        "wins": wins,
        "losses": len(losses),
        "win_ids": [g for _, g in sorted(win_ids, reverse=True)],
        "loss_ids": [game_id for _started, game_id in losses],
    }


def loss_rows(
    conn: sqlite3.Connection,
    game_ids: Sequence[str],
    names: Optional[Dict[str, Tuple[List[str], List[str]]]] = None,
    outcome="loss",
) -> List[Dict[str, Any]]:
    """The deck report's loss rows for these games, in their order (names
    hidden, as the report's default does)."""
    from .coach_report import _loss_rows
    from .dashboard import _in_chunks

    found: Dict[str, Dict[str, Any]] = {}
    for marks, chunk in _in_chunks(list(game_ids)):
        for row in _loss_rows(
            conn, f"g.id IN ({marks})", list(chunk), True, names, outcome=outcome
        ):
            found[row["game_id"]] = row
    return [found[game_id] for game_id in game_ids if game_id in found]


def _cards_and_events(
    conn: sqlite3.Connection, game_ids: Sequence[str]
) -> Tuple[Dict[str, Dict[str, List[Dict[str, Any]]]], Dict[str, List[Dict[str, Any]]]]:
    """Each game's played cards by seat, and its printed casts and life rows."""
    from .dashboard import _in_chunks, _visible_events_clause

    cards: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    events: Dict[str, List[Dict[str, Any]]] = {}
    visible = _visible_events_clause(conn)
    for marks, chunk in _in_chunks(list(game_ids)):
        for game_id, role, name, type_category, plays in conn.execute(
            f"""
            SELECT s.game_id, p.role, s.display_name, s.type_category, s.played_count
            FROM game_card_summary s
            CROSS JOIN participants p ON p.id = s.participant_id
            WHERE s.game_id IN ({marks}) AND s.played_count > 0
            """,
            chunk,
        ):
            if not name or _UNKNOWN_CARD.search(str(name)):
                continue
            land = str(type_category or "") == "Land" or "(Land)" in str(name)
            cards.setdefault(str(game_id), {}).setdefault(str(role), []).append(
                {"name": _plain(name), "land": land, "plays": int(plays or 0)}
            )
        for game_id, turn, event_type, role, text, you, opp in conn.execute(
            f"""
            SELECT game_id, turn_number, event_type, actor_role, text, player_life, opponent_life
            FROM game_events
            WHERE game_id IN ({marks}){visible}
              AND (event_type = 'cast' OR player_life IS NOT NULL OR opponent_life IS NOT NULL)
            ORDER BY game_id, event_time, id
            """,
            chunk,
        ):
            events.setdefault(str(game_id), []).append(
                {
                    "turn_number": turn,
                    "event_type": event_type,
                    "actor_role": role,
                    "text": text,
                    "player_life": you,
                    "opponent_life": opp,
                }
            )
    return cards, events


def _life_series(rows: Sequence[Dict[str, Any]]) -> List[Tuple[int, int, int]]:
    """Life at the end of each turn (turn 1 on), both seats known."""
    by_turn: Dict[int, Tuple[int, int]] = {}
    you: Optional[int] = None
    opp: Optional[int] = None
    for row in rows:
        if row.get("player_life") is not None:
            you = int(row["player_life"])
        if row.get("opponent_life") is not None:
            opp = int(row["opponent_life"])
        turn = row.get("turn_number")
        if turn is None or int(turn) < 1 or you is None or opp is None:
            continue
        by_turn[int(turn)] = (you, opp)
    return [(turn, *by_turn[turn]) for turn in sorted(by_turn)]


def _life_points(series: Sequence[Tuple[int, int, int]], count: int) -> List[Tuple[int, int, int]]:
    """At most ``count`` points, evenly spread, the first and last turn kept."""
    if count <= 0 or not series:
        return []
    if len(series) <= count:
        return list(series)
    if count == 1:
        return [series[-1]]
    picks = sorted({round(i * (len(series) - 1) / (count - 1)) for i in range(count)})
    return [series[index] for index in picks]


def _first_casts(rows: Sequence[Dict[str, Any]]) -> List[Tuple[str, int]]:
    """The player's spells by the turn each was first cast (the log's own lines)."""
    from .dashboard import _timeline_card_turns

    played, _seen = _timeline_card_turns([row for row in rows if row.get("event_type") == "cast"])
    first = [(name, min(turns)) for (role, name), turns in played.items() if role == "player"]
    return sorted(first, key=lambda item: (item[1], item[0].casefold()))


def newest_list_curve(conn: sqlite3.Connection, db_path: Path, deck: str) -> Optional[str]:
    """The mana curve line of the deck's newest registered list (the deck
    report's ``_deck_list``, which is Copy Arena Deck's list with the Brawl
    commanders added back), labelled as that list; None without a list or a
    known cost. A fixed number of statements, however many losses are read.
    A land is stored with the type Land or has the card text's ``land``."""
    from .coach_report import _deck_list
    from .dashboard import _games_filter

    where, params = _games_filter(deck, None, None, None, None, db_path=Path(db_path))
    listed = _deck_list(conn, where, params, deck)
    if not listed:
        return None
    main = [card for card in listed["cards"] if card.get("deck_zone") != "sideboard"]
    texts = _card_texts(
        sorted({_plain(card["display_name"]) for card in main if card["type_category"] != "Land"})
    )

    def is_land(card: Dict[str, Any]) -> bool:
        text = texts.get(_plain(card["display_name"]))
        return card.get("type_category") == "Land" or bool(text is not None and text.land)

    return mana_curve_line(
        (
            {
                "quantity": card.get("quantity"),
                "land": is_land(card),
                "mana_value": card.get("mana_value"),
                "zone": card.get("deck_zone"),
            }
            for card in main
        ),
        label="Mana curve of your newest list",
    )


def losses_facts(db_path: Path, deck: str, opponent: Any, n: int, filters=None) -> Dict[str, Any]:
    """Everything the prompt is made of. Raises ``TooFewLosses`` under
    ``MIN_LOSSES`` losses in scope and LookupError for an opponent group
    with no name among the deck's games."""
    deck = str(deck or "")
    if not deck.strip():
        raise LookupError("Say which of your decks: deck.")
    count = int(n)
    if count not in LOSS_COUNTS:
        raise ValueError(f"n must be one of {', '.join(str(c) for c in LOSS_COUNTS)}")
    conn = _connect(db_path)
    try:
        scope = scoped_games(conn, db_path, deck, opponent, filters)
        if scope["losses"] < MIN_LOSSES:
            raise TooFewLosses(
                f"A losses review needs {MIN_LOSSES} losses; there "
                f"{'is' if scope['losses'] == 1 else 'are'} {scope['losses']}."
            )
        ids = scope["loss_ids"][:count]
        names: Dict[str, Tuple[List[str], List[str]]] = {}
        rows = loss_rows(conn, ids, names)
        from .ai_comparison import compare

        metrics, excluded = compare(conn, rows, scope["win_ids"][: len(ids)])
        cards, events = _cards_and_events(conn, [row["game_id"] for row in rows])
        curve = newest_list_curve(conn, db_path, deck)
    finally:
        conn.close()
    opponents: Dict[str, None] = {}
    players: Dict[str, None] = {}
    for game_opponents, game_players in names.values():
        for value in game_opponents:
            for real in _real_names(value):
                opponents[real] = None
        for value in game_players:
            for real in _real_names(value):
                players[real] = None
    losses = []
    for row in rows:
        game_id = row["game_id"]
        played = cards.get(game_id, {})
        timeline = events.get(game_id, [])
        mine = _first_casts(timeline)
        untimed = []
        if not mine:
            # An older game with no printed casts: the cards it played, no turns.
            untimed = sorted(
                (card for card in played.get("player", []) if not card["land"]),
                key=lambda card: (-card["plays"], card["name"].casefold()),
            )
        theirs = sorted(
            (card for card in played.get("opponent", []) if not card["land"]),
            key=lambda card: (-card["plays"], card["name"].casefold()),
        )
        losses.append(
            {
                **row,
                "life": _life_series(timeline),
                "spells": mine,
                "spells_untimed": [card["name"] for card in untimed],
                "their_cards": list(dict.fromkeys(card["name"] for card in theirs)),
            }
        )
    group, asked_names = asked(opponent)
    return {
        "deck": deck,
        "group": group,
        "names": asked_names,
        "opponent": opponent_key(opponent),
        "n": count,
        "games": scope["games"],
        "wins": scope["wins"],
        "losses_total": scope["losses"],
        "losses": losses,
        "opponent_names": list(opponents),
        "player_names": list(players),
        "curve": curve,
        "metrics": metrics,
        "excluded": excluded,
        "filters": filters or {},
    }


def _record_text(wins: int, losses: int, games: int) -> str:
    return f"{wins}-{losses} in {games} game{'s' if games != 1 else ''}"


def _order_text(went_first: Any) -> str:
    return {True: "On the play", False: "On the draw"}.get(went_first, "Play or draw not known")


def _end_text(row: Dict[str, Any], reason: str) -> str:
    turns = row.get("total_turns")
    end = f"Lost on turn {turns}" if turns else "Lost"
    end += f": {reason}." if reason else "."
    you, opp = row.get("player_life"), row.get("opponent_life")
    if you is not None or opp is not None:
        end += f" Final life {you if you is not None else '?'}-{opp if opp is not None else '?'}."
    return end


def _lands_text(row: Dict[str, Any]) -> str:
    if row.get("lands_seen") is None or not row.get("total_cards_seen"):
        return "Lands seen: not available."
    expected = row.get("expected_lands_seen")
    flags = [_FLAG_WORDS.get(flag, flag) for flag in row.get("flags") or []]
    return (
        f"Lands seen {row['lands_seen']} of {row['total_cards_seen']} cards"
        + (f" (expected {float(expected):.1f})" if expected is not None else "")
        + f"; flagged {', '.join(flags) or 'nothing'}."
    )


def _cut(text: str, limit: Optional[int]) -> str:
    if limit is None or len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0]
    return f"{cut} …"


def _loss_block(index: int, row: Dict[str, Any], free: Dict[str, Any], level: int) -> str:
    date = str(row.get("started_at") or "")[:10] or "date not known"
    fmt = str(row.get("format_label") or "format not known")
    if int(row.get("best_of") or 1) == 3 and row.get("game_number"):
        fmt += f", game {row['game_number']} of the match"
    colors = str(row.get("colors") or "").strip()
    opp = free["opponent_deck"] or "an unnamed deck"
    theirs = [_plain(name) for name in row.get("opponent_commanders") or []]
    mine = [_plain(name) for name in row.get("commanders") or []]
    if theirs:
        head = f"Game {letter(index)} ({date}, {fmt}) vs {' / '.join(theirs)} (commander)"
        head += f" [{colors}]" if colors else ""
        head += f"; deck {free['opponent_deck']}" if free["opponent_deck"] else ""
    else:
        head = f"Game {letter(index)} ({date}, {fmt}) vs {opp}" + (f" [{colors}]" if colors else "")
    lines = [head]
    if row.get("limited"):
        lines.append("Short or missing record. Exclude from patterns.")
    if row.get("kept") and level < 2:
        lines.append("Kept: " + ", ".join(map(_plain, row["kept"])))
    if row.get("development"):
        lines.append(", ".join(row["development"]))
    if mine:
        lines.append(f"Your commander: {' / '.join(mine)}.")
    lines += [
        f"{_order_text(row.get('went_first'))}, mulligans {int(row.get('mulligans') or 0)}. "
        + _end_text(row, free["reason"]),
        _lands_text(row),
    ]
    points = _life_points(row["life"], LIFE_POINTS[level])
    if points:
        lines.append(
            "Life (you-opp): " + ", ".join(f"T{turn} {you}-{opp}" for turn, you, opp in points)
        )
    spell_count = SPELLS[level]
    if spell_count:
        if row["spells"]:
            shown = row["spells"][:spell_count]
            more = len(row["spells"]) - len(shown)
            lines.append(
                "Your spells by first turn cast: "
                + ", ".join(f"{name} T{turn}" for name, turn in shown)
                + (f" (and {more} more)" if more > 0 else "")
            )
        elif row["spells_untimed"]:
            lines.append(
                "Your spells (turns not recorded): "
                + ", ".join(row["spells_untimed"][:spell_count])
            )
    theirs = row["their_cards"][: OPPONENT_CARDS[level]]
    lines.append(f"Opponent's key cards: {', '.join(theirs) if theirs else 'none recorded'}")
    note = _cut(free["note"].strip(), NOTE_CHARS[level])
    tags = [tag for tag in free["tags"] if tag.strip()]
    if note or tags:
        lines.append(
            "Your note: " + (note or "none") + (f" Tags: {'; '.join(tags)}" if tags else "")
        )
    else:
        lines.append("Your note: none")
    return "\n".join(lines)


def _cut_text(level: int) -> Optional[str]:
    if level <= 0:
        return None
    pieces = {
        1: f"life at {LIFE_POINTS[1]} turns and {SPELLS[1]} spells per loss",
        2: f"the final life only, {SPELLS[2]} spells per loss and notes cut to {NOTE_CHARS[2]} "
        "characters",
        3: f"the final life only, no spell lists, their {OPPONENT_CARDS[3]} most played cards "
        f"and notes cut to {NOTE_CHARS[3]} characters",
    }[level]
    return pieces[0].upper() + pieces[1:]


def build_losses_prompt(
    db_path: Path,
    deck: str,
    opponent: Any,
    n: int,
    *,
    budget_tokens: int,
    chars_per_token: float,
    max_tokens: int,
    level: Optional[int] = None,
    include_notes=True,
    filters=None,
) -> Prompt:
    """The prompt for the newest ``n`` losses with ``deck`` (against every
    opponent when ``opponent`` is None), cut until it fits ``budget_tokens``;
    ``level`` builds that cut level only."""
    facts = losses_facts(db_path, deck, opponent, n, filters)
    if not include_notes:
        for row in facts["losses"]:
            row.update(note="", tags=[])
    return losses_prompt_from_facts(
        facts,
        budget_tokens=budget_tokens,
        chars_per_token=chars_per_token,
        max_tokens=max_tokens,
        level=level,
    )


def losses_prompt_from_facts(
    facts: Dict[str, Any],
    *,
    budget_tokens: int,
    chars_per_token: float,
    max_tokens: int,
    level: Optional[int] = None,
) -> Prompt:
    opponent_names = facts["opponent_names"]
    player_names = facts["player_names"]
    parts: List[Tuple[str, str]] = []

    def free(value: Any, label: str) -> str:
        part = _free_text(value, opponent=opponent_names, player=player_names, label=label)
        parts.append(part)
        return part[1]

    own_deck = free(facts["deck"], "your deck's name")
    asked_label = (
        free(facts["opponent"] or "", "the opponent's deck name") if facts["opponent"] else ""
    )
    loose: List[Dict[str, Any]] = []
    for row in facts["losses"]:
        loose.append(
            {
                "opponent_deck": free(row.get("opponent_deck") or "", "an opponent deck name"),
                "reason": free(row.get("outcome_reason") or "", "how a game ended").strip(),
                "note": free(row.get("note") or "", "your note"),
                "tags": [free(tag, "your tags") for tag in row.get("tags") or []],
            }
        )
    _check_names(parts, opponent_names + player_names)

    sent = len(facts["losses"])
    header = [
        (
            f"DECK: {own_deck or 'not named'}. Your record with it: "
            + _record_text(facts["wins"], facts["losses_total"], facts["games"])
            + "."
            if not facts["opponent"]
            else f"DECK: {own_deck or 'not named'}."
        ),
    ]
    if facts.get("curve"):
        header.append(facts["curve"])
    if facts["opponent"]:
        header.append(
            f"OPPONENT DECK: {asked_label} (a name from the tracker, not certain). Your record "
            f"with this deck against it: "
            + _record_text(facts["wins"], facts["losses_total"], facts["games"])
            + "."
        )
    header.append(
        f"The {sent} most recent loss{'es' if sent != 1 else ''} of {facts['losses_total']}, "
        "newest first. Opponent deck names come from the tracker and may be wrong."
    )
    if facts.get("metrics"):
        header.append(
            "Comparison with up to the same number of newest wins in scope. Excludes quick games and missing evidence per measure."
        )
        for key, m in facts["metrics"].items():
            header.append(
                f"{key} {m['label']}: losses {m['loss'][0]}/{m['loss'][1]} ({','.join(m['letters']) or 'none'}), wins {m['win'][0]}/{m['win'][1]}."
            )
    if any(row.get("commanders") or row.get("opponent_commanders") for row in facts["losses"]):
        header.append(BRAWL_NOTE)
    game_ids = [row["game_id"] for row in facts["losses"]]
    best: Optional[Prompt] = None
    levels = range(0, MAX_CUT_LEVEL + 1) if level is None else [int(level)]
    for level in levels:
        blocks = [
            _loss_block(index, row, loose[index], level)
            for index, row in enumerate(facts["losses"])
        ]
        user = "\n".join(header) + "\n\n" + "\n\n".join(blocks) + "\n"
        fits = tokens_for(len(user), chars_per_token) <= budget_tokens
        best = Prompt(
            system=SYSTEM_LOSSES,
            user=user,
            input_chars=len(SYSTEM_LOSSES) + len(user),
            cut_level=level,
            cut_text=_cut_text(level),
            fits=fits,
            max_tokens=max_tokens,
            scope={
                "opponent": facts["opponent"],
                "asked": (
                    {"group": facts["group"]}
                    if facts["group"]
                    else {"names": facts["names"]} if facts["names"] else None
                ),
                "n": facts["n"],
                "game_ids": game_ids,
                "metrics": facts.get("metrics"),
                "excluded": facts.get("excluded", []),
                "filters": facts.get("filters", {}),
                "losses_sent": sent,
                "losses_total": facts["losses_total"],
                "games": facts["games"],
                "wins": facts["wins"],
            },
        )
        if fits:
            break
    assert best is not None
    return best


__all__ = [
    "DEFAULT_LOSSES",
    "LOSS_COUNTS",
    "MAX_CUT_LEVEL",
    "MIN_LOSSES",
    "TooFewLosses",
    "asked",
    "build_losses_prompt",
    "letter",
    "loss_rows",
    "losses_facts",
    "losses_prompt_from_facts",
    "newest_list_curve",
    "opponent_key",
    "scoped_games",
]
