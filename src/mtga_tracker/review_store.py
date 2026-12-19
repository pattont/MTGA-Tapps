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

A loss offers the built-in loss reasons (``STARTER_REASONS``), a win the
built-in win reasons (``WIN_STARTER_REASONS``); both are constants. A draw
takes no reason. Migration 51 lets the player edit every reason:

- ``review_reasons`` gains ``hidden_loss`` / ``hidden_win`` (the Shown switch
  of each side; an own reason is listed on both sides, off on a side it was
  never added to) and ``origin`` (``tags`` for one made from the old tags).
  ``hidden`` and ``side`` are kept in step for an older build.
- ``review_builtin_reasons``: one row per built-in reason the player changed
  (its name now, each side's switch, ``deleted``). No row, no change.
- ``review_reason_renames``: every rename (``to_label`` the new name) and
  delete (``to_label`` NULL), keyed by ``fold``, without chains: a backup
  merge reads picked reasons through it, so an old backup brings back
  neither an old name nor a deleted reason.

``catalog`` is the one list every reader takes its reasons from; the edits
to it (rename, delete, the switches) and the backup merge are in
``review_edits``. A database
without migration 51 reads as before (own reasons by ``hidden`` and ``side``)
and refuses edits to the list (409) until the tracker has opened it.
Rows of a game that is later deleted are left behind and never counted:
every reader joins through ``games``. The dashboard never migrates: without
the tables readers answer ``ready: false`` and every write 409. Writes hold
``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE`` (503 when busy). A
backup merge adds what the backup has and this database lacks, the local
row winning (``merge_review``).
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from .game_derived import WRITE_LOCK

REASONS_TABLE = "game_reasons"
STATE_TABLE = "game_review_state"
OWN_TABLE = "review_reasons"
TABLES = (REASONS_TABLE, STATE_TABLE, OWN_TABLE)
#: Migration 51: the built-in reasons the player changed, and the renames.
EDITS_TABLE = "review_builtin_reasons"
RENAMES_TABLE = "review_reason_renames"
EDIT_TABLES = (EDITS_TABLE, RENAMES_TABLE)


def _alphabetical(*labels: str) -> Tuple[str, ...]:
    """Labels in alphabetical order, case aside: the order the chips are offered in."""
    return tuple(sorted(labels, key=str.casefold))


#: The reasons every loss offers, in alphabetical order (``_alphabetical``).
#: Sideboarding only on best-of-three games (``BO3_ONLY``). An own reason a
#: starter now names (by ``fold``) is no longer offered beside it
#: (``own_reasons``); games keep it as picked.
LOSS_STARTER_REASONS = STARTER_REASONS = _alphabetical(
    "Misplay",
    "Play sequencing",
    "Attacks and blocks",
    "Use of removal",
    "Missed lethal",
    "Misclick",
    "Reading the opponent",
    "Mana management",
    "Card and life management",
    "Bad keep",
    "Mana screw",
    "Flood",
    "Bad matchup",
    "Unlucky",
    "Rushing",
    "Tilted",
    "Sideboarding",
)
#: The reasons every win offers, in alphabetical order. The tracker suggests
#: none on a win: it cannot see the opponent's draws. The loss starters that
#: name a part of the game, not a mistake, are offered here too.
WIN_STARTER_REASONS = _alphabetical(
    "Played well",
    "Play sequencing",
    "Attacks and blocks",
    "Use of removal",
    "Reading the opponent",
    "Mana management",
    "Card and life management",
    "Great win",
    "Good matchup",
    "Got lucky",
    "Opponent Early Concede",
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
#: Each side's Shown switch (migration 51), stored as its opposite.
HIDDEN_COLUMN = {LOSS: "hidden_loss", WIN: "hidden_win"}
#: ``review_reasons.origin`` of a reason made from the old free-text tags.
ORIGIN_TAGS = "tags"
#: ``game_annotations``: when a row's tags became reasons (NULL: not yet).
TAGS_MOVED_COLUMN = "tags_moved_at"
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
EDITS_NOT_READY = "Restart the tracker to edit your reasons: it updates your database."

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
#: Migration 51 and the baseline.
EDIT_SCHEMA_STATEMENTS = (
    f"""
    CREATE TABLE IF NOT EXISTS {EDITS_TABLE} (
        builtin TEXT PRIMARY KEY COLLATE NOCASE,
        label TEXT NOT NULL,
        hidden_loss INTEGER NOT NULL DEFAULT 0,
        hidden_win INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
    )
    """,
    f"""
    CREATE TABLE IF NOT EXISTS {RENAMES_TABLE} (
        from_key TEXT PRIMARY KEY,
        from_label TEXT NOT NULL,
        to_label TEXT,
        created_at TEXT NOT NULL
    )
    """,
)


class ReviewRefused(Exception):
    """A write refused with an HTTP status and a message the page shows
    (``extra``: more fields for the answer's body)."""

    def __init__(self, status: int, message: str, extra: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.extra = extra or {}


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


def _table_columns(conn: sqlite3.Connection, table: str, schema: str = "main") -> Set[str]:
    try:
        return {str(row[1]) for row in conn.execute(f"PRAGMA {schema}.table_info({table})")}
    except sqlite3.Error:
        return set()


def add_edit_tables(conn: sqlite3.Connection) -> None:
    """Migration 51 and the baseline: the built-in edits and renames tables,
    each own reason's per-side switches (filled from ``hidden`` and ``side``:
    hidden hides both sides, a loss reason is off on wins, a win reason off on
    losses), its ``origin``, and ``game_annotations.tags_moved_at``.
    Idempotent; a table that does not exist yet is left for its own migration."""
    for statement in EDIT_SCHEMA_STATEMENTS:
        conn.execute(statement)
    add_side_column(conn)
    columns = _table_columns(conn, OWN_TABLE)
    if columns and HIDDEN_COLUMN[LOSS] not in columns:
        for column in HIDDEN_COLUMN.values():
            conn.execute(f"ALTER TABLE {OWN_TABLE} ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            f"UPDATE {OWN_TABLE} SET "
            f"hidden_loss = CASE WHEN hidden != 0 OR {SIDE_COLUMN} = 'win' THEN 1 ELSE 0 END, "
            f"hidden_win = CASE WHEN hidden != 0 OR {SIDE_COLUMN} = 'loss' THEN 1 ELSE 0 END"
        )
    if columns and "origin" not in columns:
        conn.execute(f"ALTER TABLE {OWN_TABLE} ADD COLUMN origin TEXT")
    notes = _table_columns(conn, "game_annotations")
    if notes and TAGS_MOVED_COLUMN not in notes:
        conn.execute(f"ALTER TABLE game_annotations ADD COLUMN {TAGS_MOVED_COLUMN} TEXT")


def edits_ready(conn: sqlite3.Connection, schema: str = "main") -> bool:
    """True when the reasons can be edited (migration 51): the two tables and
    the own reasons' per-side switches."""
    try:
        found = {
            str(row[0])
            for row in conn.execute(
                f"SELECT name FROM {schema}.sqlite_master WHERE type = 'table' "
                "AND name IN (?, ?)",
                EDIT_TABLES,
            )
        }
    except sqlite3.Error:
        return False
    return found == set(EDIT_TABLES) and HIDDEN_COLUMN[LOSS] in _table_columns(
        conn, OWN_TABLE, schema
    )


def live_tags_sql(conn: sqlite3.Connection, alias: str = "a", schema: str = "main") -> str:
    """SQL for a ``game_annotations`` row's tags that are still tags: NULL once
    the row's tags became reasons (``tags_moved_at``), the column as it is on
    a database from before the conversion. ``alias`` may be empty."""
    column = f"{alias}.tags" if alias else "tags"
    if TAGS_MOVED_COLUMN not in _table_columns(conn, "game_annotations", schema):
        return column
    moved = f"{alias}.{TAGS_MOVED_COLUMN}" if alias else TAGS_MOVED_COLUMN
    return f"(CASE WHEN {moved} IS NULL THEN {column} END)"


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
#: Every built-in reason once, alphabetical, with the sides the code lists it on.
BUILTINS = _alphabetical(*{*LOSS_STARTER_REASONS, *WIN_STARTER_REASONS})
BUILTIN_SIDES = {
    label: tuple(side for side in SIDES if label in STARTERS[side]) for label in BUILTINS
}
_BUILTIN_BY_FOLD = {fold(label): label for label in BUILTINS}


def clean_side(value: Any) -> str:
    """``loss`` (the default) or ``win``, else ``ReviewRefused`` (400)."""
    if value is None:
        return LOSS
    if value not in SIDES:
        raise ReviewRefused(400, "side must be loss or win.")
    return str(value)


def other_side(side: str) -> str:
    return WIN if side == LOSS else LOSS


@dataclass(frozen=True)
class Reason:
    """One reason as the pages offer it. ``builtin`` is the built-in reason's
    name in the code (the key its edits and the tracker's suggestion go by),
    None for one of the player's own; ``sides`` the sides it is listed on."""

    label: str
    builtin: Optional[str]
    sides: Tuple[str, ...]
    hidden_loss: bool = False
    hidden_win: bool = False
    deleted: bool = False
    origin: Optional[str] = None

    @property
    def own(self) -> bool:
        return self.builtin is None

    @property
    def bo3_only(self) -> bool:
        return self.builtin in BO3_ONLY

    def hidden_on(self, side: str) -> bool:
        return self.hidden_loss if side == LOSS else self.hidden_win


def _own_rows(conn: sqlite3.Connection) -> List[Tuple[str, bool, bool, Optional[str]]]:
    """(label, hidden on losses, hidden on wins, origin) of the player's own
    reasons, alphabetical. Before migration 51 the switches are read from
    ``hidden`` and ``side`` (a row without a side is a loss reason)."""
    if not tables_ready(conn):
        return []
    columns = _table_columns(conn, OWN_TABLE)
    if HIDDEN_COLUMN[LOSS] in columns:
        fields = "hidden_loss, hidden_win, " + ("origin" if "origin" in columns else "NULL")
    else:
        side = SIDE_COLUMN if SIDE_COLUMN in columns else f"'{LOSS}'"
        fields = f"(hidden != 0 OR {side} = 'win'), (hidden != 0 OR {side} = 'loss'), NULL"
    return [
        (str(label), bool(hidden_loss), bool(hidden_win), origin)
        for label, hidden_loss, hidden_win, origin in conn.execute(
            f"SELECT label, {fields} FROM {OWN_TABLE} ORDER BY label COLLATE NOCASE, id"
        )
    ]


def _builtin_edits(conn: sqlite3.Connection) -> Dict[str, Tuple[str, bool, bool, bool]]:
    """built-in name -> (its name now, hidden on losses, hidden on wins,
    deleted) for the built-in reasons the player changed."""
    if not edits_ready(conn):
        return {}
    edits = {}
    for builtin, label, hidden_loss, hidden_win, deleted in conn.execute(
        f"SELECT builtin, label, hidden_loss, hidden_win, deleted FROM {EDITS_TABLE}"
    ):
        code = _BUILTIN_BY_FOLD.get(fold(builtin))
        if code:
            edits[code] = (str(label or code), bool(hidden_loss), bool(hidden_win), bool(deleted))
    return edits


def catalog(conn: sqlite3.Connection, include_deleted: bool = False) -> List[Reason]:
    """Every reason: the built-in ones as the player left them (alphabetical
    by their name now; a deleted one only with ``include_deleted``), then the
    player's own, alphabetical. An own reason is listed on both sides, except
    a side where a built-in reason has its name (by ``fold``): there the
    built-in one stands for it."""
    edits = _builtin_edits(conn)
    builtins = []
    taken: Dict[str, Set[str]] = {LOSS: set(), WIN: set()}
    for code in BUILTINS:
        label, hidden_loss, hidden_win, deleted = edits.get(code, (code, False, False, False))
        if deleted and not include_deleted:
            continue
        if not deleted:
            for side in BUILTIN_SIDES[code]:
                taken[side].add(fold(label))
        builtins.append(Reason(label, code, BUILTIN_SIDES[code], hidden_loss, hidden_win, deleted))
    builtins.sort(key=lambda reason: reason.label.casefold())
    own = []
    for label, hidden_loss, hidden_win, origin in _own_rows(conn):
        sides = tuple(side for side in SIDES if fold(label) not in taken[side])
        if sides:
            own.append(Reason(label, None, sides, hidden_loss, hidden_win, False, origin))
    return builtins + own


def reason_options(conn: sqlite3.Connection, side: str = LOSS) -> List[Dict[str, Any]]:
    """The offer list of one side: its built-in reasons, then the player's
    own, each alphabetical. ``hidden`` is that side's switch (a hidden reason
    stays on its games and is offered only where it is picked). A renamed
    built-in reason also says which one it is (``builtin``)."""
    out = []
    for reason in catalog(conn):
        if side not in reason.sides:
            continue
        option = {
            "label": reason.label,
            "own": reason.own,
            "hidden": reason.hidden_on(side),
            "bo3_only": reason.bo3_only,
        }
        if reason.builtin and reason.builtin != reason.label:
            option["builtin"] = reason.builtin
        out.append(option)
    return out


def _resolve(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Optional[Reason]:
    """The reason a label is on ``side`` (by ``fold``; a renamed built-in
    reason also by its built-in name), or None."""
    key = fold(label)
    renamed = None
    for reason in catalog(conn):
        if side not in reason.sides:
            continue
        if fold(reason.label) == key:
            return reason
        if reason.builtin and fold(reason.builtin) == key:
            renamed = reason
    return renamed


def _find(conn: sqlite3.Connection, label: str, side: Optional[str] = None) -> Optional[Reason]:
    """The reason a label is on ``side``, else on either side."""
    for candidate in [side] if side else []:
        found = _resolve(conn, label, candidate)
        if found:
            return found
    return _resolve(conn, label, LOSS) or _resolve(conn, label, WIN)


def _order_key(conn: sqlite3.Connection) -> Dict[str, int]:
    """One order for every reason: the built-in ones, then the player's own,
    each part alphabetical."""
    order: Dict[str, int] = {}
    for reason in catalog(conn):
        order.setdefault(fold(reason.label), len(order))
    return order


def suggestions(conn: sqlite3.Connection) -> Dict[str, str]:
    """Draw status -> the loss reason the tracker's verdict suggests (never
    picks), under the name the player gave it: Mana screw for a Mana Screw
    game, Flood for a Flood game. A deleted reason, or one switched off on
    losses, is not suggested."""
    by_builtin = {reason.builtin: reason for reason in catalog(conn) if reason.builtin}
    out = {}
    for status, code in SUGGESTED_BY_STATUS.items():
        reason = by_builtin.get(code)
        if reason and not reason.hidden_loss:
            out[status] = reason.label
    return out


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
    ``fold``): what the deck report and the AI prompts show as its tags.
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
        suggest = suggestions(conn) if side == LOSS else {}
    suggested = [
        suggest[status] for status in [draw_status(draw_quality or {})] if status in suggest
    ]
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


def suggested_for_status(status: str, names: Optional[Dict[str, str]] = None) -> List[str]:
    """The reason the tracker's verdict suggests (never picks): Mana screw
    for a Mana Screw game, Flood for a Flood game. ``names`` is
    ``suggestions(conn)``, the reasons as the player left them; without it,
    the built-in names."""
    label = (SUGGESTED_BY_STATUS if names is None else names).get(status)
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
                f"AND (COALESCE(note, '') != '' OR COALESCE({live_tags_sql(conn, '')}, '') != '')",
                (game_id,),
            ).fetchone()
            is not None
        )
    from .replay_bookmarks import has_bookmark

    return {
        "game_id": game_id,
        "reasons": reasons,
        "nothing_to_learn": flagged,
        # Only a nonpending bookmark counts as a review.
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


def change_reason(conn: sqlite3.Connection, game_id: str, label: str, on: bool) -> None:
    """Apply one choice inside a dashboard or desktop review transaction."""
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
        return
    side = SIDE_OF_OUTCOME.get(str(outcome))
    if side is None:
        raise ReviewRefused(400, "Reasons are for losses and wins.")
    resolved = _resolve(conn, label, side)
    if resolved is None:
        other = other_side(side)
        if _resolve(conn, label, other) is not None:
            raise ReviewRefused(
                400, f"{label} is a reason for {PLURAL[other]}, not {PLURAL[side]}."
            )
        raise ReviewRefused(400, f"{label} is not one of your reasons. Add it first.")
    stored = resolved.label
    if resolved.bo3_only and best_of < 3:
        raise ReviewRefused(400, f"{stored} is only for best-of-three games.")
    conn.execute(
        f"INSERT OR IGNORE INTO {REASONS_TABLE} (game_id, reason, created_at) VALUES (?, ?, ?)",
        (game_id, stored, _now()),
    )
    _set_nothing(conn, [game_id], False)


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
        change_reason(conn, game_id, label, on)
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


# --- HTTP ----------------------------------------------------------------------

POST_PATHS = ("/api/game/reasons", "/api/review/reasons")
GET_PATH = "/api/review/reasons"


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    """A review write as (status, body); None for another path."""
    from .review_edits import save_own_reason

    handlers = {
        "/api/game/reasons": set_game_review,
        "/api/review/reasons": save_own_reason,
    }
    handler = handlers.get(path)
    if handler is None:
        return None
    try:
        return 200, handler(db_path, payload)
    except ReviewRefused as exc:
        return exc.status, {"error": exc.message, **exc.extra}


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, Dict[str, Any]]]:
    """``GET /api/review/reasons[?label=&side=]`` as (status, body); None for
    another path. Read-only, never cached."""
    if path != GET_PATH:
        return None
    from .review_edits import reasons_body

    label = (query.get("label") or [None])[0]
    side = (query.get("side") or [None])[0]
    try:
        return 200, reasons_body(db_path, label, side)
    except ReviewRefused as exc:
        return exc.status, {"error": exc.message}
