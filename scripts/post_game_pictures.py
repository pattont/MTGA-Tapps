"""Render the Settings examples with the desktop dialog and fictional games."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PyQt6.QtCore import QRect
from PyQt6.QtGui import QIcon
from PyQt6.QtWidgets import QApplication, QFrame

from mtga_tracker import arena_window, review_store, settings
from mtga_tracker.post_game_dialog import PostGameDialog
from mtga_tracker.post_game_review import GameReview, OpponentDeck

OUTPUT = Path(__file__).resolve().parents[1] / "ui" / "public" / "review"


def sample(won, number=None):
    reasons = review_store.STARTERS["win" if won else "loss"]
    return GameReview(
        game_id=f"example-{number}",
        game_number=number,
        match_id="example",
        outcome="win" if won else "loss",
        deck="Golgari Midrange",
        deck_colors="BG",
        opponent=OpponentDeck("Azorius Control", "WU", "Control", "standard", None),
        duration_seconds=592 if won else 283,
        mulligans=1 if won else 0,
        on_play=int(not won),
        turns=14 if won else 7,
        options=tuple(name for name in reasons if number or name != "Sideboarding"),
        draw_status="flood" if won else "screw",
        suggested=None if won else "Mana screw",
        picked=frozenset(),
        note="",
    )


def main():
    os.environ["QT_QPA_PLATFORM"] = "offscreen"
    os.environ["QT_SCALE_FACTOR"] = "2"
    app = QApplication([])
    area = QRect(0, 0, 1440, 900)
    OUTPUT.mkdir(exist_ok=True)
    with (
        TemporaryDirectory() as tmp,
        patch.object(settings, "SETTINGS_PATH", Path(tmp) / "settings.json"),
        patch.object(arena_window, "placement", return_value=(area, area.center())),
    ):
        for games, note in [
            ((sample(False),), "Kept two lands and missed my third land drop."),
            (
                (sample(False, 1), sample(True, 2)),
                "Held a threat back for the turn after the board wipe.",
            ),
        ]:
            game = games[-1]
            dialog = PostGameDialog(Path(tmp) / "sample.db", game, QIcon(), lambda _: None, games)
            dialog.note.setPlainText(note)
            dialog.show()
            dialog.setFocus()
            app.processEvents()
            # The Settings dialog supplies the frame. Capture the actual Qt content
            # without the desktop window's square, one-pixel outer rule.
            content = dialog.rect().adjusted(1, 1, -1, -1)
            # The dashboard draws the player's own reasons between these two parts.
            page = dialog.pages[game.game_id]
            top = QRect(content)
            top.setBottom(page.scroll.mapTo(dialog, page.scroll.rect().topLeft()).y() - 1)
            bottom = QRect(content)
            bottom.setTop(page.tools.mapTo(dialog, page.tools.rect().topLeft()).y())
            shots = {game.outcome: top, f"{game.outcome}-footer": bottom}
            if game.outcome == "win":
                # End the small preview between the matchup and the reasons.
                matchup = dialog.findChild(QFrame, "matchup")
                thumbnail = QRect(content)
                thumbnail.setBottom(matchup.mapTo(dialog, matchup.rect().bottomLeft()).y() + 10)
                shots["thumbnail"] = thumbnail
            for name, rect in shots.items():
                path = OUTPUT / f"post-game-{name}.png"
                if not dialog.grab(rect).save(str(path)):
                    raise RuntimeError(f"Could not write {path}")
            dialog.hide()


if __name__ == "__main__":
    main()
