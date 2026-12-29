from __future__ import annotations

import random
from dataclasses import replace
from importlib import import_module
from threading import Lock

from mtga_deck_downloader.config import load_config
from mtga_deck_downloader.models import DeckEntry, DeckFetchResult, DeckSource, MatchFormat
from mtga_deck_downloader.providers.base import DeckProvider, ResultViewConfig


class YouTubeProvider(DeckProvider):
    key = "youtube"
    display_name = "youtube.com"
    description = "Creators"
    homepage = "https://www.youtube.com/"

    _scraper_path = "mtga_deck_downloader.scrapers.youtube.YouTubeScraper"
    _moxfield_path = "mtga_deck_downloader.scrapers.moxfield.MoxfieldScraper"

    def __init__(self) -> None:
        super().__init__()
        self._moxfield_instance = None
        self._moxfield_lock = Lock()

    def refresh(self) -> None:
        super().refresh()
        with self._moxfield_lock:
            self._moxfield_instance = None

    @property
    def _moxfield(self):
        """The Moxfield provider's scraper, built on the first linked deck opened."""
        with self._moxfield_lock:
            if self._moxfield_instance is None:
                module_name, class_name = self._moxfield_path.rsplit(".", 1)
                self._moxfield_instance = getattr(import_module(module_name), class_name)()
            return self._moxfield_instance

    @_moxfield.setter
    def _moxfield(self, value) -> None:
        self._moxfield_instance = value

    @property
    def source_picker_title(self) -> str:
        return "Creators"

    @property
    def source_picker_item_label(self) -> str:
        return "creator"

    @property
    def change_label(self) -> str:
        return "creator"

    @property
    def allow_all_sources(self) -> bool:
        return False

    @property
    def supported_formats(self) -> set[MatchFormat]:
        return {MatchFormat.ANY}

    @property
    def sources(self) -> list[DeckSource]:
        return [
            DeckSource(
                name=creator.name,
                url=creator.channel,
                description="Decklists from the latest 15 video descriptions.",
                formats=(MatchFormat.ANY,),
            )
            for creator in load_config().youtube_creators
        ]

    def fetch_decks(
        self, selected_format: MatchFormat, limit: int = 50, source: DeckSource | None = None
    ) -> list[DeckEntry]:
        creators = load_config().youtube_creators
        if selected_format is not MatchFormat.ANY or not creators:
            return DeckFetchResult()
        # No all-creators scrape: source-less calls (Surprise) choose just one.
        creator = next((item for item in creators if source and item.channel == source.url), None)
        if source and creator is None:
            raise ValueError("This YouTube creator is no longer configured.")
        return self._scraper.fetch_creator_decks(
            creator or random.choice(creators), limit=min(limit, 15)
        )

    def hydrate_deck(self, deck: DeckEntry) -> DeckEntry:
        """A video with no list in its description lists its Moxfield deck, fetched here."""
        if deck.source_site != "youtube.com" or deck.deck_text:
            return deck
        from mtga_deck_downloader.providers.moxfield import MoxfieldProvider
        from mtga_deck_downloader.scrapers.common import ScrapeError
        from mtga_deck_downloader.scrapers.youtube_decklist import moxfield_from_notes

        linked = moxfield_from_notes(deck.notes)
        if linked is None:
            return deck
        deck_url, import_name = linked
        try:
            deck_text = self._moxfield.fetch_deck_text(deck_url)
        except Exception as exc:
            raise ScrapeError(
                f"The Moxfield deck linked from this video could not be loaded ({exc})."
            ) from exc
        if not deck_text:
            raise ScrapeError("The Moxfield deck linked from this video has no cards.")
        return replace(
            deck, deck_text=MoxfieldProvider._with_import_deck_name(deck_text, import_name)
        )

    def result_view_config(self, source=None, *, variants=False, parent=None) -> ResultViewConfig:
        return ResultViewConfig(
            title="Creator Decks",
            show_notes=False,
            helper_text=(
                "Decklists from the latest 15 video descriptions, or the Moxfield deck a"
                " description links to. Videos with neither are skipped."
            ),
        )


PROVIDER_CLASS = YouTubeProvider
