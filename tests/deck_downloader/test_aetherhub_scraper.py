from __future__ import annotations

import unittest

from mtga_deck_downloader.models import MatchFormat
from mtga_deck_downloader.scrapers.aetherhub import AetherhubScraper


class FakeResponse:
    def __init__(
        self,
        *,
        payload: dict[str, object] | None = None,
        text: str = "",
    ) -> None:
        self._payload = payload or {}
        self.content = text.encode("utf-8")
        self.encoding = "utf-8"
        self.apparent_encoding = "utf-8"

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict[str, object]:
        return self._payload


class RecordingSession:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

    def get(self, url: str, **kwargs: object) -> FakeResponse:
        self.calls.append({"url": url, **kwargs})
        params = kwargs.get("params")
        if isinstance(params, dict) and url.endswith("/Deck/FetchMtgaDeckJson"):
            deck_id = params.get("deckId")
            if deck_id == "1415774":
                return FakeResponse(
                    payload={
                        "convertedDeck": [
                            {
                                "quantity": 4,
                                "name": "Gran-Gran",
                                "set": "TLA",
                                "number": "12",
                            }
                        ]
                    }
                )
            return FakeResponse(payload={"convertedDeck": []})

        return FakeResponse(text='<a id="drawSim" data-deckid="1415774"></a>')


class CreatorDeckRowsSession:
    def __init__(self) -> None:
        self.post_calls: list[dict[str, object]] = []

    def get(self, url: str, **kwargs: object) -> FakeResponse:
        return FakeResponse(text='<table id="metaHubTable" data-user-id="116406"></table>')

    def post(self, url: str, **kwargs: object) -> FakeResponse:
        self.post_calls.append({"url": url, **kwargs})
        if "formatId=14" in url:
            return FakeResponse(
                payload={
                    "metadecks": [
                        {
                            "id": 1414473,
                            "name": "Izzet Artifacts",
                            "url": "/Deck/izzet-artifacts-1414473",
                            "type": "Arena Standard",
                            "typeurl": "Standard-BO1",
                            "updated": 1782490459497,
                            "updatedhidden": 1782490459497,
                        }
                    ]
                }
            )
        return FakeResponse(
            payload={
                "metadecks": [
                    {
                        "id": 1416489,
                        "name": "Big Boros Burn",
                        "url": "/Deck/big-boros-burn",
                        "type": "Standard",
                        "typeurl": "Traditional-Standard",
                        "updated": 1783621183548,
                        "updatedhidden": 1783621183548,
                    },
                    {
                        "id": 1416328,
                        "name": "Land Destruction Lessons",
                        "url": "/Deck/land-destruction-lessons",
                        "type": "Standard",
                        "typeurl": "Traditional-Standard",
                        "updated": 1783532831369,
                        "updatedhidden": 1783532831369,
                    },
                ]
            }
        )


class AetherhubScraperTests(unittest.TestCase):
    def test_meta_and_tournament_rows_have_colors_before_opening(self):
        scraper = AetherhubScraper.__new__(AetherhubScraper)
        meta = scraper._parse_meta_page(
            """<table class="metagame-table">
            <tr class="ae-deck-row" data-color="gu"><td class="ae-decktitle">
            <a href="/Metagame/Standard-BO1/Deck/frogs-1">Frogs</a></td></tr>
            <tr class="ae-deck-row" data-color="unknown"><td class="ae-decktitle">
            <a href="/Metagame/Standard-BO1/Deck/other-2">Other</a></td></tr>
            </table>""",
            "Standard / Bo1",
            10,
        )
        tournament = scraper._parse_tournament_page(
            """<table id="metalist"><tr class="deckdata" data-name="Tokens" data-url="/Deck/3">
            <td><span data-colors="29|14|0|0|0|0"></span></td></tr></table>""",
            10,
        )
        self.assertEqual([d.colors for d in meta + tournament], ["UG", None, "WU"])
        self.assertTrue(all(d.deck_text is None for d in meta + tournament))

    def test_fetch_deck_text_falls_back_to_page_id_when_slug_ends_with_digit(self) -> None:
        scraper = AetherhubScraper()
        scraper._session = RecordingSession()

        deck_text = scraper.fetch_deck_text(
            "https://aetherhub.com/Deck/thor-turns-tier-1-to-tier-0"
        )

        self.assertEqual(deck_text, "4 Gran-Gran (TLA) 12")
        self.assertEqual(
            [call["url"] for call in scraper._session.calls],
            [
                "https://aetherhub.com/Deck/FetchMtgaDeckJson",
                "https://aetherhub.com/Deck/thor-turns-tier-1-to-tier-0",
                "https://aetherhub.com/Deck/FetchMtgaDeckJson",
            ],
        )

    def test_creator_listing_id_opens_deck_and_caches_the_export(self) -> None:
        scraper = AetherhubScraper()
        scraper._session = RecordingSession()
        deck = scraper._parse_user_deck_row(
            row={"id": 1415774, "url": "/Deck/new-discard-monster", "name": "NEW DISCARD MONSTER"},
            creator_name="MTGMalone",
            selected_format=MatchFormat.BO1,
        )
        for _ in range(2):
            self.assertEqual(scraper.fetch_deck_text(deck.source_url), "4 Gran-Gran (TLA) 12")
        self.assertEqual(len(scraper._session.calls), 1)
        self.assertEqual(scraper._session.calls[0]["params"]["deckId"], "1415774")

    def test_fetch_creator_decks_merges_any_format_rows_by_updated_time(self) -> None:
        scraper = AetherhubScraper()
        scraper._session = CreatorDeckRowsSession()

        decks = scraper.fetch_creator_decks(
            "https://aetherhub.com/User/ManaMan/Decks",
            selected_format=MatchFormat.ANY,
            limit=3,
            creator_label="ManaMan",
        )

        self.assertEqual(
            [deck.name for deck in decks],
            ["Big Boros Burn", "Land Destruction Lessons", "Izzet Artifacts"],
        )
        self.assertEqual(
            [deck.format_label for deck in decks],
            ["Standard / Bo3", "Standard / Bo3", "Standard / Bo1"],
        )


class AetherhubListingColorTests(unittest.TestCase):
    """Creator-list color counts (W, U, B, R, G, C) from real decks, against
    the colors their own lists give."""

    def test_listing_counts_name_the_deck_colors(self) -> None:
        cases = [
            ([0, 0, 0, 0, 60, 0], "G"),
            ([6, 0, 50, 0, 1, 0], "B"),  # a few W/B duals in a mono-black deck
            ([0, 0, 4, 39, 0, 0], "R"),
            ([0, 7, 35, 0, 0, 0], "UB"),
            ([9, 0, 23, 14, 0, 0], "WBR"),
            ([8, 0, 37, 11, 0, 0], "BR"),
            ([0, 0, 42, 0, 12, 0], "BG"),
        ]
        for counts, expected in cases:
            self.assertEqual(AetherhubScraper._listing_colors(counts), expected, counts)

    def test_colorless_and_unreadable_counts(self) -> None:
        self.assertEqual(AetherhubScraper._listing_colors([0, 0, 0, 0, 0, 40]), "C")
        self.assertIsNone(AetherhubScraper._listing_colors([0, 0, 0, 0, 0, 0]))
        self.assertIsNone(AetherhubScraper._listing_colors(None))
        self.assertIsNone(AetherhubScraper._listing_colors(["x", 1, 2, 3, 4]))

    def test_creator_row_carries_its_colors(self) -> None:
        deck = AetherhubScraper()._parse_user_deck_row(
            row={"url": "/Deck/x", "name": "Golgari", "color": [0, 0, 42, 0, 12, 0]},
            creator_name="Creator",
            selected_format=MatchFormat.BO1,
        )
        self.assertIsNotNone(deck)
        self.assertEqual(deck.colors, "BG")


if __name__ == "__main__":
    unittest.main()
