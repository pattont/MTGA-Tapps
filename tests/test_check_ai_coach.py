"""The optional live check must use test games and send only on request."""

import json

import pytest

from mtga_tracker import deck_llm, settings
from scripts import check_ai_coach


@pytest.mark.parametrize("mode", ["estimate", "success", "limit"])
def test_check_ai_coach(mode, monkeypatch, capsys):
    key = "example-key-must-not-be-printed"
    config = json.dumps(
        {
            "deck_ai": {
                "CLAUDE_API_KEY": key,
                "DECK_LLM_PROVIDER": "openai",
                "DECK_LLM_CLAUDE_MODEL": "claude-sonnet-5-5",
            }
        }
    )
    settings.SETTINGS_PATH.write_text(config, encoding="utf-8")
    monkeypatch.setattr(deck_llm, "_load_config", lambda: None)
    bodies = []

    def fake_post(url, body, headers, timeout, cancel):
        bodies.append(body)
        assert headers["x-api-key"] == key
        return {
            "content": [{"type": "text", "text": '{"verdict":"A good game."}'}],
            "stop_reason": "max_tokens" if mode == "limit" else "end_turn",
            "usage": {"input_tokens": 200, "output_tokens": 150},
        }

    monkeypatch.setattr(deck_llm, "_post", fake_post)
    args = ["--provider", "claude", "--kind", "game" if mode == "success" else "all"]
    if mode != "estimate":
        args.append("--send")
    assert check_ai_coach.main(args) == int(mode == "limit")
    captured = capsys.readouterr()
    assert key not in captured.out + captured.err
    assert settings.SETTINGS_PATH.read_text(encoding="utf-8") == config
    lines = [json.loads(line) for line in captured.out.splitlines() if line.startswith("{")]
    if mode == "estimate":
        assert not bodies
        assert {line["kind"] for line in lines} == {"game", "match", "sideboard", "losses"}
    else:
        assert len(bodies) == 1
        assert lines[-1]["output_tokens"] == 150
        assert lines[-1]["saved"] == ("structured" if mode == "success" else None)
        assert lines[-1]["finish_reason"] == ("end_turn" if mode == "success" else "max_tokens")
