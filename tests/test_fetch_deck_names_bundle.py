"""The release step that bundles the published deck-names file."""

import importlib.util
import json
import urllib.error
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
ROOT = SCRIPTS.parent


def _load():
    spec = importlib.util.spec_from_file_location(
        "fetch_deck_names_bundle", SCRIPTS / "fetch_deck_names_bundle.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


bundle = _load()
SHIPPED = (ROOT / "src" / "mtga_tracker" / "assets" / "deck_names.json").read_bytes()


def _with_built(built: str) -> bytes:
    data = json.loads(SHIPPED)
    data["built"] = built
    return json.dumps(data).encode("utf-8")


@pytest.fixture
def asset(tmp_path):
    path = tmp_path / "deck_names.json"
    path.write_bytes(_with_built("2026-11-27"))
    return path


def test_a_newer_published_file_replaces_the_bundled_copy(asset, capsys):
    published = _with_built("2026-12-01")
    assert bundle.refresh("u", asset, fetch=lambda url: published) == "updated"
    assert asset.read_bytes() == published
    assert "built 2026-12-01" in capsys.readouterr().out


def test_the_same_day_replaces_too(asset):
    published = _with_built("2026-11-27") + b"\n"
    assert bundle.refresh("u", asset, fetch=lambda url: published) == "updated"
    assert asset.read_bytes() == published


def test_an_older_published_file_keeps_the_bundled_copy(asset, capsys):
    before = asset.read_bytes()
    assert bundle.refresh("u", asset, fetch=lambda url: _with_built("2026-11-01")) == "kept"
    assert asset.read_bytes() == before
    assert "older than the committed copy" in capsys.readouterr().out


def _offline(url):
    raise urllib.error.URLError("no network")


@pytest.mark.parametrize(
    "fetch",
    [_offline, lambda url: b"not json", lambda url: b'{"schema": 99}'],
    ids=["offline", "garbage", "unknown schema"],
)
def test_a_failure_keeps_the_bundled_copy_and_warns(asset, capsys, monkeypatch, fetch):
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    before = asset.read_bytes()
    assert bundle.refresh("u", asset, fetch=fetch) == "failed"
    assert asset.read_bytes() == before
    out = capsys.readouterr().out
    assert out.startswith("::warning::") and "built 2026-11-27" in out


def test_a_missing_bundled_copy_takes_the_published_file(tmp_path):
    path = tmp_path / "deck_names.json"
    published = _with_built("2026-12-01")
    assert bundle.refresh("u", path, fetch=lambda url: published) == "updated"
    assert path.read_bytes() == published


def test_strict_fails_unless_bundled(monkeypatch):
    monkeypatch.setattr(bundle, "refresh", lambda: "failed")
    assert bundle.main([]) == 0
    assert bundle.main(["--strict"]) == 1
    monkeypatch.setattr(bundle, "refresh", lambda: "updated")
    assert bundle.main(["--strict"]) == 0


def test_the_release_workflow_runs_it_before_the_build():
    workflow = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    step = workflow.index("python3 scripts/fetch_deck_names_bundle.py")
    assert workflow.index('pip install -e ".[gui,build]"') < step
    assert step < workflow.index("run: ${{ matrix.build }}")
