"""Editing the review reasons, and merging them from a backup.

``review_store`` holds the tables, the list (``catalog``) and the reasons
picked on a game. This module changes the list itself, for Settings → Review
reasons and the chip rows:

- a reason's Shown switch, per side (``_set_hidden``);
- adding one (``_add_own``): a new own reason, one switched on again, or a
  deleted built-in reason brought back;
- renaming (``_rename``): the reason's row, every game that has it and a
  rename rule; a name another reason has merges the two once confirmed;
- deleting (``_delete``): off the list and off its games, with Undo for
  ``UNDO_SECONDS`` (``_undo``; what was removed is kept in memory);
- Restore defaults for the built-in reasons (``restore_builtin_defaults``);
- the list with each reason's games (``reason_list``, ``reasons_body``);
- ``merge_review``, the backup merge.

Rename rules (``review_reason_renames``) never chain: what led to an old name
leads to the new one, and nothing leads away from a name a reason has. Every
change needs migration 54 (409 without it) and runs in ``review_store._write``
(``WRITE_LOCK`` + ``BEGIN IMMEDIATE``).
"""

from __future__ import annotations

import secrets
import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from .review_store import (
    _BUILTIN_BY_FOLD,
    BOTH,
    BUILTIN_SIDES,
    EDITS_NOT_READY,
    EDITS_TABLE,
    LOSS,
    MAX_LABEL_LENGTH,
    MAX_OWN_REASONS,
    ORIGIN_TAGS,
    OWN_TABLE,
    REASONS_TABLE,
    RENAMES_TABLE,
    SIDE_COLUMN,
    SIDE_OF_OUTCOME,
    STATE_TABLE,
    SUGGESTED_BY_STATUS,
    WIN,
    Reason,
    ReviewRefused,
    _flag,
    _now,
    _resolve,
    _table_columns,
    _write,
    catalog,
    clean_label,
    clean_side,
    independent,
    fold,
    has_sides,
    live_tags_sql,
    reason_options,
    tables_ready,
)

#: How long a deleted reason can be put back with Undo.
UNDO_SECONDS = 60.0


def _require_edits(conn: sqlite3.Connection) -> None:
    if not independent(conn):
        raise ReviewRefused(409, EDITS_NOT_READY)


def _save_edit(
    conn: sqlite3.Connection, side: str, code: str, label: str, hidden: bool, deleted: bool = False
) -> None:
    """Store only deviations from this outcome's built-in defaults."""
    if label == code and not hidden and not deleted:
        conn.execute(f"DELETE FROM {EDITS_TABLE} WHERE side=? AND builtin=?", (side, code))
        return
    conn.execute(
        f"INSERT OR REPLACE INTO {EDITS_TABLE} (side,builtin,label,hidden,deleted,updated_at) VALUES (?,?,?,?,?,?)",
        (side, code, label, int(hidden), int(deleted), _now()),
    )


def _set_hidden(conn: sqlite3.Connection, reason: Reason, hidden: bool) -> None:
    if reason.own:
        conn.execute(
            f"UPDATE {OWN_TABLE} SET hidden=? WHERE side=? AND label=?",
            (int(hidden), reason.side, reason.label),
        )
    else:
        _save_edit(conn, reason.side, str(reason.builtin), reason.label, hidden)


def renames(conn: sqlite3.Connection, side: str = LOSS) -> Dict[str, Optional[str]]:
    """Old names on one side, folded, to current labels or None for deletion."""
    return dict(
        conn.execute(f"SELECT from_key,to_label FROM {RENAMES_TABLE} WHERE side=?", (side,))
    )


def _drop_rule(conn: sqlite3.Connection, side: str, label: str) -> None:
    conn.execute(f"DELETE FROM {RENAMES_TABLE} WHERE side=? AND from_key=?", (side, fold(label)))


def _add_rule(conn: sqlite3.Connection, side: str, old: str, new: Optional[str]) -> None:
    """Flatten chains on this side alone, including spelling changes."""
    key = fold(old)
    if new is not None:
        _drop_rule(conn, side, new)
    for alias, target in renames(conn, side).items():
        if target is not None and fold(target) == key:
            conn.execute(
                f"UPDATE {RENAMES_TABLE} SET to_label=? WHERE side=? AND from_key=?",
                (new, side, alias),
            )
    if new is not None and fold(new) == key:
        return
    conn.execute(
        f"INSERT OR REPLACE INTO {RENAMES_TABLE} (side,from_key,from_label,to_label,created_at) VALUES (?,?,?,?,?)",
        (side, key, old, new, _now()),
    )


# Resolve the outcome from the game, also when an old backup has the same label.
_PICK = (
    "reason=? AND EXISTS (SELECT 1 FROM games g WHERE g.id=game_reasons.game_id AND g.outcome=?)"
)


def _move_picks(conn: sqlite3.Connection, side: str, old: str, new: str) -> None:
    if old == new:
        return
    # When a game already has both reasons, keep the destination and its timestamp.
    conn.execute(f"UPDATE OR IGNORE {REASONS_TABLE} SET reason=? WHERE {_PICK}", (new, old, side))
    if not conn.execute("SELECT ? = ? COLLATE NOCASE", (old, new)).fetchone()[0]:
        conn.execute(f"DELETE FROM {REASONS_TABLE} WHERE {_PICK}", (old, side))


def _pick_counts(conn: sqlite3.Connection) -> Dict[str, Dict[str, int]]:
    """``fold`` of a picked reason -> its losses and wins, over every recorded game."""
    counts: Dict[str, Dict[str, int]] = {}
    for reason, outcome, games in conn.execute(
        f"SELECT r.reason, g.outcome, COUNT(*) FROM {REASONS_TABLE} r "
        "JOIN games g ON g.id = r.game_id WHERE g.outcome IN ('loss', 'win') "
        "GROUP BY r.reason, g.outcome"
    ):
        entry = counts.setdefault(fold(reason), {LOSS: 0, WIN: 0})
        entry[SIDE_OF_OUTCOME[str(outcome)]] += int(games)
    return counts


def _back_to_review(conn: sqlite3.Connection, label: str, side: str) -> int:
    """The games whose only review mark is this reason: without it they are
    to review again."""
    notes = ""
    if _table_columns(conn, "game_annotations"):
        notes = (
            "AND NOT EXISTS (SELECT 1 FROM game_annotations a WHERE a.game_id = r.game_id "
            f"AND (COALESCE(a.note, '') != '' OR COALESCE({live_tags_sql(conn)}, '') != ''))"
        )
    from . import replay_bookmarks

    bookmarks = (
        f"AND NOT EXISTS (SELECT 1 FROM {replay_bookmarks.TABLE} b WHERE b.game_id = r.game_id "
        f"AND {replay_bookmarks.reviewed_sql(conn, 'b.')})"
        if replay_bookmarks.table_ready(conn)
        else ""
    )
    return int(
        conn.execute(
            f"""
            SELECT COUNT(*) FROM {REASONS_TABLE} r JOIN games g ON g.id = r.game_id
            WHERE r.reason = ? AND g.outcome = ?
              AND NOT EXISTS (SELECT 1 FROM {REASONS_TABLE} o
                              WHERE o.game_id = r.game_id AND o.reason != r.reason)
              AND NOT EXISTS (SELECT 1 FROM {STATE_TABLE} s
                              WHERE s.game_id = r.game_id AND s.nothing_to_learn = 1)
              {notes}
              {bookmarks}
            """,
            (label, side),
        ).fetchone()[0]
    )


def reason_list(conn: sqlite3.Connection) -> Dict[str, Any]:
    """Settings → Review reasons: every reason (deleted built-in ones too,
    marked), each with the games that have it."""
    ready = tables_ready(conn)
    counts = _pick_counts(conn) if ready else {}
    suggested = set(SUGGESTED_BY_STATUS.values())
    reasons = []
    own = 0
    for reason in catalog(conn, include_deleted=True):
        games = counts.get(fold(reason.label), {})
        own += reason.own
        reasons.append(
            {
                "label": reason.label,
                "builtin": reason.builtin,
                "own": reason.own,
                "sides": [reason.side],
                "hidden_loss": reason.side == LOSS and reason.hidden,
                "hidden_win": reason.side == WIN and reason.hidden,
                "deleted": reason.deleted,
                "origin": reason.origin,
                "bo3_only": reason.bo3_only,
                "suggested": reason.builtin in suggested,
                "losses": 0 if reason.deleted or reason.side != LOSS else games.get(LOSS, 0),
                "wins": 0 if reason.deleted or reason.side != WIN else games.get(WIN, 0),
            }
        )
    return {
        "ready": ready,
        "editable": ready and independent(conn),
        "reasons": reasons,
        "own": own,
        "max_own": MAX_OWN_REASONS,
        "max_label": MAX_LABEL_LENGTH,
    }


def tags_converted(conn: sqlite3.Connection, side: str = LOSS) -> Dict[str, int]:
    """The own reasons made from the old tags and not renamed since: shown and
    hidden on this list."""
    made = [
        reason for reason in catalog(conn) if reason.side == side and reason.origin == ORIGIN_TAGS
    ]
    hidden = sum(1 for reason in made if reason.hidden)
    return {"shown": len(made) - hidden, "hidden": hidden}


def _add_own(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Tuple[str, bool]:
    """Show an existing entry or create one on this side only."""
    _require_edits(conn)
    found = _resolve(conn, label, side)
    if found:
        if found.hidden:
            _set_hidden(conn, found, False)
        return found.label, False
    code = _BUILTIN_BY_FOLD.get(fold(label))
    if code and side in BUILTIN_SIDES[code]:
        _save_edit(conn, side, code, code, False)
        _drop_rule(conn, side, code)
        return code, False
    count = conn.execute(f"SELECT COUNT(*) FROM {OWN_TABLE} WHERE side=?", (side,)).fetchone()[0]
    if count >= MAX_OWN_REASONS:
        raise ReviewRefused(
            400, f"You can have at most {MAX_OWN_REASONS} reasons of your own per list."
        )
    conn.execute(
        f"INSERT INTO {OWN_TABLE} (side,label,created_at) VALUES (?,?,?)", (side, label, _now())
    )
    _drop_rule(conn, side, label)
    return label, True


def _option(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Dict[str, Any]:
    return next(
        option
        for option in reason_options(conn, side)
        if option["label"].casefold() == label.casefold()
    )


def _relabel(conn: sqlite3.Connection, source: Reason, new: str) -> None:
    """A reason under a new name nothing else has: its row, its games, and
    the rule that leads from the old name."""
    old = source.label
    if source.own:
        try:
            conn.execute(
                f"UPDATE {OWN_TABLE} SET label = ?, origin = NULL WHERE side=? AND label = ?",
                (new, source.side, old),
            )
        except sqlite3.IntegrityError as exc:
            raise ReviewRefused(400, f"{new} is already one of your reasons.") from exc
    else:
        _save_edit(conn, source.side, str(source.builtin), new, source.hidden)
    _move_picks(conn, source.side, old, new)
    _add_rule(conn, source.side, old, new)


def _remove(conn: sqlite3.Connection, source: Reason) -> None:
    """A reason off the list: an own one's row goes, a built-in one is marked deleted."""
    if source.own:
        conn.execute(
            f"DELETE FROM {OWN_TABLE} WHERE side=? AND label = ?", (source.side, source.label)
        )
    else:
        _save_edit(conn, source.side, str(source.builtin), str(source.builtin), False, True)


def _rename(
    conn: sqlite3.Connection, label: str, new: str, merge: bool, side: str
) -> Dict[str, Any]:
    _require_edits(conn)
    source = _resolve(conn, label, side)
    if source is None:
        raise ReviewRefused(404, f"{label} is not one of your reasons.")
    key = fold(new)
    if key == fold(source.label):
        if new != source.label:
            _relabel(conn, source, new)
        return {"renamed": new, "merged": False}
    target = next(
        (
            reason
            for reason in catalog(conn)
            if reason.side == side
            and reason != source
            and (fold(reason.label) == key or (reason.builtin and fold(reason.builtin) == key))
        ),
        None,
    )
    if target is None:
        if merge:
            raise ReviewRefused(409, "The destination is no longer on this list.")
        code = _BUILTIN_BY_FOLD.get(key)
        if code and side in BUILTIN_SIDES[code] and code != source.builtin:
            raise ReviewRefused(400, f"{code} is a built-in reason you deleted. Add it back first.")
        _relabel(conn, source, new)
        return {"renamed": new, "merged": False}
    games = _pick_counts(conn).get(fold(source.label), {})
    if not merge:
        raise ReviewRefused(
            409,
            f"{target.label} already exists.",
            {
                "error_code": "exists",
                "target": target.label,
                "losses": games.get(LOSS, 0) if side == LOSS else 0,
                "wins": games.get(WIN, 0) if side == WIN else 0,
            },
        )
    _move_picks(conn, side, source.label, target.label)
    _remove(conn, source)
    _add_rule(conn, side, source.label, target.label)
    return {"renamed": target.label, "merged": True}


#: Deleted reasons that can still be put back: token -> what was removed.
#: Only read and written inside ``_write`` (under ``WRITE_LOCK``).
_UNDO: Dict[str, Dict[str, Any]] = {}


def _delete(conn: sqlite3.Connection, db_path: Path, label: str, side: str) -> Dict[str, Any]:
    """A reason off the list and off every game that has it. What was removed
    is kept for ``UNDO_SECONDS`` under the token the answer carries."""
    _require_edits(conn)
    source = _resolve(conn, label, side)
    if source is None:
        raise ReviewRefused(404, f"{label} is not one of your reasons.")
    picks = conn.execute(
        f"SELECT game_id, created_at FROM {REASONS_TABLE} WHERE {_PICK}", (source.label, side)
    ).fetchall()
    rules = conn.execute(
        f"SELECT from_key, from_label, to_label, created_at FROM {RENAMES_TABLE} WHERE side=? AND to_label IS NOT NULL",
        (side,),
    ).fetchall()
    rules = [rule for rule in rules if fold(rule[2]) == fold(source.label)]
    row = (
        conn.execute(
            f"SELECT created_at FROM {OWN_TABLE} WHERE side=? AND label=?", (side, source.label)
        ).fetchone()
        if source.own
        else None
    )
    _remove(conn, source)
    conn.execute(f"DELETE FROM {REASONS_TABLE} WHERE {_PICK}", (source.label, side))
    _add_rule(conn, side, source.label, None)
    now = time.monotonic()
    for token in [token for token, kept in _UNDO.items() if kept["expires"] < now]:
        del _UNDO[token]
    token = secrets.token_urlsafe(12)
    _UNDO[token] = {
        "db": str(Path(db_path).expanduser().resolve()),
        "expires": now + UNDO_SECONDS,
        "reason": source,
        "row": row,
        "picks": picks,
        "rules": rules,
    }
    return {"removed": {"label": source.label, "games": len(picks), "undo": token}}


def _undo(conn: sqlite3.Connection, db_path: Path, token: Any) -> Dict[str, Any]:
    kept = _UNDO.get(token) if isinstance(token, str) else None
    if (
        kept is None
        or kept["expires"] < time.monotonic()
        or kept["db"] != str(Path(db_path).expanduser().resolve())
    ):
        raise ReviewRefused(404, "That delete can no longer be undone.")
    _require_edits(conn)
    source: Reason = kept["reason"]
    side = source.side
    if _resolve(conn, source.label, side) or (
        source.builtin and _resolve(conn, source.builtin, side)
    ):
        raise ReviewRefused(409, f"A reason named {source.label} exists again.")
    if source.own:
        conn.execute(
            f"INSERT INTO {OWN_TABLE} (side,label,hidden,created_at,origin) VALUES (?,?,?,?,?)",
            (side, source.label, int(source.hidden), kept["row"][0], source.origin),
        )
    else:
        _save_edit(conn, side, str(source.builtin), source.label, source.hidden)
    conn.executemany(
        f"INSERT OR IGNORE INTO {REASONS_TABLE} (game_id, reason, created_at) "
        "SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM games WHERE id = ? AND outcome=?)",
        [
            (game_id, source.label, created_at, game_id, side)
            for game_id, created_at in kept["picks"]
        ],
    )
    _drop_rule(conn, side, source.label)
    conn.executemany(
        f"UPDATE {RENAMES_TABLE} SET to_label=? WHERE side=? AND from_key=? AND to_label IS NULL",
        [(rule[2], side, rule[0]) for rule in kept["rules"]],
    )
    del _UNDO[token]
    return {"restored": {"label": source.label, "games": len(kept["picks"])}}


def save_own_reason(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/review/reasons``. ``side`` (``loss``, the default, or
    ``win``) is the side the page is on. One of:

    - ``{label}``: that reason, shown on the side: a new own reason on
      this list, one already on the list switched on again, or a
      deleted built-in reason of the side brought back;
    - ``{label, hidden}``: the side's Shown switch, for any reason (404 when
      there is none);
    - ``{label, rename_to, merge?}``: a new name. A name another reason has
      answers 409 (``error_code`` ``exists``, with the games that would move)
      unless ``merge`` is true: then its games move to that reason and it
      leaves the list;
    - ``{label, delete: true}``: off the list and off its games; the answer's
      ``removed.undo`` puts it back for a minute through ``{undo: token}``.

    ``list: true`` adds the whole list (``reason_list``) to the answer. Every
    change to the list needs migration 54 (409 without it)."""
    if not isinstance(payload, dict):
        raise ReviewRefused(400, "Body must be a JSON object.")
    side = clean_side(payload.get("side"))
    with_list = payload.get("list") is True

    def answer(conn: sqlite3.Connection, body: Dict[str, Any]) -> Dict[str, Any]:
        body["reasons"] = reason_options(conn, side)
        if with_list:
            body["list"] = reason_list(conn)
        return body

    if "undo" in payload:
        return _write(db_path, lambda conn: answer(conn, _undo(conn, db_path, payload["undo"])))
    label = clean_label(payload.get("label"))
    if "rename_to" in payload:
        new = clean_label(payload.get("rename_to"))
        merge = payload.get("merge") is True
        return _write(db_path, lambda conn: answer(conn, _rename(conn, label, new, merge, side)))
    if payload.get("delete") is True:
        return _write(db_path, lambda conn: answer(conn, _delete(conn, db_path, label, side)))
    if "hidden" in payload:
        hidden = _flag(payload.get("hidden"), "hidden")

        def hide(conn: sqlite3.Connection) -> Dict[str, Any]:
            resolved = _resolve(conn, label, side)
            if resolved is None:
                raise ReviewRefused(404, f"{label} is not one of your reasons.")
            _require_edits(conn)
            _set_hidden(conn, resolved, hidden)
            return answer(conn, {"reason": _option(conn, resolved.label, side), "created": False})

        return _write(db_path, hide)

    def add(conn: sqlite3.Connection) -> Dict[str, Any]:
        stored, created = _add_own(conn, label, side)
        return answer(conn, {"reason": _option(conn, stored, side), "created": created})

    return _write(db_path, add)


def restore_builtin_defaults(db_path: Path) -> Dict[str, int]:
    """Settings → Restore defaults: every built-in reason as the code has it
    (its name, shown on its sides, a deleted one back, without the games it
    was removed from). The player's own reasons are not touched. Nothing on a
    database without migration 54."""

    def work(conn: sqlite3.Connection) -> Dict[str, int]:
        if not independent(conn):
            return {"restored": 0}
        edits = conn.execute(f"SELECT side,builtin,label,deleted FROM {EDITS_TABLE}").fetchall()
        for side, code, label, deleted in edits:
            if not deleted and label != code:
                _move_picks(conn, side, label, code)
                _add_rule(conn, side, label, code)
        conn.execute(f"DELETE FROM {EDITS_TABLE}")
        for code, sides in BUILTIN_SIDES.items():
            for side in sides:
                _drop_rule(conn, side, code)
        return {"restored": len(edits)}

    try:
        return _write(db_path, work)
    except ReviewRefused as exc:
        if exc.status in (404, 409):
            return {"restored": 0}
        raise


def reasons_body(
    db_path: Path, label: Optional[str] = None, side: Optional[str] = None
) -> Dict[str, Any]:
    """``GET /api/review/reasons``: ``reason_list``; with ``label``, also
    ``detail`` for the delete confirmation (its games, and how many of them
    it alone marks as reviewed), or ``detail: null`` when there is none."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise ReviewRefused(404, f"Dashboard database not found: {db_path}")
    db_uri = db_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(db_uri, uri=True) as conn:
        conn.execute("PRAGMA query_only = ON")
        body = reason_list(conn)
        if label is not None:
            side = clean_side(side)
            found = _resolve(conn, label, side) if body["ready"] else None
            if found is None:
                body["detail"] = None
            else:
                games = _pick_counts(conn).get(fold(found.label), {})
                body["detail"] = {
                    "label": found.label,
                    "losses": games.get(LOSS, 0) if side == LOSS else 0,
                    "wins": games.get(WIN, 0) if side == WIN else 0,
                    "back_to_review": _back_to_review(conn, found.label, side),
                    "suggested": found.builtin in set(SUGGESTED_BY_STATUS.values()),
                }
    return body


# --- backup merge --------------------------------------------------------------


def _merge_review_legacy(conn: sqlite3.Connection, schema: str) -> Dict[str, int]:
    """``merge_review`` into a database without migration 54, as it was."""
    counts = {"review_reasons": 0, "game_reasons": 0, "game_review_state": 0}
    sides_here = has_sides(conn)
    columns = _table_columns(conn, OWN_TABLE)
    mine = SIDE_COLUMN if SIDE_COLUMN in columns else f"'{LOSS}'"
    have = {
        fold(label): (str(label), str(stored or LOSS))
        for label, stored in conn.execute(f"SELECT label, {mine} FROM main.{OWN_TABLE}")
    }
    theirs = SIDE_COLUMN if has_sides(conn, schema) else f"'{LOSS}'"
    for label, hidden, created_at, side in conn.execute(
        f"SELECT label, hidden, created_at, {theirs} FROM {schema}.{OWN_TABLE} "
        "ORDER BY created_at, id"
    ).fetchall():
        key = fold(label)
        side = str(side or LOSS)
        if not key or key in _BUILTIN_BY_FOLD:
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


def merge_review(conn: sqlite3.Connection, schema: str) -> Dict[str, int]:
    """Merge an attached backup after copying games, within the caller's transaction."""
    from .review_merge import merge_catalog

    counts = {"review_reasons": 0, "game_reasons": 0, "game_review_state": 0}
    if not tables_ready(conn) or not tables_ready(conn, schema):
        return counts
    if not independent(conn):
        return _merge_review_legacy(conn, schema)
    counts["review_reasons"], counts["game_reasons"] = merge_catalog(conn, schema)
    counts["game_review_state"] = conn.execute(
        f"INSERT OR IGNORE INTO main.{STATE_TABLE} (game_id, nothing_to_learn, updated_at) "
        f"SELECT s.game_id, s.nothing_to_learn, s.updated_at FROM {schema}.{STATE_TABLE} s "
        "WHERE s.game_id IN (SELECT id FROM main.games)"
    ).rowcount
    return counts
