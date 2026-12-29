"""Offline request counts and concurrency checks for Deck Finder."""

import threading
from types import SimpleNamespace

from mtga_deck_downloader import fetching
from mtga_deck_downloader.models import DeckEntry, MatchFormat
from mtga_deck_downloader.scrapers.common import SessionPool
from mtga_deck_downloader.scrapers.magic_gg import MagicGGScraper
from mtga_deck_downloader.scrapers.mtgo import MTGOScraper
from mtga_deck_downloader.scrapers.tcgplayer import TCGPlayerScraper


def test_fetch_cache_expires_and_bounds_successful_reads(monkeypatch):
    now = 0
    monkeypatch.setattr(fetching, "time", SimpleNamespace(monotonic=lambda: now))
    cache = fetching.FetchCache(capacity=2)
    cache["a"] = 1
    cache["b"] = 2
    cache["error"] = None
    assert cache.items() == [("a", 1), ("b", 2)]
    cache["c"] = 3
    assert cache.get("a") is None and cache.get("c") == 3
    now = 600
    assert not cache.items() and cache.get("b") is None


def test_parallel_reads_use_separate_sessions_and_reuse_connections_in_order():
    barrier = threading.Barrier(2, timeout=2)
    sessions = []

    class Client:
        def __init__(self):
            sessions.append(self)
            self.lock = threading.Lock()

        def get(self, i):
            assert self.lock.acquire(blocking=False)
            barrier.wait()
            self.lock.release()
            return i

    pool = SessionPool(Client, size=2)
    assert fetching.parallel_reads(pool.get, range(4), workers=2) == [0, 1, 2, 3]
    assert len(sessions) == 2


def test_mtgo_only_checks_enough_events_to_fill_three_slots():
    scraper = MTGOScraper()
    scraper.fetch_events = lambda limit: list(range(limit))
    calls = []

    def validate(i):
        calls.append(i)
        if i == 1:
            return "unpublished"
        event = DeckEntry(str(i), "mtgo.com", str(i), "Standard")
        return event, [event]

    scraper._validate_published_event = validate
    events = scraper.fetch_published_events()
    assert [event.name for event in events] == ["0", "2", "3"]
    assert sorted(calls) == [0, 1, 2, 3]


def test_magic_reads_only_needed_articles_in_source_order():
    scraper = MagicGGScraper()
    calls = []
    scraper._get_text = lambda url: calls.append(url) or url
    scraper._extract_article_urls = lambda html: [str(i) for i in range(60)]
    scraper._extract_article_decks = lambda article_url, **kw: [article_url] * 12
    assert scraper.fetch_decks(MatchFormat.ANY, 25) == ["0"] * 12 + ["1"] * 12 + ["2"]
    assert len(calls) == 4  # Index and three articles.


def test_tcgplayer_complete_event_uses_two_pages_then_one_read_for_the_open_deck():
    scraper = TCGPlayerScraper()
    event = DeckEntry("Cup", "tcgplayer.com", "url", "Standard", event_date="12/15/2026")
    requests = []

    def get(url, params):
        requests.append(url)
        if url == scraper.SEARCH_URL:
            return {
                "result": [
                    {
                        "deckID": str(i),
                        "deckData": {
                            "deckName": f"Deck {i}",
                            "colors": "G",
                            "eventDate": "12-15-2026",
                            "eventName": "Cup",
                            "eventRank": str(i),
                        },
                    }
                    for i in range(params["offset"] + 1, min(33, params["offset"] + 25))
                ]
            }
        return {
            "result": {
                "deck": {"subDecks": {"maindeck": [{"cardID": 1, "quantity": 60}]}},
                "cards": {"1": {"name": "Forest"}},
            }
        }

    scraper._get_json = get
    decks = scraper.fetch_event_decks(event, 32)
    assert requests == [scraper.SEARCH_URL] * 2 and len(decks) == 32
    assert all(deck.deck_text is None and deck.colors == "G" for deck in decks)
    for _ in range(2):
        assert scraper.hydrate_deck(decks[0]).deck_text == "Deck\n60 Forest"
    assert len(requests) == 3


def test_tcgplayer_missing_event_date_needs_details_and_post_date_is_not_evidence():
    scraper = TCGPlayerScraper()
    event = DeckEntry("Cup", "tcgplayer.com", "url", "Standard", event_date="12/15/2026")
    requests = []

    def get(url, params):
        requests.append(url)
        if url == scraper.SEARCH_URL:
            return {
                "result": [
                    {
                        "deckID": "1",
                        "date": "12/15/2026",
                        "deckData": {"deckName": "Old", "eventName": "Cup"},
                    },
                    {
                        "deckID": "2",
                        "deckData": {
                            "deckName": "New",
                            "eventName": "Cup",
                            "eventDate": "12-15-2026",
                        },
                    },
                ]
            }
        return {"result": {"deck": {"eventName": "Cup", "eventDate": "12-08-2026"}}}

    scraper._get_json = get
    assert [deck.name for deck in scraper.fetch_event_decks(event, 1)] == ["New"]
    assert len(requests) == 2
