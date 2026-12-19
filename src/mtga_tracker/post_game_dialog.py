"""A nonmodal desktop review for one newly saved game. GUI thread only."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable, Optional, Tuple

from PyQt6.QtCore import QObject, QSize, Qt, pyqtSignal, pyqtSlot
from PyQt6.QtGui import QAction, QColor, QIcon, QPainter, QPalette, QPen, QPixmap
from PyQt6.QtWidgets import (
    QCompleter,
    QDialog,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPlainTextEdit,
    QPushButton,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)

from . import (
    arena_window,
    dashboard,
    deck_name_edits,
    deck_names,
    post_game_review,
    review_store,
    settings,
)
from .colors import COLOR_NAMES

_STYLE = """
QDialog, QWidget#choices { background: #171d23; }
QDialog { border: 1px solid #35424e; }
QLabel, QPushButton, QPlainTextEdit, QLineEdit { color: #edf2f7; font-size: 14px; }
QLabel#result { font-size: 25px; font-weight: bold; }
QLabel#detail { color: #aab8c6; font-size: 13px; }
QLabel#heading { font-weight: bold; }
QFrame#matchup { background: #11171d; border: 1px solid #303c47; border-radius: 9px; }
QFrame#divider { background: #29343e; }
QLabel#you, QLabel#them { font-weight: bold; font-size: 11px; letter-spacing: 0.7px; }
QLabel#you { color: #62d8cb; }
QLabel#them { color: #bfa6ff; }
QLabel#deckName { font-size: 15px; font-weight: bold; }
QLabel#error { color: #ffaba4; }
QScrollArea { border: none; background: transparent; }
QPushButton, QPlainTextEdit, QLineEdit {
    background: #11171d; border: 1px solid #35424e; border-radius: 7px; padding: 7px 10px;
}
QPushButton:hover { background: #26313b; }
QPushButton:checked { color: #ffd071; border-color: #ffc557; background: #392f1f; }
QPlainTextEdit, QLineEdit { selection-background-color: #604a22; selection-color: #ffda93; }
QPushButton:focus, QPlainTextEdit:focus, QLineEdit:focus { border-color: #ffc557; }
QWidget#choices QPushButton:hover, QWidget#choices QPushButton:focus,
QWidget#choices QPushButton:checked { border-color: #d7aa49; }
QWidget#choices QPushButton:checked { color: #f0c66c; }
QPushButton#mana { padding: 4px; }
QPushButton#mana:!checked { border-color: transparent; }
QPushButton#change, QPushButton#close {
    padding: 0; border-color: transparent; background: transparent;
}
QPushButton#change:hover, QPushButton#close:hover { background: #303c47; }
QPushButton#change:focus, QPushButton#close:focus { border-color: #ffc557; }
QPushButton#save { background: #ffc557; color: #171d23; font-weight: bold; }
QPushButton#save:hover { background: #ffd887; }
QPushButton#save:disabled { background: #35424e; color: #b7c3ce; }
QPushButton#settings { color: #aab8c6; border-color: transparent; background: transparent; }
QPushButton#settings:hover, QPushButton#settings:focus { color: #ffd071; }
"""


def _label(text: str, name: str) -> QLabel:
    label = QLabel()
    label.setTextFormat(Qt.TextFormat.PlainText)
    label.setText(text)
    label.setObjectName(name)
    return label


def _mana_icon(letter: str) -> QIcon:
    return QIcon(str(dashboard.DEFAULT_STATIC_DIR / "icons" / f"{letter}.svg"))


def _action_icon(*, pencil: bool = False) -> QIcon:
    image = QPixmap(40, 40)
    image.setDevicePixelRatio(2)
    image.fill(Qt.GlobalColor.transparent)
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    pen = QPen(QColor("#ffc557" if pencil else "#aab8c6"), 1.8)
    pen.setCapStyle(Qt.PenCapStyle.RoundCap)
    painter.setPen(pen)
    if pencil:
        for line in (
            (3, 17, 4, 13),
            (4, 13, 14, 3),
            (14, 3, 17, 6),
            (17, 6, 7, 16),
            (7, 16, 3, 17),
            (12, 5, 15, 8),
        ):
            painter.drawLine(*line)
    else:
        painter.drawLine(5, 5, 15, 15)
        painter.drawLine(5, 15, 15, 5)
    painter.end()
    return QIcon(image)


def _icon_button(name: str, label: str) -> QPushButton:
    button = QPushButton()
    button.setObjectName(name)
    button.setAccessibleName(label)
    button.setToolTip(label)
    button.setFixedSize(28, 28)
    button.setIconSize(QSize(20, 20))
    button.setIcon(_action_icon(pencil=name == "change"))
    return button


class _DeckName(QLabel):
    def sizeHint(self) -> QSize:
        # A wrapping QLabel prefers a short column even when the whole name fits.
        metrics = self.fontMetrics()
        return QSize(metrics.horizontalAdvance(self.text()) + 2, metrics.height())


class DeckRow(QHBoxLayout):
    """The full deck name and its mana symbols, aligned across both seats."""

    def __init__(self, name: str, colors: str, *, mine: bool):
        super().__init__()
        self.setSpacing(4)
        side = _label("YOU" if mine else "OPPONENT", "you" if mine else "them")
        side.setFixedWidth(84)
        side.setMinimumHeight(28)
        self.addWidget(side)
        self.name = _DeckName()
        self.name.setTextFormat(Qt.TextFormat.PlainText)
        self.name.setObjectName("deckName")
        self.name.setText(name)
        self.name.setWordWrap(True)
        self.name.setMinimumWidth(0)
        self.addWidget(self.name)
        self.addSpacing(2)
        self.pips = {}
        for letter in (*COLOR_NAMES, "C"):
            pip = _label(letter, "deckColor" if mine else "opponentColor")
            color = COLOR_NAMES.get(letter, "Colorless")
            pip.setAccessibleName(color)
            pip.setToolTip(color)
            pixmap = _mana_icon(letter).pixmap(QSize(18, 18), pip.devicePixelRatioF())
            if not pixmap.isNull():
                pip.setPixmap(pixmap)
            self.pips[letter] = pip
            self.addWidget(pip)
        self.addStretch()
        self.set_colors(colors)

    def set_colors(self, colors: str) -> None:
        for letter, pip in self.pips.items():
            pip.setVisible(letter in colors)


class OpponentEditor(QWidget):
    """Show the current name and stage an optional correction for this match."""

    changed = pyqtSignal()

    def __init__(self, db_path: Path, opponent: post_game_review.OpponentDeck):
        super().__init__()
        self.db_path = db_path
        self.opponent = opponent
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(6)
        self.summary = DeckRow(opponent.label, opponent.colors, mine=False)
        self.preview = self.summary.name
        self.change = _icon_button("change", "Edit opponent deck")
        self.change.setCheckable(True)
        self.summary.insertWidget(self.summary.count() - 1, self.change)
        layout.addLayout(self.summary)

        self.fields = QWidget()
        row = QHBoxLayout(self.fields)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(5)
        self.colors = {}
        for letter, name in COLOR_NAMES.items():
            button = QPushButton()
            button.setObjectName("mana")
            button.setToolTip(name)
            button.setAccessibleName(name)
            button.setCheckable(True)
            button.setChecked(letter in opponent.colors)
            button.setFixedSize(34, 34)
            icon = _mana_icon(letter)
            if icon.isNull():
                button.setText(letter)
            else:
                button.setIcon(icon)
                button.setIconSize(QSize(21, 21))
            self.colors[letter] = button
            button.toggled.connect(self._update)
            row.addWidget(button)
        self.kind = QLineEdit(opponent.type_text)
        self.kind.setMaxLength(max(len(opponent.type_text), deck_name_edits.MAX_TYPE_LENGTH))
        self.kind.setAccessibleName("Opponent deck type")
        self.kind.setPlaceholderText("Choose or type a deck type")
        self.kind.textChanged.connect(self._update)
        row.addWidget(self.kind, 1)
        self.suggest = QPushButton("▾")
        self.suggest.setAccessibleName("Show deck types")
        self.suggest.setToolTip("Show deck types")
        self.suggest.clicked.connect(self._suggest)
        row.addWidget(self.suggest)
        layout.addWidget(self.fields)
        self.fields.hide()
        self.change.toggled.connect(self._toggle)

    def _toggle(self, editing: bool) -> None:
        label = "Cancel deck edit" if editing else "Edit opponent deck"
        self.change.setAccessibleName(label)
        self.change.setToolTip(label)
        self.change.setIcon(_action_icon(pencil=not editing))
        self.fields.setVisible(editing)
        if editing:
            if self.kind.completer() is None:
                try:
                    types = post_game_review.type_suggestions(self.db_path, self.opponent.pool)
                except Exception:
                    logging.exception("Could not read opponent deck suggestions")
                    types = ()
                completer = QCompleter(list(types), self.kind)
                completer.setFilterMode(Qt.MatchFlag.MatchContains)
                completer.setCaseSensitivity(Qt.CaseSensitivity.CaseInsensitive)
                self.kind.setCompleter(completer)
                self.suggest.setVisible(bool(types))
            self.kind.setFocus()
            self.kind.selectAll()
        else:
            self.kind.setText(self.opponent.type_text)
            for letter, button in self.colors.items():
                button.setChecked(letter in self.opponent.colors)
        self._update()
        self.window().adjustSize()

    def _suggest(self) -> None:
        self.kind.setFocus()
        completer = self.kind.completer()
        completer.setCompletionPrefix("")
        completer.complete()

    def correction(self) -> Optional[Tuple[str, str]]:
        if self.change.isChecked():
            colors = "".join(key for key, button in self.colors.items() if button.isChecked())
            kind = " ".join(self.kind.text().split())
            if (colors, kind) != (self.opponent.colors.replace("C", ""), self.opponent.type_text):
                return colors, kind
        return None

    def _update(self) -> None:
        edit = self.correction()
        self.preview.setText(
            deck_names.compose_name(edit[0], edit[1] or "…") if edit else self.opponent.label
        )
        self.summary.set_colors((edit[0] or "C") if edit else self.opponent.colors)
        self.changed.emit()


class PostGameDialog(QDialog):
    def __init__(
        self,
        db_path: Path,
        game: post_game_review.GameReview,
        icon: QIcon,
        open_dashboard: Callable[[str], None],
    ):
        super().__init__()
        self.game = game
        self.db_path = db_path
        self.setWindowTitle("Tapps Tracker · Game review")
        self.setWindowIcon(icon)
        self.setWindowFlags(
            Qt.WindowType.Tool
            | Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
        )
        self.setAttribute(Qt.WidgetAttribute.WA_MacAlwaysShowToolWindow)
        self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
        self.setStyleSheet(_STYLE)
        area, self.center = arena_window.placement()
        self.area = area
        self.setFixedWidth(min(564, area.width() - 24))
        body = QVBoxLayout(self)
        body.setContentsMargins(18, 16, 18, 16)
        body.setSpacing(12)

        header = QHBoxLayout()
        won = game.outcome == "win"
        result = _label("Victory" if won else "Defeat", "result")
        result.setStyleSheet("color: #78d890" if won else "color: #ff9189")
        header.addWidget(result)
        header.addStretch()
        facts = []
        if game.game_number:
            facts.append(f"Game {game.game_number}")
        if game.on_play is not None:
            facts.append("On the play" if game.on_play else "On the draw")
        if game.turns:
            facts.append(f"{game.turns} turn" + ("s" if game.turns != 1 else ""))
        header.addWidget(_label("  ·  ".join(facts), "detail"))
        close = _icon_button("close", "Close without saving")
        close.clicked.connect(self.reject)
        header.addSpacing(6)
        header.addWidget(close)
        body.addLayout(header)
        matchup = QFrame()
        matchup.setObjectName("matchup")
        decks = QVBoxLayout(matchup)
        decks.setContentsMargins(12, 10, 12, 10)
        decks.setSpacing(9)
        decks.addLayout(DeckRow(game.deck or "Unknown deck", game.deck_colors, mine=True))
        self.opponent = None
        if game.opponent:
            divider = QFrame()
            divider.setObjectName("divider")
            divider.setFixedHeight(1)
            decks.addWidget(divider)
            if game.opponent.pool:
                self.opponent = OpponentEditor(db_path, game.opponent)
                self.opponent.changed.connect(self._changed)
                decks.addWidget(self.opponent)
            else:
                decks.addLayout(DeckRow(game.opponent.label, game.opponent.colors, mine=False))
        body.addWidget(matchup)

        self.chips = {}
        if game.options:
            body.addWidget(_label("What decided it?", "heading"))
            body.addWidget(self._reasons(area.height() - (110 if self.opponent else 60)))
        body.addWidget(_label("Your note", "heading"))
        self.note = QPlainTextEdit()
        self.note.setAccessibleName("Your note")
        self.note.setAttribute(Qt.WidgetAttribute.WA_MacShowFocusRect, False)
        palette = self.note.palette()
        palette.setColor(QPalette.ColorRole.Base, QColor("#11171d"))
        palette.setColor(QPalette.ColorRole.PlaceholderText, QColor("#94a4b5"))
        self.note.setPalette(palette)
        self.note.viewport().setPalette(palette)
        self.note.setPlaceholderText("What do you want to remember?")
        self.note.setTabChangesFocus(True)
        self.note.setFixedHeight(76)
        self.note.setPlainText(game.note)
        self.note.textChanged.connect(self._changed)
        body.addWidget(self.note)
        self.error = _label("", "error")
        self.error.setWordWrap(True)
        self.error.hide()
        body.addWidget(self.error)

        actions = QHBoxLayout()
        preferences = QPushButton("Review settings")
        preferences.setObjectName("settings")

        def show_settings():
            self.move_to_background()
            open_dashboard("/#/settings?section=settings-post-game-review")

        preferences.clicked.connect(show_settings)
        actions.addWidget(preferences)
        actions.addStretch()
        skip = QPushButton("Skip")
        skip.clicked.connect(self.reject)
        actions.addWidget(skip)
        self.save_button = QPushButton("Save")
        self.save_button.setObjectName("save")
        self.save_button.clicked.connect(self._save)
        actions.addWidget(self.save_button)
        body.addLayout(actions)
        for button in self.findChildren(QPushButton):
            button.setAutoDefault(False)
        self._changed()
        self.adjustSize()
        self.move(arena_window.centered(area, self.center, self.size()))

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self.move(arena_window.centered(self.area, self.center, event.size()))

    def present(self):
        self.show()
        arena_window.show_over_fullscreen(self)

    def move_to_background(self) -> None:
        # Changing the window flags hides a Qt window. Re-show without taking focus.
        self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, False)
        self.show()
        self.lower()

    def _reasons(self, screen_height: int) -> QScrollArea:
        # Fit whole labels to each row. A large custom catalog scrolls separately.
        scroll = QScrollArea(self)
        scroll.setWidgetResizable(True)
        choices = QWidget(scroll)
        choices.setObjectName("choices")
        layout = QVBoxLayout(choices)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(6)
        available = self.width() - 60
        row = None
        remaining = 0
        for label in self.game.options:
            button = QPushButton(label.replace("&", "&&"), choices)
            button.setAutoDefault(False)
            button.setCheckable(True)
            button.setChecked(label in self.game.picked)
            button.toggled.connect(self._changed)
            self.chips[label] = button
            button.ensurePolished()
            if button.sizeHint().width() > available:
                button.setToolTip(label)
                short = button.fontMetrics().elidedText(
                    label, Qt.TextElideMode.ElideRight, available - 28
                )
                button.setText(short.replace("&", "&&"))
            width = button.sizeHint().width()
            if row is None or width > remaining:
                row = QHBoxLayout()
                row.setSpacing(6)
                row.setAlignment(Qt.AlignmentFlag.AlignLeft)
                layout.addLayout(row)
                remaining = available
            row.addWidget(button)
            remaining -= width + 6
        layout.addStretch()
        scroll.setWidget(choices)
        scroll.setFixedHeight(min(max(90, screen_height - 380), 310, layout.sizeHint().height()))
        return scroll

    def _selected(self):
        return frozenset(label for label, chip in self.chips.items() if chip.isChecked())

    def _changed(self):
        self.save_button.setEnabled(
            self._selected() != self.game.picked
            or self.note.toPlainText().strip() != self.game.note
            or (self.opponent is not None and self.opponent.correction() is not None)
        )

    def _save(self):
        try:
            post_game_review.save(
                self.db_path,
                self.game,
                self._selected(),
                self.note.toPlainText(),
                self.opponent.correction() if self.opponent else None,
            )
        except (ValueError, review_store.ReviewRefused, deck_name_edits.EditRefused) as exc:
            self.error.setText(str(exc))
        except Exception:
            logging.exception("Could not save post-game review")
            self.error.setText("Could not save this review. Please try again.")
        else:
            self.accept()
            return
        self.error.show()
        self.adjustSize()


class PostGamePrompts(QObject):
    """Receive tracker signals without polling for results or replaying history."""

    def __init__(self, db_path: Path, icon: QIcon, open_dashboard: Callable[[str], None]):
        super().__init__()
        self.db_path = db_path
        self.icon = icon
        self.open_dashboard = open_dashboard
        self.current: Optional[PostGameDialog] = None
        self.last_id: Optional[str] = None
        self.drafts = []
        self.resume_action = QAction("Resume game review", self)
        self.resume_action.setVisible(False)
        self.resume_action.triggered.connect(self.resume)

    def _update_resume(self):
        count = len(self.drafts)
        self.resume_action.setText("Resume game review" + (f" ({count})" if count > 1 else ""))
        self.resume_action.setVisible(
            bool(count) and not (self.current and self.current.isVisible())
        )

    def _hide_current(self):
        previous, self.current = self.current, None
        if previous and previous.isVisible():
            if previous.save_button.isEnabled():
                previous.hide()
                self.drafts.append(previous)
            else:
                previous.reject()
        self._update_resume()

    def resume(self):
        if self.drafts and not (self.current and self.current.isVisible()):
            self.current = self.drafts.pop()
            self.current.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint)
            self.current.area, self.current.center = arena_window.placement()
            self.current.move(
                arena_window.centered(self.current.area, self.current.center, self.current.size())
            )
            self.current.present()
            self._update_resume()

    @pyqtSlot(object)
    def game_changed(self, game_id: Optional[str]) -> None:
        try:
            if game_id and self.last_id == game_id:
                return
            self._hide_current()
            if not game_id:
                return
            self.last_id = game_id
            if not settings.post_game_review_enabled():
                return
            game = post_game_review.load(self.db_path, game_id)
            if game:
                self.current = PostGameDialog(self.db_path, game, self.icon, self.open_dashboard)
                self.current.finished.connect(self._update_resume)
                self.current.present()
                self._update_resume()
        except Exception:
            logging.exception("Could not open post-game review")
