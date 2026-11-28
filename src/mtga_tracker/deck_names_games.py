"""Opponent deck names stored per game: the evidence and the write.

``name_match`` gathers what the opponent showed over every game of a match
(the nonland cards of ``game_card_summary``, their colours and types from
``cards``), asks ``deck_names.match`` for a name and writes it to the
opponent's row of each of those games (``participants.deck_match``,
``deck_match_source``, ``deck_match_period``; migration 40), so a Bo3 match
has one name. ``deck_match_source`` is ``none`` when the match was tried and
nothing was found, and stays NULL for a match never tried (no file, a format
with no deck pool, or a database without the columns).

The tracker calls ``name_game`` at game end, after the game's card rows are
saved, inside its own write transaction. Nothing here commits: the caller owns
the transaction. It only reads and updates rows that exist, so it is safe for a
match whose later games are still being played.
"""

import re
import sqlite3
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from . import deck_names
from .colors import normalize_colors
from .deck_names import CardInfo, DeckFile, Match
from .format_normalizer import deck_pool
from .game_derived import _chunks

COLUMNS = ("deck_match", "deck_match_source", "deck_match_period")
NOTHING_FOUND = "none"

_WUBRG = "WUBRG"
_UNKNOWN_CARD_RE = re.compile(r"card #\d+\b", re.IGNORECASE)
_LAND_SUFFIX_RE = re.compile(r"\(\s*land\s*\)\s*$", re.IGNORECASE)
#: Normalized names per statement when looking cards up by name (two LIKE
#: patterns each).
_NAME_CHUNK = 200


class _Card:
    """What the ``cards`` table says of one card name."""

    __slots__ = ("is_land", "colours", "info")

    def __init__(self, is_land: bool, colours: str, info: CardInfo) -> None:
        self.is_land = is_land
        self.colours = colours
        self.info = info


def columns_ready(conn: sqlite3.Connection) -> bool:
    """True when ``participants`` has the three deck-match columns. A database
    an older build made lacks them until the tracker next opens it."""
    try:
        present = {row[1] for row in conn.execute("PRAGMA table_info(participants)")}
    except sqlite3.Error:
        return False
    return all(column in present for column in COLUMNS)


def evidence(
    conn: sqlite3.Connection, opponent_participant_ids: Sequence[Any]
) -> Tuple[Set[str], str, Dict[str, CardInfo]]:
    """The opponent's nonland cards seen, their colours and what is known of them.

    Returns the normalized names (each once), the colour letters of those cards
    in WUBRG order and each card's ``CardInfo``. "Card #N" rows are dropped, and
    so are lands: a summary row typed Land, a " (Land)" suffix, or a card the
    ``cards`` table types Land. A card the ``cards`` table does not hold adds no
    colour and has no ``CardInfo``.
    """
    rows: List[Tuple[str, Optional[str], Optional[int]]] = []
    for placeholders, chunk in _chunks(dict.fromkeys(opponent_participant_ids)):
        rows.extend(
            conn.execute(
                "SELECT display_name, type_category, card_id FROM game_card_summary "
                f"WHERE participant_id IN ({placeholders})",
                chunk,
            )
        )
    candidates: Dict[str, Optional[int]] = {}
    for display_name, type_category, card_id in rows:
        name = str(display_name or "").strip()
        if not name or _UNKNOWN_CARD_RE.match(name):
            continue
        if _is_land_type(type_category) or _LAND_SUFFIX_RE.search(name):
            continue
        key = deck_names.normalize_card(name)
        if not key:
            continue
        if candidates.get(key) is None:
            candidates[key] = card_id
    known = _cards_by_name(conn, candidates)
    seen = {key for key in candidates if not (key in known and known[key].is_land)}
    colours = _letters(known[key].colours for key in seen if key in known)
    info = {key: known[key].info for key in seen if key in known}
    return seen, colours, info


def game_start(stored: Optional[str]) -> Optional[str]:
    """A stored game start as an aware ISO time, or None.

    The tracker stores the log's wall-clock time with no zone: local time on
    this machine, so it is given this machine's zone (``deck_names`` would
    read a bare time as UTC and put a game near a period change in the wrong
    period). A time that carries a zone keeps it. None, empty or unreadable
    input gives None; this never raises.
    """
    if not isinstance(stored, str) or not stored.strip():
        return None
    text = stored.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        moment = datetime.fromisoformat(text)
        if moment.tzinfo is None:
            moment = moment.astimezone()
        return moment.isoformat()
    except (ValueError, OverflowError, OSError):
        return None


def name_match(
    conn: sqlite3.Connection, match_id: Any, deck_file: Optional[DeckFile]
) -> Optional[Match]:
    """Name the opponent's deck from every game of the match and store it.

    The pool comes from ``matches.format`` and the period from the start of the
    match's first game (local time, see ``game_start``). In Brawl the colours are the opponent commanders' colour
    identity (the cards seen when none is recorded). The result goes to the
    opponent's row of every game of the match, ``none`` when nothing is found.
    Does nothing and returns None when ``deck_file`` is None, the format has no
    pool or the database lacks the columns.
    """
    if deck_file is None or match_id is None or not columns_ready(conn):
        return None
    row = conn.execute("SELECT format FROM matches WHERE id = ?", (match_id,)).fetchone()
    pool = deck_pool(row[0]) if row else None
    if pool is None:
        return None
    first = conn.execute(
        "SELECT started_at FROM games WHERE match_id = ? ORDER BY started_at, id LIMIT 1",
        (match_id,),
    ).fetchone()
    if first is None:
        return None
    opponents = [
        str(pid)
        for (pid,) in conn.execute(
            "SELECT p.id FROM participants p JOIN games g ON g.id = p.game_id "
            "WHERE g.match_id = ? AND p.role = 'opponent'",
            (match_id,),
        )
    ]
    if not opponents:
        return None
    seen, colours, info = evidence(conn, opponents)
    if pool == "brawl":
        colours = _commander_colours(conn, opponents) or colours
    result = deck_names.match(deck_file, pool, seen, colours, game_start(first[0]), info)
    values = (result.name, result.source, result.period) if result else (None, NOTHING_FOUND, None)
    for placeholders, chunk in _chunks(opponents):
        conn.execute(
            "UPDATE participants SET deck_match = ?, deck_match_source = ?, "
            f"deck_match_period = ? WHERE id IN ({placeholders})",
            (*values, *chunk),
        )
    return result


def name_game(
    conn: sqlite3.Connection, game_id: Any, deck_file: Optional[DeckFile]
) -> Optional[Match]:
    """``name_match`` for the match the game belongs to."""
    if deck_file is None:
        return None
    row = conn.execute("SELECT match_id FROM games WHERE id = ?", (game_id,)).fetchone()
    if row is None:
        return None
    return name_match(conn, row[0], deck_file)


def _commander_colours(conn: sqlite3.Connection, opponent_ids: Sequence[str]) -> str:
    """The colour identity of the opponents' recorded commanders, or ""."""
    names: Dict[str, Optional[int]] = {}
    for placeholders, chunk in _chunks(opponent_ids):
        for card_name, card_id in conn.execute(
            "SELECT card_name, card_id FROM participant_commanders "
            f"WHERE participant_id IN ({placeholders})",
            chunk,
        ):
            key = deck_names.normalize_card(card_name)
            if key and names.get(key) is None:
                names[key] = card_id
    known = _cards_by_name(conn, names)
    return _letters(card.colours for card in known.values())


def _cards_by_name(
    conn: sqlite3.Connection, wanted: Dict[str, Optional[int]]
) -> Dict[str, "_Card"]:
    """The ``cards`` row for each normalized name: the row the summary linked
    (``card_id``) when it has that name, else every row whose name normalizes
    to it (another case, or both faces of a two-part card), colours joined."""
    if not wanted:
        return {}
    found: Dict[str, List[Tuple[Any, ...]]] = {}
    linked: Dict[str, Tuple[Any, ...]] = {}
    ids = {card_id: key for key, card_id in wanted.items() if card_id is not None}
    for placeholders, chunk in _chunks(ids):
        for card in conn.execute(
            "SELECT id, name, primary_type, color_identity, mana_value FROM cards "
            f"WHERE id IN ({placeholders})",
            chunk,
        ):
            key = ids.get(card[0])
            if key is not None and deck_names.normalize_card(card[1]) == key:
                linked[key] = card
    keys = list(wanted)
    for start in range(0, len(keys), _NAME_CHUNK):
        chunk_keys = keys[start : start + _NAME_CHUNK]
        patterns: List[str] = []
        for key in chunk_keys:
            escaped = _escape_like(key)
            patterns.extend((escaped, escaped + " // %"))
        clause = " OR ".join("name LIKE ? ESCAPE '\\'" for _ in patterns)
        for card in conn.execute(
            f"SELECT id, name, primary_type, color_identity, mana_value FROM cards WHERE {clause}",
            patterns,
        ):
            key = deck_names.normalize_card(card[1])
            if key in wanted:
                found.setdefault(key, []).append(card)
    result: Dict[str, _Card] = {}
    for key in wanted:
        rows = [linked[key]] if key in linked else found.get(key, [])
        if rows:
            result[key] = _card(rows)
    return result


def _card(rows: Iterable[Tuple[Any, ...]]) -> "_Card":
    rows = list(rows)
    is_land = any(_is_land_type(row[2]) for row in rows)
    colours = _letters(str(row[3] or "") for row in rows)
    best = max(rows, key=lambda row: (row[2] is not None, row[4] is not None))
    mana_value = float(best[4]) if best[4] is not None else None
    return _Card(is_land, colours, CardInfo(str(best[2] or ""), mana_value))


def _is_land_type(type_name: Optional[str]) -> bool:
    return str(type_name or "").strip().lower() == "land"


def _letters(identities: Iterable[str]) -> str:
    """The WUBRG letters of the joined identities, in order (no colourless mark)."""
    letters = normalize_colors("".join(identities))
    return "".join(letter for letter in letters if letter in _WUBRG)


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
