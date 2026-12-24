"""The AI Coach's routes and its one background job.

Routes (every one but ``status`` answers 403 while Settings → AI or that
kind's switch is off; the dashboard takes local-origin JSON only for POSTs):

- ``GET /api/ai-review/status``: switches, provider, local limits, the
  running job.
- ``GET /api/ai-review?kind=game&game_id=``: ``{ready, reviews, images}``, newest
  first; ``kind=sideboard&deck=&group=`` lists the suggested plans for one own
  deck against an opponent group, each with ``stale`` (the deck's newest list
  is no longer the one sent); ``kind=losses&deck=[&group= | &opponent_deck=]``
  the losses reviews for one own deck (against every opponent, or one
  opponent deck), with the losses in scope and their rows.
- ``GET /api/ai-review/job?id=``: a job's state.
- ``POST /api/ai-review/estimate``: the prompt's size and cost. No network.
- ``POST /api/ai-review/preview``: ``{text}``, exactly what would be sent.
- ``POST /api/ai-review/start``: 202 ``{job}``; 409 ``busy`` / ``no_provider`` / ``spending_paused`` /
  ``NOT_READY``, 422 ``too_long`` / ``name_left`` / ``no_decklist`` /
  ``too_few_losses``, 400.

``estimate``, ``preview`` and ``start`` take ``{kind: "game", game_id,
question?}``, ``{kind: "sideboard", deck, group | opponent_deck}`` or ``{kind:
"losses", deck, n?, group? | opponent_deck?}`` (``n`` 5, 10 or 20; 10 when left
out). A sideboard plan is saved under the own deck and the opponent's plan
group (the key the player's own plans use); its ``scope`` keeps the decklist
digest and the match ids it was made from. A losses review is saved under the
own deck and the opponent deck asked for (NULL for every opponent); its
``scope`` keeps the losses' game ids, newest first (A, B, C...).
- ``POST /api/ai-review/cancel``: ends the job; nothing is stored.
- ``POST /api/ai-review/remove``: ``{id}``, ``{kind}`` or ``{all: true}``.

A job (``start_job``) builds the prompt on the request's thread (a local read,
so a game too long or a name left is refused at once), then runs on a daemon
thread: one request through ``deck_llm.complete``, the usage logged, the reply
checked, the answer saved. One job at a time; it never runs on the tracker
thread or holds up the dashboard handler. A finished job is kept 15 minutes.
"""

import hashlib
import json
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from . import ai_match, ai_prompts, ai_replies, ai_reviews, ai_settings, ai_store, ai_usage
from .ai_losses import DEFAULT_LOSSES, LOSS_COUNTS, TooFewLosses, letter
from .ai_review_lists import MAX_NAME, game_list, losses_list, sideboard_list
from .ai_review_lists import tables_ready as _tables_ready
from .ai_sideboard import PRIVATE_SCOPE
from .name_scrub import NameLeft

KINDS = ("match", "game", "sideboard", "losses")
#: Exact opponent deck names a sideboard request may list.
MAX_NAMES = 50
#: Seconds to wait for a cloud provider's review.
CLOUD_TIMEOUT = 120
#: Finished jobs are forgotten after this long (seconds).
JOB_TTL = 900.0
#: Output tokens expected when a model has no history (by kind), and its reasoning.
EXPECTED_OUTPUT = {"match": 1800, "game": 800, "losses": 600, "sideboard": 500}
REASONING_ALLOWANCE = 600


class Refused(Exception):
    """A request the route answers with an error status and code."""

    status = 400
    code = "bad_request"

    def __init__(self, message: str, *, hint: Optional[str] = None) -> None:
        super().__init__(message)
        self.hint = hint


class Disabled(Refused):
    status = 403
    code = "disabled"


class Changed(Refused):
    status = 409
    code = "changed"


class Busy(Refused):
    status = 409
    code = "busy"


class SpendingPaused(Refused):
    status = 409
    code = "spending_paused"


class NoProvider(Refused):
    status = 409
    code = "no_provider"


class NotReady(Refused):
    status = 409
    code = "NOT_READY"


class TooLong(Refused):
    status = 422
    code = "too_long"


class NameRefused(Refused):
    status = 422
    code = "name_left"


class NoDecklist(Refused):
    status = 422
    code = "no_decklist"


class TooFew(Refused):
    status = 422
    code = "too_few_losses"


_JOBS: Dict[str, Dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()


def _settings_path() -> Path:
    from . import deck_llm

    return deck_llm.settings_path()


def _feature_on(kind: str) -> bool:
    return ai_settings.feature_enabled(kind, _settings_path())


def _short_label(provider: str) -> str:
    from . import deck_llm

    return re.sub(r"\s*\(.*\)$", "", deck_llm.provider_label(provider)).strip() or provider


def _provider_status() -> Dict[str, Any]:
    from . import deck_llm

    try:
        status = deck_llm.diagnose()
    except Exception:  # noqa: BLE001 - an unreadable config is "not set up"
        status = {"provider": None, "model": "", "local": False, "missing": "API key"}
    values = ai_settings.load(_settings_path())
    provider = str(status.get("provider") or "")
    return {
        "provider": provider or None,
        "provider_label": _short_label(provider) if provider else None,
        "model": status.get("model") or None,
        "local": bool(status.get("local")),
        "provider_missing": status.get("missing"),
        "provider_ready": provider != "" and status.get("missing") is None,
        "base_url": status.get("base_url") or None,
        "context_tokens": int(values["local_context_tokens"]),
        "timeout_seconds": int(values["local_timeout_seconds"]),
    }


def status_payload(db_path: Optional[Path] = None) -> Dict[str, Any]:
    """What the game page reads first: the switches, the provider and the job."""
    del db_path
    values = ai_settings.load(_settings_path())
    payload = {
        "enabled": bool(values["enabled"]),
        "features": {kind: _feature_on(kind) for kind in ai_settings.FEATURE_KEYS},
        **_provider_status(),
        "job": None,
    }
    with _JOBS_LOCK:
        for job in _JOBS.values():
            if job["state"] == "running":
                payload["job"] = {
                    "id": job["id"],
                    "kind": job["kind"],
                    "game_id": job["game_id"],
                    "deck": job["deck"],
                    "opponent": job["opponent"],
                }
    return payload


# --------------------------------------------------------------------------
# The prompt and its cost


def _calibration(db_path: Path, provider: Dict[str, Any], kind: str) -> Dict[str, Any]:
    try:
        return ai_usage.calibration(
            Path(db_path), str(provider["provider"] or ""), str(provider["model"] or ""), kind
        )
    except Exception:  # noqa: BLE001 - no history means the defaults
        return {"chars_per_token": None, "median_output": None, "median_reasoning": None}


def _name(value: Any, label: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_NAME:
        raise Refused(f"Say which {label}.")
    return value


def _opponent(payload: Dict[str, Any], deck: str) -> Dict[str, Any]:
    """``{deck, group}`` or ``{deck, names}`` from a payload's opponent deck."""
    if payload.get("group") is not None:
        return {"deck": deck, "group": _name(payload["group"], "opponent: group")}
    names = payload.get("opponent_deck")
    names = [names] if isinstance(names, str) else names
    if not isinstance(names, list) or not names or len(names) > MAX_NAMES:
        raise Refused("Say which opponent: group or opponent_deck.")
    return {"deck": deck, "names": [_name(n, "opponent: opponent_deck") for n in names]}


def _clean_payload(payload: Any) -> Tuple[str, Dict[str, Any], Optional[str]]:
    """(kind, target, question): the target is ``{game_id}`` for a game,
    ``{deck, group}`` or ``{deck, names}`` for a sideboard plan, and ``{deck,
    n}`` with or without ``group`` / ``names`` for a losses review."""
    if not isinstance(payload, dict):
        raise Refused("Send a JSON object.")
    kind = str(payload.get("kind") or "game")
    if kind not in KINDS:
        raise Refused(f"Unknown review kind {kind!r}.")
    if kind == "sideboard":
        return kind, _opponent(payload, _name(payload.get("deck"), "of your decks: deck")), None
    if kind == "losses":
        deck = _name(payload.get("deck"), "of your decks: deck")
        n = payload.get("n", DEFAULT_LOSSES)
        if isinstance(n, bool) or n not in LOSS_COUNTS:
            raise Refused("n must be 5, 10 or 20.")
        every = payload.get("group") is None and payload.get("opponent_deck") is None
        target = {"deck": deck} if every else _opponent(payload, deck)
        return kind, {**target, "n": int(n)}, None
    game_id = str(payload.get("game_id") or "").strip()
    if not game_id or len(game_id) > 200:
        raise Refused("Say which game: game_id.")
    question = payload.get("question")
    if question is not None and not isinstance(question, str):
        raise Refused("The question must be text.")
    return kind, {"game_id": game_id}, ai_prompts.clean_question(question)


def _build(
    db_path: Path,
    kind: str,
    target: Dict[str, Any],
    question: Optional[str],
    budget: int,
    chars_per_token: float,
    max_tokens: int,
    *,
    local: bool,
    compare: bool,
) -> Any:
    """The kind's prompt; the route's errors for what cannot be built."""
    from .ai_sideboard import NoDecklist as MissingList

    try:
        if kind == "match":
            return ai_match.build(
                db_path,
                target,
                question,
                budget,
                chars_per_token,
                max_tokens,
                local=local,
                compare=compare,
            )
        if kind == "losses":
            return ai_prompts.build_losses_prompt(
                Path(db_path),
                target["deck"],
                target.get("group") or target.get("names") or None,
                target["n"],
                filters=target.get("filters"),
                include_notes=target["include_notes"],
                budget_tokens=budget,
                chars_per_token=chars_per_token,
                max_tokens=max_tokens,
            )
        if kind == "sideboard":
            return ai_prompts.build_sideboard_prompt(
                Path(db_path),
                target["deck"],
                target.get("group") or target.get("names") or [],
                include_notes=target["include_notes"],
                budget_tokens=budget,
                chars_per_token=chars_per_token,
                max_tokens=max_tokens,
            )
        return ai_prompts.build_game_prompt(
            Path(db_path),
            target["game_id"],
            question,
            include_notes=target["include_notes"],
            focus_bookmarks=target["focus_bookmarks"],
            bookmark_notes=target["bookmark_notes"],
            budget_tokens=budget,
            chars_per_token=chars_per_token,
            max_tokens=max_tokens,
        )
    except ai_match.Unavailable as exc:
        raise Refused(str(exc)) from exc
    except MissingList as exc:
        raise NoDecklist(str(exc)) from exc
    except TooFewLosses as exc:
        raise TooFew(str(exc)) from exc
    except LookupError as exc:
        if kind == "losses":
            raise Refused("No games with that deck against that opponent deck.") from exc
        if kind == "sideboard":
            raise Refused("No constructed games against that deck in this database.") from exc
        raise Refused("That game is not in this database.") from exc
    except FileNotFoundError as exc:
        raise NotReady(str(exc)) from exc
    except NameLeft as exc:
        raise NameRefused(str(exc)) from exc


def _estimate_id(kind, target, provider, prompt):
    return hashlib.sha256(
        json.dumps(
            [kind, target, provider, prompt.system, prompt.user, prompt.max_tokens], sort_keys=True
        ).encode()
    ).hexdigest()


def _prompt(
    db_path: Path, payload: Any, *, compare: bool = False
) -> Tuple[str, Dict[str, Any], Optional[str], Any, Dict[str, Any]]:
    """(kind, target, question, Prompt, request facts) for a payload."""
    kind, target, question = _clean_payload(payload)
    for k in ("include_notes", "focus_bookmarks", "bookmark_notes"):
        if k in payload and not isinstance(payload[k], bool):
            raise Refused("Use true or false for note and bookmark choices.")
        target[k] = payload.get(k, k == "include_notes" and kind != "match")
    if kind == "match":
        if not isinstance(payload.get("history", True), bool):
            raise Refused("Use true or false for matchup history.")
        if not isinstance(payload.get("short_log", False), bool):
            raise Refused("Use true or false for short_log.")
        target["short_log"] = payload.get("short_log", False)
        target["plans"] = _feature_on("sideboard")
        target["history"] = target["plans"] and payload.get("history", True)
    filters = payload.get("filters") or {}
    if not isinstance(filters, dict) or any(
        k not in ("days", "format", "since", "until", "latest") for k in filters
    ):
        raise Refused("Invalid review filters.")
    for k, v in filters.items():
        if not (
            type(v) is int and 0 < v < 100000
            if k == "days"
            else isinstance(v, bool) if k == "latest" else isinstance(v, str) and len(v) <= 200
        ):
            raise Refused("Invalid review filter.")
    target["filters"] = filters
    if not _feature_on(kind):
        raise Disabled("The AI Coach is off in Settings → AI.")
    provider = _provider_status()
    calibration = _calibration(db_path, provider, kind)
    chars_per_token = float(calibration.get("chars_per_token") or 3.8)
    budget, max_tokens = ai_prompts.budget_for(
        kind,
        local=provider["local"],
        context_tokens=provider["context_tokens"],
        chars_per_token=chars_per_token,
    )
    user_budget = budget
    if not provider["local"]:
        user_budget = ai_prompts.hosted_user_budget(kind, budget, chars_per_token)
    prompt = _build(
        db_path,
        kind,
        target,
        question,
        user_budget,
        chars_per_token,
        max_tokens,
        local=provider["local"],
        compare=compare,
    )
    if kind == "match":
        target["game_id"] = prompt.scope["game_ids"][0]
    stamp = _estimate_id(kind, target, provider, prompt)
    if payload.get("estimate_id", stamp) != stamp:
        raise Changed(
            "The game, prompt or provider changed. Refresh the estimate and review what will be sent."
        )
    facts = {
        "estimate_id": stamp,
        "provider": provider,
        "calibration": calibration,
        "chars_per_token": chars_per_token,
        "budget_tokens": budget,
    }
    return kind, target, question, prompt, facts


def _cost(kind: str, prompt: Any, facts: Dict[str, Any]) -> Dict[str, Any]:
    from . import ai_prices

    provider = facts["provider"]
    calibration = facts["calibration"]
    input_tokens = ai_prompts.tokens_for(prompt.input_chars, facts["chars_per_token"])
    try:
        estimate = ai_prices.estimate(
            str(provider["provider"] or ""),
            str(provider["model"] or ""),
            input_tokens,
            max_tokens=prompt.max_tokens,
            expected_output=int(calibration.get("median_output") or EXPECTED_OUTPUT[kind]),
            reasoning_allowance=ai_prices.review_allowance(
                provider["provider"], provider["model"], calibration, REASONING_ALLOWANCE
            ),
        )
    except Exception:  # noqa: BLE001 - no price is "tokens only", never an error
        return {
            "about_usd": None,
            "at_most_usd": None,
            "priced": False,
            "local": bool(provider["local"]),
            "free_tier": False,
            "pricing_url": None,
            "source": None,
        }
    return {
        "about_usd": estimate.about_usd,
        "at_most_usd": estimate.at_most_usd,
        "priced": estimate.priced,
        "local": estimate.local,
        "free_tier": estimate.free_tier,
        "pricing_url": estimate.pricing_url,
        "source": estimate.source,
    }


def estimate_payload(db_path: Path, payload: Any) -> Dict[str, Any]:
    """The prompt's size, cut and cost (``POST /api/ai-review/estimate``). It
    builds the prompt from the database and reads cached prices: no network."""
    kind, target, _question, prompt, facts = _prompt(db_path, payload, compare=True)
    provider = facts["provider"]
    body = {
        "kind": kind,
        "estimate_id": facts["estimate_id"],
        "destination": (
            urlparse(str(provider.get("base_url") or "")).hostname if provider["local"] else None
        ),
        "coverage": prompt.scope.get("coverage"),
        "input_tokens": ai_prompts.tokens_for(prompt.input_chars, facts["chars_per_token"]),
        "input_chars": prompt.input_chars,
        "cut_level": prompt.cut_level,
        "cut_text": prompt.cut_text,
        "fits": prompt.fits,
        "budget_tokens": facts["budget_tokens"],
        "max_tokens": prompt.max_tokens,
        "folded_turns": prompt.scope.get("folded_turns") or [],
        "provider": provider["provider"],
        "provider_label": provider["provider_label"],
        "model": provider["model"],
        "local": provider["local"],
        "provider_ready": provider["provider_ready"],
        "provider_missing": provider["provider_missing"],
        "context_tokens": provider["context_tokens"],
        "cost": _cost(kind, prompt, facts),
        "spending_pause": ai_usage.spending_pause(db_path, local=provider["local"]),
    }
    if kind == "match":
        # Price both choices against the same match and bind each preview/start
        # to its own log. The dashboard can switch instantly without another read.
        other = prompt.alternative
        short = target["short_log"]
        if not provider["local"] and not short:
            body["budget_tokens"] = None
        body["alternative"] = {
            "estimate_id": _estimate_id(kind, dict(target, short_log=not short), provider, other),
            "input_tokens": ai_prompts.tokens_for(other.input_chars, facts["chars_per_token"]),
            "input_chars": other.input_chars,
            "cost": _cost(kind, other, facts),
            "fits": other.fits,
            "budget_tokens": facts["budget_tokens"] if provider["local"] or not short else None,
            "cut_level": other.cut_level,
            "cut_text": other.cut_text,
        }
        body["match"] = {
            k: prompt.scope.get(k)
            for k in (
                "game_ids",
                "history",
                "games",
                "bo3_matches",
                "plan_group",
                "had_plan",
                "marked",
            )
        }
    if kind == "sideboard":
        # What the suggestion rests on (the card's confidence line), never the model's say.
        body["evidence"] = {
            key: prompt.scope.get(key)
            for key in ("bo3_matches", "post_games", "games", "cards_seen", "cards_sent")
        }
        body["plan_group"] = prompt.scope.get("plan_group")
    if kind == "losses":
        # What the review reads: "the 10 newest of 19 losses".
        body["losses"] = {
            key: prompt.scope.get(key)
            for key in ("n", "losses_sent", "losses_total", "games", "wins")
        }
        body["opponent"] = prompt.scope.get("opponent")
    return body


# --------------------------------------------------------------------------
# Jobs


def _prune(now: float) -> None:
    for job_id in [
        job_id
        for job_id, job in _JOBS.items()
        if job["state"] != "running" and job["finished"] and job["finished"] < now - JOB_TTL
    ]:
        _JOBS.pop(job_id, None)


def job_running() -> bool:
    """An AI Coach request is on its way (the updater's automatic gate)."""
    with _JOBS_LOCK:
        return any(job["state"] == "running" for job in _JOBS.values())


def _set(job_id: str, **fields: Any) -> None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is not None and job["state"] == "running":
            job.update(fields)


def start_job(db_path: Path, payload: Any) -> str:
    """Start a review; its job id. Raises ``Refused`` (``Disabled``, ``Busy``,
    ``NoProvider``, ``NotReady``, ``TooLong``, ``NameRefused``) for the route."""
    from . import deck_llm

    db_path = Path(db_path)
    if not _tables_ready(db_path):
        raise NotReady(ai_store.NOT_READY)
    kind, target, question, prompt, facts = _prompt(db_path, payload)
    provider = facts["provider"]
    if not provider["provider_ready"]:
        raise NoProvider(
            f"Set up an AI provider first: no {provider['provider_missing'] or 'provider'} set."
        )
    if not prompt.fits:
        if kind == "match":
            if not target["short_log"]:
                raise TooLong(
                    "The full log exceeds the local context.",
                    hint="Choose Shorter log or increase the local context in Settings.",
                )
            raise TooLong(
                "The shorter log still exceeds the input budget.",
                hint="Try reviewing one game at a time.",
            )
        raise TooLong(
            "Too long for this model, even cut down.",
            hint="Raise the local model's context in Settings → AI provider, if your model allows it.",
        )
    pause = ai_usage.spending_pause(db_path, local=provider["local"])
    if pause:
        raise SpendingPaused(pause)
    job_id = uuid.uuid4().hex
    cancel = deck_llm.CancelToken()
    now = time.monotonic()
    with _JOBS_LOCK:
        _prune(now)
        if any(job["state"] == "running" for job in _JOBS.values()):
            raise Busy("The AI Coach is already writing an answer. Wait for it, or cancel it.")
        _JOBS[job_id] = {
            "id": job_id,
            "kind": kind,
            "game_id": target.get("game_id"),
            "deck": target.get("deck"),
            "opponent": prompt.scope.get(
                {"sideboard": "plan_group", "losses": "opponent"}.get(kind, "")
            ),
            "state": "running",
            "step": "sending",
            "started": now,
            "finished": None,
            "tokens_sent": ai_prompts.tokens_for(prompt.input_chars, facts["chars_per_token"]),
            "chars_received": 0,
            "provider": provider["provider"],
            "provider_label": provider["provider_label"],
            "model": provider["model"],
            "local": provider["local"],
            "review": None,
            "error": None,
            "error_code": None,
            "error_hint": None,
            "cancel": cancel,
        }
    thread = threading.Thread(
        target=_run,
        args=(job_id, db_path, kind, target, question, prompt, facts, cancel),
        name=f"second-opinion-{job_id[:8]}",
        daemon=True,
    )
    thread.start()
    return job_id


def _local_place(provider: Dict[str, Any]) -> str:
    base = urlparse(str(provider.get("base_url") or ""))
    return base.netloc or "this computer"


def _minutes(seconds: float) -> str:
    if seconds >= 60:
        minutes = int(round(seconds / 60))
        return f"{minutes} minute{'s' if minutes != 1 else ''}"
    return f"{int(seconds)} seconds"


def user_error(
    error: Optional[str],
    provider: Dict[str, Any],
    timeout: float,
    *,
    finish_reason: Optional[str] = None,
) -> Tuple[str, str, str]:
    """(headline, hint, code) for a failed request, in the page's words."""
    from . import deck_llm

    label = provider.get("provider_label") or "The provider"
    local = bool(provider.get("local"))
    text = str(error or "")
    nothing = "Nothing was saved."
    billing = "" if local else f" {label} may charge for tokens already used."
    if text == "provider changed":
        return (
            "AI provider changed.",
            "Check the selected provider and ask again.",
            "provider_changed",
        )
    if finish_reason in deck_llm.OUTPUT_LIMIT_REASONS:
        return (
            f"{label} reached the token limit ({finish_reason}) before finishing",
            f"Thinking can use up the limit. No answer was saved.{billing} "
            "Consider a different model.",
            "output_limit",
        )
    if finish_reason in deck_llm.REFUSAL_REASONS:
        return (f"{label} declined this request ({finish_reason})", nothing + billing, "refused")
    if text in ("thinking without an answer", "incomplete JSON"):
        detail = "returned only thinking" if text.startswith("thinking") else "sent incomplete JSON"
        return (
            f"{label} {detail}",
            f"{nothing}{billing} Consider a different model.",
            "incomplete",
        )
    match = re.match(r"HTTP (\d{3})", text)
    if match:
        code = int(match.group(1))
        if code in (401, 403):
            return (
                f"{label} did not accept the API key ({code})",
                "Check it in Settings → AI provider.",
                "auth",
            )
        if code == 429:
            return (
                f"{label} says too many requests, or no credit left ({code})",
                f"Wait a minute, or check your plan with {label}. {nothing}",
                "rate_limited",
            )
        if code == 404:
            return (
                f"{label} does not know the model {provider.get('model') or ''} ({code})".replace(
                    "  ", " "
                ),
                f"Pick another model in Settings → AI provider. {nothing}",
                "http",
            )
        if code >= 500:
            return (f"{label} had a problem ({code})", f"Try again later. {nothing}", "http")
        return (f"{label} refused the request ({code})", nothing, "http")
    lower = text.lower()
    if "timed out" in lower or "timeout" in lower:
        where = f" at {_local_place(provider)}" if local else ""
        hint = (
            f"Is the server on, with a model loaded? {nothing}"
            if local
            else f"Try again in a moment. {nothing}"
        )
        return (f"No answer from {label}{where} after {_minutes(timeout)}", hint, "timeout")
    if lower.startswith("network"):
        if local:
            return (
                f"Could not reach {label} at {_local_place(provider)}",
                f"Is the server on, with a model loaded? {nothing}",
                "network",
            )
        return (f"Could not reach {label}", f"Check the connection. {nothing}", "network")
    if text == "disabled":
        return ("The AI Coach is off in Settings → AI", nothing, "disabled")
    if text in ("no API key",) or text.startswith("no model chosen"):
        return (f"{label} is not set up", "Finish it in Settings → AI provider.", "no_provider")
    return (
        f"{label} sent back no answer",
        f"{nothing}{billing} Consider a different model in Settings → AI provider.",
        "empty",
    )


def _run(
    job_id: str,
    db_path: Path,
    kind: str,
    target: Dict[str, Any],
    question: Optional[str],
    prompt: Any,
    facts: Dict[str, Any],
    cancel: Any,
) -> None:
    from . import ai_prices, deck_llm

    provider = facts["provider"]
    timeout = float(provider["timeout_seconds"]) if provider["local"] else float(CLOUD_TIMEOUT)

    def progress(characters: int) -> None:
        _set(job_id, step="writing", chars_received=int(characters))

    try:
        _set(job_id, step="reading")
        local_reply_room = None
        if provider["local"]:
            local_reply_room = provider["context_tokens"] - ai_prompts.tokens_for(
                prompt.input_chars, facts["chars_per_token"]
            )
        with deck_llm.request_slot(
            provider["provider"], provider.get("model"), provider.get("base_url")
        ):
            if cancel.is_set():
                _finish(
                    job_id, "cancelled", error="Cancelled. Nothing was saved.", code="cancelled"
                )
                return
            pause = ai_usage.spending_pause(db_path, local=provider["local"])
            if pause:
                _finish(job_id, "error", error=pause, code=SpendingPaused.code)
                return
            completion = deck_llm.complete(
                prompt.user,
                purpose=kind,
                system=prompt.system,
                max_tokens=prompt.max_tokens,
                timeout=timeout,
                stream_progress=progress,
                cancel=cancel,
                local_reply_room=local_reply_room,
            )
            cancelled = cancel.is_set() or completion.error == "cancelled"
            usage_id = None
            if completion.requests > 0 and (completion.reported or not cancelled):
                usage_id = ai_usage.log_usage(
                    db_path,
                    kind=kind,
                    provider=completion.provider,
                    model=completion.model,
                    local=completion.local,
                    completion=completion,
                    input_chars=completion.input_chars,
                    price=(
                        None
                        if completion.local
                        else ai_prices.price_for(completion.provider, completion.model)
                    ),
                    estimate_tokens=None,
                )
        if cancelled:
            _finish(job_id, "cancelled", error="Cancelled. Nothing was saved.", code="cancelled")
            return
        if completion.text is None:
            headline, hint, code = user_error(
                completion.error, provider, timeout, finish_reason=completion.finish_reason
            )
            if (
                kind == "match"
                and not target["short_log"]
                and (
                    completion.finish_reason == "model_context_window_exceeded"
                    or (completion.error or "").startswith("HTTP 413")
                )
            ):
                headline = "The full match was too long for this model"
                hint = "Choose Shorter log or review one game at a time. Nothing was saved."
            _finish(job_id, "error", error=headline, hint=hint, code=code)
            return
        _set(job_id, step="saving")
        sideboard = kind == "sideboard"
        parsed = ai_replies.parse_reply(
            completion.text,
            kind,
            total_turns=prompt.scope.get("total_turns"),
            known_cards=set(prompt.scope.get("opponent_cards" if sideboard else "cards") or []),
            decklist=prompt.scope.get("decklist") if sideboard else None,
            anchors=prompt.scope.get("anchors"),
            log_gap=prompt.scope.get("log_gap"),
            opener=prompt.scope.get("coverage", {}).get("opener", False),
            kept_lands=prompt.scope.get("coverage", {}).get("kept_lands"),
            metrics=prompt.scope.get("metrics"),
            match_scope=prompt.scope if kind == "match" else None,
            letters=[
                letter(index)
                for index in range(len(prompt.scope.get("game_ids") or []))
                if letter(index) not in prompt.scope.get("excluded", [])
            ],
        )
        if parsed is None:
            _finish(
                job_id,
                "error",
                error="The model's reply had no answer in it",
                hint=(
                    "It may have run out of room while thinking. Nothing was saved. "
                    "Try again, or pick another model."
                ),
                code="empty",
            )
            return
        scope = {
            key: value
            for key, value in prompt.scope.items()
            if key not in (*PRIVATE_SCOPE, "checks", "original")
        }
        scope.update(cut_text=prompt.cut_text, dropped=parsed.dropped)
        about: Dict[str, Any] = {"game_id": target.get("game_id")}
        if sideboard:
            about = {
                "own_deck": target["deck"],
                "own_deck_id": prompt.scope.get("deck_id"),
                "opponent": prompt.scope.get("plan_group"),
            }
        elif kind == "losses":
            about = {"own_deck": target["deck"], "opponent": prompt.scope.get("opponent")}
        review_id = ai_reviews.save_review(
            db_path,
            kind=kind,
            provider=completion.provider,
            model=completion.model,
            prompt_version=ai_prompts.PROMPT_VERSION,
            status=parsed.status,
            reply_text=parsed.text,
            reply_json=parsed.data,
            input_chars=prompt.input_chars,
            cut_level=prompt.cut_level,
            usage_id=usage_id,
            question=question,
            scope=scope,
            **about,
        )
        _cleared()
        review = next(
            (
                row
                for row in ai_reviews.list_reviews(
                    db_path,
                    kind=kind,
                    game_id=about.get("game_id"),
                    own_deck=about.get("own_deck"),
                    opponent=about.get("opponent"),
                )
                if row["id"] == review_id
            ),
            None,
        )
        if review is not None and sideboard:
            review["stale"] = False
        _finish(job_id, "done", review=review)
    except (ai_reviews.NotReady, ai_reviews.DatabaseBusy) as exc:
        _finish(job_id, "error", error=str(exc), code=exc.code, hint="The answer was not saved.")
    except Exception as exc:  # noqa: BLE001 - a job reports, never raises
        _finish(job_id, "error", error=f"Something went wrong ({type(exc).__name__})", code="error")


def _cleared() -> None:
    """Saved answers are read by the deck report, which the response cache holds."""
    try:
        from .dashboard import clear_response_cache

        clear_response_cache()
    except Exception:  # noqa: BLE001 - pragma: no cover
        pass


def _finish(
    job_id: str,
    state: str,
    *,
    error: Optional[str] = None,
    hint: Optional[str] = None,
    code: Optional[str] = None,
    review: Optional[Dict[str, Any]] = None,
) -> None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is None or job["state"] != "running":
            return
        job.update(
            state=state,
            step="done",
            finished=time.monotonic(),
            error=error,
            error_hint=hint,
            error_code=code,
            review=review,
        )


def job_payload(job_id: str) -> Optional[Dict[str, Any]]:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is None:
            return None
        end = job["finished"] or time.monotonic()
        body = {
            key: job[key]
            for key in (
                "id",
                "kind",
                "game_id",
                "deck",
                "opponent",
                "state",
                "step",
                "tokens_sent",
                "chars_received",
                "provider",
                "provider_label",
                "model",
                "local",
                "error",
                "error_code",
                "error_hint",
                "review",
            )
        }
        body["elapsed"] = round(end - job["started"], 1)
        return body


def cancel(job_id: Optional[str] = None) -> bool:
    """End a running job as cancelled (the connection is closed); True when
    one was running."""
    with _JOBS_LOCK:
        jobs = [
            job
            for job in _JOBS.values()
            if job["state"] == "running" and (job_id is None or job["id"] == job_id)
        ]
    for job in jobs:
        job["cancel"].set()
        _finish(job["id"], "cancelled", error="Cancelled. Nothing was saved.", code="cancelled")
    return bool(jobs)


def _reset_for_tests() -> None:
    with _JOBS_LOCK:
        jobs = list(_JOBS.values())
        _JOBS.clear()
    for job in jobs:
        job["cancel"].set()


# --------------------------------------------------------------------------
# HTTP


GET_PATHS = ("/api/ai-review", "/api/ai-review/status", "/api/ai-review/job")
POST_PATHS = (
    "/api/ai-review/estimate",
    "/api/ai-review/preview",
    "/api/ai-review/start",
    "/api/ai-review/cancel",
    "/api/ai-review/remove",
)
#: POSTs that write to the database (the others leave every cached page alone).
WRITE_PATHS = ("/api/ai-review/remove",)


def _refused(exc: Refused) -> Tuple[int, Dict[str, Any]]:
    body: Dict[str, Any] = {"error": str(exc), "error_code": exc.code}
    if exc.hint:
        body["hint"] = exc.hint
    return exc.status, body


def _first(query: Dict[str, List[str]], key: str) -> str:
    return str((query.get(key) or [""])[0] or "").strip()


def handle_get(
    path: str, query: Dict[str, List[str]], db_path: Path
) -> Optional[Tuple[int, Dict[str, Any]]]:
    if path not in GET_PATHS:
        return None
    if path == "/api/ai-review/status":
        return 200, status_payload(db_path)
    if path == "/api/ai-review/job":
        payload = job_payload(_first(query, "id"))
        if payload is None:
            return 404, {"error": "Unknown job.", "error_code": "unknown_job"}
        if not _feature_on(str(payload["kind"])):
            return _refused(Disabled("The AI Coach is off in Settings → AI."))
        return 200, payload
    kind = _first(query, "kind") or "game"
    if kind not in KINDS:
        return 400, {"error": f"Unknown review kind {kind!r}.", "error_code": "bad_request"}
    if not _feature_on(kind):
        return _refused(Disabled("The AI Coach is off in Settings → AI."))
    if kind == "sideboard":
        return sideboard_list(db_path, _first(query, "deck"), _first(query, "group"))
    if kind == "losses":
        names = [str(name) for name in query.get("opponent_deck") or [] if str(name).strip()]
        return losses_list(db_path, _first(query, "deck"), _first(query, "group"), names)
    if kind == "match":
        return ai_match.saved(db_path, _first(query, "game_id"), plans=_feature_on("sideboard"))
    return game_list(db_path, _first(query, "game_id"))


def handle_post(path: str, payload: Any, db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]:
    if path not in POST_PATHS:
        return None
    if not isinstance(payload, dict):
        return 400, {"error": "Send a JSON object.", "error_code": "bad_request"}
    try:
        if path == "/api/ai-review/estimate":
            return 200, estimate_payload(db_path, payload)
        if path == "/api/ai-review/preview":
            _kind, _target, _question, prompt, _facts = _prompt(db_path, payload)
            return 200, {"text": ai_prompts.preview_text(prompt), "fits": prompt.fits}
        if path == "/api/ai-review/start":
            job_id = start_job(db_path, payload)
            return 202, {"job": job_id, **(job_payload(job_id) or {})}
        if path == "/api/ai-review/cancel":
            if not ai_settings.master_enabled(_settings_path()):
                raise Disabled("AI is off in Settings → AI.")
            job_id = payload.get("job") or payload.get("id")
            return 200, {"cancelled": cancel(str(job_id) if job_id else None)}
        return _remove(db_path, payload)
    except Refused as exc:
        return _refused(exc)
    except (ai_reviews.NotReady, ai_reviews.DatabaseBusy) as exc:
        return exc.status, {"error": str(exc), "error_code": exc.code}


def _remove(db_path: Path, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
    if not ai_settings.master_enabled(_settings_path()):
        raise Disabled("AI is off in Settings → AI.")
    if payload.get("all") is True:
        removed = ai_reviews.remove(db_path, all_=True)
    elif payload.get("id") is not None:
        try:
            review_id = int(payload["id"])
        except (TypeError, ValueError):
            raise Refused("id must be a number.") from None
        removed = ai_reviews.remove(db_path, review_id=review_id)
    elif payload.get("kind") is not None:
        kind = str(payload["kind"])
        if kind not in ai_settings.FEATURE_KEYS:
            raise Refused(f"Unknown review kind {kind!r}.")
        if not _feature_on(kind):
            raise Disabled("That feature is off in Settings → AI.")
        removed = ai_reviews.remove(db_path, kind=kind)
    else:
        raise Refused("Say what to delete: id, kind or all.")
    _cleared()
    return 200, {"removed": removed, "counts": ai_reviews.counts(db_path)}
