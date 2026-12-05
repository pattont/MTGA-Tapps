"""The player's deck names follow Arena's deck id.

A deck renamed in Arena keeps its id (``participants.deck_id``). The tracker
names each new game with the deck's newest name (``_takes_deck_name``), but
the games played before the rename kept the old one, and every page groups
the player's games by ``participants.deck_name``: one deck read as two.

Arena's name is the only source (there is no rename in the tracker). Two
writers bring the older games along, with one rule:

- **At game save** (``follow_at_save``), right after the game's rows are
  written: the deck id's other names become the name of its newest game.
- **Once over the history** (``follow_history``), on a daemon thread after
  launch, in batches under ``game_derived.WRITE_LOCK``, resumable through the
  ``maintenance_state`` watermark ``own_deck_names`` (the highest player
  ``participants.rowid`` covered). A backup merge clears ``maintenance_state``,
  so the pass reads everything again after one.

The guard: players sometimes turn one Arena deck into another deck (a new list
under a new name, same id). Two names merge only when their decklists are
mostly the same: each name's newest registered main deck for that id (game 1,
Bo1 or no game number: ``dashboard._REGISTERED_LIST_SQL``; a post-board list
only when the name has no other) shares at least ``MIN_SHARED`` of the larger
list's copies. A name with no decklist at all (games recorded before the
tracker kept lists) merges: the id is the only evidence, and it matches.
When the guard refuses, both names stay.

What is keyed by the player's deck name moves with it: sideboard plans
(``sideboard_plans.own_deck``; on a key clash the plan saved later wins, the
other is deleted with its lines) and saved AI Coach answers
(``ai_reviews.own_deck``). Only when no game is left under the old name (two
Arena decks can share a name) and never a row saved for another deck id.

Every rename bumps the ``own_deck_names_renamed`` counter in
``maintenance_state``, which the dashboard's response-cache fingerprint reads,
and ``generation()`` for this process's overlay memo key.
"""

import re
import sqlite3
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, NamedTuple, Optional, Tuple

from .analytics import AnalyticsStore
from .game_derived import WRITE_LOCK

STATE = "own_deck_names"
#: Bump to read every deck id once more (a change to the guard or the rule).
STATE_VERSION = 1
#: A counter, bumped in the transaction of every rename (the dashboard's
#: response-cache fingerprint reads it).
RENAMED_STATE = "own_deck_names_renamed"
#: Two names of one deck id merge when their newest registered lists share at
#: least this share of the larger list's copies. Measured on a real history
#: (1,364 player games, 87 deck ids with several lists): one deck's lists
#: never moved below 90% from first to last, while different decks of the
#: same archetype reached 75-100% and different archetypes stayed under 73%.
MIN_SHARED = 0.80
#: Deck ids per transaction in the history pass.
BATCH = 50
#: Seconds between batches, so the tracker thread takes the lock (and the GIL).
_PAUSE = 0.01
#: Tries to start one batch while another writer holds the database.
BUSY_TRIES = 3
#: ``dashboard._REGISTERED_LIST_SQL`` (a test holds them equal; the dashboard
#: is too heavy to import here).
REGISTERED_LIST_SQL = "COALESCE(g.game_number, 1) <= 1"

_TYPE_SUFFIX_RE = re.compile(r"\s*\([^()]*\)\s*$")


class Followed(NamedTuple):
    """What ``follow_deck_id`` did for one deck id."""

    renamed: List[Tuple[str, str, int]]  # (old name, new name, rows)
    held: List[Tuple[str, str, float]]  # (old name, kept-apart name, share)


def _has_text(value: Any) -> bool:
    return bool(str(value or "").strip())


def _card_key(name: str) -> str:
    cleaned = _TYPE_SUFFIX_RE.sub("", name).strip() or name
    return cleaned.casefold()


def _main_deck(conn: sqlite3.Connection, participant_id: Any) -> Dict[str, int]:
    cards: Dict[str, int] = {}
    for name, quantity in conn.execute(
        "SELECT display_name, quantity FROM game_deck_cards "
        "WHERE participant_id = ? AND deck_zone = 'deck'",
        (participant_id,),
    ):
        key = _card_key(str(name or ""))
        cards[key] = cards.get(key, 0) + int(quantity or 0)
    return cards


def shared_share(first: Dict[str, int], second: Dict[str, int]) -> float:
    """Copies the two lists share (the smaller quantity of each card) over the
    larger list's size; 0.0 when both are empty."""
    larger = max(sum(first.values()), sum(second.values()))
    if larger <= 0:
        return 0.0
    shared = sum(min(quantity, second.get(card, 0)) for card, quantity in first.items())
    return shared / larger


def follow_deck_id(conn: sqlite3.Connection, deck_id: str) -> Followed:
    """Give every player row of ``deck_id`` the name of its newest game, where
    the guard agrees, inside the caller's transaction. Moves what is keyed by
    an old name once no game carries it any more."""
    renamed: List[Tuple[str, str, int]] = []
    held: List[Tuple[str, str, float]] = []
    if not _has_text(deck_id):
        return Followed(renamed, held)
    rows = conn.execute(
        "SELECT p.id, p.deck_name, "
        f"({REGISTERED_LIST_SQL}) AS registered, "
        "EXISTS (SELECT 1 FROM game_deck_cards d "
        "        WHERE d.participant_id = p.id AND d.deck_zone = 'deck') AS has_list "
        "FROM participants p JOIN games g ON g.id = p.game_id "
        "WHERE p.role = 'player' AND p.deck_id = ? AND TRIM(COALESCE(p.deck_name, '')) != '' "
        "ORDER BY COALESCE(g.started_at, g.ended_at) DESC, p.rowid DESC",
        (deck_id,),
    ).fetchall()
    names: List[str] = []
    list_of: Dict[str, Any] = {}
    fallback_of: Dict[str, Any] = {}
    for participant_id, name, registered, has_list in rows:
        name = str(name)
        if name not in names:
            names.append(name)
        if has_list:
            if registered and name not in list_of:
                list_of[name] = participant_id
            fallback_of.setdefault(name, participant_id)
    if len(names) < 2:
        return Followed(renamed, held)
    target = names[0]

    def newest_list(name: str) -> Optional[Dict[str, int]]:
        participant_id = list_of.get(name, fallback_of.get(name))
        return _main_deck(conn, participant_id) if participant_id is not None else None

    target_list = newest_list(target)
    for old in names[1:]:
        if target_list:
            old_list = newest_list(old)
            if old_list:
                share = shared_share(target_list, old_list)
                if share < MIN_SHARED:
                    held.append((old, target, share))
                    continue
        count = conn.execute(
            "UPDATE participants SET deck_name = ? "
            "WHERE role = 'player' AND deck_id = ? AND deck_name = ?",
            (target, deck_id, old),
        ).rowcount
        renamed.append((old, target, int(count or 0)))
        if not _name_in_use(conn, old):
            _move_keyed_rows(conn, deck_id, old, target)
    if renamed:
        _count_rename(conn)
    return Followed(renamed, held)


def _name_in_use(conn: sqlite3.Connection, name: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM participants WHERE role = 'player' AND deck_name = ? LIMIT 1",
            (name,),
        ).fetchone()
        is not None
    )


def _table_exists(conn: sqlite3.Connection, name: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)
        ).fetchone()
        is not None
    )


def _ours(alias: str = "") -> str:
    """A saved row belongs to this deck id, or to no id at all."""
    column = f"{alias}own_deck_id"
    return f"(COALESCE({column}, '') = '' OR {column} = ?)"


def _move_keyed_rows(conn: sqlite3.Connection, deck_id: str, old: str, new: str) -> None:
    """Sideboard plans and AI Coach answers saved under ``old`` for this deck
    move to ``new``. A plan whose key ``new`` already holds: the one saved
    later stays, the other goes with its lines."""
    if _table_exists(conn, "sideboard_plans") and _table_exists(conn, "sideboard_plan_cards"):
        plans = conn.execute(
            "SELECT id, opponent, opponent_kind, side, updated_at FROM sideboard_plans "
            f"WHERE own_deck = ? AND {_ours()}",
            (old, deck_id),
        ).fetchall()
        for plan_id, opponent, kind, side, updated_at in plans:
            clash = conn.execute(
                "SELECT id, updated_at FROM sideboard_plans "
                "WHERE own_deck = ? AND opponent = ? AND opponent_kind = ? AND side = ?",
                (new, opponent, kind, side),
            ).fetchone()
            if clash is not None:
                if str(clash[1] or "") >= str(updated_at or ""):
                    _delete_plan(conn, plan_id)
                    continue
                _delete_plan(conn, clash[0])
            conn.execute("UPDATE sideboard_plans SET own_deck = ? WHERE id = ?", (new, plan_id))
    if _table_exists(conn, "ai_reviews"):
        conn.execute(
            f"UPDATE ai_reviews SET own_deck = ? WHERE own_deck = ? AND {_ours()}",
            (new, old, deck_id),
        )


def _delete_plan(conn: sqlite3.Connection, plan_id: Any) -> None:
    conn.execute("DELETE FROM sideboard_plan_cards WHERE plan_id = ?", (plan_id,))
    conn.execute("DELETE FROM sideboard_plans WHERE id = ?", (plan_id,))


def _count_rename(conn: sqlite3.Connection) -> None:
    stored = AnalyticsStore.maintenance_watermark(conn, RENAMED_STATE, 1)
    count = int(stored) if stored is not None and stored.isdigit() else 0
    AnalyticsStore.set_maintenance_watermark(conn, RENAMED_STATE, 1, count + 1)


# --- the two writers ---------------------------------------------------------


def follow_at_save(conn: sqlite3.Connection, player_participant_id: Any) -> Followed:
    """After a game is saved (the caller holds ``WRITE_LOCK``): its deck id's
    older names follow, inside one immediate transaction the caller commits."""
    row = conn.execute(
        "SELECT deck_id FROM participants WHERE id = ? AND role = 'player'",
        (player_participant_id,),
    ).fetchone()
    if row is None or not _has_text(row[0]):
        return Followed([], [])
    if not _begin_immediate(conn):
        raise sqlite3.OperationalError("database is locked")
    followed = follow_deck_id(conn, str(row[0]))
    return followed


def follow_history(
    conn: sqlite3.Connection,
    stop: Optional[threading.Event] = None,
    batch: int = BATCH,
) -> Followed:
    """Every deck id with several names and a player row past the watermark,
    ``batch`` deck ids a transaction under ``WRITE_LOCK``. Safe to stop
    between batches: the next run carries on from the watermark."""
    renamed: List[Tuple[str, str, int]] = []
    held: List[Tuple[str, str, float]] = []
    stored = AnalyticsStore.maintenance_watermark(conn, STATE, STATE_VERSION)
    since = int(stored) if stored is not None and stored.isdigit() else 0
    top = int(
        conn.execute("SELECT MAX(rowid) FROM participants WHERE role = 'player'").fetchone()[0] or 0
    )
    if top <= since:
        return Followed(renamed, held)
    todo = conn.execute(
        "SELECT deck_id, MAX(rowid) FROM participants "
        "WHERE role = 'player' AND TRIM(COALESCE(deck_id, '')) != '' "
        "AND TRIM(COALESCE(deck_name, '')) != '' "
        "GROUP BY deck_id HAVING MAX(rowid) > ? AND COUNT(DISTINCT deck_name) > 1 "
        "ORDER BY MAX(rowid)",
        (since,),
    ).fetchall()
    size = max(1, int(batch))
    start = 0
    busy = 0
    while start < len(todo):
        if stop is not None and stop.is_set():
            return Followed(renamed, held)
        chunk = todo[start : start + size]
        changed = False
        with WRITE_LOCK:
            began = _begin_immediate(conn)
            if began:
                with conn:
                    for deck_id, _rowid in chunk:
                        followed = _follow_one(conn, str(deck_id))
                        renamed.extend(followed.renamed)
                        held.extend(followed.held)
                        changed = changed or bool(followed.renamed)
                    AnalyticsStore.set_maintenance_watermark(
                        conn, STATE, STATE_VERSION, int(chunk[-1][1])
                    )
        if not began:
            busy += 1
            if busy >= BUSY_TRIES:
                raise sqlite3.OperationalError(
                    f"database is locked: {busy} tries to start a batch, none got the lock"
                )
            time.sleep(_PAUSE)
            continue
        if changed:
            note_renamed()
        busy = 0
        start += size
        time.sleep(_PAUSE)
    if stop is not None and stop.is_set():
        return Followed(renamed, held)
    with WRITE_LOCK, conn:
        AnalyticsStore.set_maintenance_watermark(conn, STATE, STATE_VERSION, top)
    return Followed(renamed, held)


def _follow_one(conn: sqlite3.Connection, deck_id: str) -> Followed:
    """``follow_deck_id`` inside a savepoint: a deck id that raises is
    reported once and left as it was, and the batch goes on."""
    conn.execute("SAVEPOINT own_deck_name")
    try:
        followed = follow_deck_id(conn, deck_id)
    except Exception as exc:  # noqa: BLE001 - one bad deck must not stop the pass
        conn.execute("ROLLBACK TO own_deck_name")
        conn.execute("RELEASE own_deck_name")
        print(
            f"Deck names: could not follow deck {deck_id} ({type(exc).__name__}: {exc})",
            file=sys.stderr,
        )
        return Followed([], [])
    conn.execute("RELEASE own_deck_name")
    return followed


def _begin_immediate(conn: sqlite3.Connection) -> bool:
    """``BEGIN IMMEDIATE`` unless a transaction is open; False when busy."""
    if conn.in_transaction:
        return True
    try:
        conn.execute("BEGIN IMMEDIATE")
    except sqlite3.OperationalError as exc:
        message = str(exc).lower()
        if "locked" in message or "busy" in message:
            return False
        raise
    return True


# --- this process's generation (the overlay's memo key) ----------------------

_generation = 0
_generation_lock = threading.Lock()


def generation() -> int:
    """Renames committed by this process."""
    return _generation


def note_renamed() -> None:
    """Call after a rename has been committed."""
    global _generation
    with _generation_lock:
        _generation += 1


# --- background thread ---------------------------------------------------------

_worker: Optional[threading.Thread] = None
_worker_stop = threading.Event()
_worker_guard = threading.Lock()


def start_history(db_path: Optional[Path]) -> bool:
    """Run ``follow_history`` on a daemon thread with its own connection,
    unless one is already running. Never blocks tracking."""
    global _worker
    if db_path is None or not Path(db_path).is_file():
        return False
    with _worker_guard:
        if _worker is not None and _worker.is_alive():
            return False
        _worker_stop.clear()

        def work() -> None:
            try:
                conn = sqlite3.connect(Path(db_path), timeout=10.0)
                try:
                    conn.execute("PRAGMA busy_timeout = 10000")
                    if _table_exists(conn, "participants"):
                        follow_history(conn, _worker_stop)
                finally:
                    conn.close()
            except Exception as exc:  # noqa: BLE001 - never take the tracker down
                print(f"Deck names: following deck ids failed ({exc})", file=sys.stderr)

        _worker = threading.Thread(target=work, name="own-deck-names", daemon=True)
        _worker.start()
        return True


def stop_history(timeout: float = 5.0) -> None:
    """Ask the pass to stop after its current batch and wait for it."""
    with _worker_guard:
        worker = _worker
        _worker_stop.set()
    if worker is not None and worker.is_alive():
        worker.join(timeout)
