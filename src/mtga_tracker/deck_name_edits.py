"""Opponent deck names the player sets: one match's name and rename rules.

Two writes, both from the dashboard (``POST`` routes below):

- **Change (one match).** ``set_game_name`` stores the name on the opponent's
  row of every game of the game's match with source ``user``
  (``deck_names_games.USER_SOURCE``). Every reader shows it before any other
  name, the matcher ranks it above every name it gives, and no pass writes
  over it. ``reset_game_name`` clears it and names the match again as if it
  were new (or leaves it for the next history pass without a deck-names file).
- **Rename (a name, everywhere).** ``create_rename`` adds a standing rule to
  ``deck_name_renames`` (migration 41): wherever a stored opponent deck name
  other than a ``user`` one matches ``from_name`` (without regard to ASCII
  case), it is shown as ``to_name`` with source ``renamed``
  (``deck_names_games.shown_name`` and ``shown_name_sql``). Nothing stored
  changes, so removing the rule (``remove_rename``) shows the automatic name
  again. One lookup, never a chain: a rule's ``to_name`` is never another
  rule's ``from_name``.

A database the tracker has not opened since the update (no deck-match columns,
no rules table) answers every write with 409. Writes hold
``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE``, as the naming passes do.

The live pages (scoreboard, overlay, Stream Kit) read the rules through
``cached_renames``, kept in memory per database until a write here
(``note_renames_changed``) or for ``RENAMES_MEMO_SECONDS``.
"""

import sqlite3
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import deck_names, deck_names_file, deck_names_games
from .deck_names_games import RENAMES_TABLE, USER_SOURCE, fold
from .format_normalizer import deck_pool
from .game_derived import WRITE_LOCK

#: The longest type the player may give a deck (after trimming).
MAX_TYPE_LENGTH = 30
#: The longest name a rule may rename (stored names are short; this only
#: bounds a request).
MAX_FROM_LENGTH = 200
_WUBRG = "WUBRG"

NOT_READY = (
    "This database has not been updated for deck names yet. "
    "Open the tracker once, then try again."
)


class EditRefused(Exception):
    """A write refused with an HTTP status and a message the page shows."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# --- validation ----------------------------------------------------------------


def clean_colors(value: Any) -> str:
    """WUBRG letters in WUBRG order ("" for colourless). Accepts a string or a
    list of letters, any case; anything else is refused (400)."""
    if value is None:
        value = ""
    if isinstance(value, (list, tuple)):
        if not all(isinstance(item, str) for item in value):
            raise EditRefused(400, "Colors must be W, U, B, R or G.")
        value = "".join(value)
    if not isinstance(value, str):
        raise EditRefused(400, "Colors must be W, U, B, R or G.")
    letters = value.strip().upper()
    if any(letter not in _WUBRG for letter in letters):
        raise EditRefused(400, "Colors must be W, U, B, R or G.")
    return "".join(letter for letter in _WUBRG if letter in letters)


def clean_type(value: Any) -> str:
    """The type as stored: trimmed, inner runs of spaces as one. Refused (400)
    when it is not text, empty, longer than ``MAX_TYPE_LENGTH`` or holds a
    character that does not print."""
    if not isinstance(value, str):
        raise EditRefused(400, "Type a deck type.")
    text = " ".join(value.split())
    if not text:
        raise EditRefused(400, "Type a deck type.")
    if len(text) > MAX_TYPE_LENGTH:
        raise EditRefused(400, f"A type can be at most {MAX_TYPE_LENGTH} characters.")
    if not text.isprintable():
        raise EditRefused(400, "A type can hold only letters, numbers and punctuation.")
    return text


def _clean_from(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_FROM_LENGTH:
        raise EditRefused(400, "Name the deck to rename.")
    return value


# --- reading -------------------------------------------------------------------


def table_ready(conn: sqlite3.Connection) -> bool:
    """True when the rules table exists (migration 41)."""
    try:
        return (
            conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (RENAMES_TABLE,)
            ).fetchone()
            is not None
        )
    except sqlite3.Error:
        return False


def _rules(conn: sqlite3.Connection) -> List[Tuple[str, str]]:
    """Every rule as (from_name, to_name), in the order they were made."""
    if not table_ready(conn):
        return []
    return [
        (str(from_name), str(to_name))
        for from_name, to_name in conn.execute(
            f"SELECT from_name, to_name FROM {RENAMES_TABLE} ORDER BY created_at, rowid"
        )
    ]


def _automatic_counts(conn: sqlite3.Connection) -> Dict[str, int]:
    """Games per automatic name (``fold``), leaving out the games whose name
    the player set: what a rule on that name renames. One grouped read."""
    has_columns = deck_names_games.columns_ready(conn)
    automatic = deck_names_games.automatic_name_sql("po", has_columns)
    not_user = f"AND COALESCE(po.deck_match_source, '') != '{USER_SOURCE}'" if has_columns else ""
    counts: Dict[str, int] = {}
    for name, games in conn.execute(
        f"SELECT {automatic} AS shown, COUNT(*) FROM participants po "
        f"WHERE po.role = 'opponent' {not_user} GROUP BY shown"
    ):
        if name is not None:
            counts[fold(name)] = counts.get(fold(name), 0) + int(games or 0)
    return counts


def games_called(conn: sqlite3.Connection, name: str) -> int:
    """How many games show ``name`` now (rules applied), leaving out the games
    whose name the player set: the games a rename of ``name`` changes."""
    rules = deck_names_games.renames(conn)
    wanted = fold(name)
    total = 0
    for automatic, games in _automatic_counts(conn).items():
        shown = fold(rules[automatic]) if automatic in rules else automatic
        if shown == wanted:
            total += games
    return total


def used_types(conn: sqlite3.Connection) -> List[str]:
    """The types the player has used, most used first: those of the names
    they set (one use per game) and of their rules' names (one use each)."""
    uses: Dict[str, List[Any]] = {}

    def add(name: Optional[str], count: int) -> None:
        type_text = deck_names.split_name(name, USER_SOURCE)[1] if name else ""
        if not type_text:
            return
        entry = uses.setdefault(fold(type_text), [type_text, 0])
        entry[1] += count

    if deck_names_games.columns_ready(conn):
        for name, count in conn.execute(
            "SELECT deck_match, COUNT(*) FROM participants "
            f"WHERE role = 'opponent' AND deck_match_source = '{USER_SOURCE}' "
            "GROUP BY deck_match ORDER BY COUNT(*) DESC, deck_match"
        ):
            add(name, int(count or 0))
    for _from_name, to_name in _rules(conn):
        add(to_name, 1)
    ranked = sorted(uses.values(), key=lambda entry: (-entry[1], fold(entry[0])))
    return [entry[0] for entry in ranked]


def list_body(conn: sqlite3.Connection) -> Dict[str, Any]:
    """``GET /api/deck-renames``: every rule with the games it renames, the
    types the player has used, and whether the database has the table."""
    ready = table_ready(conn)
    counts = _automatic_counts(conn) if ready else {}
    return {
        "renames": [
            {"from": from_name, "to": to_name, "games": counts.get(fold(from_name), 0)}
            for from_name, to_name in _rules(conn)
        ],
        "used_types": used_types(conn),
        "ready": ready,
    }


# --- the live pages' copy --------------------------------------------------------

_generation = 0
_cache_lock = threading.Lock()
_cache: Dict[str, Tuple[int, Dict[str, str], float]] = {}
#: How long the live pages keep the rules read: a write in this process shows
#: at once (``note_renames_changed``), one from elsewhere (a restore) within this.
RENAMES_MEMO_SECONDS = 60.0


def note_renames_changed() -> None:
    """A rule was made or removed: the live memos read the rules again."""
    global _generation
    with _cache_lock:
        _generation += 1
        _cache.clear()


def renames_generation() -> int:
    """Moves on every rule written in this process (a memo key part)."""
    return _generation


def cached_renames(conn: sqlite3.Connection, scope: Optional[str]) -> Dict[str, str]:
    """``deck_names_games.renames`` kept per database (``scope``), so a poll
    costs no query; read every time without a scope."""
    if scope is None:
        return deck_names_games.renames(conn)
    now = time.monotonic()
    with _cache_lock:
        cached = _cache.get(scope)
        if cached is not None and cached[0] == _generation and now < cached[2]:
            return cached[1]
        generation = _generation
    rules = deck_names_games.renames(conn)
    with _cache_lock:
        if len(_cache) > 8:
            _cache.clear()
        _cache[scope] = (generation, rules, now + RENAMES_MEMO_SECONDS)
    return rules


# --- writing -------------------------------------------------------------------


def _write(db_path: Path, work: Any) -> Any:
    """Run ``work(conn)`` in one immediate transaction under ``WRITE_LOCK``."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise EditRefused(404, f"Dashboard database not found: {db_path}")
    with WRITE_LOCK:
        conn = sqlite3.connect(db_path, timeout=5.0)
        try:
            conn.execute("PRAGMA busy_timeout = 5000")
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                raise EditRefused(503, "The database is busy. Try again in a moment.") from exc
            try:
                result = work(conn)
            except BaseException:
                conn.rollback()
                raise
            conn.commit()
            return result
        finally:
            conn.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _spelling(conn: sqlite3.Connection, name: str) -> str:
    """``name`` as an existing name spells it, so names that differ only in
    case stay one name: a rule's name, a stored name or an AI name, in that
    order (the same spelling first); ``name`` itself when none matches."""
    lookups = []
    if table_ready(conn):
        lookups.append(("to_name", RENAMES_TABLE, "1"))
    if deck_names_games.columns_ready(conn):
        lookups.append(("deck_match", "participants", "role = 'opponent'"))
    lookups.append(("deck_archetype", "participants", "role = 'opponent'"))
    for column, table, where in lookups:
        found = conn.execute(
            f"SELECT {column} FROM {table} WHERE {where} AND {column} = ? COLLATE NOCASE "
            f"ORDER BY {column} != ? LIMIT 1",
            (name, name),
        ).fetchone()
        if found and found[0]:
            return str(found[0])
    return name


def _game_match(conn: sqlite3.Connection, game_id: str) -> Tuple[str, Any]:
    """The opponent rows a Change writes, as a WHERE clause and its one
    parameter (every game of the game's match), after the checks every Change
    shares: the columns exist, the game exists, is constructed and has an
    opponent."""
    if not deck_names_games.columns_ready(conn):
        raise EditRefused(409, NOT_READY)
    row = conn.execute(
        "SELECT g.match_id, m.format FROM games g LEFT JOIN matches m ON m.id = g.match_id "
        "WHERE g.id = ?",
        (game_id,),
    ).fetchone()
    if row is None:
        raise EditRefused(404, f"No recorded game for id: {game_id}")
    pool = deck_pool(row[1]) if row[1] else None
    if pool is None or pool == "brawl":
        raise EditRefused(400, "Only constructed games (not Brawl or Limited) can be named.")
    has_opponent = conn.execute(
        "SELECT 1 FROM participants WHERE game_id = ? AND role = 'opponent'", (game_id,)
    ).fetchone()
    if has_opponent is None:
        raise EditRefused(404, f"No opponent recorded for game: {game_id}")
    if row[0] is None:
        return "role = 'opponent' AND game_id = ?", game_id
    return "role = 'opponent' AND game_id IN (SELECT id FROM games WHERE match_id = ?)", row[0]


def _game_body(conn: sqlite3.Connection, game_id: str) -> Dict[str, Any]:
    row = conn.execute(
        "SELECT deck_match, deck_match_source, deck_archetype FROM participants "
        "WHERE game_id = ? AND role = 'opponent'",
        (game_id,),
    ).fetchone()
    name, source = deck_names_games.shown_name(*row, deck_names_games.renames(conn))
    return {"game_id": game_id, "name": name, "source": source}


def change_game_name(conn: sqlite3.Connection, game_id: str, colors: Any, type_text: Any) -> None:
    """Apply a one-match correction in the caller's write transaction."""
    name = deck_names.compose_name(clean_colors(colors), clean_type(type_text))
    opponents, key = _game_match(conn, game_id)
    conn.execute(
        "UPDATE participants SET deck_match = ?, deck_match_source = ?, "
        f"deck_match_period = NULL WHERE {opponents}",
        (_spelling(conn, name), USER_SOURCE, key),
    )


def set_game_name(db_path: Path, game_id: Any, colors: Any, type_text: Any) -> Dict[str, Any]:
    """Change: name the opponent's deck in every game of the game's match
    (``deck_names.compose_name`` of the colours and type), with source
    ``user``. Returns the game's shown name and source."""
    game = str(game_id or "")
    if not game:
        raise EditRefused(400, "Body must be JSON with a game_id.")

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        change_game_name(conn, game, colors, type_text)
        return _game_body(conn, game)

    return _write(db_path, work)


def reset_game_name(db_path: Path, game_id: Any) -> Dict[str, Any]:
    """ "Use the automatic name again": clear the player's name from the match
    and name it again as if new, with the deck-names file in use (without one,
    the next history pass names it). Returns the game's shown name and source."""
    game = str(game_id or "")
    if not game:
        raise EditRefused(400, "Body must be JSON with a game_id.")

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        opponents, key = _game_match(conn, game)
        match_id = conn.execute("SELECT match_id FROM games WHERE id = ?", (game,)).fetchone()[0]
        conn.execute(
            "UPDATE participants SET deck_match = NULL, deck_match_source = NULL, "
            f"deck_match_period = NULL WHERE {opponents} AND deck_match_source = ?",
            (key, USER_SOURCE),
        )
        if match_id is not None:
            conn.execute("SAVEPOINT deck_name_reset")
            try:
                deck_names_games.name_match(conn, match_id, deck_names_file.current())
            except Exception as exc:  # noqa: BLE001 - the history pass names it later
                conn.execute("ROLLBACK TO deck_name_reset")
                print(
                    f"Deck names: could not name match {match_id} again "
                    f"({type(exc).__name__}: {exc})",
                    file=sys.stderr,
                )
            conn.execute("RELEASE deck_name_reset")
        return _game_body(conn, game)

    return _write(db_path, work)


def _add_rule(
    conn: sqlite3.Connection, from_name: str, to_name: str, replace: bool
) -> Optional[str]:
    """Store the rule ``from_name`` → ``to_name`` keeping one lookup and no
    chains, and return the name it shows. ``to_name`` goes through an existing
    rule on it (B→C exists: A→B is stored as A→C); rules onto ``from_name``
    are repointed (A→B exists: B→C makes it A→C); a rule left onto its own
    name is dropped. With ``replace`` (the player's Rename) a rule
    ``to_name`` → ``from_name`` is dropped first and an existing rule on
    ``from_name`` is replaced; without it (a merge) both stay, and the new
    rule is skipped (None is returned)."""
    rules = {fold(source): (source, target) for source, target in _rules(conn)}
    if fold(from_name) in rules and not replace:
        return None
    back = rules.get(fold(to_name))
    if back is not None and fold(back[1]) == fold(from_name):
        if not replace:
            return None
        conn.execute(f"DELETE FROM {RENAMES_TABLE} WHERE from_name = ?", (back[0],))
        back = None
    target = back[1] if back is not None else _spelling(conn, to_name)
    if fold(target) == fold(from_name):
        if not replace:
            return None
        raise EditRefused(400, "That is the name it already has.")
    conn.execute(
        f"UPDATE {RENAMES_TABLE} SET to_name = ? WHERE to_name = ? COLLATE NOCASE",
        (target, from_name),
    )
    conn.execute(f"DELETE FROM {RENAMES_TABLE} WHERE from_name = to_name")
    conn.execute(
        f"INSERT INTO {RENAMES_TABLE} (from_name, to_name, created_at) VALUES (?, ?, ?) "
        "ON CONFLICT(from_name) DO UPDATE SET to_name = excluded.to_name, "
        "created_at = excluded.created_at",
        (from_name, target, _now()),
    )
    return target


def create_rename(db_path: Path, from_name: Any, colors: Any, type_text: Any) -> Dict[str, Any]:
    """Rename: show ``from_name`` as the name of ``colors`` and ``type_text``
    everywhere (``_add_rule``). Refused (400) onto the same name. Returns the
    rule as stored and the new list (``list_body``)."""
    source = _clean_from(from_name)
    target = deck_names.compose_name(clean_colors(colors), clean_type(type_text))
    if fold(target) == fold(source):
        raise EditRefused(400, "That is the name it already has.")

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        if not table_ready(conn):
            raise EditRefused(409, NOT_READY)
        stored = _add_rule(conn, source, target, replace=True)
        return {"rename": {"from": source, "to": stored or target}, **list_body(conn)}

    try:
        return _write(db_path, work)
    finally:
        note_renames_changed()


def remove_rename(db_path: Path, from_name: Any) -> Dict[str, Any]:
    """Remove the rule on ``from_name`` (any case): its games show their
    automatic names again. 404 when there is no such rule."""
    source = _clean_from(from_name)

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        if not table_ready(conn):
            raise EditRefused(409, NOT_READY)
        removed = conn.execute(
            f"DELETE FROM {RENAMES_TABLE} WHERE from_name = ?", (source,)
        ).rowcount
        if not removed:
            raise EditRefused(404, f"No rename for: {source}")
        return list_body(conn)

    try:
        return _write(db_path, work)
    finally:
        note_renames_changed()


def merge_rules(conn: sqlite3.Connection, schema: str) -> int:
    """Add the rules of the attached database ``schema`` (a backup being
    merged) that this one lacks, inside the caller's transaction: a rule on a
    name this database already renames is left out (the local rule wins), and
    the rest keep one lookup and no chains (``_add_rule``). Returns the rules
    added. Nothing happens unless both databases have the table."""
    if not table_ready(conn):
        return 0
    try:
        incoming = conn.execute(
            f"SELECT from_name, to_name FROM {schema}.{RENAMES_TABLE} ORDER BY created_at, rowid"
        ).fetchall()
    except sqlite3.Error:
        return 0
    added = 0
    for from_name, to_name in incoming:
        if not from_name or not to_name or fold(from_name) == fold(to_name):
            continue
        if _add_rule(conn, str(from_name), str(to_name), replace=False) is not None:
            added += 1
    return added


# --- HTTP ----------------------------------------------------------------------

POST_PATHS = ("/api/game/deck-name", "/api/deck-renames", "/api/deck-renames/remove")


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, Dict[str, Any]]]:
    """``GET /api/deck-renames`` (``list_body``; ``?name=`` adds ``games``,
    ``games_called``). Read-only; a database without the table lists none."""
    if path != "/api/deck-renames":
        return None
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        return 404, {"error": f"Dashboard database not found: {db_path}"}
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        body = list_body(conn)
        name = (query.get("name") or [None])[0]
        if name:
            body["games"] = games_called(conn, name)
    return 200, body


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    """The three writes, as (status, body); None for another path."""
    if path not in POST_PATHS:
        return None
    if not isinstance(payload, dict):
        return 400, {"error": "Body must be a JSON object."}
    try:
        if path == "/api/game/deck-name":
            if payload.get("reset") is True:
                return 200, reset_game_name(db_path, payload.get("game_id"))
            return 200, set_game_name(
                db_path, payload.get("game_id"), payload.get("colors"), payload.get("type")
            )
        if path == "/api/deck-renames":
            return 200, create_rename(
                db_path, payload.get("from"), payload.get("colors"), payload.get("type")
            )
        return 200, remove_rename(db_path, payload.get("from"))
    except EditRefused as exc:
        return exc.status, {"error": exc.message}
