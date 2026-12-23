"""The AI usage log: every AI request, what the provider counted and what it cost.

Deck AI's automatic call and every AI Coach request log one row in
``ai_usage`` (``ai_store``), so the month's total on Settings → AI covers the
whole bill. A row holds the provider's own counts when it reported them
(``reported = 1``); otherwise the estimate (``reported = 0``: input tokens
are the characters sent / 3.8). ``output_tokens`` counts every output token
billed, hidden reasoning included, and ``reasoning_tokens`` the part that
was reasoning. ``input_price`` / ``output_price`` are the prices per million
tokens as used (the long-context tier when it applied); ``cost_usd`` is NULL
for a local model and for a model with no price.

``created_at`` is local time without a zone, like a game's start, so a month
is the calendar month here. The log is written only by ``log_usage``, which
never raises: a failed write prints one line and is dropped, and it never
waits long for the database (Deck AI's thread must not stall on it).

``GET /api/ai-usage?month=YYYY-MM`` reads a month (read-only).
"""

import re
import sqlite3
import statistics
import sys
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

from . import ai_store
from .game_derived import WRITE_LOCK

if TYPE_CHECKING:  # pragma: no cover
    from .ai_prices import ModelPrice
    from .deck_llm import Completion

KINDS = ("deck_name", "game", "losses", "sideboard", "match")
#: Characters per token before a model has history (measured on real prompts).
CHARS_PER_TOKEN = 3.8
#: Reported rows a model needs before its own figures replace the defaults.
CALIBRATION_MIN_ROWS = 5
#: Rows a month's summary lists, newest first.
MAX_ROWS = 200
#: How long a write waits for the write lock or the database before it is dropped.
WRITE_WAIT_SECONDS = 10.0

_MONTH_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


def _estimated_tokens(characters: int) -> int:
    return int(round(max(0, characters) / CHARS_PER_TOKEN))


def _report(message: str) -> None:
    print(f"AI usage: {message}", file=sys.stderr)


def log_usage(
    db_path: Path,
    *,
    kind: str,
    provider: str,
    model: str,
    local: bool,
    completion: "Completion",
    input_chars: int,
    price: Optional["ModelPrice"],
    estimate_tokens: Optional[int] = None,
) -> Optional[int]:
    """Store one request's usage; the new row's id, or None (no tables, or the
    write failed: one line is printed and the row is dropped). Never raises.

    ``estimate_tokens`` is the output estimate for a reply the provider did
    not count (default: the reply's characters / 3.8)."""
    try:
        return _log(
            Path(db_path),
            kind=kind,
            provider=provider,
            model=model,
            local=local,
            completion=completion,
            input_chars=input_chars,
            price=price,
            estimate_tokens=estimate_tokens,
        )
    except Exception as exc:  # noqa: BLE001 - the usage log never costs anything else
        _report(f"could not log a {kind} request ({type(exc).__name__}: {exc})")
        return None


def _row_values(
    *,
    kind: str,
    provider: str,
    model: str,
    local: bool,
    completion: "Completion",
    input_chars: int,
    price: Optional["ModelPrice"],
    estimate_tokens: Optional[int],
) -> Tuple[Any, ...]:
    from . import ai_prices

    ok = completion.text is not None
    reported = bool(completion.reported)
    if reported:
        input_tokens = completion.input_tokens
        output_tokens = completion.output_tokens
    else:
        input_tokens = _estimated_tokens(input_chars)
        if estimate_tokens is not None:
            output_tokens = max(0, int(estimate_tokens))
        else:
            output_tokens = _estimated_tokens(len(completion.text or ""))
    input_price = output_price = cost = None
    if price is not None and not local:
        input_price, output_price = ai_prices.rates(price, input_tokens or 0)
        # Tokens the provider counted were billed; an unanswered request
        # that counted nothing is not priced.
        if reported or ok:
            cost = ai_prices.cost_usd(price, input_tokens or 0, output_tokens or 0)
    return (
        kind,
        provider,
        model,
        1 if local else 0,
        int(input_chars),
        input_tokens,
        output_tokens,
        completion.reasoning_tokens if reported else None,
        completion.cached_tokens if reported else None,
        1 if reported else 0,
        input_price,
        output_price,
        cost,
        1 if ok else 0,
        datetime.now().isoformat(timespec="seconds"),
    )


def _log(db_path: Path, **values: Any) -> Optional[int]:
    if values["kind"] not in KINDS:
        raise ValueError(f"unknown kind {values['kind']!r}")
    row = _row_values(**values)
    if not db_path.is_file():
        return None
    if not WRITE_LOCK.acquire(timeout=WRITE_WAIT_SECONDS):
        raise TimeoutError("the database stayed busy")
    try:
        conn = sqlite3.connect(str(db_path), timeout=WRITE_WAIT_SECONDS)
        try:
            if not ai_store.tables_ready(conn):
                return None
            conn.execute("BEGIN IMMEDIATE")
            try:
                cursor = conn.execute(
                    "INSERT INTO ai_usage (kind, provider, model, local, input_chars, "
                    "input_tokens, output_tokens, reasoning_tokens, cached_tokens, reported, "
                    "input_price, output_price, cost_usd, ok, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    row,
                )
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            return int(cursor.lastrowid)
        finally:
            conn.close()
    finally:
        WRITE_LOCK.release()


# --------------------------------------------------------------------------
# Reading


def _read(db_path: Path) -> Optional[sqlite3.Connection]:
    path = Path(db_path).expanduser()
    if not path.is_file():
        return None
    conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    conn.execute("PRAGMA query_only = ON")
    return conn


def _month_bounds(month: str) -> Tuple[str, str]:
    year, number = int(month[:4]), int(month[5:7])
    start = f"{year:04d}-{number:02d}-01T00:00:00"
    year, number = (year + 1, 1) if number == 12 else (year, number + 1)
    return start, f"{year:04d}-{number:02d}-01T00:00:00"


def current_month() -> str:
    return datetime.now().strftime("%Y-%m")


def _empty(month: str, ready: bool) -> Dict[str, Any]:
    return {
        "ready": ready,
        "month": month,
        "requests": 0,
        "by_kind": {},
        "cost_by_kind": {},
        "cost_usd": None,
        "unpriced": 0,
        "local": 0,
        "estimated": 0,
        "rows": [],
    }


_ROW_COLUMNS = (
    "id",
    "kind",
    "provider",
    "model",
    "local",
    "input_tokens",
    "output_tokens",
    "reasoning_tokens",
    "reported",
    "cost_usd",
    "ok",
    "created_at",
)


def month_summary(
    db_path: Path, month: Optional[str] = None, *, include_rows: bool = True
) -> Dict[str, Any]:
    """A calendar month (local time) of AI requests: how many, by kind, the
    cost of the priced ones, how many had no price (cloud) or ran locally,
    and the newest ``MAX_ROWS`` rows. ``ready`` is False without the tables."""
    month = month or current_month()
    if not _MONTH_RE.match(month):
        raise ValueError("month must be YYYY-MM")
    conn = _read(db_path)
    if conn is None:
        return _empty(month, False)
    try:
        if not ai_store.tables_ready(conn):
            return _empty(month, False)
        start, end = _month_bounds(month)
        where = "created_at >= ? AND created_at < ?"
        summary = _empty(month, True)
        for kind, count, kind_cost in conn.execute(
            f"SELECT kind, COUNT(*), SUM(cost_usd) FROM ai_usage WHERE {where} "
            "GROUP BY kind ORDER BY kind",
            (start, end),
        ):
            summary["by_kind"][str(kind)] = int(count)
            if kind_cost is not None:
                summary["cost_by_kind"][str(kind)] = float(kind_cost)
        total, cost, unpriced, local, estimated = conn.execute(
            "SELECT COUNT(*), SUM(cost_usd), "
            # Answered (or counted) cloud requests with no price; a failed
            # request that counted nothing was not charged.
            "SUM(CASE WHEN cost_usd IS NULL AND local = 0 AND (ok = 1 OR reported = 1) "
            "THEN 1 ELSE 0 END), "
            "SUM(CASE WHEN local = 1 THEN 1 ELSE 0 END), "
            "SUM(CASE WHEN reported = 0 THEN 1 ELSE 0 END) "
            f"FROM ai_usage WHERE {where}",
            (start, end),
        ).fetchone()
        summary.update(
            requests=int(total or 0),
            cost_usd=float(cost) if cost is not None else None,
            unpriced=int(unpriced or 0),
            local=int(local or 0),
            estimated=int(estimated or 0),
        )
        if include_rows:
            rows: List[Dict[str, Any]] = []
            for values in conn.execute(
                f"SELECT {', '.join(_ROW_COLUMNS)} FROM ai_usage WHERE {where} "
                "ORDER BY created_at DESC, id DESC LIMIT ?",
                (start, end, MAX_ROWS),
            ):
                row = dict(zip(_ROW_COLUMNS, values))
                for flag in ("local", "reported", "ok"):
                    row[flag] = bool(row[flag])
                rows.append(row)
            summary["rows"] = rows
        else:
            summary.pop("rows")
        return summary
    finally:
        conn.close()


def spending_pause(db_path: Optional[Path], *, local: bool) -> Optional[str]:
    """Use the same local calendar month and recorded USD as Settings.
    A request already sent can cross the threshold. Unpriced rows carry no USD.
    """
    if local:
        return None
    from . import ai_settings, deck_llm

    cents = ai_settings.load(deck_llm.settings_path())["monthly_limit_cents"]
    if cents is None:
        return None
    unavailable = "Hosted AI paused because Tapps could not read this month's spending."
    if db_path is None:
        return unavailable
    try:
        month = month_summary(db_path, include_rows=False)
    except (OSError, sqlite3.Error):
        return unavailable
    if not month["ready"]:
        return unavailable
    # Sum fractional cents before comparing. Ignore only float summation noise.
    if round((month["cost_usd"] or 0) * 100, 8) >= cents:
        return (
            f"Hosted AI paused at the ${cents / 100:,.2f} monthly limit. "
            "Raise the limit in Settings → AI or wait until next month."
        )
    return None


def calibration(db_path: Path, provider: str, model: str, kind: str) -> Dict[str, Optional[float]]:
    """A model's own figures for a kind of request, from its reported rows:
    characters per token, the median visible reply and the median reasoning.
    Each is None until ``CALIBRATION_MIN_ROWS`` reported rows have it."""
    figures: Dict[str, Optional[float]] = {
        "chars_per_token": None,
        "median_output": None,
        "median_reasoning": None,
    }
    try:
        conn = _read(db_path)
    except sqlite3.Error:
        return figures
    if conn is None:
        return figures
    try:
        if not ai_store.tables_ready(conn):
            return figures
        rows = conn.execute(
            "SELECT input_chars, input_tokens, output_tokens, reasoning_tokens FROM ai_usage "
            "WHERE provider = ? AND model = ? AND kind = ? AND reported = 1 AND ok = 1 "
            "ORDER BY id DESC LIMIT 200",
            (provider, model, kind),
        ).fetchall()
    except sqlite3.Error:
        return figures
    finally:
        conn.close()
    return _figures(rows)


def calibrations(db_path: Path, kind: str) -> Dict[Tuple[str, str], Dict[str, Optional[float]]]:
    """``calibration``'s figures for every model with reported rows of a kind,
    by ``(provider, model)``, read in one statement (Settings' price table),
    plus ``median_input`` (input tokens). Models under five rows are left out."""
    try:
        conn = _read(db_path)
    except sqlite3.Error:
        return {}
    if conn is None:
        return {}
    try:
        if not ai_store.tables_ready(conn):
            return {}
        rows = conn.execute(
            "SELECT provider, model, input_chars, input_tokens, output_tokens, reasoning_tokens "
            "FROM ai_usage WHERE kind = ? AND reported = 1 AND ok = 1 ORDER BY id DESC",
            (kind,),
        ).fetchall()
    except sqlite3.Error:
        return {}
    finally:
        conn.close()
    grouped: Dict[Tuple[str, str], List[Tuple[Any, ...]]] = {}
    for provider, model, *values in rows:
        group = grouped.setdefault((str(provider), str(model)), [])
        if len(group) < 200:
            group.append(tuple(values))
    found: Dict[Tuple[str, str], Dict[str, Optional[float]]] = {}
    for key, values in grouped.items():
        if len(values) < CALIBRATION_MIN_ROWS:
            continue
        figures = _figures(values)
        inputs = [tokens for _c, tokens, _o, _r in values if tokens]
        figures["median_input"] = (
            float(statistics.median(inputs)) if len(inputs) >= CALIBRATION_MIN_ROWS else None
        )
        if kind == "deck_name":
            # Providers do not always break out reasoning. Use the billed total.
            outputs = [out for _c, _i, out, _r in values if out is not None]
            if len(outputs) >= CALIBRATION_MIN_ROWS:
                figures["median_billed_output"] = float(statistics.median(outputs))
        found[key] = figures
    return found


def _figures(rows: List[Tuple[Any, ...]]) -> Dict[str, Optional[float]]:
    figures: Dict[str, Optional[float]] = {
        "chars_per_token": None,
        "median_output": None,
        "median_reasoning": None,
    }
    ratios = [chars / tokens for chars, tokens, _o, _r in rows if chars and tokens]
    visible = [out - (reasoning or 0) for _c, _i, out, reasoning in rows if out is not None]
    reasoning = [value for _c, _i, _o, value in rows if value is not None]
    if len(ratios) >= CALIBRATION_MIN_ROWS:
        figures["chars_per_token"] = float(statistics.median(ratios))
    if len(visible) >= CALIBRATION_MIN_ROWS:
        figures["median_output"] = float(statistics.median(visible))
    if len(reasoning) >= CALIBRATION_MIN_ROWS:
        figures["median_reasoning"] = float(statistics.median(reasoning))
    return figures


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, Dict[str, Any]]]:
    """``GET /api/ai-usage?month=YYYY-MM``: a month's requests (read-only)."""
    if path != "/api/ai-usage":
        return None
    month = (query.get("month") or [None])[0] or None
    try:
        return 200, month_summary(db_path, month)
    except ValueError as exc:
        return 400, {"error": str(exc)}
    except sqlite3.Error as exc:
        return 503, {"error": f"The database could not be read ({exc})."}
