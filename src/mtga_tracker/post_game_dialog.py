"""A nonmodal desktop review for a saved game or Best-of-3 match. GUI thread only."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable, Optional, Tuple

from PyQt6.QtCore import QEvent, QObject, QPoint, QSize, Qt, QTimer, pyqtSignal, pyqtSlot
from PyQt6.QtGui import QAction, QColor, QGuiApplication, QIcon, QPainter, QPalette, QPen, QPixmap
from PyQt6.QtWidgets import (
    QButtonGroup,
    QDialog,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QPlainTextEdit,
    QPushButton,
    QScrollArea,
    QStackedWidget,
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
from .state import ContinuingMatch, ReviewEvent, Sideboarding

_STYLE = """
QDialog, QWidget#choices { background: #171d23; }
QDialog { border: 1px solid #35424e; }
QLabel, QPushButton, QPlainTextEdit, QLineEdit { color: #edf2f7; font-size: 14px; }
QLabel#result { font-size: 25px; font-weight: bold; }
QLabel#detail { color: #aab8c6; font-size: 13px; }
QLabel#heading { color: #b79df7; font-weight: bold; }
QFrame#matchup { background: #11171d; border: 1px solid #303c47; border-radius: 9px; }
QFrame#divider { background: #29343e; }
QLabel#you, QLabel#them { font-weight: bold; font-size: 11px; letter-spacing: 0.7px; }
QLabel#deckName { font-size: 15px; font-weight: bold; }
QLabel#error { color: #ffaba4; }
QScrollArea { border: none; background: transparent; }
QPushButton, QPlainTextEdit, QLineEdit {
    background: #11171d; border: 1px solid #35424e; border-radius: 7px; padding: 7px 10px;
}
QPushButton:hover { background: #26313b; }
QPushButton:checked { color: #ffd071; border-color: #ffc557; background: #392f1f; }
QLineEdit { selection-background-color: #604a22; selection-color: #ffda93; }
QListWidget#deckTypes {
    background: #11171d; color: #edf2f7; font-size: 14px; border: 1px solid #ffc557;
}
QListWidget#deckTypes::item { padding: 6px 10px; }
QListWidget#deckTypes::item:hover { background: #26313b; }
QListWidget#deckTypes::item:selected { background: #392f1f; color: #ffd071; }
QPushButton:focus, QLineEdit:focus { border-color: #ffc557; }
QPlainTextEdit { selection-background-color: #51416e; selection-color: #f3ecff; }
QPlainTextEdit:hover, QPlainTextEdit:focus,
QWidget#choices QPushButton:hover, QWidget#choices QPushButton:focus,
QWidget#choices QPushButton:checked { border-color: #b79df7; }
QWidget#choices QPushButton:checked { color: #b79df7; background: #312c45; }
QPushButton#restoreReview { color: #e0d4ff; background: #242032; border-color: #8873b9; font-weight: bold; }
QPushButton#restoreReview:hover, QPushButton#restoreReview:focus { background: #39304d; border-color: #cfbaff; }
QPushButton#gameTab { color: #b9c7d6; font-size: 13px; padding: 6px 8px; }
QPushButton#gameTab:checked { background: #312c45; border-color: #b79df7; color: #edf2f7; }
QPushButton#gameTab:focus { border-color: #ffc557; }
QPushButton#mana { padding: 4px; }
QPushButton#mana:!checked { border-color: transparent; }
QPushButton#minimizeReview, QPushButton#change, QPushButton#close {
    padding: 0; border-color: transparent; background: transparent;
}
QPushButton#minimizeReview:hover, QPushButton#change:hover, QPushButton#close:hover { background: #303c47; }
QPushButton#minimizeReview:focus, QPushButton#change:focus, QPushButton#close:focus { border-color: #ffc557; }
QPushButton#save { background: #b79df7; color: #171d23; font-weight: bold; }
QPushButton#save:hover { background: #cfbaff; }
QPushButton#save:disabled { background: #35424e; color: #b7c3ce; }
QPushButton#settings { color: #aab8c6; border-color: transparent; background: transparent; }
QPushButton#settings:hover, QPushButton#settings:focus { color: #b79df7; }
"""


def _label(text: str, name: str) -> QLabel:
    label = QLabel()
    label.setTextFormat(Qt.TextFormat.PlainText)
    label.setText(text)
    label.setObjectName(name)
    return label


def _mana_icon(letter: str) -> QIcon:
    return QIcon(str(dashboard.DEFAULT_STATIC_DIR / "icons" / f"{letter}.svg"))


def _action_icon(*, pencil: bool = False, minimize: bool = False) -> QIcon:
    image = QPixmap(40, 40)
    image.setDevicePixelRatio(2)
    image.fill(Qt.GlobalColor.transparent)
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    pen = QPen(QColor("#ffc557" if pencil else "#aab8c6"), 1.8)
    pen.setCapStyle(Qt.PenCapStyle.RoundCap)
    painter.setPen(pen)
    if minimize:
        painter.drawLine(4, 14, 16, 14)
    elif pencil:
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
    button.setIcon(_action_icon(pencil=name == "change", minimize=name == "minimizeReview"))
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


_TYPE_SCROLL = """
QScrollBar:vertical { background: #11171d; width: 10px; margin: 0; }
QScrollBar::handle:vertical {
    background: #526171; min-height: 24px; border-radius: 4px;
}
QScrollBar::add-line:vertical,
QScrollBar::sub-line:vertical { height: 0; }
QScrollBar::add-page:vertical,
QScrollBar::sub-page:vertical { background: transparent; }
"""


class DeckTypeList(QListWidget):
    """Keep suggestions inside the review panel, even in a full-screen Space."""

    def __init__(self, field, arrow, choices):
        super().__init__(field.window())
        self.setObjectName("deckTypes")
        self.verticalScrollBar().setStyleSheet(_TYPE_SCROLL)
        self.setAccessibleName("Deck types")
        self.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.field = field
        self.arrow = arrow
        self.choices = choices
        self.hide()
        field.textEdited.connect(self.open_list)
        self.itemClicked.connect(self._choose)

    def open_list(self, text=""):
        self.clear()
        self.addItems([name for name in self.choices if text.casefold() in name.casefold()])
        if not self.count():
            self.hide()
            return
        point = self.field.mapTo(self.window(), QPoint(0, self.field.height() + 2))
        right = self.arrow.mapTo(self.window(), QPoint(self.arrow.width(), 0)).x()
        height = self.sizeHintForRow(0) * min(7, self.count()) + 2
        self.setGeometry(
            point.x(),
            point.y(),
            right - point.x(),
            min(height, self.window().height() - point.y() - 12),
        )
        current = self.findItems(self.field.text(), Qt.MatchFlag.MatchFixedString)
        self.setCurrentRow(self.row(current[0]) if current else 0)
        self.show()
        self.raise_()

    def _choose(self, item):
        self.hide()
        self.field.setText(item.text())
        self.field.setFocus()

    def showEvent(self, event):
        super().showEvent(event)
        self.field.installEventFilter(self)
        self.window().installEventFilter(self)

    def hideEvent(self, event):
        self.field.removeEventFilter(self)
        self.window().removeEventFilter(self)
        super().hideEvent(event)

    def eventFilter(self, obj, event):
        if event.type() == QEvent.Type.MouseButtonPress and obj is self.window():
            self.hide()
        elif event.type() == QEvent.Type.KeyPress and obj is self.field:
            key = event.key()
            if key in (Qt.Key.Key_Down, Qt.Key.Key_Up):
                step = 1 if key == Qt.Key.Key_Down else -1
                self.setCurrentRow((self.currentRow() + step) % self.count())
                return True
            if key in (Qt.Key.Key_Return, Qt.Key.Key_Enter):
                self._choose(self.currentItem())
                return True
            if key == Qt.Key.Key_Escape:
                self.hide()
                return True
        elif event.type() == QEvent.Type.FocusOut and obj is self.field:
            self.hide()
        return super().eventFilter(obj, event)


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
        self.suggest.setFocusPolicy(Qt.FocusPolicy.TabFocus)
        self.types = None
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
            if self.types is None:
                try:
                    types = post_game_review.type_suggestions(self.db_path, self.opponent.pool)
                except Exception:
                    logging.exception("Could not read opponent deck suggestions")
                    types = ()
                self.types = DeckTypeList(self.kind, self.suggest, types)
                self.suggest.setVisible(bool(types))
            self.kind.setFocus()
            self.kind.selectAll()
        else:
            self.types.hide()
            self.kind.setText(self.opponent.type_text)
            for letter, button in self.colors.items():
                button.setChecked(letter in self.opponent.colors)
        self._update()
        self.window().adjustSize()

    def _suggest(self) -> None:
        self.kind.setFocus()
        if self.types.isVisible():
            self.types.hide()
        else:
            self.types.open_list()

    def hideEvent(self, event):
        if self.types is not None:
            self.types.hide()
        super().hideEvent(event)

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


def _result_color(won: bool) -> str:
    return "#78d890" if won else "#ff9189"


class _GameTab(QPushButton):
    def __init__(self, game):
        super().__init__()
        self.setObjectName("gameTab")
        self.setCheckable(True)
        self.title = f"Game {game.game_number}"
        won = game.outcome == "win"
        self.outcome = "Win" if won else "Loss"
        layout = QHBoxLayout(self)
        layout.setContentsMargins(6, 0, 6, 0)
        layout.setSpacing(5)
        layout.setAlignment(Qt.AlignmentFlag.AlignCenter)
        title = _label(self.title + "  ·", "tabTitle")
        title.setStyleSheet("font-size: 13px")
        self.status = _label(self.outcome, "tabOutcome")
        self.status.setStyleSheet(
            f"color: {_result_color(won)}; font-size: 13px; font-weight: bold"
        )
        for label in (title, self.status):
            label.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
            layout.addWidget(label)
        self.setFixedHeight(32)

    def mark_dirty(self, dirty):
        self.status.setText(self.outcome + (" *" if dirty else ""))
        self.setAccessibleName(
            f"{self.title}, {self.outcome}" + (", unsaved changes" if dirty else "")
        )


class _ReviewPage(QWidget):
    """Keep each game's selections, text and undo history while switching tabs."""

    def __init__(self, parent, game, height, width, changed):
        super().__init__(parent)
        self.game = game
        body = QVBoxLayout(self)
        body.setContentsMargins(0, 0, 0, 0)
        body.setSpacing(12)
        self.chips = {}
        if game.options:
            body.addWidget(_label("What decided it?", "heading"))
            body.addWidget(self._reasons(height, width, changed))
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
        self.note.textChanged.connect(changed)
        body.addWidget(self.note)

    def _reasons(self, screen_height: int, width: int, changed) -> QScrollArea:
        # Fit whole labels to each row. A large custom catalog scrolls separately.
        scroll = QScrollArea(self)
        scroll.setWidgetResizable(True)
        choices = QWidget(scroll)
        choices.setObjectName("choices")
        layout = QVBoxLayout(choices)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(6)
        available = width - 60
        row = None
        remaining = 0
        for label in self.game.options:
            button = QPushButton(label.replace("&", "&&"), choices)
            button.setAutoDefault(False)
            button.setCheckable(True)
            button.setChecked(label in self.game.picked)
            button.toggled.connect(changed)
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

    def dirty(self):
        return (
            self._selected() != self.game.picked
            or self.note.toPlainText().strip() != self.game.note
        )


class PostGameDialog(QDialog):
    def __init__(
        self,
        db_path: Path,
        game: post_game_review.GameReview,
        icon: QIcon,
        open_dashboard: Callable[[str], None],
        games: Tuple[post_game_review.GameReview, ...],
        draft: Optional[PostGameDialog] = None,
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
        mine, theirs = settings.review_label_colors()
        self.setStyleSheet(
            _STYLE + f"QLabel#you {{ color: {mine}; }} QLabel#them {{ color: {theirs}; }}"
        )
        area, self.center = arena_window.placement()
        self.area = area
        self.collapsed = False
        self.setFixedWidth(min(564, area.width() - 24))
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        self.full = QWidget(self)
        outer.addWidget(self.full)
        self.reminder = QPushButton("Resume review")
        self.reminder.setObjectName("restoreReview")
        self.reminder.clicked.connect(self.restore_review)
        self.reminder.hide()
        outer.addWidget(self.reminder)
        body = QVBoxLayout(self.full)
        body.setContentsMargins(18, 16, 18, 16)
        body.setSpacing(12)

        header = QHBoxLayout()
        self.result = _label("", "result")
        self.detail = _label("", "detail")
        # Only fixed labels and integer counters enter this rich text.
        self.detail.setTextFormat(Qt.TextFormat.RichText)
        header.addWidget(self.result)
        header.addStretch()
        header.addWidget(self.detail)
        if game.game_number:
            minimize = _icon_button("minimizeReview", "Minimize review")
            minimize.clicked.connect(self.minimize_review)
            header.addWidget(minimize)
        close = _icon_button("close", "Close without saving")
        close.clicked.connect(self.reject)
        header.addSpacing(6)
        header.addWidget(close)
        body.addLayout(header)
        multi = len(games) > 1
        self.tabs = {}
        if multi:
            tabs = QHBoxLayout()
            group = QButtonGroup(self)
            for item in games:
                tab = _GameTab(item)
                tab.clicked.connect(lambda _, key=item.game_id: self.select_game(key))
                group.addButton(tab)
                tabs.addWidget(tab, 1)
                self.tabs[item.game_id] = tab
            body.addLayout(tabs)

        # The opponent correction applies once to the match. Keep the original
        # conflict check if the player started editing before the latest game.
        pending = draft.opponent.correction() if draft and draft.opponent else None
        self.matchup_game = draft.matchup_game if pending else games[-1]
        opponent = self.matchup_game.opponent
        matchup = QFrame()
        matchup.setObjectName("matchup")
        decks = QVBoxLayout(matchup)
        decks.setContentsMargins(12, 10, 12, 10)
        decks.setSpacing(9)
        self.player = DeckRow(game.deck or "Unknown deck", game.deck_colors, mine=True)
        decks.addLayout(self.player)
        self.opponent = None
        if opponent:
            divider = QFrame()
            divider.setObjectName("divider")
            divider.setFixedHeight(1)
            decks.addWidget(divider)
            if opponent.pool:
                self.opponent = OpponentEditor(db_path, opponent)
                self.opponent.changed.connect(self._changed)
                decks.addWidget(self.opponent)
            else:
                decks.addLayout(DeckRow(opponent.label, opponent.colors, mine=False))
        body.addWidget(matchup)

        self.pages = {}
        self.stack = QStackedWidget(self)
        height = area.height() - (110 if self.opponent else 60) - (46 if multi else 0)
        for item in games:
            old = draft.pages.get(item.game_id) if draft else None
            page = _ReviewPage(
                self.stack,
                old.game if old and old.dirty() else item,
                height,
                self.width(),
                self._changed,
            )
            if old and old.dirty():
                page.note.setPlainText(old.note.toPlainText())
                for label, chip in page.chips.items():
                    chip.setChecked(old.chips[label].isChecked())
            self.pages[item.game_id] = page
            self.stack.addWidget(page)
        body.addWidget(self.stack)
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
        skip = QPushButton("Skip all" if multi else "Skip")
        skip.clicked.connect(self.reject)
        actions.addWidget(skip)
        self.save_button = QPushButton("Save all" if multi else "Save")
        self.save_button.setObjectName("save")
        self.save_button.clicked.connect(self._save)
        actions.addWidget(self.save_button)
        body.addLayout(actions)
        for button in self.findChildren(QPushButton):
            button.setAutoDefault(False)
        self.select_game(game.game_id)
        if pending and self.opponent:
            self.opponent.change.setChecked(True)
            self.opponent.kind.setText(draft.opponent.kind.text())
            for letter, button in self.opponent.colors.items():
                button.setChecked(letter in pending[0])
        self._changed()
        self.adjustSize()
        self._placement_check = QTimer(self)
        self._placement_check.setSingleShot(True)
        self._placement_check.timeout.connect(self._settle_position)

    def minimize_review(self):
        self.collapsed = True
        count = len(self.pages)
        self.reminder.setText(
            "Resume review  ·  "
            + (f"Game {self.game.game_number}" if count == 1 else f"{count} games")
        )
        self.full.hide()
        self.reminder.show()
        self.setFixedWidth(self.reminder.sizeHint().width() + 4)
        self.adjustSize()
        self.reminder.setFocus()
        self._position_panel()

    def restore_review(self):
        if not self.collapsed:
            return
        self.collapsed = False
        self.reminder.hide()
        self.full.show()
        self.setFixedWidth(min(564, self.area.width() - 24))
        self.adjustSize()
        if self.isVisible():
            self._position_panel()

    def _top_left(self, size):
        center = self.center
        if self.collapsed:
            center = QPoint(self.area.center().x(), self.area.bottom() - 8 - size.height() // 2)
        return arena_window.centered(self.area, center, size)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self.move(self._top_left(event.size()))

    def _position_panel(self, *, before_show=False):
        top_left = self._top_left(self.size())
        arena_window.position_panel(self, top_left, before_show=before_show)

    def present(self):
        self._position_panel(before_show=True)
        self.show()
        self._position_panel()
        # A fullscreen Space can still be sliding between screens at show time.
        if QGuiApplication.platformName() == "cocoa":
            self._placement_check.start(500)

    def hideEvent(self, event):
        self._placement_check.stop()
        super().hideEvent(event)

    def _settle_position(self):
        if not self.isVisible() or not self.windowFlags() & Qt.WindowType.WindowStaysOnTopHint:
            return
        target = arena_window.arena_placement()
        if target:
            self.area, self.center = target
        self._position_panel()

    def move_to_background(self) -> None:
        # Changing the window flags hides a Qt window. Re-show without taking focus.
        self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, False)
        self.show()
        self.lower()

    def select_game(self, key):
        page = self.pages[key]
        self.stack.setCurrentWidget(page)
        self.game = game = page.game
        self.chips, self.note = page.chips, page.note
        if self.tabs:
            self.tabs[key].setChecked(True)
            self.player.name.setText(game.deck or "Unknown deck")
            self.player.set_colors(game.deck_colors)
            self.adjustSize()
        won = game.outcome == "win"
        self.result.setText("Victory" if won else "Defeat")
        self.result.setStyleSheet(f"color: {_result_color(won)}")
        facts = []
        if game.game_number:
            facts.append(f"Game {game.game_number}")
        if game.on_play is not None:
            word, ink = ("play", "#5fd4c4") if game.on_play else ("draw", "#b79df7")
            facts.append(f'On the <b style="color:{ink}">{word}</b>')
        if game.turns:
            facts.append(f"{game.turns} turn" + ("s" if game.turns != 1 else ""))
        self.detail.setText("&nbsp; · &nbsp;".join(facts))

    def _changed(self):
        if not hasattr(self, "save_button"):
            return
        for key, tab in self.tabs.items():
            tab.mark_dirty(self.pages[key].dirty())
        self.save_button.setEnabled(
            any(page.dirty() for page in self.pages.values())
            or (self.opponent is not None and self.opponent.correction() is not None)
        )

    def _save(self):
        try:
            change = self.opponent.correction() if self.opponent else None
            edits = []
            for page in self.pages.values():
                if page.dirty():
                    edits.append(
                        post_game_review.Edit(page.game, page._selected(), page.note.toPlainText())
                    )
            if change:
                game = self.matchup_game
                edits.append(post_game_review.Edit(game, game.picked, game.note, change))
            post_game_review.save_all(self.db_path, tuple(edits))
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
            self._present_current()

    def _present_current(self):
        self.current.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint)
        self.current.area, self.current.center = arena_window.placement()
        self.current.restore_review()
        self.current.present()
        self._update_resume()

    def _open_saved(self, game_id):
        game = post_game_review.load(self.db_path, game_id)
        if game:
            games = post_game_review.series(self.db_path, game)
            draft = next(
                (d for d in self.drafts if any(item.game_id in d.pages for item in games)), None
            )
            self.current = PostGameDialog(
                self.db_path, game, self.icon, self.open_dashboard, games, draft
            )
            if draft:
                self.drafts.remove(draft)
            self.current.finished.connect(self._update_resume)
            self.current.present()
            self._update_resume()

    @pyqtSlot(str)
    def reopen(self, game_id: str) -> None:
        """An explicit scoreboard click can reopen a dismissed or saved review."""
        try:
            if self.current and self.current.isVisible() and game_id in self.current.pages:
                self.current.select_game(game_id)
                self._present_current()
                return
            self._hide_current()
            for index, draft in enumerate(self.drafts):
                if game_id in draft.pages:
                    draft.select_game(game_id)
                    self.current = self.drafts.pop(index)
                    self._present_current()
                    return
            self._open_saved(game_id)
        except Exception:
            logging.exception("Could not reopen post-game review")

    @pyqtSlot(object)
    def game_changed(self, game_id: ReviewEvent) -> None:
        try:
            if isinstance(game_id, Sideboarding):
                if (
                    self.current
                    and self.current.isVisible()
                    and not self.current.collapsed
                    and game_id.game_id in self.current.pages
                ):
                    self.current.minimize_review()
                return
            if isinstance(game_id, ContinuingMatch):
                if (
                    self.current
                    and self.current.collapsed
                    and self.current.game.match_id == game_id.match_id
                    and settings.post_game_review_enabled()
                ):
                    return
                self._hide_current()
                return
            if game_id and self.last_id == game_id:
                return
            self._hide_current()
            if not game_id:
                return
            self.last_id = game_id
            if not settings.post_game_review_enabled():
                return
            self._open_saved(game_id)
        except Exception:
            logging.exception("Could not open post-game review")
