"""The Review page's storage: why the player says a game went the way it did.

Three tables, added by migration 46 and the schema baseline:

- ``game_reasons``: the reasons picked for a game, ``PRIMARY KEY (game_id,
  reason)``, ``reason`` folding ASCII case (``NOCASE``). A game has zero or
  more. A reset deletes them (``RESET_TABLES``).
- ``game_review_state``: the per-game "Nothing to learn" flag. Not a reason:
  picking a reason clears it. A reset deletes it.
- ``review_reasons``: the player's own reasons (1 to 30 printable characters,
  unique once case, spaces and punctuation are set aside), offered after the
  starters; ``hidden`` keeps one on the games that have it but no longer
  offers it; ``side`` (migration 47) says which games offer it: ``loss``,
  ``win`` or ``both`` (a row from before the column is ``loss``). A reset
  keeps them (``RESET_KEPT_TABLES``).

A loss offers the loss starters (``STARTER_REASONS``), a win the win starters
(``WIN_STARTER_REASONS``); both are constants, never stored. A draw takes no
reason. Without the ``side`` column every own reason is a loss reason and a
win offers the win starters alone (an own reason cannot be added from a win
until the tracker has opened the database).
Rows of a game that is later deleted are left behind and never counted:
every reader joins through ``games``. The dashboard never migrates: without
the tables readers answer ``ready: false`` and every write 409. Writes hold
``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE`` (503 when busy). A
backup merge adds what the backup has and this database lacks, the local
row winning (``merge_review``).
"""

from __future__ import annotations

import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from .game_derived import WRITE_LOCK

REASONS_TABLE = "game_reasons"
STATE_TABLE = "game_review_state"
OWN_TABLE = "review_reasons"
TABLES = (REASONS_TABLE, STATE_TABLE, OWN_TABLE)

#: The reasons every loss offers, in this order. Sideboarding only on
#: best-of-three games (``BO3_ONLY``).
LOSS_STARTER_REASONS = STARTER_REASONS = (
    "Misplay",
    "Missed lethal",
    "Bad keep",
    "Mana screw",
    "Flood",
    "Bad matchup",
    "Unlucky",
    "Tilted",
    "Sideboarding",
)
#: The reasons every win offers, in this order. The tracker suggests none on
#: a win: it cannot see the opponent's draws.
WIN_STARTER_REASONS = (
    "Played well",
    "Great win",
    "Good matchup",
    "Got lucky",
    "Opponent misplayed",
    "Opponent mana trouble",
    "Sideboarding",
)
BO3_ONLY = frozenset({"Sideboarding"})
#: The sides a reason is offered on, and the game outcome each side is for.
LOSS = "loss"
WIN = "win"
BOTH = "both"
SIDES = (LOSS, WIN)
SIDE_OF_OUTCOME = {"loss": LOSS, "win": WIN}
PLURAL = {LOSS: "losses", WIN: "wins"}
SIDE_COLUMN = "side"
#: The starter the tracker's own verdict suggests, by draw status.
SUGGESTED_BY_STATUS = {"flood": "Flood", "screw": "Mana screw"}

MAX_LABEL_LENGTH = 30
MAX_OWN_REASONS = 50
MAX_BULK_GAMES = 500
MAX_TAGS = 50
MAX_TAG_LENGTH = 40
MAX_ID_LENGTH = 200
#: How long a write waits for the database before answering 503.
WRITE_WAIT_SECONDS = 5.0

NOT_READY = "This database has no review tables yet. Open the tracker once, then try again."

SCHEMA_STATEMENTS = (
    """
    CREATE TABLE IF NOT EXISTS game_reasons (
        game_id TEXT NOT NULL,
        reason TEXT NOT NULL COLLATE NOCASE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (game_id, reason)
    )
    """,
    # Reading by reason (counts per reason over a period).
    "CREATE INDEX IF NOT EXISTS idx_game_reasons_reason ON game_reasons(reason)",
    """
    CREATE TABLE IF NOT EXISTS game_review_state (
        game_id TEXT PRIMARY KEY,
        nothing_to_learn INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS review_reasons (
        id INTEGER PRIMARY KEY,
        label TEXT NOT NULL COLLATE NOCASE UNIQUE,
        hidden INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    )
    """,
)
#: Migration 47 and the baseline: which games offer an own reason.
SIDE_COLUMN_SQL = "TEXT NOT NULL DEFAULT 'loss'"


class ReviewRefused(Exception):
    """A write refused with an HTTP status and a message the page shows."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def create_tables(conn: sqlite3.Connection) -> None:
    """Migration 46 and the schema baseline (each statement is idempotent)."""
    for statement in SCHEMA_STATEMENTS:
        conn.execute(statement)


def add_side_column(conn: sqlite3.Connection) -> None:
    """Migration 47 and the baseline: ``review_reasons.side``, every existing
    own reason a loss reason. Idempotent; nothing without the table."""
    columns = {str(row[1]) for row in conn.execute(f"PRAGMA table_info({OWN_TABLE})")}
    if columns and SIDE_COLUMN not in columns:
        conn.execute(f"ALTER TABLE {OWN_TABLE} ADD COLUMN {SIDE_COLUMN} {SIDE_COLUMN_SQL}")


def has_sides(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when the own reasons carry their side (migration 47)."""
    try:
        return any(
            str(row[1]) == SIDE_COLUMN
            for row in conn.execute(f"PRAGMA {schema}.table_info({OWN_TABLE})")
        )
    except sqlite3.Error:
        return False


def tables_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when all three tables exist."""
    try:
        found = {
            str(row[0])
            for row in conn.execute(
                f"SELECT name FROM {schema}.sqlite_master WHERE type = 'table' "
                "AND name IN (?, ?, ?)",
                TABLES,
            )
        }
    except sqlite3.Error:
        return False
    return found == set(TABLES)


def _in_chunks(values: Iterable[Any]) -> Iterable[Tuple[str, List[Any]]]:
    from . import dashboard

    return dashboard._in_chunks(values)


# --- labels --------------------------------------------------------------------


def fold(text: Any) -> str:
    """A label or tag set to its letters and digits, without case: the key two
    spellings share when they mean the same reason ("mana screw", "MANASCREW")."""
    return "".join(ch for ch in str(text or "").casefold() if ch.isalnum())


def clean_label(value: Any) -> str:
    """An own reason as stored: trimmed, spaces collapsed, 1 to 30 printable
    characters with a letter or digit, or ``ReviewRefused`` (400)."""
    if not isinstance(value, str):
        raise ReviewRefused(400, "A reason must be text.")
    text = " ".join(value.split())
    if not text:
        raise ReviewRefused(400, "A reason needs a word.")
    if len(text) > MAX_LABEL_LENGTH:
        raise ReviewRefused(400, f"A reason can be at most {MAX_LABEL_LENGTH} characters.")
    if not text.isprintable():
        raise ReviewRefused(400, "A reason can hold only printable characters.")
    if not fold(text):
        raise ReviewRefused(400, "A reason needs a letter or a digit.")
    return text


STARTERS = {LOSS: LOSS_STARTER_REASONS, WIN: WIN_STARTER_REASONS}
_STARTER_BY_SIDE = {
    side: {fold(label): label for label in labels} for side, labels in STARTERS.items()
}
#: Every starter of either side: never stored as an own reason.
_STARTER_BY_FOLD = {**_STARTER_BY_SIDE[WIN], **_STARTER_BY_SIDE[LOSS]}


def clean_side(value: Any) -> str:
    """``loss`` (the default) or ``win``, else ``ReviewRefused`` (400)."""
    if value is None:
        return LOSS
    if value not in SIDES:
        raise ReviewRefused(400, "side must be loss or win.")
    return str(value)


def starter_for(label: Any, side: str = LOSS) -> Optional[str]:
    """The starter reason of ``side`` a label is (by ``fold``), or None."""
    return _STARTER_BY_SIDE[side].get(fold(label))


def offered_on(stored_side: Any, side: str) -> bool:
    """Whether an own reason of ``stored_side`` is offered on ``side``'s games."""
    return (stored_side or LOSS) in (side, BOTH)


def own_reasons_with_sides(conn: sqlite3.Connection) -> List[Tuple[str, bool, str]]:
    """(label, hidden, side) of the player's own reasons, oldest first; every
    one a loss reason without the side column."""
    if not tables_ready(conn):
        return []
    side = SIDE_COLUMN if has_sides(conn) else f"'{LOSS}'"
    return [
        (str(label), bool(hidden), str(stored or LOSS))
        for label, hidden, stored in conn.execute(
            f"SELECT label, hidden, {side} FROM {OWN_TABLE} ORDER BY created_at, id"
        )
    ]


def own_reasons(conn: sqlite3.Connection, side: Optional[str] = None) -> List[Tuple[str, bool]]:
    """(label, hidden) of the player's own reasons, oldest first: every one,
    or those offered on ``side``."""
    return [
        (label, hidden)
        for label, hidden, stored in own_reasons_with_sides(conn)
        if side is None or offered_on(stored, side)
    ]


def reason_options(conn: sqlite3.Connection, side: str = LOSS) -> List[Dict[str, Any]]:
    """The offer list of one side: its starters in order, then the player's
    own reasons offered there, oldest first (hidden ones included and marked)."""
    out = [
        {"label": label, "own": False, "hidden": False, "bo3_only": label in BO3_ONLY}
        for label in STARTERS[side]
    ]
    out += [
        {"label": label, "own": True, "hidden": hidden, "bo3_only": False}
        for label, hidden in own_reasons(conn, side)
    ]
    return out


def _resolve(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Optional[Tuple[str, bool]]:
    """(stored label, own) of the starter or own reason a label is on
    ``side``, or None."""
    starter = starter_for(label, side)
    if starter:
        return starter, False
    key = fold(label)
    for own, _hidden in own_reasons(conn, side):
        if fold(own) == key:
            return own, True
    return None


def _order_key(conn: sqlite3.Connection) -> Dict[str, int]:
    """One order for every reason: the loss starters, the win starters, then
    the own reasons oldest first. A loss's reasons keep the order they had."""
    labels = list(LOSS_STARTER_REASONS) + [
        label for label in WIN_STARTER_REASONS if label not in LOSS_STARTER_REASONS
    ]
    labels += [label for label, _hidden in own_reasons(conn)]
    order: Dict[str, int] = {}
    for label in labels:
        order.setdefault(fold(label), len(order))
    return order


# --- reading -------------------------------------------------------------------


def reasons_by_game(conn: sqlite3.Connection, game_ids: Iterable[Any]) -> Dict[str, List[str]]:
    """game id -> its picked reasons, in the offer list's order (a label no
    longer on the list last, by name). Empty without the tables."""
    ids = [str(game_id) for game_id in game_ids]
    if not ids or not tables_ready(conn):
        return {}
    order = _order_key(conn)
    found: Dict[str, List[str]] = {}
    for marks, chunk in _in_chunks(ids):
        for game_id, reason in conn.execute(
            f"SELECT game_id, reason FROM {REASONS_TABLE} WHERE game_id IN ({marks})", chunk
        ):
            found.setdefault(str(game_id), []).append(str(reason))
    for reasons in found.values():
        reasons.sort(key=lambda label: (order.get(fold(label), len(order)), label.casefold()))
    return found


def nothing_to_learn(conn: sqlite3.Connection, game_ids: Iterable[Any]) -> Set[str]:
    """The games among these flagged "Nothing to learn"."""
    ids = [str(game_id) for game_id in game_ids]
    if not ids or not tables_ready(conn):
        return set()
    found: Set[str] = set()
    for marks, chunk in _in_chunks(ids):
        found.update(
            str(row[0])
            for row in conn.execute(
                f"SELECT game_id FROM {STATE_TABLE} "
                f"WHERE nothing_to_learn = 1 AND game_id IN ({marks})",
                chunk,
            )
        )
    return found


def tags_with_reasons(tags: Sequence[str], reasons: Sequence[str]) -> List[str]:
    """A game's tags, then its picked reasons that no tag already says (by
    ``fold``): what the coach report and the AI prompts show as its tags.
    With no reasons, the tags exactly as given."""
    if not reasons:
        return list(tags)
    out = list(tags)
    seen = {fold(tag) for tag in tags}
    for reason in reasons:
        key = fold(reason)
        if key and key not in seen:
            out.append(reason)
            seen.add(key)
    return out


def game_fields(
    db_path: Path,
    game_id: str,
    draw_quality: Optional[Dict[str, Any]],
    outcome: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Game Detail's review fields (``reasons``, ``reason_options`` with
    ``suggested``, ``nothing_to_learn``), or None without the tables so the
    payload stays what it was. A win gets the win side's options and no
    suggestion; any other game the loss side's, as before."""
    side = WIN if outcome == "win" else LOSS
    db_uri = Path(db_path).expanduser().resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        if not tables_ready(conn):
            return None
        picked = reasons_by_game(conn, [game_id]).get(str(game_id), [])
        flagged = str(game_id) in nothing_to_learn(conn, [game_id])
        options = reason_options(conn, side)
    suggested = suggested_reasons(draw_quality or {}) if side == LOSS else []
    return {
        "reasons": picked,
        "reason_options": [
            {**option, "suggested": option["label"] in suggested} for option in options
        ],
        "nothing_to_learn": flagged,
    }


def draw_status(flags: Dict[str, Any]) -> str:
    """The pages' Draw Status (``ui/src/drawStatus.ts``): flood, then screw,
    then a land streak that was not flood, else normal."""
    if flags.get("is_flood"):
        return "flood"
    if flags.get("is_screw"):
        return "screw"
    if flags.get("is_land_streak"):
        return "streak"
    return "normal"


def suggested_for_status(status: str) -> List[str]:
    """The starter the tracker's verdict suggests (never picks): Mana screw
    for a Mana Screw game, Flood for a Flood game."""
    label = SUGGESTED_BY_STATUS.get(status)
    return [label] if label else []


def suggested_reasons(flags: Dict[str, Any]) -> List[str]:
    """``suggested_for_status`` of a draw-quality dict's flags."""
    return suggested_for_status(draw_status(flags))


# --- writing -------------------------------------------------------------------


def _now() -> str:
    """Local time, as games are stored."""
    return datetime.now().isoformat(timespec="seconds")


def _write(db_path: Path, work: Any) -> Any:
    """Run ``work(conn)`` in one immediate transaction under ``WRITE_LOCK``."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise ReviewRefused(404, f"Dashboard database not found: {db_path}")
    with WRITE_LOCK:
        conn = sqlite3.connect(db_path, timeout=WRITE_WAIT_SECONDS)
        try:
            conn.execute(f"PRAGMA busy_timeout = {int(WRITE_WAIT_SECONDS * 1000)}")
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                raise ReviewRefused(503, "The database is busy. Try again in a moment.") from exc
            try:
                if not tables_ready(conn):
                    raise ReviewRefused(409, NOT_READY)
                result = work(conn)
            except BaseException:
                conn.rollback()
                raise
            conn.commit()
            return result
        finally:
            conn.close()


def _game_id(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ReviewRefused(400, "game_id is required.")
    if len(value) > MAX_ID_LENGTH:
        raise ReviewRefused(400, "game_id is too long.")
    return value


def _flag(value: Any, label: str) -> bool:
    if not isinstance(value, bool):
        raise ReviewRefused(400, f"{label} must be true or false.")
    return value


def _game(conn: sqlite3.Connection, game_id: str) -> Tuple[Optional[str], int]:
    row = conn.execute(
        "SELECT g.outcome, COALESCE(m.best_of, 1) FROM games g "
        "LEFT JOIN matches m ON m.id = g.match_id WHERE g.id = ?",
        (game_id,),
    ).fetchone()
    if row is None:
        raise ReviewRefused(404, f"No recorded game for id: {game_id}")
    return row[0], int(row[1] or 1)


def _game_state(conn: sqlite3.Connection, game_id: str) -> Dict[str, Any]:
    reasons = reasons_by_game(conn, [game_id]).get(game_id, [])
    flagged = game_id in nothing_to_learn(conn, [game_id])
    noted = False
    if conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'game_annotations'"
    ).fetchone():
        noted = (
            conn.execute(
                "SELECT 1 FROM game_annotations WHERE game_id = ? "
                "AND (COALESCE(note, '') != '' OR COALESCE(tags, '') != '')",
                (game_id,),
            ).fetchone()
            is not None
        )
    from .replay_bookmarks import has_bookmark

    return {
        "game_id": game_id,
        "reasons": reasons,
        "nothing_to_learn": flagged,
        # A bookmark reviews a game as a note does.
        "reviewed": bool(reasons or flagged or noted or has_bookmark(conn, game_id)),
    }


def _set_nothing(conn: sqlite3.Connection, game_ids: Sequence[str], on: bool) -> None:
    if on:
        now = _now()
        conn.executemany(
            f"INSERT INTO {STATE_TABLE} (game_id, nothing_to_learn, updated_at) VALUES (?, 1, ?) "
            "ON CONFLICT(game_id) DO UPDATE SET nothing_to_learn = 1, updated_at = excluded.updated_at",
            [(game_id, now) for game_id in game_ids],
        )
    else:
        for marks, chunk in _in_chunks(game_ids):
            conn.execute(f"DELETE FROM {STATE_TABLE} WHERE game_id IN ({marks})", chunk)


def set_game_review(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/game/reasons``: one of
    ``{game_id, reason, on}`` (pick or unpick one reason),
    ``{game_id, nothing_to_learn}`` (the flag), or
    ``{game_ids: [...], nothing_to_learn: true}`` (the quick concessions or
    quick wins row). Picking needs a loss and a loss reason, or a win and a
    win reason (and a best-of-three game for Sideboarding), and clears the
    flag; marking needs a loss or a win; unpicking and clearing work on any
    recorded game."""
    if not isinstance(payload, dict):
        raise ReviewRefused(400, "Body must be a JSON object.")
    if "game_ids" in payload:
        return _set_nothing_bulk(db_path, payload)
    game_id = _game_id(payload.get("game_id"))
    if "nothing_to_learn" in payload and "reason" not in payload:
        on = _flag(payload.get("nothing_to_learn"), "nothing_to_learn")

        def flag(conn: sqlite3.Connection) -> Dict[str, Any]:
            outcome, _best_of = _game(conn, game_id)
            if on and outcome not in SIDE_OF_OUTCOME:
                raise ReviewRefused(400, "Only a loss or a win can be marked nothing to learn.")
            _set_nothing(conn, [game_id], on)
            return _game_state(conn, game_id)

        return _write(db_path, flag)
    if not isinstance(payload.get("reason"), str):
        raise ReviewRefused(400, "Send a reason with on, or nothing_to_learn.")
    label = clean_label(payload["reason"])
    on = _flag(payload.get("on"), "on")

    def pick(conn: sqlite3.Connection) -> Dict[str, Any]:
        outcome, best_of = _game(conn, game_id)
        if not on:
            conn.execute(
                f"DELETE FROM {REASONS_TABLE} WHERE game_id = ? AND reason = ?",
                (game_id, label),
            )
            # A label no longer on the list (or spelled another way) goes too.
            key = fold(label)
            for (stored,) in conn.execute(
                f"SELECT reason FROM {REASONS_TABLE} WHERE game_id = ?", (game_id,)
            ).fetchall():
                if fold(stored) == key:
                    conn.execute(
                        f"DELETE FROM {REASONS_TABLE} WHERE game_id = ? AND reason = ?",
                        (game_id, stored),
                    )
            return _game_state(conn, game_id)
        side = SIDE_OF_OUTCOME.get(str(outcome))
        if side is None:
            raise ReviewRefused(400, "Reasons are for losses and wins.")
        resolved = _resolve(conn, label, side)
        if resolved is None:
            other = WIN if side == LOSS else LOSS
            if _resolve(conn, label, other) is not None:
                raise ReviewRefused(
                    400, f"{label} is a reason for {PLURAL[other]}, not {PLURAL[side]}."
                )
            raise ReviewRefused(400, f"{label} is not one of your reasons. Add it first.")
        stored, _own = resolved
        if stored in BO3_ONLY and best_of < 3:
            raise ReviewRefused(400, f"{stored} is only for best-of-three games.")
        conn.execute(
            f"INSERT OR IGNORE INTO {REASONS_TABLE} (game_id, reason, created_at) VALUES (?, ?, ?)",
            (game_id, stored, _now()),
        )
        _set_nothing(conn, [game_id], False)
        return _game_state(conn, game_id)

    return _write(db_path, pick)


def _set_nothing_bulk(db_path: Path, payload: Dict[str, Any]) -> Dict[str, Any]:
    ids = payload.get("game_ids")
    if not isinstance(ids, list) or not ids:
        raise ReviewRefused(400, "game_ids must be a list of game ids.")
    if len(ids) > MAX_BULK_GAMES:
        raise ReviewRefused(400, f"At most {MAX_BULK_GAMES} games at once.")
    game_ids = list(dict.fromkeys(_game_id(value) for value in ids))
    if payload.get("nothing_to_learn") is not True:
        raise ReviewRefused(400, "The list form only marks nothing_to_learn: true.")

    def mark(conn: sqlite3.Connection) -> Dict[str, Any]:
        outcomes: Dict[str, Any] = {}
        for marks, chunk in _in_chunks(game_ids):
            for game_id, outcome in conn.execute(
                f"SELECT id, outcome FROM games WHERE id IN ({marks})", chunk
            ):
                outcomes[str(game_id)] = outcome
        missing = [game_id for game_id in game_ids if game_id not in outcomes]
        if missing:
            raise ReviewRefused(404, f"No recorded game for id: {missing[0]}")
        if any(outcome not in SIDE_OF_OUTCOME for outcome in outcomes.values()):
            raise ReviewRefused(400, "Only losses and wins can be marked nothing to learn.")
        _set_nothing(conn, game_ids, True)
        return {"updated": len(game_ids), "game_ids": game_ids}

    return _write(db_path, mark)


def _add_own(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Tuple[str, bool]:
    """The reason a label is on ``side``, adding it as an own reason when it
    is neither a starter nor one already (an existing hidden one is shown
    again; one of the other side becomes ``both``). Returns (stored label,
    created). A win's own reason needs the side column (409 without it);
    the other side's starter is refused (400)."""
    starter = starter_for(label, side)
    if starter:
        return starter, False
    sides = has_sides(conn)
    if side != LOSS and not sides:
        raise ReviewRefused(
            409, "Restart the tracker to add reasons of your own on wins: it updates your database."
        )
    key = fold(label)
    for own, _hidden, stored_side in own_reasons_with_sides(conn):
        if fold(own) == key:
            if sides and not offered_on(stored_side, side):
                conn.execute(
                    f"UPDATE {OWN_TABLE} SET hidden = 0, {SIDE_COLUMN} = ? WHERE label = ?",
                    (BOTH, own),
                )
            else:
                conn.execute(f"UPDATE {OWN_TABLE} SET hidden = 0 WHERE label = ?", (own,))
            return own, False
    other = starter_for(label, WIN if side == LOSS else LOSS)
    if other:
        raise ReviewRefused(
            400, f"{other} is a reason for {PLURAL[WIN if side == LOSS else LOSS]}."
        )
    count = conn.execute(f"SELECT COUNT(*) FROM {OWN_TABLE}").fetchone()[0]
    if count >= MAX_OWN_REASONS:
        raise ReviewRefused(400, f"You can have at most {MAX_OWN_REASONS} reasons of your own.")
    if sides:
        conn.execute(
            f"INSERT INTO {OWN_TABLE} (label, hidden, created_at, {SIDE_COLUMN}) VALUES (?, 0, ?, ?)",
            (label, _now(), side),
        )
    else:
        conn.execute(
            f"INSERT INTO {OWN_TABLE} (label, hidden, created_at) VALUES (?, 0, ?)",
            (label, _now()),
        )
    return label, True


def _option(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Dict[str, Any]:
    return next(
        option
        for option in reason_options(conn, side)
        if option["label"].casefold() == label.casefold()
    )


def save_own_reason(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/review/reasons``: ``{label}`` adds an own reason (a label
    that is a starter, or an own reason already, is that reason);
    ``{label, hidden}`` hides or shows an own reason (404 when there is none,
    400 for a starter). ``side`` (``loss``, the default, or ``win``) is the
    side the page is on: a new reason is offered there, one of the other
    side becomes offered on both, and the answer's lists are that side's."""
    if not isinstance(payload, dict):
        raise ReviewRefused(400, "Body must be a JSON object.")
    label = clean_label(payload.get("label"))
    side = clean_side(payload.get("side"))
    if "hidden" in payload:
        hidden = _flag(payload.get("hidden"), "hidden")

        def hide(conn: sqlite3.Connection) -> Dict[str, Any]:
            resolved = _resolve(conn, label, side)
            if resolved is None:
                raise ReviewRefused(404, f"{label} is not one of your reasons.")
            stored, own = resolved
            if not own:
                raise ReviewRefused(400, f"{stored} is a starter reason and is always offered.")
            conn.execute(
                f"UPDATE {OWN_TABLE} SET hidden = ? WHERE label = ?", (int(hidden), stored)
            )
            return {
                "reason": _option(conn, stored, side),
                "created": False,
                "reasons": reason_options(conn, side),
            }

        return _write(db_path, hide)

    def add(conn: sqlite3.Connection) -> Dict[str, Any]:
        stored, created = _add_own(conn, label, side)
        return {
            "reason": _option(conn, stored, side),
            "created": created,
            "reasons": reason_options(conn, side),
        }

    return _write(db_path, add)


def _clean_tags(value: Any) -> List[str]:
    if not isinstance(value, list) or not value:
        raise ReviewRefused(400, "tags must be a list of your older tags.")
    if len(value) > MAX_TAGS:
        raise ReviewRefused(400, f"At most {MAX_TAGS} tags at once.")
    tags: List[str] = []
    for item in value:
        if not isinstance(item, str) or not item.strip() or len(item) > MAX_TAG_LENGTH:
            raise ReviewRefused(400, f"Each tag is text of 1 to {MAX_TAG_LENGTH} characters.")
        if not fold(item):
            raise ReviewRefused(400, "A tag needs a letter or a digit.")
        tags.append(item.strip())
    return tags


def losses_with_tags(conn: sqlite3.Connection) -> List[Tuple[str, List[str]]]:
    """(game id, its tags) of every recorded loss with tags, newest first."""
    if not conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'game_annotations'"
    ).fetchone():
        return []
    rows = conn.execute(
        """
        SELECT a.game_id, a.tags FROM game_annotations a
        JOIN games g ON g.id = a.game_id
        WHERE g.outcome = 'loss' AND COALESCE(a.tags, '') != ''
        ORDER BY COALESCE(g.started_at, g.ended_at) DESC, g.id DESC
        """
    ).fetchall()
    return [
        (str(game_id), [tag.strip() for tag in str(tags).split(",") if tag.strip()])
        for game_id, tags in rows
    ]


def reason_from_tags(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/review/reasons/from-tags`` ``{label, tags}``: "Add as a
    reason" for a group of older tags. The label is the starter or own reason
    it names, else a new own reason; every recorded loss holding one of the
    tags (by ``fold``) gets it, and its nothing-to-learn flag is cleared. The
    games are found here, never taken from the request. The tags themselves
    are never changed."""
    if not isinstance(payload, dict):
        raise ReviewRefused(400, "Body must be a JSON object.")
    label = clean_label(payload.get("label"))
    wanted = {fold(tag) for tag in _clean_tags(payload.get("tags"))}

    def accept(conn: sqlite3.Connection) -> Dict[str, Any]:
        stored, created = _add_own(conn, label)
        games = [
            game_id
            for game_id, tags in losses_with_tags(conn)
            if any(fold(tag) in wanted for tag in tags)
        ]
        now = _now()
        added = 0
        for game_id in games:
            added += conn.execute(
                f"INSERT OR IGNORE INTO {REASONS_TABLE} (game_id, reason, created_at) "
                "VALUES (?, ?, ?)",
                (game_id, stored, now),
            ).rowcount
        _set_nothing(conn, games, False)
        return {
            "reason": _option(conn, stored),
            "created": created,
            "games": len(games),
            "added": added,
            "reasons": reason_options(conn),
        }

    return _write(db_path, accept)


# --- backup merge --------------------------------------------------------------


def merge_review(conn: sqlite3.Connection, schema: str) -> Dict[str, int]:
    """Add the attached database ``schema``'s review rows this one lacks,
    inside the caller's transaction (``backup.merge_snapshot_into``, after the
    games are copied). Own reasons by label (``fold``; the local one, and its
    hidden state, wins; a reason on one side here and the other in the backup
    is offered on both), then picked reasons and flags of games this database
    holds (a union; the local flag wins). Nothing happens unless both
    databases have the tables. A database without the side column holds loss
    reasons."""
    counts = {"review_reasons": 0, "game_reasons": 0, "game_review_state": 0}
    if not tables_ready(conn) or not tables_ready(conn, schema):
        return counts
    sides_here = has_sides(conn)
    have = {fold(label): (label, stored) for label, _hidden, stored in own_reasons_with_sides(conn)}
    theirs = SIDE_COLUMN if has_sides(conn, schema) else f"'{LOSS}'"
    for label, hidden, created_at, side in conn.execute(
        f"SELECT label, hidden, created_at, {theirs} FROM {schema}.{OWN_TABLE} "
        "ORDER BY created_at, id"
    ).fetchall():
        key = fold(label)
        side = str(side or LOSS)
        if not key or key in _STARTER_BY_FOLD:
            continue
        if key in have:
            local, stored = have[key]
            if sides_here and stored != side and stored != BOTH:
                conn.execute(
                    f"UPDATE main.{OWN_TABLE} SET {SIDE_COLUMN} = ? WHERE label = ?",
                    (BOTH, local),
                )
                have[key] = (local, BOTH)
            continue
        if sides_here:
            conn.execute(
                f"INSERT OR IGNORE INTO main.{OWN_TABLE} (label, hidden, created_at, {SIDE_COLUMN}) "
                "VALUES (?, ?, ?, ?)",
                (label, int(hidden or 0), created_at, side if side in (LOSS, WIN, BOTH) else LOSS),
            )
        elif side == WIN:
            # No side column here: a win-only reason has nowhere to go yet.
            continue
        else:
            conn.execute(
                f"INSERT OR IGNORE INTO main.{OWN_TABLE} (label, hidden, created_at) "
                "VALUES (?, ?, ?)",
                (label, int(hidden or 0), created_at),
            )
        have[key] = (label, side)
        counts["review_reasons"] += 1
    counts["game_reasons"] = conn.execute(
        f"INSERT OR IGNORE INTO main.{REASONS_TABLE} (game_id, reason, created_at) "
        f"SELECT s.game_id, s.reason, s.created_at FROM {schema}.{REASONS_TABLE} s "
        "WHERE s.game_id IN (SELECT id FROM main.games)"
    ).rowcount
    counts["game_review_state"] = conn.execute(
        f"INSERT OR IGNORE INTO main.{STATE_TABLE} (game_id, nothing_to_learn, updated_at) "
        f"SELECT s.game_id, s.nothing_to_learn, s.updated_at FROM {schema}.{STATE_TABLE} s "
        "WHERE s.game_id IN (SELECT id FROM main.games)"
    ).rowcount
    return counts


# --- HTTP ----------------------------------------------------------------------

POST_PATHS = ("/api/game/reasons", "/api/review/reasons", "/api/review/reasons/from-tags")


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    """A review write as (status, body); None for another path."""
    handlers = {
        "/api/game/reasons": set_game_review,
        "/api/review/reasons": save_own_reason,
        "/api/review/reasons/from-tags": reason_from_tags,
    }
    handler = handlers.get(path)
    if handler is None:
        return None
    try:
        return 200, handler(db_path, payload)
    except ReviewRefused as exc:
        return exc.status, {"error": exc.message}
