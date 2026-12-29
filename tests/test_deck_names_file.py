"""The deck-names file in use, its daily download and the Settings switch."""

import copy
import json
import os
import threading
from datetime import datetime, timedelta, timezone

import pytest

from mtga_tracker import deck_names
from mtga_tracker import deck_names_file as f
from mtga_tracker.deck_names_file import FetchResult
from tests.deck_names_fixtures import SAMPLE_FILE

#: The real ``start_updates``; the suite-wide fixture swaps the module's for a no-op.
REAL_START_UPDATES = f.start_updates


def _file_bytes(built, schema=1):
    data = copy.deepcopy(SAMPLE_FILE)
    data["built"] = built
    data["schema"] = schema
    return json.dumps(data).encode("utf-8")


BUNDLED_BYTES = _file_bytes("2026-11-27")
GOOD_BYTES = _file_bytes("2026-12-04")
OVERSIZED = b" " * deck_names.MAX_FILE_BYTES + GOOD_BYTES
HIGHER_SCHEMA = _file_bytes("2026-12-11", schema=2)


@pytest.fixture
def bundled(tmp_path, monkeypatch):
    path = tmp_path / "bundled_deck_names.json"
    path.write_bytes(BUNDLED_BYTES)
    monkeypatch.setattr(f, "_bundled_path", lambda: path)
    return path


def _write_downloaded(raw):
    path = f._cache_dir() / "deck_names.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    return path


def must_not_be_called(url, etag):
    raise AssertionError("no request may be made")


def test_the_bundled_asset_is_a_valid_file():
    assert deck_names.parse_bytes(f._bundled_path().read_bytes()).schema == 1


def test_current_falls_back_to_the_bundled_copy(bundled):
    assert f.current().built == "2026-11-27"
    assert f.version() == "2026-11-27"
    assert f.status()["source"] == "bundled"


def test_current_falls_back_to_the_bundled_copy_when_the_download_is_damaged(bundled):
    _write_downloaded(b"{broken")
    assert f.current().built == "2026-11-27"


def test_current_prefers_the_newer_built_date(bundled):
    _write_downloaded(GOOD_BYTES)
    assert f.current().built == "2026-12-04"
    assert f.status()["source"] == "downloaded"

    f._reset_for_tests()
    _write_downloaded(_file_bytes("2026-11-20"))
    assert f.current().built == "2026-11-27"
    assert f.status()["source"] == "bundled"


def test_no_file_at_all_gives_none(tmp_path, monkeypatch):
    monkeypatch.setattr(f, "_bundled_path", lambda: tmp_path / "missing.json")
    assert f.current() is None
    assert f.version() == ""
    assert f.status() == {"enabled": True, "built": None, "source": None, "checked_at": None}


def test_current_parses_again_only_when_the_download_changes(bundled, monkeypatch):
    calls = []
    real_parse = deck_names.parse_bytes

    def counting_parse(raw):
        calls.append(len(raw))
        return real_parse(raw)

    monkeypatch.setattr(deck_names, "parse_bytes", counting_parse)
    path = _write_downloaded(GOOD_BYTES)
    f.current()
    f.current()
    assert len(calls) == 2  # the download and the bundled copy, once each

    path.write_bytes(_file_bytes("2026-12-05"))
    later = path.stat().st_mtime + 10
    os.utime(path, (later, later))
    assert f.current().built == "2026-12-05"
    assert len(calls) == 3


def test_current_never_raises(monkeypatch):
    def broken():
        raise RuntimeError("boom")

    monkeypatch.setattr(f, "_bundled_path", broken)
    monkeypatch.setattr(f, "_cache_dir", broken)
    assert f.current() is None


def test_check_now_writes_a_new_file_and_remembers_the_etag(bundled):
    assert f.check_now(lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"')) == "updated"
    assert f.current().built == "2026-12-04"
    state = json.loads((f._cache_dir() / "state.json").read_text(encoding="utf-8"))
    assert state["etag"] == '"v2"'
    assert datetime.fromisoformat(state["checked_at"]).tzinfo is not None
    assert f.status()["checked_at"] == state["checked_at"]
    assert sorted(p.name for p in f._cache_dir().iterdir()) == ["deck_names.json", "state.json"]


def test_check_now_304_keeps_the_file_and_records_the_check(bundled):
    f.check_now(lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"'))
    f._write_state({"etag": '"v2"', "checked_at": "2026-11-01T00:00:00+00:00"})
    seen = []

    def not_modified(url, etag):
        seen.append(etag)
        return FetchResult(304, b"", None)

    assert f.check_now(not_modified) == "unchanged"
    assert seen == ['"v2"']
    assert f.current().built == "2026-12-04"
    state = f._read_state()
    assert state["etag"] == '"v2"'
    assert state["checked_at"] > "2026-11-01T00:00:00+00:00"


def test_check_now_sends_no_etag_without_a_downloaded_file(bundled):
    f._write_state({"etag": '"v2"', "checked_at": "2026-11-01T00:00:00+00:00"})
    seen = []

    def fetch(url, etag):
        seen.append(etag)
        return FetchResult(200, GOOD_BYTES, '"v3"')

    assert f.check_now(fetch) == "updated"
    assert seen == [None]


@pytest.mark.parametrize(
    "body", [b"{broken", OVERSIZED, HIGHER_SCHEMA], ids=["malformed", "oversized", "newer-schema"]
)
def test_check_now_keeps_the_last_good_file_on_a_bad_one(bundled, body):
    f.check_now(lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"'))
    f._write_state({"etag": '"v2"', "checked_at": "2026-11-01T00:00:00+00:00"})

    assert f.check_now(lambda url, etag: FetchResult(200, body, '"v3"')) == "failed"
    assert f.current().built == "2026-12-04"
    state = f._read_state()
    assert state["etag"] == '"v2"'
    assert state["checked_at"] > "2026-11-01T00:00:00+00:00"
    assert sorted(p.name for p in f._cache_dir().iterdir()) == ["deck_names.json", "state.json"]


def test_check_now_fails_on_an_error_status(bundled):
    assert f.check_now(lambda url, etag: FetchResult(500, b"", None)) == "failed"
    assert f.status()["source"] == "bundled"


def test_check_now_survives_a_fetch_that_raises(bundled):
    def raising(url, etag):
        raise OSError("network down")

    assert f.check_now(raising) == "failed"
    assert f.current().built == "2026-11-27"
    assert f.status()["checked_at"] is not None


def test_switch_off_makes_no_request(bundled):
    assert f.load_enabled() is True
    assert f.set_enabled(False)["enabled"] is False
    assert f.load_enabled() is False
    assert f.check_now(must_not_be_called) == "off"
    assert f.status()["checked_at"] is None


def test_naming_goes_on_with_the_switch_off(bundled):
    f.check_now(lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"'))
    f.set_enabled(False)
    assert f.current().built == "2026-12-04"
    assert f.status()["source"] == "downloaded"


def test_env_var_overrides_the_url(bundled, monkeypatch):
    urls = []

    def fetch(url, etag):
        urls.append(url)
        return FetchResult(304, b"", None)

    f.check_now(fetch)
    monkeypatch.setenv("MTGA_TRACKER_DECK_NAMES_URL", "http://127.0.0.1:9/test.json")
    f.check_now(fetch)
    assert urls == [f.DECK_NAMES_URL, "http://127.0.0.1:9/test.json"]


def test_a_check_is_due_after_a_day():
    now = datetime(2026, 11, 27, 12, tzinfo=timezone.utc)
    assert f._due({}, now)
    assert f._due({"checked_at": "not a time"}, now)
    assert not f._due({"checked_at": (now - timedelta(hours=23)).isoformat()}, now)
    assert f._due({"checked_at": (now - timedelta(hours=24)).isoformat()}, now)
    assert f._due({"checked_at": (now + timedelta(days=2)).isoformat()}, now)


def test_start_updates_is_off_with_the_kill_switch(monkeypatch):
    monkeypatch.setenv("MTGA_TRACKER_DISABLE_UPDATES", "1")
    assert REAL_START_UPDATES() is False


def test_start_updates_checks_once_and_reports_a_new_file(bundled, monkeypatch):
    monkeypatch.delenv("MTGA_TRACKER_DISABLE_UPDATES", raising=False)
    monkeypatch.setattr(f, "_default_fetch", lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"'))
    new_file = threading.Event()
    assert REAL_START_UPDATES(new_file.set) is True
    assert REAL_START_UPDATES(new_file.set) is False  # already running
    assert new_file.wait(5)
    assert f.current().built == "2026-12-04"


def test_start_updates_skips_a_check_made_today(bundled, monkeypatch):
    monkeypatch.delenv("MTGA_TRACKER_DISABLE_UPDATES", raising=False)
    f._write_state({"checked_at": datetime.now(timezone.utc).isoformat()})
    looked, checked = threading.Event(), threading.Event()
    real_due = f._due

    def due(state, now):
        answer = real_due(state, now)
        looked.set()
        return answer

    monkeypatch.setattr(f, "_due", due)
    monkeypatch.setattr(f, "check_now", lambda fetch=None: checked.set() or "unchanged")
    assert REAL_START_UPDATES() is True
    assert looked.wait(5)
    assert not checked.wait(0.2)


# --- the file a successful check wrote is not read again -----------------------


def test_current_after_an_update_does_not_parse_the_new_file_again(bundled, monkeypatch):
    calls = []
    real_parse = deck_names.parse_bytes

    def counting_parse(raw):
        calls.append(raw)
        return real_parse(raw)

    monkeypatch.setattr(deck_names, "parse_bytes", counting_parse)
    assert f.current().built == "2026-11-27"  # the bundled copy, read once
    calls.clear()

    assert f.check_now(lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"')) == "updated"
    assert calls == [GOOD_BYTES]  # the check's own parse
    assert f.current().built == "2026-12-04"
    assert f.status()["source"] == "downloaded"
    assert calls == [GOOD_BYTES]


# --- a broken downloaded copy -----------------------------------------------------


def test_a_downloaded_copy_that_breaks_the_reader_is_read_once(bundled, monkeypatch):
    real_parse = deck_names.parse_bytes
    tried = []

    def parse(raw):
        if raw == GOOD_BYTES:
            tried.append(raw)
            raise RuntimeError("a bug in the reader")
        return real_parse(raw)

    monkeypatch.setattr(deck_names, "parse_bytes", parse)
    _write_downloaded(GOOD_BYTES)

    for _ in range(3):
        assert f.current().built == "2026-11-27"
        assert f.status()["source"] == "bundled"
    assert len(tried) == 1


def test_check_now_sends_no_etag_when_the_downloaded_copy_does_not_parse(bundled):
    _write_downloaded(b"{broken")
    f._write_state({"etag": '"v2"', "checked_at": "2026-11-01T00:00:00+00:00"})
    seen = []

    def fetch(url, etag):
        seen.append(etag)
        return FetchResult(200, GOOD_BYTES, '"v3"')

    assert f.check_now(fetch) == "updated"
    assert seen == [None]
    assert f.current().built == "2026-12-04"


# --- the real fetch, with requests faked ------------------------------------------


class _FakeResponse:
    def __init__(self, status, chunks=(), etag=None):
        self.status_code = status
        self.headers = {"ETag": etag} if etag else {}
        self._chunks = list(chunks)
        self.read = 0

    def iter_content(self, chunk_size=1):
        for chunk in self._chunks:
            self.read += 1
            yield chunk

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _fake_get(monkeypatch, response):
    import requests

    calls = []

    def get(address, **kwargs):
        calls.append((address, kwargs))
        return response

    monkeypatch.setattr(requests, "get", get)
    return calls


def test_default_fetch_sends_the_agent_the_etag_and_a_timeout(monkeypatch):
    calls = _fake_get(monkeypatch, _FakeResponse(200, [GOOD_BYTES[:10], GOOD_BYTES[10:]], '"v9"'))

    result = f._default_fetch("https://example.invalid/deck_names.json", '"v2"')

    assert result == FetchResult(200, GOOD_BYTES, '"v9"')
    [(address, kwargs)] = calls
    assert address == "https://example.invalid/deck_names.json"
    assert kwargs["headers"] == {"User-Agent": f.USER_AGENT, "If-None-Match": '"v2"'}
    assert kwargs["timeout"] == f.FETCH_TIMEOUT
    assert kwargs["stream"] is True
    assert kwargs["allow_redirects"] is False


def test_default_fetch_sends_no_etag_without_one(monkeypatch):
    calls = _fake_get(monkeypatch, _FakeResponse(304))

    assert f._default_fetch("https://example.invalid/x.json", None).status == 304
    assert calls[0][1]["headers"] == {"User-Agent": f.USER_AGENT}


def test_default_fetch_stops_reading_past_the_size_cap(monkeypatch):
    big = b" " * (deck_names.MAX_FILE_BYTES // 2 + 1)
    response = _FakeResponse(200, [big, big, big, big])
    _fake_get(monkeypatch, response)

    with pytest.raises(deck_names.DeckFileError):
        f._default_fetch("https://example.invalid/x.json", None)
    assert response.read == 2


def test_a_redirect_is_a_failed_check(bundled, monkeypatch):
    _fake_get(monkeypatch, _FakeResponse(302, etag='"v9"'))

    assert f.check_now() == "failed"
    assert f.status()["source"] == "bundled"
