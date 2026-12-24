"""Exercise AI Coach with anonymized test fixtures in a disposable database.

Run from a development checkout. Defaults to a local estimate. Only --send
starts jobs, which may be billed. Never changes settings or uses live games.
"""

import argparse
import json
import sqlite3
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "src"), str(ROOT)]

from mtga_tracker import ai_review_api, deck_llm  # noqa: E402
from tests import test_ai_prompts as fixtures  # noqa: E402
from tests.ai_game_fixtures import (  # noqa: E402
    fixture_cards,
    load_replay_fixture,
    use_card_db,
    write_card_db,
)


def example(folder, kind, overrides):
    if kind == "game":
        db = folder / "example.sqlite3"
        write_card_db(folder / "Raw", fixture_cards(fixtures.RECORDED))
        use_card_db(overrides, folder / "Raw")
        game = load_replay_fixture(db, fixtures.RECORDED)
        return db, {"kind": kind, "game_id": game}
    if kind in ("sideboard", "match"):
        db = fixtures._sideboard_db(folder, overrides)
        if kind == "match":
            return db, {"kind": kind, "game_id": "m1-2"}
        return db, {"kind": kind, "deck": fixtures.SIDEBOARD_DECK, "group": "Lifegain"}
    db = fixtures._losses_db(folder, overrides)
    return db, {"kind": kind, "deck": fixtures.LOSSES_DECK, "n": 10}


def check(db, payload, send):
    estimate = ai_review_api.estimate_payload(db, payload)
    summary = {
        key: estimate[key]
        for key in (
            "provider",
            "model",
            "kind",
            "provider_ready",
            "fits",
            "input_tokens",
            "max_tokens",
        )
    }
    summary.update(
        date=datetime.now().date().isoformat(),
        about_usd=estimate["cost"]["about_usd"],
        at_most_usd=estimate["cost"]["at_most_usd"],
        send=send,
    )
    print(json.dumps(summary), flush=True)
    if not send:
        return estimate["fits"]

    complete = deck_llm.complete
    result = {}

    def observe(*args, **kwargs):
        reply = complete(*args, **kwargs)
        result.update(requests=reply.requests, finish_reason=reply.finish_reason)
        return reply

    with patch.object(deck_llm, "complete", observe):
        job = ai_review_api.start_job(db, payload)
        while True:
            state = ai_review_api.job_payload(job)
            if state["state"] != "running":
                break
            time.sleep(0.2)
    with sqlite3.connect(db) as conn:
        usage = conn.execute(
            "SELECT input_tokens, output_tokens, reported, cost_usd FROM ai_usage"
        ).fetchone()
        saved = conn.execute("SELECT status FROM ai_reviews").fetchone()
    if usage:
        result.update(
            input_tokens=usage[0],
            output_tokens=usage[1],
            reported=bool(usage[2]),
            cost_usd=usage[3],
        )
    result.update(
        state=state["state"], error_code=state["error_code"], saved=saved[0] if saved else None
    )
    print(json.dumps(result), flush=True)
    return state["state"] == "done" and result["saved"] == "structured" and usage is not None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", required=True, choices=[p.key for p in deck_llm.PROVIDERS])
    parser.add_argument("--kind", choices=(*ai_review_api.KINDS, "all"), default="game")
    parser.add_argument(
        "--send", action="store_true", help="Send the selected jobs. Charges may apply."
    )
    args = parser.parse_args(argv)
    kinds = ai_review_api.KINDS if args.kind == "all" else (args.kind,)
    # Keep the provider and model fixed in this process, without copying keys
    # into command lines or temporary files. All AI switches still apply.
    model = deck_llm._get_model(args.provider)
    provider_override = patch.object(deck_llm, "_get_provider", return_value=args.provider)
    model_override = patch.object(deck_llm, "_get_model", return_value=model)
    with provider_override, model_override:
        for kind in kinds:
            with tempfile.TemporaryDirectory() as temp, pytest.MonkeyPatch.context() as overrides:
                db, body = example(Path(temp), kind, overrides)
                try:
                    if not check(db, body, args.send):
                        return 1
                except ai_review_api.Refused as exc:
                    print(f"Stopped ({exc.code}).", file=sys.stderr)
                    return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
