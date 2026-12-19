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
change needs migration 51 (409 without it) and runs in ``review_store._write``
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
    HIDDEN_COLUMN,
    LOSS,
    MAX_LABEL_LENGTH,
    MAX_OWN_REASONS,
    ORIGIN_TAGS,
    OWN_TABLE,
    PLURAL,
    REASONS_TABLE,
    RENAMES_TABLE,
    SIDE_COLUMN,
    SIDE_OF_OUTCOME,
    SIDES,
    STATE_TABLE,
    SUGGESTED_BY_STATUS,
    WIN,
    Reason,
    ReviewRefused,
    _builtin_edits,
    _find,
    _flag,
    _in_chunks,
    _now,
    _own_rows,
    _resolve,
    _table_columns,
    _write,
    catalog,
    clean_label,
    clean_side,
    edits_ready,
    fold,
    has_sides,
    live_tags_sql,
    other_side,
    reason_options,
    tables_ready,
)

#: How long a deleted reason can be put back with Undo.
UNDO_SECONDS = 60.0


def _require_edits(conn: sqlite3.Connection) -> None:
    if not edits_ready(conn):
        raise ReviewRefused(409, EDITS_NOT_READY)


def _sync_legacy(conn: sqlite3.Connection, label: str) -> None:
    """Keep an own reason's ``hidden`` and ``side`` in step for an older
    build: hidden when off on both sides; its side the sides it is shown on
    (``loss`` when neither)."""
    conn.execute(
        f"UPDATE {OWN_TABLE} SET hidden = (hidden_loss != 0 AND hidden_win != 0), "
        f"{SIDE_COLUMN} = CASE WHEN hidden_loss = 0 AND hidden_win = 0 THEN '{BOTH}' "
        f"WHEN hidden_loss != 0 AND hidden_win = 0 THEN '{WIN}' ELSE '{LOSS}' END "
        "WHERE label = ?",
        (label,),
    )


def _save_edit(
    conn: sqlite3.Connection,
    code: str,
    label: str,
    hidden_loss: bool,
    hidden_win: bool,
    deleted: bool = False,
) -> None:
    """A built-in reason as the player left it. One that is as the code has it
    keeps no row."""
    if label == code and not hidden_loss and not hidden_win and not deleted:
        conn.execute(f"DELETE FROM {EDITS_TABLE} WHERE builtin = ?", (code,))
        return
    conn.execute(
        f"INSERT INTO {EDITS_TABLE} (builtin, label, hidden_loss, hidden_win, deleted, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(builtin) DO UPDATE SET label = excluded.label, "
        "hidden_loss = excluded.hidden_loss, hidden_win = excluded.hidden_win, "
        "deleted = excluded.deleted, updated_at = excluded.updated_at",
        (code, label, int(hidden_loss), int(hidden_win), int(deleted), _now()),
    )


def _set_hidden(conn: sqlite3.Connection, reason: Reason, side: str, hidden: bool) -> None:
    """One side's Shown switch."""
    if reason.own:
        conn.execute(
            f"UPDATE {OWN_TABLE} SET {HIDDEN_COLUMN[side]} = ? WHERE label = ?",
            (int(hidden), reason.label),
        )
        _sync_legacy(conn, reason.label)
        return
    _save_edit(
        conn,
        str(reason.builtin),
        reason.label,
        hidden if side == LOSS else reason.hidden_loss,
        hidden if side == WIN else reason.hidden_win,
    )


def renames(conn: sqlite3.Connection, schema: str = "main") -> Dict[str, Optional[str]]:
    """``fold`` of an old name -> the reason's name now (None: deleted)."""
    try:
        return {
            str(key): (None if to_label is None else str(to_label))
            for key, to_label in conn.execute(
                f"SELECT from_key, to_label FROM {schema}.{RENAMES_TABLE}"
            )
        }
    except sqlite3.Error:
        return {}


def _drop_rule(conn: sqlite3.Connection, label: str) -> None:
    """A reason with this name exists (again): nothing leads away from it."""
    conn.execute(f"DELETE FROM {RENAMES_TABLE} WHERE from_key = ?", (fold(label),))


def _add_rule(conn: sqlite3.Connection, old: str, new: Optional[str]) -> None:
    """``old`` is now ``new`` (None: deleted). No chains: what led to ``old``
    leads to ``new``, and nothing leads away from ``new``."""
    key = fold(old)
    if new is not None:
        _drop_rule(conn, new)
    for from_key, to_label in conn.execute(
        f"SELECT from_key, to_label FROM {RENAMES_TABLE} WHERE to_label IS NOT NULL"
    ).fetchall():
        if fold(to_label) != key:
            continue
        if new is not None and from_key == fold(new):
            conn.execute(f"DELETE FROM {RENAMES_TABLE} WHERE from_key = ?", (from_key,))
        else:
            conn.execute(
                f"UPDATE {RENAMES_TABLE} SET to_label = ? WHERE from_key = ?", (new, from_key)
            )
    if new is not None and fold(new) == key:
        _drop_rule(conn, old)
        return
    conn.execute(
        f"INSERT OR REPLACE INTO {RENAMES_TABLE} (from_key, from_label, to_label, created_at) "
        "VALUES (?, ?, ?, ?)",
        (key, old, new, _now()),
    )


def _move_picks(conn: sqlite3.Connection, old: str, new: str) -> None:
    """Every game that has ``old`` has ``new`` instead (once)."""
    if old == new:
        return
    if conn.execute("SELECT ? = ? COLLATE NOCASE", (old, new)).fetchone()[0]:
        # The same key under NOCASE: only the spelling changes.
        conn.execute(f"UPDATE {REASONS_TABLE} SET reason = ? WHERE reason = ?", (new, old))
        return
    conn.execute(
        f"INSERT OR IGNORE INTO {REASONS_TABLE} (game_id, reason, created_at) "
        f"SELECT game_id, ?, created_at FROM {REASONS_TABLE} WHERE reason = ?",
        (new, old),
    )
    conn.execute(f"DELETE FROM {REASONS_TABLE} WHERE reason = ?", (old,))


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


def _back_to_review(conn: sqlite3.Connection, label: str) -> int:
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
            WHERE r.reason = ? AND g.outcome IN ('loss', 'win')
              AND NOT EXISTS (SELECT 1 FROM {REASONS_TABLE} o
                              WHERE o.game_id = r.game_id AND o.reason != r.reason)
              AND NOT EXISTS (SELECT 1 FROM {STATE_TABLE} s
                              WHERE s.game_id = r.game_id AND s.nothing_to_learn = 1)
              {notes}
              {bookmarks}
            """,
            (label,),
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
                "sides": list(reason.sides),
                "hidden_loss": reason.hidden_loss,
                "hidden_win": reason.hidden_win,
                "deleted": reason.deleted,
                "origin": reason.origin,
                "bo3_only": reason.bo3_only,
                "suggested": reason.builtin in suggested,
                "losses": 0 if reason.deleted else games.get(LOSS, 0),
                "wins": 0 if reason.deleted else games.get(WIN, 0),
            }
        )
    return {
        "ready": ready,
        "editable": ready and edits_ready(conn),
        "reasons": reasons,
        "own": own,
        "max_own": MAX_OWN_REASONS,
        "max_label": MAX_LABEL_LENGTH,
    }


def tags_converted(conn: sqlite3.Connection) -> Dict[str, int]:
    """The own reasons made from the old tags and not renamed since: how many
    are shown on a side, how many on neither."""
    made = [reason for reason in catalog(conn) if reason.origin == ORIGIN_TAGS]
    hidden = sum(1 for reason in made if reason.hidden_loss and reason.hidden_win)
    return {"shown": len(made) - hidden, "hidden": hidden}


def _add_own(conn: sqlite3.Connection, label: str, side: str = LOSS) -> Tuple[str, bool]:
    """The reason a label is on ``side``, shown there: a reason already on
    the list is switched on for that side, a deleted built-in reason of the
    side comes back, and any other label becomes an own reason, shown on
    ``side`` and off on the other. Returns (stored label, created). The other
    side's built-in reason is refused (400); a change to the list needs
    migration 51 (409)."""
    found = _resolve(conn, label, side)
    if found:
        if found.hidden_on(side):
            _require_edits(conn)
            _set_hidden(conn, found, side, False)
        return found.label, False
    other = other_side(side)
    elsewhere = _resolve(conn, label, other)
    code = _BUILTIN_BY_FOLD.get(fold(label))
    if elsewhere is not None and not elsewhere.own:
        raise ReviewRefused(400, f"{elsewhere.label} is a reason for {PLURAL[other]}.")
    if code and side not in BUILTIN_SIDES[code]:
        raise ReviewRefused(400, f"{code} is a reason for {PLURAL[other]}.")
    _require_edits(conn)
    if code:
        # A built-in reason of this side the player deleted: it comes back.
        _save_edit(conn, code, code, False, False)
        _drop_rule(conn, code)
        return code, False
    count = conn.execute(f"SELECT COUNT(*) FROM {OWN_TABLE}").fetchone()[0]
    if count >= MAX_OWN_REASONS:
        raise ReviewRefused(400, f"You can have at most {MAX_OWN_REASONS} reasons of your own.")
    try:
        conn.execute(
            f"INSERT INTO {OWN_TABLE} (label, hidden, created_at, {SIDE_COLUMN}, "
            "hidden_loss, hidden_win) VALUES (?, 0, ?, ?, ?, ?)",
            (label, _now(), side, int(side != LOSS), int(side != WIN)),
        )
    except sqlite3.IntegrityError as exc:
        raise ReviewRefused(400, f"{label} is already one of your reasons.") from exc
    _drop_rule(conn, label)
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
                f"UPDATE {OWN_TABLE} SET label = ?, origin = NULL WHERE label = ?", (new, old)
            )
        except sqlite3.IntegrityError as exc:
            raise ReviewRefused(400, f"{new} is already one of your reasons.") from exc
    else:
        _save_edit(conn, str(source.builtin), new, source.hidden_loss, source.hidden_win)
    _move_picks(conn, old, new)
    _add_rule(conn, old, new)


def _remove(conn: sqlite3.Connection, source: Reason) -> None:
    """A reason off the list: an own one's row goes, a built-in one is marked deleted."""
    if source.own:
        conn.execute(f"DELETE FROM {OWN_TABLE} WHERE label = ?", (source.label,))
    else:
        _save_edit(conn, str(source.builtin), str(source.builtin), False, False, True)


def _rename(
    conn: sqlite3.Connection, label: str, new: str, merge: bool, side: Optional[str]
) -> Dict[str, Any]:
    _require_edits(conn)
    source = _find(conn, label, side)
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
            if reason != source
            and (fold(reason.label) == key or (reason.builtin and fold(reason.builtin) == key))
        ),
        None,
    )
    if target is None:
        code = _BUILTIN_BY_FOLD.get(key)
        if code and code != source.builtin:
            raise ReviewRefused(400, f"{code} is a built-in reason you deleted. Add it back first.")
        _relabel(conn, source, new)
        return {"renamed": new, "merged": False}
    games = _pick_counts(conn).get(fold(source.label), {})
    for held in SIDES:
        if games.get(held) and held not in target.sides:
            raise ReviewRefused(
                400,
                f"{source.label} is on {games[held]} {PLURAL[held]}, and {target.label} "
                f"is a reason for {PLURAL[other_side(held)]} only.",
            )
    if not merge:
        raise ReviewRefused(
            409,
            f"{target.label} already exists.",
            {
                "error_code": "exists",
                "target": target.label,
                "losses": games.get(LOSS, 0),
                "wins": games.get(WIN, 0),
            },
        )
    _move_picks(conn, source.label, target.label)
    _remove(conn, source)
    _add_rule(conn, source.label, target.label)
    return {"renamed": target.label, "merged": True}


#: Deleted reasons that can still be put back: token -> what was removed.
#: Only read and written inside ``_write`` (under ``WRITE_LOCK``).
_UNDO: Dict[str, Dict[str, Any]] = {}


def _delete(
    conn: sqlite3.Connection, db_path: Path, label: str, side: Optional[str]
) -> Dict[str, Any]:
    """A reason off the list and off every game that has it. What was removed
    is kept for ``UNDO_SECONDS`` under the token the answer carries."""
    _require_edits(conn)
    source = _find(conn, label, side)
    if source is None:
        raise ReviewRefused(404, f"{label} is not one of your reasons.")
    picks = conn.execute(
        f"SELECT game_id, created_at FROM {REASONS_TABLE} WHERE reason = ?", (source.label,)
    ).fetchall()
    rules = conn.execute(
        f"SELECT from_key, from_label, to_label, created_at FROM {RENAMES_TABLE}"
    ).fetchall()
    row = (
        conn.execute(
            f"SELECT label, created_at, hidden_loss, hidden_win, origin FROM {OWN_TABLE} "
            "WHERE label = ?",
            (source.label,),
        ).fetchone()
        if source.own
        else None
    )
    _remove(conn, source)
    conn.execute(f"DELETE FROM {REASONS_TABLE} WHERE reason = ?", (source.label,))
    _add_rule(conn, source.label, None)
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
    if any(fold(reason.label) == fold(source.label) for reason in catalog(conn)):
        raise ReviewRefused(409, f"A reason named {source.label} exists again.")
    del _UNDO[token]
    if source.own:
        label, created_at, hidden_loss, hidden_win, origin = kept["row"]
        conn.execute(
            f"INSERT INTO {OWN_TABLE} (label, hidden, created_at, {SIDE_COLUMN}, "
            "hidden_loss, hidden_win, origin) VALUES (?, 0, ?, ?, ?, ?, ?)",
            (label, created_at, LOSS, hidden_loss, hidden_win, origin),
        )
        _sync_legacy(conn, label)
    else:
        _save_edit(conn, str(source.builtin), source.label, source.hidden_loss, source.hidden_win)
    conn.executemany(
        f"INSERT OR IGNORE INTO {REASONS_TABLE} (game_id, reason, created_at) "
        "SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM games WHERE id = ?)",
        [(game_id, source.label, created_at, game_id) for game_id, created_at in kept["picks"]],
    )
    conn.execute(f"DELETE FROM {RENAMES_TABLE}")
    conn.executemany(
        f"INSERT INTO {RENAMES_TABLE} (from_key, from_label, to_label, created_at) "
        "VALUES (?, ?, ?, ?)",
        kept["rules"],
    )
    return {"restored": {"label": source.label, "games": len(kept["picks"])}}


def save_own_reason(db_path: Path, payload: Any) -> Dict[str, Any]:
    """``POST /api/review/reasons``. ``side`` (``loss``, the default, or
    ``win``) is the side the page is on. One of:

    - ``{label}``: that reason, shown on the side: a new own reason (off on
      the other side), one already on the list switched on again, or a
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
    change to the list needs migration 51 (409 without it)."""
    if not isinstance(payload, dict):
        raise ReviewRefused(400, "Body must be a JSON object.")
    side = clean_side(payload.get("side"))
    asked_side = side if "side" in payload else None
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
        return _write(
            db_path, lambda conn: answer(conn, _rename(conn, label, new, merge, asked_side))
        )
    if payload.get("delete") is True:
        return _write(db_path, lambda conn: answer(conn, _delete(conn, db_path, label, asked_side)))
    if "hidden" in payload:
        hidden = _flag(payload.get("hidden"), "hidden")

        def hide(conn: sqlite3.Connection) -> Dict[str, Any]:
            resolved = _resolve(conn, label, side)
            if resolved is None:
                raise ReviewRefused(404, f"{label} is not one of your reasons.")
            _require_edits(conn)
            _set_hidden(conn, resolved, side, hidden)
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
    database without migration 51."""

    def work(conn: sqlite3.Connection) -> Dict[str, int]:
        if not edits_ready(conn):
            return {"restored": 0}
        edits = _builtin_edits(conn)
        for code, (label, _hidden_loss, _hidden_win, deleted) in edits.items():
            if not deleted and label != code:
                _move_picks(conn, label, code)
                _add_rule(conn, label, code)
        conn.execute(f"DELETE FROM {EDITS_TABLE}")
        # No rule leads away from a built-in reason's own name any more.
        conn.executemany(
            f"DELETE FROM {RENAMES_TABLE} WHERE from_key = ?", [(key,) for key in _BUILTIN_BY_FOLD]
        )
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
            found = _find(conn, label, side if side in SIDES else None) if body["ready"] else None
            if found is None:
                body["detail"] = None
            else:
                games = _pick_counts(conn).get(fold(found.label), {})
                body["detail"] = {
                    "label": found.label,
                    "losses": games.get(LOSS, 0),
                    "wins": games.get(WIN, 0),
                    "back_to_review": _back_to_review(conn, found.label),
                    "suggested": found.builtin in set(SUGGESTED_BY_STATUS.values()),
                }
    return body


# --- backup merge --------------------------------------------------------------


def _merge_review_legacy(conn: sqlite3.Connection, schema: str) -> Dict[str, int]:
    """``merge_review`` into a database without migration 51, as it was."""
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


def _merge_builtin_edits(conn: sqlite3.Connection, schema: str) -> None:
    """The backup's edits to built-in reasons this database has not edited,
    and its rename rules that do not lead away from a reason living here. A
    rename that would take a local reason's name is left out; a delete only
    when no game here has the reason."""
    if not edits_ready(conn, schema):
        return
    local = _builtin_edits(conn)
    for builtin, label, hidden_loss, hidden_win, deleted in conn.execute(
        f"SELECT builtin, label, hidden_loss, hidden_win, deleted FROM {schema}.{EDITS_TABLE}"
    ).fetchall():
        code = _BUILTIN_BY_FOLD.get(fold(builtin))
        if not code or code in local:
            continue
        label = str(label or code)
        if deleted:
            if conn.execute(
                f"SELECT 1 FROM main.{REASONS_TABLE} WHERE reason = ? LIMIT 1", (code,)
            ).fetchone():
                continue
            _save_edit(conn, code, code, False, False, True)
            _add_rule(conn, code, None)
            continue
        if fold(label) != fold(code):
            names = {fold(row[0]) for row in _own_rows(conn)}
            for reason in catalog(conn, include_deleted=True):
                if reason.builtin != code:
                    names.update((fold(reason.label), fold(reason.builtin or "")))
            if fold(label) in names:
                label = code
        if label != code:
            _move_picks(conn, code, label)
            _add_rule(conn, code, label)
        _save_edit(conn, code, label, bool(hidden_loss), bool(hidden_win))
    have = renames(conn)
    living = {fold(reason.label) for reason in catalog(conn)}
    living.update(fold(row[0]) for row in _own_rows(conn))
    for from_key, from_label, to_label, created_at in conn.execute(
        f"SELECT from_key, from_label, to_label, created_at FROM {schema}.{RENAMES_TABLE}"
    ).fetchall():
        if from_key in have or from_key in living:
            continue
        conn.execute(
            f"INSERT OR IGNORE INTO main.{RENAMES_TABLE} (from_key, from_label, to_label, created_at) "
            "VALUES (?, ?, ?, ?)",
            (from_key, from_label, to_label, created_at),
        )


def merge_review(conn: sqlite3.Connection, schema: str) -> Dict[str, int]:
    """Add the attached database ``schema``'s review rows this one lacks,
    inside the caller's transaction (``backup.merge_snapshot_into``, after the
    games are copied). Nothing happens unless both databases have the tables.

    - Built-in reasons this database has not edited take the backup's edits
      (``_merge_builtin_edits``), and the backup's rename rules are added.
    - Own reasons by label (``fold``): one this database lacks comes over
      with its switches, unless it was renamed or deleted here; one it has
      is shown on a side when either database shows it there, unless it is
      switched off on both sides here.
    - Picked reasons of games this database holds, read through this
      database's rename rules: a renamed reason arrives under its name now,
      a deleted one not at all.
    - Nothing-to-learn flags of those games (a union; the local flag wins).

    A database without migration 51 merges as before it."""
    counts = {"review_reasons": 0, "game_reasons": 0, "game_review_state": 0}
    if not tables_ready(conn) or not tables_ready(conn, schema):
        return counts
    if not edits_ready(conn):
        return _merge_review_legacy(conn, schema)
    _merge_builtin_edits(conn, schema)
    rules = renames(conn)
    builtin_names = set(_BUILTIN_BY_FOLD)
    builtin_names.update(fold(reason.label) for reason in catalog(conn) if reason.builtin)
    have = {
        fold(label): (label, hidden_loss, hidden_win)
        for label, hidden_loss, hidden_win, _origin in _own_rows(conn)
    }
    columns = _table_columns(conn, OWN_TABLE, schema)
    per_side = HIDDEN_COLUMN[LOSS] in columns
    if per_side:
        fields = "hidden_loss, hidden_win, " + ("origin" if "origin" in columns else "NULL")
    else:
        side = SIDE_COLUMN if SIDE_COLUMN in columns else f"'{LOSS}'"
        fields = f"(hidden != 0 OR {side} = 'win'), (hidden != 0 OR {side} = 'loss'), NULL"
    for label, created_at, hidden_loss, hidden_win, origin in conn.execute(
        f"SELECT label, created_at, {fields} FROM {schema}.{OWN_TABLE} ORDER BY created_at, id"
    ).fetchall():
        key = fold(label)
        if not key or key in builtin_names or key in rules:
            continue
        if key in have:
            # Shown on a side when either database shows it there, unless it
            # is switched off on both sides here: that hide stays.
            local, mine_loss, mine_win = have[key]
            off_loss = mine_loss and bool(hidden_loss)
            off_win = mine_win and bool(hidden_win)
            if not (mine_loss and mine_win) and (off_loss, off_win) != (mine_loss, mine_win):
                conn.execute(
                    f"UPDATE main.{OWN_TABLE} SET hidden_loss = ?, hidden_win = ? WHERE label = ?",
                    (int(off_loss), int(off_win), local),
                )
                _sync_legacy(conn, local)
                have[key] = (local, off_loss, off_win)
            continue
        added = conn.execute(
            f"INSERT OR IGNORE INTO main.{OWN_TABLE} (label, hidden, created_at, {SIDE_COLUMN}, "
            "hidden_loss, hidden_win, origin) VALUES (?, 0, ?, ?, ?, ?, ?)",
            (label, created_at, LOSS, int(bool(hidden_loss)), int(bool(hidden_win)), origin),
        ).rowcount
        if not added:
            continue
        _sync_legacy(conn, label)
        have[key] = (label, bool(hidden_loss), bool(hidden_win))
        counts["review_reasons"] += 1
    picked = [
        str(row[0]) for row in conn.execute(f"SELECT DISTINCT reason FROM {schema}.{REASONS_TABLE}")
    ]
    moved = {label: rules[fold(label)] for label in picked if fold(label) in rules}
    if not moved:
        counts["game_reasons"] = conn.execute(
            f"INSERT OR IGNORE INTO main.{REASONS_TABLE} (game_id, reason, created_at) "
            f"SELECT s.game_id, s.reason, s.created_at FROM {schema}.{REASONS_TABLE} s "
            "WHERE s.game_id IN (SELECT id FROM main.games)"
        ).rowcount
    else:
        for marks, chunk in _in_chunks([label for label in picked if label not in moved]):
            counts["game_reasons"] += conn.execute(
                f"INSERT OR IGNORE INTO main.{REASONS_TABLE} (game_id, reason, created_at) "
                f"SELECT s.game_id, s.reason, s.created_at FROM {schema}.{REASONS_TABLE} s "
                f"WHERE s.reason IN ({marks}) AND s.game_id IN (SELECT id FROM main.games)",
                chunk,
            ).rowcount
        for label, now in moved.items():
            if now is None:
                continue
            counts["game_reasons"] += conn.execute(
                f"INSERT OR IGNORE INTO main.{REASONS_TABLE} (game_id, reason, created_at) "
                f"SELECT s.game_id, ?, s.created_at FROM {schema}.{REASONS_TABLE} s "
                "WHERE s.reason = ? AND s.game_id IN (SELECT id FROM main.games)",
                (now, label),
            ).rowcount
    counts["game_review_state"] = conn.execute(
        f"INSERT OR IGNORE INTO main.{STATE_TABLE} (game_id, nothing_to_learn, updated_at) "
        f"SELECT s.game_id, s.nothing_to_learn, s.updated_at FROM {schema}.{STATE_TABLE} s "
        "WHERE s.game_id IN (SELECT id FROM main.games)"
    ).rowcount
    return counts
