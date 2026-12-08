from __future__ import annotations

import unittest

from mtga_deck_downloader.scrapers.moxfield import MoxfieldScraper


class FakeResponse:
    def __init__(self, payload: dict[str, object]) -> None:
        self._payload = payload

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict[str, object]:
        return self._payload


class FakeTextResponse:
    def __init__(self, content: bytes, encoding: str = "ISO-8859-1") -> None:
        self.content = content
        self.encoding = encoding
        self.apparent_encoding = "utf-8"

    @property
    def text(self) -> str:
        return self.content.decode(self.encoding)

    def raise_for_status(self) -> None:
        return None


class RecordingSession:
    def __init__(self, response: FakeResponse | FakeTextResponse) -> None:
        self.response = response
        self.calls: list[dict[str, object]] = []

    def get(self, url: str, **kwargs: object) -> FakeResponse | FakeTextResponse:
        self.calls.append({"url": url, **kwargs})
        return self.response


class MoxfieldScraperTests(unittest.TestCase):
    def test_fetch_user_decks_uses_deck_search_author_filter(self) -> None:
        session = RecordingSession(
            FakeResponse(
                {
                    "data": [
                        {
                            "name": "Orzhov Offense Lifegain",
                            "publicUrl": "https://moxfield.com/decks/pjrbWDUR40CUnVEiZnrBPA",
                            "format": "standard",
                            "lastUpdatedAtUtc": "2026-05-16T14:57:39.457Z",
                        }
                    ]
                }
            )
        )
        scraper = MoxfieldScraper.__new__(MoxfieldScraper)
        scraper._session = session

        decks = scraper.fetch_user_decks("Ashlizzlle", limit=15)

        self.assertEqual(
            session.calls,
            [
                {
                    "url": "https://api2.moxfield.com/v2/decks/search",
                    "params": {
                        "pageNumber": 1,
                        "pageSize": 15,
                        "sortType": "updated",
                        "sortDirection": "descending",
                        "authorUserNames": "Ashlizzlle",
                        "showIllegal": True,
                    },
                    "timeout": 30,
                }
            ],
        )
        self.assertEqual(len(decks), 1)
        self.assertEqual(decks[0].name, "Orzhov Offense Lifegain")
        self.assertEqual(decks[0].source_url, "https://moxfield.com/decks/pjrbWDUR40CUnVEiZnrBPA")
        self.assertEqual(decks[0].format_label, "Standard")
        self.assertEqual(decks[0].event_date, "05/16/2026")

    def test_fetch_arena_export_decodes_utf8_card_names(self) -> None:
        session = RecordingSession(
            FakeTextResponse("Sideboard\n2 Mjölnir, Hammer of Thor".encode("utf-8"))
        )
        scraper = MoxfieldScraper.__new__(MoxfieldScraper)
        scraper._session = session

        deck_text = scraper._fetch_arena_export(
            "qwLicIvA60qsMng-ZcrP2w",
            {"exportId": "92d597da-8eb8-47d3-a878-235437488256"},
        )

        self.assertEqual(deck_text, "Sideboard\n2 Mjölnir, Hammer of Thor")


class MoxfieldListingColorTests(unittest.TestCase):
    """Deck-row color percentages from real decks, against the colors their
    own lists give."""

    def test_percentages_leave_out_a_stray_color(self) -> None:
        cases = [
            ({"red": 1}, "R"),
            ({"white": 0.53, "blue": 0.42, "green": 0.05}, "WU"),
            ({"white": 0.0833, "blue": 0.42, "red": 0.25, "green": 0.25}, "WURG"),
            ({"blue": 0.07, "red": 0.5, "green": 0.43}, "RG"),
            ({"white": 0.35, "black": 0.3, "red": 0.35}, "WBR"),
        ]
        for shares, expected in cases:
            row = {"colorPercentages": shares, "colors": ["W", "U", "B", "R", "G"]}
            self.assertEqual(MoxfieldScraper._listing_colors(row), expected, shares)

    def test_color_list_when_there_are_no_percentages(self) -> None:
        self.assertEqual(MoxfieldScraper._listing_colors({"colors": ["G", "B"]}), "BG")
        self.assertIsNone(MoxfieldScraper._listing_colors({"colors": []}))
        self.assertIsNone(MoxfieldScraper._listing_colors({}))


if __name__ == "__main__":
    unittest.main()
