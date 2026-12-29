from __future__ import annotations

import unittest

from mtga_deck_downloader.models import MatchFormat
from mtga_deck_downloader.scrapers.untapped import UntappedScraper


class RecordingUntappedScraper(UntappedScraper):
    def __init__(self) -> None:
        self.urls = []
        self.payloads = {
            "meta-periods/active": [
                {"id": 1, "event_name": "Ladder"},
                {"id": 2, "event_name": "Traditional_Ladder"},
            ],
            "decks_by_event_scope": [
                {"ptg": 1001, "ds": "deckstring-1"},
                {"ptg": 1001, "ds": "deckstring-2"},
            ],
            "archetypes_by_event_scope": [
                {
                    "primary_tag_group_id": 1001,
                    "primary_tags": [1, 2],
                    "stats": {"rank": {"total_matches": 10, "winrate": 60.0}},
                }
            ],
            "tags": [
                {"id": 1, "name": "Izzet", "metadata": {"type": 7}},
                {"id": 2, "name": "Prowess", "metadata": {"type": 6}},
            ],
        }

    def _get_json(self, url: str) -> object:
        self.urls.append(url)
        for key, payload in self.payloads.items():
            if key in url:
                return payload
        raise AssertionError(f"Unexpected URL: {url}")


class UntappedScraperTests(unittest.TestCase):
    def test_archetype_and_variant_color_bits_without_decoding(self):
        scraper = RecordingUntappedScraper()
        scraper.payloads["archetypes_by_event_scope"][0]["color_byte"] = 10
        parent = scraper.fetch_decks(MatchFormat.BO1)[0]
        self.assertEqual(parent.colors, "UR")
        scraper._extract_next_data_payload = lambda url: {}
        scraper._fetch_variant_rows_from_api = lambda *args: [
            {"ds": "first", "cb": 23},
            {"ds": "second", "cb": 0},
            {"ds": "third"},
        ]
        variants = scraper.fetch_archetype_variants(parent, MatchFormat.BO1)
        self.assertEqual([d.colors for d in variants], ["WUBG", "C", "UR"])
        self.assertTrue(all(d.deck_text is None for d in variants))

    def test_any_reads_shared_metadata_once_and_keeps_both_ladders(self):
        scraper = RecordingUntappedScraper()
        decks = scraper.fetch_decks(MatchFormat.ANY)
        self.assertEqual(len(scraper.urls), 6)
        self.assertEqual(len(set(scraper.urls)), 6)
        self.assertEqual(
            [deck.format_label for deck in decks], ["Standard / Bo1", "Standard / Bo3"]
        )

    def test_fetch_mode_notes_only_show_variant_count(self) -> None:
        scraper = RecordingUntappedScraper()

        decks = scraper.fetch_decks(MatchFormat.BO1, limit=10)

        self.assertEqual(len(decks), 1)
        self.assertEqual(decks[0].notes, "2 variant decks available.")


if __name__ == "__main__":
    unittest.main()
