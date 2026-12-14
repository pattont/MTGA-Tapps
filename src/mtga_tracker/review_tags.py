"""The old free-text game tags become review reasons, once.

Until migration 51 the game page had a Tags line beside the reason chips
(``game_annotations.tags``, comma-joined). The chips do what tags were for
and are counted, so the line is gone and ``convert`` turns every tag a player
wrote into a reason. It runs inside the migration, and again after a backup
merge (an older backup's games still carry tags).

For each game with tags, on its side (a loss or a win):

- A tag that is a reason of that side (by ``review_store.fold``: a built-in
  reason under the name the player gave it, one of the player's own, or a
  name a rename rule leads from) gives the game that reason.
- Every other tag becomes an own reason, grouped by ``fold`` over all games:
  named by the spelling on the most games (the oldest on a tie), marked
  ``origin = 'tags'``, and on each side shown when ``SHOWN_MIN_GAMES`` games
  of that side have it, off under that (still on its games and counted).
- What cannot be a reason goes into the game's note as a last line
  ``Tags: a, b``: a tag on a draw or an unfinished game, one naming the other
  side's built-in reason or a best-of-three reason on a best-of-one game,
  one over 30 characters, and the groups past the own-reason cap (the groups
  on the most games become reasons first).

The ``tags`` column is never changed: the row gets ``tags_moved_at`` and
readers stop showing its tags (``review_store.live_tags_sql``), so an older
build still sees them and a mistake loses nothing. A row whose leftover tags
do not fit the note keeps ``tags_moved_at`` NULL and its tags stay tags.
Running it twice changes nothing.
"""

from __future__ import annotations

import sqlite3
import sys
from typing import Any, Dict, List, Optional, Tuple

from . import review_edits, review_store
from .review_store import LOSS, SIDES, WIN, fold

#: A converted tag is shown on a side once this many of its games have it.
SHOWN_MIN_GAMES = 3
#: How a game's leftover tags are written into its note.
NOTE_PREFIX = "Tags: "


def split_tags(value: Any) -> List[str]:
    """A stored tags value as its tags: trimmed, blanks dropped, a tag once
    (by ``fold``; one without a letter or digit by its text)."""
    out: List[str] = []
    seen = set()
    for raw in str(value or "").split(","):
        tag = " ".join(raw.split())
        key = fold(tag) or tag
        if tag and key not in seen:
            seen.add(key)
            out.append(tag)
    return out


def _can_be_label(tag: str) -> bool:
    return bool(fold(tag)) and len(tag) <= review_store.MAX_LABEL_LENGTH and tag.isprintable()


def ready(conn: sqlite3.Connection) -> bool:
    """True when this database can convert: the review tables, migration 51's
    edits and the ``tags_moved_at`` column."""
    return (
        review_store.tables_ready(conn)
        and review_store.edits_ready(conn)
        and review_store.TAGS_MOVED_COLUMN in review_store._table_columns(conn, "game_annotations")
    )


def convert(conn: sqlite3.Connection) -> Dict[str, int]:
    """Turn every tag not yet converted into a reason (see the module's
    text), inside the caller's transaction. Returns what it did: ``games``
    read, tags ``matched`` to a reason on the list, ``reasons`` made (with
    how many are ``shown`` on a side), tags moved ``to_notes``, and games
    ``left`` as they were because their note had no room."""
    stats = {"games": 0, "matched": 0, "reasons": 0, "shown": 0, "to_notes": 0, "left": 0}
    if not ready(conn):
        return stats
    from .dashboard import MAX_ANNOTATION_NOTE_LENGTH

    rows = conn.execute(
        f"""
        SELECT a.game_id, a.tags, COALESCE(a.note, ''), g.outcome, COALESCE(m.best_of, 1),
               replace(datetime(a.updated_at, 'localtime'), ' ', 'T')
        FROM game_annotations a
        JOIN games g ON g.id = a.game_id
        LEFT JOIN matches m ON m.id = g.match_id
        WHERE COALESCE(a.tags, '') != '' AND a.{review_store.TAGS_MOVED_COLUMN} IS NULL
        ORDER BY COALESCE(g.started_at, g.ended_at), g.id
        """
    ).fetchall()
    if not rows:
        return stats
    rules = review_edits.renames(conn)
    by_side: Dict[str, Dict[str, review_store.Reason]] = {LOSS: {}, WIN: {}}
    for reason in review_store.catalog(conn):
        for side in reason.sides:
            by_side[side][fold(reason.label)] = reason
            if reason.builtin:
                by_side[side].setdefault(fold(reason.builtin), reason)
    # Names no own reason may take: a built-in reason's, whatever its side or state.
    reserved = set(review_store._BUILTIN_BY_FOLD)
    for reason in review_store.catalog(conn, include_deleted=True):
        if reason.builtin:
            reserved.add(fold(reason.label))

    def on_list(tag: str, side: str, best_of: int) -> Optional[str]:
        """The reason of ``side`` a tag names, when this game can take it."""
        key = fold(tag)
        reason = by_side[side].get(key)
        if reason is None and rules.get(key):
            reason = by_side[side].get(fold(rules[key]))
        if reason is None or (reason.bo3_only and best_of < 3):
            return None
        return reason.label

    # First pass: what each tag is. A tag that is no reason yet waits in its group.
    games: List[Dict[str, Any]] = []
    groups: Dict[str, Dict[str, Any]] = {}
    for game_id, tags, note, outcome, best_of, noted_at in rows:
        side = review_store.SIDE_OF_OUTCOME.get(str(outcome))
        game = {
            "id": str(game_id),
            "note": str(note),
            "at": noted_at,
            "reasons": [],
            "waiting": [],
            "leftover": [],
        }
        for tag in split_tags(tags):
            key = fold(tag)
            if side is None:
                game["leftover"].append(tag)
                continue
            label = on_list(tag, side, int(best_of or 1))
            if label:
                game["reasons"].append(label)
                stats["matched"] += 1
            elif key in reserved or not _can_be_label(tag):
                game["leftover"].append(tag)
            else:
                group = groups.setdefault(key, {"spellings": {}, LOSS: 0, WIN: 0})
                group["spellings"][tag] = group["spellings"].get(tag, 0) + 1
                group[side] += 1
                game["waiting"].append((key, tag))
        games.append(game)
    # The groups on the most games become reasons, up to the cap.
    room = max(
        0,
        review_store.MAX_OWN_REASONS
        - conn.execute(f"SELECT COUNT(*) FROM {review_store.OWN_TABLE}").fetchone()[0],
    )
    ranked = sorted(groups, key=lambda key: -(groups[key][LOSS] + groups[key][WIN]))
    made: Dict[str, str] = {}
    now = review_store._now()
    for key in ranked[:room]:
        group = groups[key]
        # Python's sort is stable and dicts keep insertion order: the oldest wins a tie.
        label = max(group["spellings"], key=lambda spelling: group["spellings"][spelling])
        hidden = {side: group[side] < SHOWN_MIN_GAMES for side in SIDES}
        added = conn.execute(
            f"INSERT OR IGNORE INTO {review_store.OWN_TABLE} (label, hidden, created_at, "
            f"{review_store.SIDE_COLUMN}, hidden_loss, hidden_win, origin) "
            "VALUES (?, 0, ?, ?, ?, ?, ?)",
            (label, now, LOSS, int(hidden[LOSS]), int(hidden[WIN]), review_store.ORIGIN_TAGS),
        ).rowcount
        if not added:
            continue
        review_edits._sync_legacy(conn, label)
        review_edits._drop_rule(conn, label)
        made[key] = label
        stats["reasons"] += 1
        stats["shown"] += not (hidden[LOSS] and hidden[WIN])
    # Second pass: the reasons onto the games, the rest into the notes.
    for game in games:
        stats["games"] += 1
        for key, tag in game["waiting"]:
            if key in made:
                game["reasons"].append(made[key])
            else:
                game["leftover"].append(tag)
        note = game["note"]
        if game["leftover"]:
            line = NOTE_PREFIX + ", ".join(game["leftover"])
            note = f"{note.rstrip()}\n{line}" if note.strip() else line
        fits = len(note) <= MAX_ANNOTATION_NOTE_LENGTH
        for label in game["reasons"]:
            conn.execute(
                f"INSERT OR IGNORE INTO {review_store.REASONS_TABLE} (game_id, reason, created_at) "
                "VALUES (?, ?, ?)",
                (game["id"], label, game["at"] or now),
            )
        if game["reasons"]:
            # A reason says something was learned (as picking one does).
            review_store._set_nothing(conn, [game["id"]], False)
        if not fits:
            # No room in the note for what is left: this game's tags stay tags.
            stats["left"] += 1
            print(
                f"Tags of game {game['id']} were left as tags: its note has no room for them.",
                file=sys.stderr,
            )
            continue
        stats["to_notes"] += len(game["leftover"])
        conn.execute(
            f"UPDATE game_annotations SET note = ?, {review_store.TAGS_MOVED_COLUMN} = ? "
            "WHERE game_id = ?",
            (note, now, game["id"]),
        )
    return stats


def unconverted(conn: sqlite3.Connection) -> Tuple[int, int]:
    """(games with tags not converted yet, games whose tags were): for tests
    and the audit."""
    column = review_store.TAGS_MOVED_COLUMN
    if column not in review_store._table_columns(conn, "game_annotations"):
        return 0, 0
    waiting, done = conn.execute(
        f"SELECT SUM(COALESCE(tags, '') != '' AND {column} IS NULL), "
        f"SUM({column} IS NOT NULL) FROM game_annotations"
    ).fetchone()
    return int(waiting or 0), int(done or 0)
