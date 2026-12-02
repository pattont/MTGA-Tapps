"""Second Opinion's saved answers as the pages read them (``GET /api/ai-review``).

``game_list`` gives a game's answers; ``sideboard_list`` the suggested plans
for one own deck against an opponent group, each marked ``stale`` when the
deck's newest list is no longer the one the plan was made from. Both carry
``images``: local cards.scryfall.io urls (``card_art.card_images``, from the
id cache) for the cards the answers show. ``losses_list`` gives the losses
reviews for one own deck (every opponent, or one opponent deck), the losses
in scope (the page shows the section from 3) and the rows of the losses the
reviews read, by game id. Read-only; no request is made.
"""

import re
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import ai_reviews, ai_store

#: The longest deck or opponent name a sideboard request may carry.
MAX_NAME = 200


def tables_ready(db_path: Path) -> bool:
    path = Path(db_path).expanduser()
    if not path.is_file():
        return False
    try:
        conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    except sqlite3.Error:
        return False
    try:
        return ai_store.tables_ready(conn)
    finally:
        conn.close()


def game_list(db_path: Path, game_id: str) -> Tuple[int, Dict[str, Any]]:
    """A game's saved answers, newest first, with the images of their cards."""
    if not game_id:
        return 400, {"error": "Say which game: game_id.", "error_code": "bad_request"}
    ready = tables_ready(db_path)
    reviews = ai_reviews.list_reviews(db_path, kind="game", game_id=game_id) if ready else []
    return 200, {"ready": ready, "reviews": reviews, "images": _images(db_path, game_id, reviews)}


#: Saved answers whose cards get images (the page shows the newest; older
#: ones are opened from "Earlier").
_IMAGE_REVIEWS = 10


def sideboard_list(db_path: Path, deck: str, group: str) -> Tuple[int, Dict[str, Any]]:
    """The suggested plans for ``deck`` against ``group``, newest first, each
    marked ``stale`` when the deck's newest list is not the one it was made
    from (both digests known); with the images of the cards they name."""
    if not deck or not group or len(deck) > MAX_NAME or len(group) > MAX_NAME:
        return 400, {"error": "Say which deck and group.", "error_code": "bad_request"}
    ready = tables_ready(db_path)
    reviews = (
        ai_reviews.list_reviews(db_path, kind="sideboard", own_deck=deck, opponent=group)
        if ready
        else []
    )
    digest = _newest_digest(db_path, deck) if reviews else None
    for review in reviews:
        sent = (review.get("scope") or {}).get("decklist_digest")
        review["stale"] = bool(sent and digest and sent != digest)
    names: List[str] = []
    for review in reviews[:_IMAGE_REVIEWS]:
        reply = review.get("reply") or {}
        for key in ("in", "out", "watch_for"):
            names.extend(str(line["card"]) for line in reply.get(key) or [] if line.get("card"))
    return 200, {
        "ready": ready,
        "reviews": reviews,
        "decklist_digest": digest,
        "images": _images(db_path, None, reviews, names),
    }


def losses_list(
    db_path: Path, deck: str, group: str, names: List[str]
) -> Tuple[int, Dict[str, Any]]:
    """The losses reviews for ``deck`` against every opponent (no ``group``
    or ``names``) or one opponent deck, newest first; ``loss_count`` and
    ``record`` over the games in scope; ``loss_games`` the coach report's
    rows of the losses the newest reviews read (names taken out), by game id."""
    from .ai_losses import loss_rows, opponent_key, scoped_games

    if not deck or len(deck) > MAX_NAME or len(group) > MAX_NAME:
        return 400, {"error": "Say which deck.", "error_code": "bad_request"}
    if any(len(name) > MAX_NAME for name in names):
        return 400, {"error": "Say which opponent.", "error_code": "bad_request"}
    opponent: Any = group or (names or None)
    key = opponent_key(opponent)
    ready = tables_ready(db_path)
    reviews = (
        [
            review
            for review in ai_reviews.list_reviews(
                db_path, kind="losses", own_deck=deck, opponent=key
            )
            if (review.get("opponent") is None) == (key is None)
        ]
        if ready
        else []
    )
    record = {"games": 0, "wins": 0, "losses": 0}
    rows: Dict[str, Any] = {}
    path = Path(db_path).expanduser()
    if path.is_file():
        try:
            conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        except sqlite3.Error:
            conn = None
        if conn is not None:
            try:
                conn.execute("PRAGMA query_only = ON")
                try:
                    scope = scoped_games(conn, path, deck, opponent)
                    record = {key_: scope[key_] for key_ in ("games", "wins", "losses")}
                except LookupError:
                    pass
                wanted: List[str] = []
                for review in reviews[:_IMAGE_REVIEWS]:
                    for game_id in (review.get("scope") or {}).get("game_ids") or []:
                        if str(game_id) not in wanted:
                            wanted.append(str(game_id))
                rows = {row["game_id"]: row for row in loss_rows(conn, wanted)}
            except sqlite3.Error:
                pass
            finally:
                conn.close()
    return 200, {
        "ready": ready,
        "reviews": reviews,
        "loss_count": record["losses"],
        "record": record,
        "loss_games": rows,
    }


def _newest_digest(db_path: Path, deck: str) -> Optional[str]:
    """The digest of the deck's newest list (the Sideboard guide's own)."""
    from .dashboard import _table_columns
    from .matchup_sideboard import _newest_decklist

    path = Path(db_path).expanduser()
    if not path.is_file():
        return None
    try:
        with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True) as conn:
            has_deck_id = "deck_id" in _table_columns(conn, "participants")
            return _newest_decklist(conn, deck, has_deck_id).get("digest")
    except sqlite3.Error:
        return None


def _images(
    db_path: Path,
    game_id: Optional[str],
    reviews: List[Dict[str, Any]],
    extra: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Local image urls (cards.scryfall.io, from the id cache) for the cards a
    review shows: each moment's card and the hands (``game_id``), or the
    cards a sideboard plan names (``extra``). No request is made; a card
    nothing local knows has none, and the page draws its name instead."""
    from . import card_art

    names: List[str] = list(extra or [])
    for review in reviews[:_IMAGE_REVIEWS]:
        for moment in ((review.get("reply") or {}).get("moments") or [])[:6]:
            if moment.get("card"):
                names.append(str(moment["card"]))
    arena_ids: Dict[str, Optional[int]] = {}
    path = Path(db_path).expanduser()
    if path.is_file():
        try:
            conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        except sqlite3.Error:
            conn = None
        if conn is not None:
            try:
                for table in ("game_opening_hand_cards", "game_mulligan_hands"):
                    if game_id is None:
                        break
                    try:
                        names.extend(
                            str(row[0])
                            for row in conn.execute(
                                f"SELECT h.display_name FROM {table} h JOIN participants p "
                                "ON p.id = h.participant_id AND p.role = 'player' "
                                "WHERE h.game_id = ?",
                                (game_id,),
                            )
                            if row[0]
                        )
                    except sqlite3.Error:
                        continue
                wanted = sorted({re.sub(r"\s+\([^()]*\)$", "", name).strip() for name in names})
                for name in wanted[:80]:
                    row = conn.execute(
                        "SELECT arena_id FROM cards WHERE (name = ? OR name LIKE ? || ' (%') "
                        "AND arena_id IS NOT NULL ORDER BY id LIMIT 1",
                        (name, name),
                    ).fetchone()
                    arena_ids[name] = int(row[0]) if row and row[0] is not None else None
            except sqlite3.Error:
                pass
            finally:
                conn.close()
    images: Dict[str, Any] = {}
    for name, arena_id in arena_ids.items():
        try:
            found = card_art.card_images(arena_id, name)
        except Exception:  # noqa: BLE001 - no image is a name tile, never an error
            continue
        images[name] = {"image_url": found.get("image_url"), "art_url": found.get("art_url")}
    return images
