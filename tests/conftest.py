"""Suite-wide test isolation."""

from datetime import datetime
from pathlib import Path
import sys

import pytest

from mtga_tracker import (
    ai_prices,
    ai_prompts,
    dashboard,
    deck_names_file,
    deck_names_games,
    log_timestamp,
    settings,
)


def pytest_configure(config):
    """Coordinate local macOS full runs, including direct python -m pytest."""
    if sys.platform != "darwin" or config.option.collectonly:
        return
    if config.option.keyword or config.option.markexpr or config.getoption("lf", default=False):
        return
    root = config.rootpath.resolve()
    if not any(Path(arg).resolve() in (root, root / "tests") for arg in config.args):
        return

    from scripts.heavy import CheckBlocked, acquire

    try:
        lock = acquire("pytest", loopback=True)
    except CheckBlocked as exc:
        pytest.exit(str(exc), returncode=exc.code)
    config.add_cleanup(lock.close)


@pytest.fixture(autouse=True)
def _deterministic_log_dates(monkeypatch):
    """Each test starts with no learned log date order and a pinned clock.

    The parser's clock tier picks the reading of an ambiguous date that falls
    in the last two weeks. Pinned far from every fixture date it never
    applies, so results do not depend on the day the suite runs; tests of
    that tier set `log_timestamp._clock` themselves.
    """
    log_timestamp.reset_day_month_inference()
    monkeypatch.setattr(log_timestamp, "_clock", lambda: datetime(1999, 1, 1))
    yield
    log_timestamp.reset_day_month_inference()


@pytest.fixture(autouse=True)
def _private_settings_file(tmp_path, monkeypatch):
    """Each test reads its own empty settings.json, never the checkout's.

    Settings → Saved game modes decides what the tracker saves and what the
    dashboard hides, so the developer's own choices must not leak in.
    """
    monkeypatch.setattr(settings, "SETTINGS_PATH", tmp_path / "settings.json")
    dashboard.note_tracking_changed()
    yield
    dashboard.note_tracking_changed()


@pytest.fixture(autouse=True)
def _private_deck_names_folder(tmp_path, monkeypatch):
    """Each test keeps its downloaded deck-names file in its own folder,
    nothing starts the daily download (no test may reach the network), and no
    naming pass or stop is left over from another test."""
    deck_names_file._reset_for_tests()
    deck_names_games._reset_for_tests()
    monkeypatch.setattr(deck_names_file, "_cache_dir", lambda: tmp_path / "deck_names")
    monkeypatch.setattr(deck_names_file, "start_updates", lambda on_new_file=None: False)
    yield
    deck_names_games._reset_for_tests()
    deck_names_file._reset_for_tests()


@pytest.fixture(autouse=True)
def _private_ai_prices(tmp_path, monkeypatch):
    """Each test keeps AI prices in its own folder, and no price list is ever
    fetched: a lookup that is not given a fake fetch fails at once, and the
    daily lookup never starts."""

    def no_network(url):
        raise OSError(f"tests never fetch {url}")

    ai_prices._reset_for_tests()
    monkeypatch.setattr(ai_prices, "_cache_dir", lambda: tmp_path / "ai_prices")
    monkeypatch.setattr(ai_prices, "_default_fetch", no_network)
    monkeypatch.setattr(ai_prices, "start_daily", lambda: False)
    yield
    ai_prices._reset_for_tests()


class _NoCardText:
    def rules_text_by_name(self, names):
        return {}


@pytest.fixture(autouse=True)
def _no_arena_card_text(monkeypatch):
    """AI Coach prompts never read this machine's Arena card database in
    a test; tests of card text point it at a made-up one."""
    monkeypatch.setattr(ai_prompts, "_card_db", lambda: _NoCardText())
