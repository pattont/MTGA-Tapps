"""What sharing a deck needs beyond the deck page (``GET /api/deck/share``).

The deck page's Share dialog draws a picture of the deck from this payload.
The list is the one Copy Arena Deck copies: the newest registered list among
the games in view (``dashboard._deck_export_snapshot``, its
``source_game_id``), read back exactly as the game page reads that game's
deck (``dashboard._game_deck_cards``), so the picture and the game page's
Your Deck show the same cards:

- ``deck_cards``: the submitted main deck and sideboard, a card's "(Type)"
  names and printings merged, plus the Brawl commanders as ``deck_zone``
  ``commander``. Empty when the deck has no list in view (never an error).
- ``deck_card_images``: local cards.scryfall.io picture urls by card name,
  from the id cache only; a card the cache does not know is left out and the
  page looks it up itself.
- ``card_mana``: Arena's mana costs for those names.
- ``source_game_id`` / ``list_date``: the game the list was submitted to and
  the day it started (the picture's file name), None without a list.

Read only, local only: no network request is made here, and nothing in it
names a player (card names only).
"""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import dashboard as db


def _player_commanders(conn: sqlite3.Connection, participant_id: Any) -> List[str]:
    """The player's Brawl commanders in that game, in the order they were recorded."""
    if not db._table_exists(conn, "participant_commanders"):
        return []
    return [
        str(name)
        for (name,) in conn.execute(
            "SELECT card_name FROM participant_commanders WHERE participant_id = ? ORDER BY id",
            (participant_id,),
        )
        if name
    ]


def _empty(deck_name: str) -> Dict[str, Any]:
    return {
        "deck_name": deck_name,
        "source_game_id": None,
        "list_date": None,
        "deck_cards": [],
        "deck_card_images": {},
        "card_mana": {},
    }


def deck_share(
    db_path: Path,
    deck_name: str,
    fmt: Optional[str] = None,
    days: Optional[int] = None,
    since: Optional[str] = None,
    until: Optional[str] = None,
) -> Dict[str, Any]:
    """The picture's data for one deck over the page's filters."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise FileNotFoundError(f"Dashboard database not found: {db_path}")
    where, params = db._games_filter(deck_name, fmt, days, since, until, db_path=db_path)
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        export = db._deck_export_snapshot(conn, where, params, deck_name)
        game_id = export.get("source_game_id")
        if not export.get("available") or not game_id:
            return _empty(deck_name)
        row = conn.execute(
            """
            SELECT p.id, COALESCE(g.started_at, g.ended_at)
            FROM games g
            JOIN participants p ON p.game_id = g.id AND p.role = 'player'
            WHERE g.id = ?
            """,
            (game_id,),
        ).fetchone()
        if row is None:
            return _empty(deck_name)
        participant_id, started_at = row
        cards, images = db._game_deck_cards(
            conn, game_id, participant_id, _player_commanders(conn, participant_id)
        )
        card_mana = db._card_mana_map(conn, [str(card["display_name"]) for card in cards])
    if not cards:
        return _empty(deck_name)
    return {
        "deck_name": deck_name,
        "source_game_id": str(game_id),
        "list_date": str(started_at)[:10] if started_at else None,
        "deck_cards": cards,
        "deck_card_images": images,
        "card_mana": card_mana,
    }
