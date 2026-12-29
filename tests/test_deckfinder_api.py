import base64
import dataclasses
import json
import os
import sqlite3
import subprocess
import sys
import time

import pytest

from mtga_deck_downloader.models import DeckEntry, DeckSource, MatchFormat
from mtga_deck_downloader.providers.base import DeckProvider
from mtga_tracker import deckfinder_api, deckfinder_jobs


class StubProvider(DeckProvider):
    key = "stub"
    display_name = "Stub Site"
    description = "Fixture decks for tests."
    homepage = "https://example.invalid/"

    def __init__(self) -> None:
        super().__init__()
        self.fetch_calls = 0

    @property
    def sources(self):
        return [
            DeckSource(
                name="Top Decks",
                url="https://example.invalid/top",
                description="The stub endpoint",
                formats=(MatchFormat.BO1, MatchFormat.BO3),
            )
        ]

    def fetch_decks(self, selected_format, limit=50, source=None):
        self.fetch_calls += 1
        return [
            DeckEntry(
                name="Stub Aggro",
                source_site="example.invalid",
                source_url="https://example.invalid/deck/1",
                format_label="Standard / Bo1",
                matches=120,
                win_rate=57.5,
                player_name="StubPlayer",
            )
        ]

    def hydrate_deck(self, deck):
        return DeckEntry(**{**deck.__dict__, "deck_text": "4 Stub Bear\n20 Forest"})


@pytest.fixture()
def stub_provider(monkeypatch):
    provider = StubProvider()
    monkeypatch.setattr(deckfinder_api, "_PROVIDERS", [provider])
    deckfinder_api._CACHE.clear()
    deckfinder_jobs._JOBS.clear()
    return provider


def _wait_for_job(job_id, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        payload = deckfinder_jobs.job_payload(job_id)
        if payload["status"] in ("done", "error"):
            return payload
        time.sleep(0.02)
    raise AssertionError("job never finished")


def test_providers_and_sources_endpoints(stub_provider):
    status, body = deckfinder_api.handle_get("/api/deckfinder/providers", {})
    assert status == 200
    assert body["providers"][0]["key"] == "stub"
    # Format options mirror the CLI's format screen: supported formats + Any.
    assert body["providers"][0]["format_options"] == ["bo1", "bo3", "any"]
    assert body["providers"][0]["creators"] == []

    status, body = deckfinder_api.handle_get(
        "/api/deckfinder/sources", {"provider": ["stub"], "format": ["bo1"]}
    )
    assert status == 200
    assert body["sources"][0]["url"] == "https://example.invalid/top"

    status, body = deckfinder_api.handle_get(
        "/api/deckfinder/sources", {"provider": ["nope"], "format": ["bo1"]}
    )
    assert status == 404


def test_cold_site_picker_does_not_import_scrapers_or_create_network_clients(tmp_path):
    """Use a fresh interpreter so imports cached by other tests cannot hide eager work."""
    config = tmp_path / "creators.json"
    config.write_text("{}")
    script = """
import importlib.abc
import sys
from mtga_tracker import deckfinder_api, deckfinder_jobs

class NoScrapers(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname.startswith("mtga_deck_downloader.scrapers") or fullname.split(".")[0] in {"requests", "cloudscraper", "bs4", "emoji"}:
            raise AssertionError("Site picker imported " + fullname)

sys.meta_path.insert(0, NoScrapers())
status, body = deckfinder_api.handle_get("/api/deckfinder/providers", {})
assert status == 200, body
assert len(body["providers"]) == 7, body
assert not body["errors"], body
for provider in body["providers"]:
    status, sources = deckfinder_api.handle_get("/api/deckfinder/sources", {"provider": [provider["key"]], "format": ["any"]})
    assert status == 200, sources
assert not deckfinder_jobs._JOBS and not deckfinder_api._CACHE
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        env={**os.environ, "MTGA_DECK_DOWNLOADER_CONFIG": str(config)},
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert result.returncode == 0, result.stderr


def test_dashboard_preserves_long_notes_and_labels_mixed_creator_rows(stub_provider):
    view = stub_provider.result_view_config()
    note = "12.25% of Metagame | Weekly change: +10.50 percentage points"
    deck = DeckEntry(
        name="Orzhov",
        source_site="aetherhub.com",
        source_url="https://example.invalid/1",
        format_label="Standard / Bo1",
        notes=note,
    )
    stub_provider.key = "aetherhub"
    _, rows = deckfinder_api._table_spec(stub_provider, [deck], view)
    assert rows[0]["notes"] == note

    stub_provider.key = "moxfield"
    deck = DeckEntry(
        name="Ramp",
        source_site="moxfield.com",
        source_url="https://example.invalid/2",
        format_label="Standard",
        notes="Creator: Alex | Updated: 12/14/2026",
    )
    _, rows = deckfinder_api._table_spec(stub_provider, [deck], view)
    assert rows[0]["player"] == "Alex"
    _, rows = deckfinder_api._table_spec(stub_provider, [deck], view, "Alex")
    assert "player" not in rows[0]


def test_tcgplayer_lists_the_posting_date_before_the_event_date(stub_provider):
    stub_provider.key = "tcgplayer"
    deck = DeckEntry(
        "Ramp",
        "tcgplayer.com",
        "url",
        "Standard",
        event_date="12/31/2025",
        notes="Created: 01/02/2026",
    )
    _, rows = deckfinder_api._table_spec(stub_provider, [deck], stub_provider.result_view_config())
    assert rows[0]["date"] == "01/02/2026"


def test_fetch_runs_as_job_then_serves_from_cache(stub_provider):
    status, body = deckfinder_api.handle_post(
        "/api/deckfinder/fetch", {"provider": "stub", "format": "bo1"}
    )
    assert status == 200 and "job" in body
    result = _wait_for_job(body["job"])
    assert result["status"] == "done"
    assert result["decks"][0]["name"] == "Stub Aggro"
    assert result["view"]["count_label"] == "Decks found"
    # Table spec matches the CLI's dynamic columns for this data set:
    # win rate / matches / player present, no placing, no date.
    assert [column["key"] for column in result["view"]["columns"]] == [
        "index",
        "name",
        "win_rate",
        "matches",
        "player",
        "format",
        "notes",
    ]
    assert result["decks"][0]["cells"] == {
        "index": "1",
        "name": "Stub Aggro",
        "win_rate": "57.50%",
        "matches": "120",
        "player": "StubPlayer",
        "format": "Standard / Bo1",
        "notes": "-",
    }
    assert stub_provider.fetch_calls == 1

    # Second identical request: answered from cache, no new scrape.
    status, body = deckfinder_api.handle_post(
        "/api/deckfinder/fetch", {"provider": "stub", "format": "bo1"}
    )
    assert status == 200 and body.get("done") is True
    assert body["decks"][0]["name"] == "Stub Aggro"
    assert stub_provider.fetch_calls == 1

    # refresh=true forces a new scrape.
    status, body = deckfinder_api.handle_post(
        "/api/deckfinder/fetch", {"provider": "stub", "format": "bo1", "refresh": True}
    )
    _wait_for_job(body["job"])
    assert stub_provider.fetch_calls == 2


def test_untapped_bo3_without_win_rates_explains_why(monkeypatch):
    """untapped's free API has no Bo3 win rates (Premium-gated upstream);
    the view should say so instead of silently dropping the column."""

    class UntappedStub(StubProvider):
        key = "untapped"

        def fetch_decks(self, selected_format, limit=50, source=None):
            deck = super().fetch_decks(selected_format, limit, source)[0]
            return [DeckEntry(**{**deck.__dict__, "win_rate": None, "matches": 900})]

    provider = UntappedStub()
    monkeypatch.setattr(deckfinder_api, "_PROVIDERS", [provider])
    deckfinder_api._CACHE.clear()

    result = deckfinder_api._run_fetch((provider, 0, "bo3", "", "", 50))
    assert "Premium" in (result["view"]["helper_text"] or "")
    assert "win_rate" not in [c["key"] for c in result["view"]["columns"]]


def test_hydrate_resolves_deck_text(stub_provider):
    deck = {
        "name": "Stub Aggro",
        "source_site": "example.invalid",
        "source_url": "https://example.invalid/deck/1",
        "format_label": "Standard / Bo1",
    }
    status, body = deckfinder_api.handle_post(
        "/api/deckfinder/hydrate", {"provider": "stub", "deck": deck}
    )
    assert status == 200
    assert body["deck"]["deck_text"] == "4 Stub Bear\n20 Forest"


@pytest.fixture()
def local_card_db(monkeypatch):
    """Arena's card DB as two lookups: colors by the cards seen, facts per name."""
    from mtga_tracker import deck_colors, deck_manager_api

    seen = []

    def fake_colors(cards):
        seen.append([(card["section"], card["quantity"], card["name"]) for card in cards])
        return "G" if any(card["name"] == "Stub Bear" for card in cards) else ""

    def fake_info(cards):
        return {
            card["name"]: {"mana_cost": "{1}{G}", "mana_value": 2, "type": "Creature"}
            for card in cards
            if card["name"] == "Stub Bear"
        }

    monkeypatch.setattr(deck_colors, "deck_colors", fake_colors)
    monkeypatch.setattr(deck_manager_api, "_card_info", fake_info)
    return seen


def test_hydrated_deck_carries_its_colors(stub_provider, local_card_db):
    deck = {
        "name": "Stub Aggro",
        "source_site": "x",
        "source_url": "https://example.invalid/deck/1",
        "format_label": "Standard / Bo1",
    }
    status, body = deckfinder_api.handle_post(
        "/api/deckfinder/hydrate", {"provider": "stub", "deck": deck}
    )
    assert status == 200
    assert body["deck"]["colors"] == "G"
    assert local_card_db == [[("Deck", 4, "Stub Bear"), ("Deck", 20, "Forest")]]


def test_untapped_variants_show_individual_colors_without_opening(monkeypatch):
    from mtga_deck_downloader.providers.untapped import UntappedProvider
    from mtga_tracker import deck_colors

    provider = UntappedProvider()
    monkeypatch.setattr(deckfinder_api, "_PROVIDERS", [provider])
    names = {1: "Island", 2: "Swamp", 3: "Forest", 4: "Mountain"}
    monkeypatch.setattr(deck_colors, "_INDEX", ({}, {}, names))
    monkeypatch.setattr(deck_colors, "_BUILT", float("inf"))
    parent = DeckEntry(
        "Glint-Eye Reanimator",
        "mtga.untapped.gg",
        "https://mtga.untapped.gg/constructed/standard/archetypes/661/glint-eye-reanimator",
        "Standard / Bo1",
        colors="UBRG",
    )

    def variant(last_id):
        # Version 4. Three playsets, an optional fourth, and four sideboard Mountains.
        ids = [1, 1, 1] + ([last_id - 3] if last_id else [])
        raw = bytes([0, 4, 0, 1, 0, 0, 0, len(ids), *ids, 0, 2, 0, 0, 0, 1, 4, 0, 0])
        return {"ds": base64.urlsafe_b64encode(raw).decode().rstrip("="), "cb": 30}

    rows = [variant(None), variant(4), variant(5), {"ds": "bad", "cb": 30}]
    scraper = provider._scraper
    monkeypatch.setattr(scraper, "_extract_next_data_payload", lambda url: {})
    monkeypatch.setattr(scraper, "_fetch_variant_rows_from_api", lambda *args: rows)
    monkeypatch.setattr(scraper._session, "get", lambda *a, **kw: pytest.fail("extra download"))
    job = deckfinder_api._handle_variants(
        {"provider": "untapped", "deck": dataclasses.asdict(parent)}
    )
    result = _wait_for_job(job["job"])
    assert [d["colors"] for d in result["decks"]] == ["UBG", "UBRG", "UBRG", "UBRG"]
    assert all(d["deck_text"] is None for d in result["decks"])


def test_a_deck_without_a_list_has_no_colors(stub_provider, local_card_db):
    result = deckfinder_api._run_fetch((stub_provider, 0, "bo1", "", "", 50))
    assert "colors" not in result["decks"][0]
    assert local_card_db == []


def test_a_list_overrides_the_colors_a_site_listed(local_card_db):
    from mtga_deck_downloader.models import DeckEntry

    listed = DeckEntry(
        name="x", source_site="x", source_url="u", format_label="Standard", colors="WG"
    )
    assert deckfinder_api._serialize_deck(listed)["colors"] == "WG"
    opened = DeckEntry(**{**listed.__dict__, "deck_text": "4 Stub Bear\n20 Forest"})
    assert deckfinder_api._serialize_deck(opened)["colors"] == "G"


def test_card_info_answers_colors_and_costs_from_the_local_card_db(local_card_db):
    text = "Deck\n4 Stub Bear (FDN) 123\n20 Forest\n\nSideboard\n2 Other Card"
    status, body = deckfinder_api.handle_post("/api/deckfinder/card-info", {"deck_text": text})
    assert status == 200
    assert body == {
        "colors": "G",
        "card_info": {"Stub Bear": {"mana_cost": "{1}{G}", "mana_value": 2, "type": "Creature"}},
    }


def test_card_info_on_text_that_is_not_a_list_is_empty(local_card_db):
    status, body = deckfinder_api.handle_post(
        "/api/deckfinder/card-info", {"deck_text": "Watch the video for the list"}
    )
    assert status == 200 and body == {"colors": None, "card_info": {}}
    status, body = deckfinder_api.handle_post("/api/deckfinder/card-info", {})
    assert status == 400


def test_creator_config_roundtrip(tmp_path, monkeypatch, stub_provider):
    """The Settings dialog reads/writes creators through these helpers."""
    config_path = tmp_path / "deckfinder_config.json"
    monkeypatch.setenv("MTGA_DECK_DOWNLOADER_CONFIG", str(config_path))

    body = deckfinder_api.write_creator_config(
        {
            "moxfield": [{"name": "SomeCreator", "short_name": "SC"}],
            "aetherhub": [{"name": "OtherCreator"}],
            "tcgplayer": [],
        }
    )
    assert body["moxfield"] == [{"name": "SomeCreator", "short_name": "SC"}]
    assert body["aetherhub"] == [{"name": "OtherCreator", "short_name": None}]
    assert config_path.exists()

    body = deckfinder_api.read_creator_config()
    assert body["moxfield"][0]["name"] == "SomeCreator"

    # The old HTTP config endpoints are gone (creators live in Settings now).
    assert deckfinder_api.handle_get("/api/deckfinder/config", {}) is None
    assert deckfinder_api.handle_post("/api/deckfinder/config", {}) is None


def test_youtube_creator_settings_preserve_older_payloads_and_unrelated_keys(
    tmp_path, monkeypatch, stub_provider
):
    path = tmp_path / "creators.json"
    monkeypatch.setenv("MTGA_DECK_DOWNLOADER_CONFIG", str(path))
    path.write_text(json.dumps({"custom": {"keep": True}}))
    body = deckfinder_api.write_creator_config(
        {"youtube": [{"name": "@SlothMtg", "short_name": "Sloth"}]}
    )
    assert body["youtube"] == [
        {
            "name": "Sloth",
            "short_name": "Sloth",
            "channel": "https://www.youtube.com/@SlothMtg/videos",
        }
    ]
    assert json.loads(path.read_text())["custom"] == {"keep": True}
    deckfinder_api.write_creator_config({"moxfield": [], "aetherhub": [], "tcgplayer": []})
    assert deckfinder_api.read_creator_config()["youtube"] == body["youtube"]
    deckfinder_api.write_creator_config({"youtube": []})
    assert deckfinder_api.read_creator_config()["youtube"] == []


def test_invalid_youtube_creator_never_overwrites_configuration(
    tmp_path, monkeypatch, stub_provider
):
    path = tmp_path / "creators.json"
    path.write_text('{"custom": "keep"}')
    monkeypatch.setenv("MTGA_DECK_DOWNLOADER_CONFIG", str(path))
    with pytest.raises(ValueError, match="channel"):
        deckfinder_api.write_creator_config({"youtube": [{"name": "https://evil.example/"}]})
    assert path.read_text() == '{"custom": "keep"}'


def test_youtube_result_warnings_are_visible_and_not_cached(monkeypatch, stub_provider):
    from mtga_deck_downloader.models import DeckFetchResult

    decks = stub_provider.fetch_decks(MatchFormat.ANY)
    monkeypatch.setattr(
        stub_provider,
        "fetch_decks",
        lambda *args, **kwargs: DeckFetchResult(decks, ["One video failed."]),
    )
    body = deckfinder_api._run_fetch((stub_provider, 0, "any", "", "", 15))
    assert "One video failed." in body["view"]["helper_text"]
    assert not deckfinder_api._CACHE


def test_youtube_creator_table_and_refresh_reuse_existing_cache(monkeypatch, stub_provider):
    stub_provider.key = "youtube"
    payload = {"provider": "youtube", "format": "any"}
    first = deckfinder_api._handle_fetch(payload)
    done = _wait_for_job(first["job"])
    assert "latest 15 YouTube videos" in done["note"]
    assert {"key": "player", "label": "Creator"} in done["view"]["columns"]
    assert deckfinder_api._handle_fetch(payload)["done"]
    assert stub_provider.fetch_calls == 1
    fresh = deckfinder_api._handle_fetch({**payload, "refresh": True})
    assert _wait_for_job(fresh["job"])["status"] == "done"
    assert stub_provider.fetch_calls == 2


def test_inventory_uses_only_the_selected_log_database(tmp_path):
    db = tmp_path / "history.sqlite"
    path = "/api/deckfinder/inventory"
    assert deckfinder_api.handle_get(path, {}, db) == (200, {"inventory": None})
    assert not db.exists()
    with sqlite3.connect(db) as conn:
        conn.executescript(
            """
            CREATE TABLE inventory_snapshots(id, captured_at, gems, gold, vault_progress,
                                              wc_common, wc_uncommon, wc_rare, wc_mythic);
            INSERT INTO inventory_snapshots VALUES (1,'2026-12-01',0,0,0,7,6,5,4),
                                                  (2,'2026-12-02',0,0,0,1,2,0,4);
            """
        )
    status, body = deckfinder_api.handle_get(path, {}, db)
    assert status == 200
    assert set(body) == {"inventory"}
    assert body["inventory"]["wc_rare"] == 0
    assert body["inventory"]["captured_at"] == "2026-12-02"
    other = tmp_path / "other.sqlite"
    other.touch()
    assert deckfinder_api.handle_get(path, {}, other) == (200, {"inventory": None})


def test_cache_separates_limits_reuses_variants_and_refresh_invalidates_them(stub_provider):
    payload = {"provider": "stub", "limit": 1}
    parent = _wait_for_job(deckfinder_api._handle_fetch(payload)["job"])["decks"][0]
    _wait_for_job(deckfinder_api._handle_fetch({**payload, "limit": 20})["job"])
    assert stub_provider.fetch_calls == 2
    calls = []

    def variants(deck, fmt):
        calls.append(deck)
        return [deck]

    stub_provider.fetch_deck_variants = variants

    def open_variants():
        job = deckfinder_api._handle_variants({"provider": "stub", "deck": parent})
        assert _wait_for_job(job["job"])["decks"][0]["name"] == parent["name"]

    open_variants()
    open_variants()
    assert len(calls) == 1
    _wait_for_job(deckfinder_api._handle_fetch({**payload, "refresh": True})["job"])
    open_variants()
    assert len(calls) == 2


def test_surprise_prefers_cached_variants_and_skips_event_only_indexes(stub_provider):
    from mtga_deck_downloader.providers.base import ResultViewConfig

    def view(source=None, *, variants=False, parent=None):
        return ResultViewConfig(selection_action="details" if variants else "decklists")

    stub_provider.result_view_config = view
    parent = deckfinder_api._run_fetch((stub_provider, 0, "any", "", "", 50))["decks"][0]
    failed = _wait_for_job(deckfinder_api._handle_surprise({})["job"])
    assert failed["status"] == "error" and stub_provider.fetch_calls == 1
    stub_provider.fetch_deck_variants = lambda deck, fmt: [
        DeckEntry("Winner", "stub", "url", "Standard", deck_text="Deck\n60 Forest")
    ]
    job = deckfinder_api._handle_variants({"provider": "stub", "deck": parent})
    assert _wait_for_job(job["job"])["status"] == "done"
    result = _wait_for_job(deckfinder_api._handle_surprise({})["job"])
    assert result["deck"]["name"] == "Winner"
    assert stub_provider.fetch_calls == 1


def test_wait_wakes_on_cancellation_and_stops_further_batches(stub_provider, monkeypatch):
    import threading
    from mtga_deck_downloader.fetching import parallel_reads

    started, release, stopped = threading.Event(), threading.Event(), threading.Event()
    reads = []

    def read(i):
        reads.append(i)
        started.set()
        release.wait(3)

    def fetch(*args, **kwargs):
        try:
            return parallel_reads(read, range(10), workers=2)
        finally:
            stopped.set()

    monkeypatch.setattr(stub_provider, "fetch_decks", fetch)
    job = deckfinder_api._handle_fetch({"provider": "stub"})["job"]
    assert started.wait(2)
    entered = threading.Event()
    ready = deckfinder_jobs._JOBS[job]["ready"]
    original_wait = ready.wait

    def wait(timeout):
        entered.set()
        return original_wait(timeout)

    monkeypatch.setattr(ready, "wait", wait)
    answers = []

    def watch():
        answers.append(
            deckfinder_api.handle_get("/api/deckfinder/job", {"id": [job], "wait": ["1"]})
        )

    watcher = threading.Thread(target=watch)
    watcher.start()
    try:
        assert entered.wait(2)
        assert deckfinder_api.handle_post("/api/deckfinder/cancel", {"job": job}) == (
            200,
            {"status": "cancelled"},
        )
        watcher.join(1)
        assert answers[0][1]["waited"] and answers[0][1]["status"] == "cancelled"
    finally:
        release.set()
    assert stopped.wait(2)
    assert set(reads) <= {0, 1}
    assert not deckfinder_api._CACHE
