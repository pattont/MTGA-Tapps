"""Shared controls for the native post-game review. GUI thread only."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional, Tuple

from PyQt6.QtCore import QEvent, QObject, QPoint, QSize, Qt, pyqtSignal
from PyQt6.QtGui import QColor, QIcon, QPainter, QPen, QPixmap
from PyQt6.QtWidgets import (
    QApplication,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from . import dashboard, deck_name_edits, deck_names, post_game_review
from .colors import COLOR_NAMES


class ReviewDrag(QObject):
    """Drag the title or the small reminder, keeping a click on Resume distinct."""

    def __init__(self, handle, move):
        super().__init__(handle)
        self.move = move
        self.press = None
        self.dragging = False
        handle.setCursor(Qt.CursorShape.OpenHandCursor)
        handle.installEventFilter(self)

    def eventFilter(self, handle, event):
        kind = event.type()
        if kind == QEvent.Type.MouseButtonPress and event.button() == Qt.MouseButton.LeftButton:
            self.press = event.globalPosition().toPoint()
            self.origin = handle.window().pos()
            self.dragging = False
            handle.setCursor(Qt.CursorShape.ClosedHandCursor)
            return not isinstance(handle, QPushButton)
        elif kind == QEvent.Type.MouseMove and self.press is not None:
            delta = event.globalPosition().toPoint() - self.press
            if self.dragging or delta.manhattanLength() >= QApplication.startDragDistance():
                self.dragging = True
                self.move(self.origin + delta)
                return True
        elif kind == QEvent.Type.MouseButtonRelease and event.button() == Qt.MouseButton.LeftButton:
            self.press = None
            handle.setCursor(Qt.CursorShape.OpenHandCursor)
            if self.dragging and isinstance(handle, QPushButton):
                handle.setDown(False)
                return True
        return False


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


REVIEW_SCROLL = """
QScrollBar:vertical { background: #11171d; width: 10px; margin: 0; }
QScrollBar::handle:vertical {
    background: #526171; min-height: 24px; border-radius: 4px;
}
QScrollBar::add-line:vertical,
QScrollBar::sub-line:vertical { height: 0; }
QScrollBar::add-page:vertical,
QScrollBar::sub-page:vertical { background: transparent; }
"""


class SuggestionList(QListWidget):
    """Keep suggestions inside the review panel, even in a full-screen Space."""

    def __init__(self, field, arrow, choices, *, name="Deck types"):
        super().__init__(field.window())
        self.setObjectName("suggestions")
        self.verticalScrollBar().setStyleSheet(REVIEW_SCROLL)
        self.setAccessibleName(name)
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
                self.types = SuggestionList(self.kind, self.suggest, types)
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
