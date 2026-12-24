"""Sideboard plans: the player's own plan for one of their decks against an
opponent deck's archetype group (the matchup page's Sideboard guide tab).

A plan is the player's writing, not tracked history: cards in, cards out and a
short note, keyed by own deck name and opponent group (``opponent_kind`` =
``'group'``, ``side`` = ``'any'``; the columns leave room for exact-name and
play/draw plans without another migration). Two tables, added by migration 43
and the schema baseline:

- ``sideboard_plans``: one row a plan, ``UNIQUE (own_deck, opponent,
  opponent_kind, side)``; ``opponent`` folds ASCII case (``NOCASE``).
- ``sideboard_plan_cards``: its lines, ``direction`` ``'in'`` or ``'out'``,
  keyed by display name cleaned as decklists are (a reprint keeps its line).

The dashboard never migrates: a database without the tables reads as
``ready: false`` and every write answers 409. Writes hold
``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE``, as the other dashboard
writes do. Plans are read outside the response cache (one indexed row), so a
save never touches the cache or the analytics fingerprint. A reset keeps
them (``RESET_KEPT_TABLES``); a backup merge adds the backup's plans by key,
the local plan winning a clash (``merge_plans``).
"""

import re
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .game_derived import WRITE_LOCK

PLANS_TABLE = "sideboard_plans"
CARDS_TABLE = "sideboard_plan_cards"

#: The statements migration 43 and the schema baseline both run (each is
#: idempotent). No ON DELETE CASCADE: foreign keys are not on everywhere, so a
#: delete removes the plan's cards in the same transaction.
SCHEMA_STATEMENTS = (
    """
    CREATE TABLE IF NOT EXISTS sideboard_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        own_deck TEXT NOT NULL,
        opponent TEXT NOT NULL COLLATE NOCASE,
        opponent_kind TEXT NOT NULL DEFAULT 'group',
        side TEXT NOT NULL DEFAULT 'any',
        own_deck_id TEXT,
        note TEXT,
        base_main_count INTEGER,
        decklist_digest TEXT,
        created_at TEXT,
        updated_at TEXT,
        UNIQUE (own_deck, opponent, opponent_kind, side)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS sideboard_plan_cards (
        plan_id INTEGER NOT NULL REFERENCES sideboard_plans(id),
        direction TEXT NOT NULL,
        position INTEGER NOT NULL,
        display_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        arena_id INTEGER,
        UNIQUE (plan_id, direction, display_name)
    )
    """,
    # Every plan against one opponent (the picker, the overlay) by group.
    "CREATE INDEX IF NOT EXISTS idx_sideboard_plans_opponent ON sideboard_plans(opponent)",
)

KINDS = ("group", "name")
SIDES = ("any", "play", "draw")
MAX_NAME_LENGTH = 200
MAX_NOTE_LENGTH = 2000
MAX_LINES = 40
MAX_QUANTITY = 60
MAX_DIGEST_LENGTH = 128

NOT_READY = "This database has no sideboard plans yet. Open the tracker once, then try again."

_TYPE_SUFFIX_RE = re.compile(r"\s*\([^()]*\)\s*$")


class PlanRefused(Exception):
    """A write refused with an HTTP status and a message the page shows."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def create_tables(conn: sqlite3.Connection) -> None:
    """Migration 43 and the schema baseline: both tables and the index."""
    for statement in SCHEMA_STATEMENTS:
        conn.execute(statement)


def clean_card_name(name: str) -> str:
    """A card's plan key: the display name without the tracker's trailing
    "(Type)", exactly ``dashboard._clean_card_name``'s rule, so a plan line
    and the evidence name a card alike."""
    text = str(name)
    cleaned = _TYPE_SUFFIX_RE.sub("", text).strip()
    return cleaned or text


def table_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when both plan tables exist (migration 43)."""
    try:
        found = {
            str(row[0])
            for row in conn.execute(
                f"SELECT name FROM {schema}.sqlite_master WHERE type = 'table' "
                "AND name IN (?, ?)",
                (PLANS_TABLE, CARDS_TABLE),
            )
        }
    except sqlite3.Error:
        return False
    return found == {PLANS_TABLE, CARDS_TABLE}


# --- reading -------------------------------------------------------------------

_PLAN_COLUMNS = (
    "id, own_deck, own_deck_id, opponent, opponent_kind, side, note, base_main_count, "
    "decklist_digest, created_at, updated_at"
)


def _plan_body(conn: sqlite3.Connection, row: Tuple[Any, ...]) -> Dict[str, Any]:
    (
        plan_id,
        own_deck,
        own_deck_id,
        opponent,
        kind,
        side,
        note,
        base_main,
        digest,
        created_at,
        updated_at,
    ) = row
    lines: Dict[str, List[Dict[str, Any]]] = {"in": [], "out": []}
    for direction, name, quantity, arena_id in conn.execute(
        f"SELECT direction, display_name, quantity, arena_id FROM {CARDS_TABLE} "
        "WHERE plan_id = ? ORDER BY direction, position, rowid",
        (plan_id,),
    ):
        if direction in lines:
            lines[direction].append(
                {
                    "name": str(name),
                    "quantity": int(quantity or 0),
                    "arena_id": int(arena_id) if arena_id is not None else None,
                }
            )
    return {
        "own_deck": own_deck,
        "own_deck_id": own_deck_id,
        "opponent": opponent,
        "opponent_kind": kind,
        "side": side,
        "note": note,
        "base_main_count": base_main,
        "decklist_digest": digest,
        "created_at": created_at,
        "updated_at": updated_at,
        "cards_in": lines["in"],
        "cards_out": lines["out"],
    }


def _find_row(
    conn: sqlite3.Connection,
    deck: str,
    opponent: str,
    kind: str = "group",
    side: str = "any",
    deck_id: Optional[str] = None,
) -> Optional[Tuple[Any, ...]]:
    """The plan row by key; failing that, with ``deck_id``, the newest plan
    against the same opponent saved for that Arena deck id under another name
    (the deck was renamed in Arena)."""
    row = conn.execute(
        f"SELECT {_PLAN_COLUMNS} FROM {PLANS_TABLE} "
        "WHERE own_deck = ? AND opponent = ? AND opponent_kind = ? AND side = ?",
        (deck, opponent, kind, side),
    ).fetchone()
    if row is None and deck_id:
        row = conn.execute(
            f"SELECT {_PLAN_COLUMNS} FROM {PLANS_TABLE} "
            "WHERE own_deck_id = ? AND opponent = ? AND opponent_kind = ? AND side = ? "
            "ORDER BY updated_at DESC, id DESC LIMIT 1",
            (deck_id, opponent, kind, side),
        ).fetchone()
    return row


def read_plan(
    conn: sqlite3.Connection,
    deck: str,
    opponent: str,
    kind: str = "group",
    side: str = "any",
    deck_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """One plan (``_find_row``) with its lines, or None. None too without the
    tables."""
    if not table_ready(conn):
        return None
    row = _find_row(conn, deck, opponent, kind, side, deck_id)
    return _plan_body(conn, row) if row is not None else None


def plans_against(conn: sqlite3.Connection, opponent: str) -> List[Dict[str, Any]]:
    """Every plan against one opponent (any own deck), newest saved first:
    the tab's deck picker."""
    if not table_ready(conn):
        return []
    rows = conn.execute(
        f"SELECT {_PLAN_COLUMNS} FROM {PLANS_TABLE} WHERE opponent = ? "
        "ORDER BY updated_at DESC, id DESC",
        (opponent,),
    ).fetchall()
    return [_plan_body(conn, row) for row in rows]


# --- validation ----------------------------------------------------------------


def _exact(value: Any, label: str) -> str:
    """A deck or opponent name exactly as given (games carry deck names with
    any spacing, and a plan is found by the name as stored): text with
    something besides spaces, at most ``MAX_NAME_LENGTH`` characters."""
    if not isinstance(value, str):
        raise PlanRefused(400, f"{label} must be text.")
    if not value.strip():
        raise PlanRefused(400, f"{label} is required.")
    if len(value) > MAX_NAME_LENGTH:
        raise PlanRefused(400, f"{label} can be at most {MAX_NAME_LENGTH} characters.")
    return value


def _text(value: Any, label: str, required: bool = True, limit: int = MAX_NAME_LENGTH) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise PlanRefused(400, f"{label} must be text.")
    text = " ".join(value.split())
    if required and not text:
        raise PlanRefused(400, f"{label} is required.")
    if len(text) > limit:
        raise PlanRefused(400, f"{label} can be at most {limit} characters.")
    return text


def _choice(value: Any, label: str, choices: Tuple[str, ...]) -> str:
    if value is None:
        return choices[0]
    if value not in choices:
        raise PlanRefused(400, f"{label} must be one of: {', '.join(choices)}.")
    return str(value)


def _lines(value: Any, label: str) -> List[Dict[str, Any]]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise PlanRefused(400, f"{label} must be a list.")
    if len(value) > MAX_LINES:
        raise PlanRefused(400, f"{label} can hold at most {MAX_LINES} cards.")
    lines: List[Dict[str, Any]] = []
    seen = set()
    for item in value:
        if not isinstance(item, dict):
            raise PlanRefused(400, f"Each line of {label} needs a name and a quantity.")
        name = clean_card_name(_exact(item.get("name"), "A card name"))
        quantity = item.get("quantity")
        if isinstance(quantity, bool) or not isinstance(quantity, int):
            raise PlanRefused(400, f"{name}: the quantity must be a whole number.")
        if not 1 <= quantity <= MAX_QUANTITY:
            raise PlanRefused(400, f"{name}: the quantity must be 1 to {MAX_QUANTITY}.")
        arena_id = item.get("arena_id")
        if arena_id is not None and (isinstance(arena_id, bool) or not isinstance(arena_id, int)):
            raise PlanRefused(400, f"{name}: arena_id must be a whole number.")
        key = name.casefold()
        if key in seen:
            raise PlanRefused(400, f"{name} is listed twice in {label}.")
        seen.add(key)
        lines.append({"name": name, "quantity": quantity, "arena_id": arena_id})
    return lines


def _key(payload: Dict[str, Any]) -> Tuple[str, str, str, str]:
    return (
        _exact(payload.get("deck"), "Your deck"),
        _exact(payload.get("opponent"), "The opponent deck"),
        _choice(payload.get("kind"), "kind", KINDS),
        _choice(payload.get("side"), "side", SIDES),
    )


def clean_plan(payload: Dict[str, Any]) -> Dict[str, Any]:
    """A save request as stored, or ``PlanRefused`` (400) for anything out of
    bounds: deck and opponent 1–200 characters, ``kind`` and ``side`` from
    their lists, 1–60 copies a line, at most 40 lines a side, no card on both
    sides, a note of at most 2,000 characters."""
    deck, opponent, kind, side = _key(payload)
    note_value = payload.get("note")
    if note_value is not None and not isinstance(note_value, str):
        raise PlanRefused(400, "The note must be text.")
    note = (note_value or "").strip()
    if len(note) > MAX_NOTE_LENGTH:
        raise PlanRefused(400, f"The note can be at most {MAX_NOTE_LENGTH} characters.")
    deck_id = payload.get("deck_id")
    if deck_id is not None:
        deck_id = _text(deck_id, "deck_id", required=False) or None
    base = payload.get("base_main_count")
    if base is not None and (
        isinstance(base, bool) or not isinstance(base, int) or not 0 <= base <= 250
    ):
        raise PlanRefused(400, "base_main_count must be a whole number from 0 to 250.")
    digest = payload.get("decklist_digest")
    if digest is not None:
        digest = _text(digest, "decklist_digest", required=False, limit=MAX_DIGEST_LENGTH) or None
    cards_in = _lines(payload.get("cards_in"), "In")
    cards_out = _lines(payload.get("cards_out"), "Out")
    both = {line["name"].casefold() for line in cards_in} & {
        line["name"].casefold() for line in cards_out
    }
    if both:
        name = next(line["name"] for line in cards_in if line["name"].casefold() in both)
        raise PlanRefused(400, f"{name} cannot be both in and out.")
    return {
        "deck": deck,
        "opponent": opponent,
        "kind": kind,
        "side": side,
        "deck_id": deck_id,
        "note": note or None,
        "base_main_count": base,
        "decklist_digest": digest,
        "cards_in": cards_in,
        "cards_out": cards_out,
    }


# --- writing -------------------------------------------------------------------


def _now() -> str:
    # To the microsecond: the overlay's memo key reads the newest save.
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


_generation = 0
_generation_lock = threading.Lock()


def generation() -> int:
    """Plan writes made by this process (the overlay's memo key)."""
    return _generation


def _note_written() -> None:
    global _generation
    with _generation_lock:
        _generation += 1


def _write(db_path: Path, work: Any) -> Any:
    """Run ``work(conn)`` in one immediate transaction under ``WRITE_LOCK``."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise PlanRefused(404, f"Dashboard database not found: {db_path}")
    with WRITE_LOCK:
        conn = sqlite3.connect(db_path, timeout=5.0)
        try:
            conn.execute("PRAGMA busy_timeout = 5000")
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                raise PlanRefused(503, "The database is busy. Try again in a moment.") from exc
            try:
                result = work(conn)
            except BaseException:
                conn.rollback()
                raise
            conn.commit()
            return result
        finally:
            conn.close()


def _insert_cards(conn: sqlite3.Connection, plan_id: int, plan: Dict[str, Any]) -> None:
    rows = [
        (plan_id, direction, position, line["name"], line["quantity"], line["arena_id"])
        for direction, key in (("in", "cards_in"), ("out", "cards_out"))
        for position, line in enumerate(plan[key])
    ]
    conn.executemany(
        f"INSERT INTO {CARDS_TABLE} (plan_id, direction, position, display_name, quantity, "
        "arena_id) VALUES (?, ?, ?, ?, ?, ?)",
        rows,
    )


def save_plan(db_path: Path, payload: Any) -> Dict[str, Any]:
    """Store a whole plan (``clean_plan``), replacing the one with its key, or
    the one saved for its Arena deck id under another name (which then takes
    the new name). Its lines are replaced in the same transaction. Returns
    the plan as stored."""
    if not isinstance(payload, dict):
        raise PlanRefused(400, "Body must be a JSON object.")
    plan = clean_plan(payload)

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        if not table_ready(conn):
            raise PlanRefused(409, NOT_READY)
        if payload.get("check_suggestion") is True:
            from .dashboard import _table_columns
            from .matchup_sideboard import _newest_decklist

            deck = _newest_decklist(
                conn, plan["deck"], "deck_id" in _table_columns(conn, "participants")
            )
            if not deck.get("digest") or deck["digest"] != plan["decklist_digest"]:
                raise PlanRefused(
                    409, "The list changed. Reopen the guide and edit the suggestion."
                )
            totals = []
            for direction, zone in (("cards_in", "sideboard"), ("cards_out", "main")):
                pool = {line["name"]: line["quantity"] for line in deck[zone]}
                for line in plan[direction]:
                    if line["quantity"] > pool.get(line["name"], 0):
                        raise PlanRefused(409, "Check the available copies in Edit first.")
                totals.append(sum(line["quantity"] for line in plan[direction]))
            if not totals[0] or totals[0] != totals[1]:
                raise PlanRefused(409, "Check the swap totals in Edit first.")
        now = _now()
        row = _find_row(
            conn, plan["deck"], plan["opponent"], plan["kind"], plan["side"], plan["deck_id"]
        )
        if "expected_updated_at" in payload and payload["expected_updated_at"] != (
            row[-1] if row else None
        ):
            raise PlanRefused(409, "Your plan changed. Reopen the review to compare it again.")
        values = (
            plan["deck"],
            plan["opponent"],
            plan["kind"],
            plan["side"],
            plan["deck_id"],
            plan["note"],
            plan["base_main_count"],
            plan["decklist_digest"],
        )
        if row is None:
            plan_id = conn.execute(
                f"INSERT INTO {PLANS_TABLE} (own_deck, opponent, opponent_kind, side, "
                "own_deck_id, note, base_main_count, decklist_digest, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (*values, now, now),
            ).lastrowid
        else:
            plan_id = int(row[0])
            conn.execute(
                f"UPDATE {PLANS_TABLE} SET own_deck = ?, opponent = ?, opponent_kind = ?, "
                "side = ?, own_deck_id = COALESCE(?, own_deck_id), note = ?, "
                "base_main_count = ?, decklist_digest = ?, updated_at = ? WHERE id = ?",
                (*values, now, plan_id),
            )
            conn.execute(f"DELETE FROM {CARDS_TABLE} WHERE plan_id = ?", (plan_id,))
        _insert_cards(conn, int(plan_id), plan)
        saved = conn.execute(
            f"SELECT {_PLAN_COLUMNS} FROM {PLANS_TABLE} WHERE id = ?", (plan_id,)
        ).fetchone()
        return _plan_body(conn, saved)

    try:
        return _write(db_path, work)
    finally:
        _note_written()


def remove_plan(db_path: Path, payload: Any) -> Dict[str, Any]:
    """Delete one plan by key, with its lines. 404 when there is none."""
    if not isinstance(payload, dict):
        raise PlanRefused(400, "Body must be a JSON object.")
    deck, opponent, kind, side = _key(payload)

    def work(conn: sqlite3.Connection) -> Dict[str, Any]:
        if not table_ready(conn):
            raise PlanRefused(409, NOT_READY)
        row = _find_row(conn, deck, opponent, kind, side)
        if row is None:
            raise PlanRefused(404, f"No plan for {deck} against {opponent}.")
        conn.execute(f"DELETE FROM {CARDS_TABLE} WHERE plan_id = ?", (row[0],))
        conn.execute(f"DELETE FROM {PLANS_TABLE} WHERE id = ?", (row[0],))
        return {"removed": True}

    try:
        return _write(db_path, work)
    finally:
        _note_written()


def merge_plans(conn: sqlite3.Connection, schema: str) -> int:
    """Add the plans of the attached database ``schema`` (a backup being
    merged) that this one lacks, inside the caller's transaction. A plan
    whose key this database already holds is left out: the local plan wins.
    Returns the plans added. Nothing happens unless both databases have the
    tables."""
    if not table_ready(conn) or not table_ready(conn, schema):
        return 0
    added = 0
    incoming = conn.execute(
        f"SELECT {_PLAN_COLUMNS} FROM {schema}.{PLANS_TABLE} ORDER BY id"
    ).fetchall()
    for row in incoming:
        src_id, deck, deck_id, opponent, kind, side = row[:6]
        if not deck or not opponent:
            continue
        kind = kind or "group"
        side = side or "any"
        if (
            conn.execute(
                f"SELECT 1 FROM main.{PLANS_TABLE} WHERE own_deck = ? AND opponent = ? "
                "AND opponent_kind = ? AND side = ?",
                (deck, opponent, kind, side),
            ).fetchone()
            is not None
        ):
            continue
        plan_id = conn.execute(
            f"INSERT INTO main.{PLANS_TABLE} (own_deck, opponent, opponent_kind, side, "
            "own_deck_id, note, base_main_count, decklist_digest, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (deck, opponent, kind, side, deck_id, *row[6:]),
        ).lastrowid
        conn.execute(
            f"INSERT OR IGNORE INTO main.{CARDS_TABLE} (plan_id, direction, position, "
            "display_name, quantity, arena_id) "
            f"SELECT ?, direction, position, display_name, quantity, arena_id "
            f"FROM {schema}.{CARDS_TABLE} WHERE plan_id = ?",
            (plan_id, src_id),
        )
        added += 1
    return added


# --- HTTP ----------------------------------------------------------------------

POST_PATHS = ("/api/sideboard-plans", "/api/sideboard-plans/remove")


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, Dict[str, Any]]]:
    """``GET /api/sideboard-plans?group=<group>[&deck=][&deck_id=]``: one plan
    (``plan``), or every plan against the group without ``deck`` (``plans``).
    Read-only; ``ready`` is false without the tables."""
    if path != "/api/sideboard-plans":
        return None
    group = " ".join(str((query.get("group") or [""])[0]).split())
    if not group:
        return 400, {"error": "Missing required query parameter: group"}
    deck = (query.get("deck") or [""])[0]
    deck_id = (query.get("deck_id") or [""])[0] or None
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        return 404, {"error": f"Dashboard database not found: {db_path}"}
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    conn = sqlite3.connect(db_uri, uri=True)
    try:
        conn.execute("PRAGMA query_only = ON")
        ready = table_ready(conn)
        if not deck:
            return 200, {"ready": ready, "plans": plans_against(conn, group) if ready else []}
        plan = read_plan(conn, deck, group, deck_id=deck_id) if ready else None
        return 200, {"ready": ready, "plan": plan}
    finally:
        conn.close()


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    """Save or remove, as (status, body); None for another path."""
    if path not in POST_PATHS:
        return None
    try:
        if path == "/api/sideboard-plans":
            return 200, {"ready": True, "plan": save_plan(db_path, payload)}
        return 200, remove_plan(db_path, payload)
    except PlanRefused as exc:
        return exc.status, {"error": exc.message}
