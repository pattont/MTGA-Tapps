"""Saved AI Coach answers (the ``ai_reviews`` table, migration 45).

One row per answer: its kind (``game``, ``sideboard`` or ``losses``), what it
is about (a game id, or an own deck and an opponent; a losses review against
every opponent has no opponent), the
provider and model that wrote it, the prompt's version, size and cut level,
the reply (``structured``: the validated JSON in ``reply_json``; ``plain``:
the text as written) and the ``ai_usage`` row of the request.

Readers check ``ai_store.tables_ready`` (the dashboard never migrates):
without the tables there is nothing to list. Every write holds
``game_derived.WRITE_LOCK`` with ``BEGIN IMMEDIATE``; it raises ``NotReady``
without the tables (the routes answer 409) and ``DatabaseBusy`` when the
database stays busy (503).

A reset empties the table (the answers describe games a reset deletes); a
backup merge adds the backup's answers once (``merge_reviews``), keyed by
``(kind, game_id, own_deck, opponent, created_at, model)``.
"""

import json
import re
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from . import ai_store
from .game_derived import WRITE_LOCK

KINDS = ("game", "losses", "sideboard", "match")
STATUSES = ("structured", "plain")
#: How long a write waits for the database before it gives up (503).
WRITE_WAIT_SECONDS = 5.0


class NotReady(Exception):
    """The database has no AI tables yet (the routes answer 409)."""

    status = 409
    code = "NOT_READY"

    def __init__(self, message: str = ai_store.NOT_READY) -> None:
        super().__init__(message)


class DatabaseBusy(Exception):
    """The database stayed busy (the routes answer 503)."""

    status = 503
    code = "db_busy"

    def __init__(self, message: str = "The database is busy. Try again in a moment.") -> None:
        super().__init__(message)


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _write(db_path: Path, work: Any) -> Any:
    """Run ``work(conn)`` in one immediate transaction under ``WRITE_LOCK``."""
    db_path = Path(db_path).expanduser()
    if not db_path.is_file():
        raise NotReady(f"Dashboard database not found: {db_path}")
    if not WRITE_LOCK.acquire(timeout=WRITE_WAIT_SECONDS):
        raise DatabaseBusy()
    try:
        conn = sqlite3.connect(str(db_path), timeout=WRITE_WAIT_SECONDS)
        try:
            if not ai_store.tables_ready(conn):
                raise NotReady()
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                raise DatabaseBusy() from exc
            try:
                result = work(conn)
            except BaseException:
                conn.rollback()
                raise
            conn.commit()
            return result
        finally:
            conn.close()
    finally:
        WRITE_LOCK.release()


def save_review(
    db_path: Path,
    *,
    kind: str,
    provider: str,
    model: str,
    prompt_version: int,
    status: str,
    reply_text: str,
    reply_json: Optional[dict],
    input_chars: int,
    cut_level: int,
    usage_id: Optional[int],
    game_id: Optional[str] = None,
    own_deck: Optional[str] = None,
    own_deck_id: Optional[str] = None,
    opponent: Optional[str] = None,
    question: Optional[str] = None,
    scope: Optional[dict] = None,
) -> int:
    """Store one answer; its new id."""
    if kind not in KINDS:
        raise ValueError(f"Unknown review kind {kind!r}")
    if status not in STATUSES:
        raise ValueError(f"Unknown review status {status!r}")
    row = (
        kind,
        game_id,
        own_deck,
        own_deck_id,
        opponent,
        question,
        provider,
        model,
        int(prompt_version),
        int(input_chars),
        int(cut_level),
        status,
        json.dumps(reply_json, ensure_ascii=False) if reply_json is not None else None,
        str(reply_text or ""),
        json.dumps(scope, ensure_ascii=False) if scope is not None else None,
        usage_id,
        _now(),
    )

    def work(conn: sqlite3.Connection) -> int:
        cursor = conn.execute(
            "INSERT INTO ai_reviews (kind, game_id, own_deck, own_deck_id, opponent, question, "
            "provider, model, prompt_version, input_chars, cut_level, status, reply_json, "
            "reply_text, scope_json, usage_id, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            row,
        )
        return int(cursor.lastrowid)

    return _write(db_path, work)


# --------------------------------------------------------------------------
# Reading


def _read(db_path: Path) -> Optional[sqlite3.Connection]:
    path = Path(db_path).expanduser()
    if not path.is_file():
        return None
    conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    conn.execute("PRAGMA query_only = ON")
    return conn


_COLUMNS = (
    "r.id",
    "r.kind",
    "r.game_id",
    "r.own_deck",
    "r.own_deck_id",
    "r.opponent",
    "r.question",
    "r.provider",
    "r.model",
    "r.prompt_version",
    "r.input_chars",
    "r.cut_level",
    "r.status",
    "r.reply_json",
    "r.reply_text",
    "r.scope_json",
    "r.usage_id",
    "r.created_at",
    "u.input_tokens",
    "u.output_tokens",
    "u.reasoning_tokens",
    "u.reported",
    "u.cost_usd",
    "u.local",
)


def _loads(text: Any) -> Optional[dict]:
    if not text:
        return None
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def _row_body(values: Iterable[Any]) -> Dict[str, Any]:
    from . import deck_llm

    (
        review_id,
        kind,
        game_id,
        own_deck,
        own_deck_id,
        opponent,
        question,
        provider,
        model,
        prompt_version,
        input_chars,
        cut_level,
        status,
        reply_json,
        reply_text,
        scope_json,
        usage_id,
        created_at,
        input_tokens,
        output_tokens,
        reasoning_tokens,
        reported,
        cost_usd,
        local,
    ) = tuple(values)
    info = deck_llm.get_provider_info(str(provider))
    return {
        "id": int(review_id),
        "kind": kind,
        "game_id": game_id,
        "own_deck": own_deck,
        "own_deck_id": own_deck_id,
        "opponent": opponent,
        "question": question,
        "provider": provider,
        # "OpenAI", not "OpenAI (ChatGPT)": the page says "OpenAI counted ...".
        "provider_label": re.sub(r"\s*\(.*\)$", "", deck_llm.provider_label(str(provider))),
        "local": bool(local) if local is not None else bool(info and info.local),
        "model": model,
        "prompt_version": prompt_version,
        "input_chars": input_chars,
        "cut_level": cut_level,
        "status": status,
        "reply": _loads(reply_json),
        "text": reply_text or "",
        "scope": _loads(scope_json),
        "created_at": created_at,
        "usage": (
            {
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "reasoning_tokens": reasoning_tokens,
                "reported": bool(reported),
                "cost_usd": cost_usd,
            }
            if usage_id is not None and reported is not None
            else None
        ),
    }


def _select(where: str) -> str:
    return (
        f"SELECT {', '.join(_COLUMNS)} FROM ai_reviews r "
        f"LEFT JOIN ai_usage u ON u.id = r.usage_id WHERE {where} "
        "ORDER BY r.created_at DESC, r.id DESC"
    )


def list_reviews(
    db_path: Path,
    *,
    kind: str,
    game_id: Optional[str] = None,
    own_deck: Optional[str] = None,
    opponent: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """A kind's saved answers, newest first, each with its request's usage
    (``usage``: the provider's counts and cost, or None). Empty without the
    tables. ``game_id``, ``own_deck`` and ``opponent`` narrow the list."""
    conn = _read(db_path)
    if conn is None:
        return []
    try:
        if not ai_store.tables_ready(conn):
            return []
        clauses, params = ["r.kind = ?"], [kind]
        for column, value in (("game_id", game_id), ("own_deck", own_deck), ("opponent", opponent)):
            if value is not None:
                clauses.append(f"r.{column} = ?")
                params.append(value)
        return [_row_body(row) for row in conn.execute(_select(" AND ".join(clauses)), params)]
    finally:
        conn.close()


def latest_for_games(conn: sqlite3.Connection, game_ids: Iterable[str]) -> Dict[str, Dict]:
    """The newest game answer of each game, by game id (the deck report).
    Reads on the caller's connection, the ids a slice at a time."""
    from .dashboard import _in_chunks

    if not ai_store.tables_ready(conn):
        return {}
    found: Dict[str, Dict[str, Any]] = {}
    for marks, chunk in _in_chunks(sorted({str(game_id) for game_id in game_ids})):
        for row in conn.execute(_select(f"r.kind = 'game' AND r.game_id IN ({marks})"), chunk):
            body = _row_body(row)
            # Newest first: the first row of a game is its newest.
            found.setdefault(str(body["game_id"]), body)
    return found


def latest_losses(conn: sqlite3.Connection, own_deck: str) -> Optional[Dict[str, Any]]:
    """The newest losses review of ``own_deck`` against every opponent (the
    deck report), on the caller's connection; None without one or the tables."""
    if not ai_store.tables_ready(conn):
        return None
    row = conn.execute(
        _select("r.kind = 'losses' AND r.own_deck = ? AND r.opponent IS NULL") + " LIMIT 1",
        (own_deck,),
    ).fetchone()
    return _row_body(row) if row else None


def counts(db_path: Path) -> Dict[str, int]:
    """Saved answers per kind (Settings' cards); empty without the tables."""
    conn = _read(db_path)
    if conn is None:
        return {}
    try:
        if not ai_store.tables_ready(conn):
            return {}
        return {
            str(kind): int(count)
            for kind, count in conn.execute(
                "SELECT kind, COUNT(*) FROM ai_reviews GROUP BY kind ORDER BY kind"
            )
        }
    finally:
        conn.close()


def remove(
    db_path: Path,
    *,
    review_id: Optional[int] = None,
    kind: Optional[str] = None,
    all_: bool = False,
) -> int:
    """Delete one answer, every answer of a kind, or all of them; how many.
    The usage log keeps its rows: money spent stays counted."""
    if all_:
        where, params = "1 = 1", []
    elif review_id is not None:
        where, params = "id = ?", [int(review_id)]
    elif kind is not None:
        if kind not in KINDS:
            raise ValueError(f"Unknown review kind {kind!r}")
        where, params = "kind = ?", [kind]
    else:
        raise ValueError("Say which answers to delete: an id, a kind or all")

    def work(conn: sqlite3.Connection) -> int:
        return int(conn.execute(f"DELETE FROM ai_reviews WHERE {where}", params).rowcount)

    return _write(db_path, work)


_MERGE_COLUMNS = (
    "kind",
    "game_id",
    "own_deck",
    "own_deck_id",
    "opponent",
    "question",
    "provider",
    "model",
    "prompt_version",
    "input_chars",
    "cut_level",
    "status",
    "reply_json",
    "reply_text",
    "scope_json",
    "created_at",
)


def merge_reviews(conn: sqlite3.Connection, schema: str) -> int:
    """Add the answers of the attached database ``schema`` (a backup being
    merged) that this one lacks, inside the caller's transaction. An answer
    with the same kind, game, deck, opponent, time and model is already here
    and is left out (the local copy wins). The usage log is not merged, so a
    merged answer has no usage row. Returns the answers added."""
    if not ai_store.tables_ready(conn) or not ai_store.tables_ready(conn, schema):
        return 0
    columns = ", ".join(_MERGE_COLUMNS)
    from .game_delete import TOMBSTONE_TABLE, table_ready as tombstones_ready

    # An answer about a game the player deleted stays deleted with it.
    deleted = (
        f"AND (s.game_id IS NULL OR s.game_id NOT IN (SELECT game_id FROM main.{TOMBSTONE_TABLE})) "
        if tombstones_ready(conn)
        else ""
    )
    cursor = conn.execute(
        f"INSERT INTO main.ai_reviews ({columns}, usage_id) "
        f"SELECT {', '.join('s.' + column for column in _MERGE_COLUMNS)}, NULL "
        f"FROM {schema}.ai_reviews s WHERE NOT EXISTS (SELECT 1 FROM main.ai_reviews m "
        "WHERE m.kind = s.kind AND m.game_id IS s.game_id AND m.own_deck IS s.own_deck "
        "AND m.opponent IS s.opponent AND m.created_at = s.created_at AND m.model = s.model) "
        f"{deleted}"
        "ORDER BY s.id"
    )
    return max(0, int(cursor.rowcount))
