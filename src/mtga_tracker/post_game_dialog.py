"""A nonmodal desktop review for a saved game or Best-of-3 match. GUI thread only."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable, Optional, Tuple

from PyQt6.QtCore import QObject, QPoint, Qt, QTimer, pyqtSlot
from PyQt6.QtGui import QAction, QColor, QGuiApplication, QIcon, QPalette
from PyQt6.QtWidgets import (
    QButtonGroup,
    QDialog,
    QFrame,
    QHBoxLayout,
    QLineEdit,
    QPlainTextEdit,
    QPushButton,
    QScrollArea,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from . import (
    arena_window,
    deck_name_edits,
    live_api,
    post_game_review,
    review_store,
    settings,
)
from .post_game_widgets import (
    REVIEW_SCROLL,
    DeckRow,
    OpponentEditor,
    ReviewDrag,
    SuggestionList,
    _GameTab,
    _icon_button,
    _label,
    _result_color,
)
from .state import GameStarted, ReviewEvent, Sideboarding

# Match the short DrawStatusBadge labels and dark theme pills in Recent Games.
_DRAW_LABELS = {"screw": "Mana Screw", "flood": "Flood"}

_STYLE = """
QDialog, QWidget#choices { background: #171d23; }
QDialog { border: 1px solid #35424e; }
QLabel, QPushButton, QPlainTextEdit, QLineEdit { color: #edf2f7; font-size: 14px; }
QLabel#result { font-size: 25px; font-weight: bold; }
QLabel#detail { color: #aab8c6; font-size: 13px; }
QLabel#heading { color: #b79df7; font-weight: bold; }
QLabel#drawStatus {
    font-size: 12px; font-weight: bold; background: #1f2730;
    border: 1px solid; border-radius: 12px; padding: 0 8px;
}
QLabel#drawStatus[status="screw"] { color: #f5a052; border-color: #9c724c; }
QLabel#drawStatus[status="flood"] { color: #8ab4f8; border-color: #627da7; }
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
QListWidget#suggestions {
    background: #11171d; color: #edf2f7; font-size: 14px; border: 1px solid #ffc557;
}
QListWidget#suggestions::item { padding: 6px 10px; }
QListWidget#suggestions::item:hover { background: #26313b; }
QListWidget#suggestions::item:selected { background: #392f1f; color: #ffd071; }
QPushButton:focus, QLineEdit:focus { border-color: #ffc557; }
QPlainTextEdit { selection-background-color: #51416e; selection-color: #f3ecff; }
QPlainTextEdit:hover, QPlainTextEdit:focus,
QWidget#choices QPushButton:hover, QWidget#choices QPushButton:focus,
QWidget#choices QPushButton:checked { border-color: #b79df7; }
QWidget#choices QPushButton:checked { color: #b79df7; background: #312c45; }
QWidget#choices QPushButton[suggested="true"]:!checked { border-style: dashed; }
QWidget#choices QPushButton[suggested="true"]:!checked:!hover:!focus { border-color: #9aa7b5; }
QPushButton#addReason { border: 1px dashed #8873b9; color: #cfbaff; }
QPushButton#addReason:hover, QPushButton#addReason:focus { border-color: #cfbaff; }
QPushButton#nothing, QPushButton#discard { border-color: #a35b59; color: #ff9189; }
QPushButton#nothing:hover, QPushButton#discard:hover { background: #47282d; }
QPushButton#nothing:checked { color: #171d23; background: #ff9189; }
QPushButton#nothing:focus, QPushButton#discard:focus { border-color: #fff; }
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


class _ReviewPage(QWidget):
    """One game's draft, including reasons that don't exist in the catalog yet."""

    def __init__(self, parent, game, height, width, changed, draft=None):
        super().__init__(parent)
        self.game = game
        self.changed = changed
        body = QVBoxLayout(self)
        body.setContentsMargins(0, 0, 0, 0)
        body.setSpacing(10)
        heading = QHBoxLayout()
        heading.addWidget(_label("What decided it?", "heading"))
        heading.addStretch()
        status = _DRAW_LABELS.get(game.draw_status)
        if status:
            badge = _label(status, "drawStatus")
            badge.setFixedHeight(24)
            badge.setProperty("status", game.draw_status)
            badge.setToolTip("Based on your opening hand and draws.")
            heading.addWidget(badge)
        body.addLayout(heading)

        self.nothing = QPushButton("Nothing to learn")
        self.nothing.setObjectName("nothing")
        self.nothing.setCheckable(True)
        self.nothing.setChecked(game.nothing_to_learn)
        self.nothing.toggled.connect(changed)
        self.chips = {}
        self.available = width - 60
        self.limit = min(max(80, height - 414), 310)
        self.scroll = QScrollArea()
        self.scroll.verticalScrollBar().setStyleSheet(REVIEW_SCROLL)
        self.scroll.setWidgetResizable(True)
        self.choices = QWidget()
        self.choices.setObjectName("choices")
        self.rows = QVBoxLayout(self.choices)
        self.rows.setContentsMargins(0, 0, 0, 0)
        self.rows.setSpacing(6)
        self.rows.setAlignment(Qt.AlignmentFlag.AlignTop)
        self.remaining = 0
        self.scroll.setWidget(self.choices)
        body.addWidget(self.scroll)
        for label in sorted(game.options, key=lambda name: name != game.suggested):
            self._append(label, label in game.picked)

        self.tools = QStackedWidget()
        actions = QWidget()
        row = QHBoxLayout(actions)
        row.setContentsMargins(0, 0, 0, 0)
        self.add = QPushButton(f"+ Add {game.outcome} reason")
        self.add.setObjectName("addReason")
        self.add.clicked.connect(self._open_picker)
        row.addWidget(self.add)
        row.addWidget(self.nothing)
        row.addStretch()
        self.tools.addWidget(actions)
        picker = QWidget()
        row = QHBoxLayout(picker)
        row.setContentsMargins(0, 0, 0, 0)
        self.field = QLineEdit()
        self.field.setAccessibleName(f"Add {game.outcome} reason")
        self.field.setPlaceholderText("Type a reason or choose a match")
        self.field.textChanged.connect(changed)
        self.field.returnPressed.connect(self.stage_reason)
        row.addWidget(self.field)
        confirm = QPushButton("Add")
        confirm.clicked.connect(self.stage_reason)
        row.addWidget(confirm)
        cancel = QPushButton("Cancel")
        cancel.clicked.connect(self._close_picker)
        row.addWidget(cancel)
        self.tools.addWidget(picker)
        body.addWidget(self.tools)
        self.suggestions = SuggestionList(self.field, cancel, (), name="Review reasons")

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
        self.note.setFixedHeight(70)
        self.note.setPlainText(game.note)
        self.note.textChanged.connect(changed)
        body.addWidget(self.note)
        if draft:
            self.note.setPlainText(draft.note.toPlainText())
            for label, chip in draft.chips.items():
                if label not in self.chips:
                    self._append(label, chip.isChecked())
                else:
                    self.chips[label].setChecked(chip.isChecked())
            self.nothing.setChecked(draft.nothing.isChecked())
            if draft.field.text():
                self._open_picker()
                self.field.setText(draft.field.text())

        self.scroll.setVisible(bool(self.chips))

    def _append(self, label, checked):
        button = QPushButton(self.choices)
        text = label
        if label == self.game.suggested:
            # Keep the user's renamed reason and always save the catalog label.
            if label == review_store.SUGGESTED_BY_STATUS[self.game.draw_status]:
                text = _DRAW_LABELS[self.game.draw_status]
            text = f"{text} Detected by Tracker"
            button.setProperty("suggested", True)
        button.setText(text.replace("&", "&&"))
        button.setAccessibleName(text)
        button.setAutoDefault(False)
        button.setCheckable(True)
        button.setChecked(checked)
        button.toggled.connect(self._picked)
        self.chips[label] = button
        button.ensurePolished()
        if button.sizeHint().width() > self.available:
            button.setToolTip(text)
            short = button.fontMetrics().elidedText(
                text, Qt.TextElideMode.ElideRight, self.available - 28
            )
            button.setText(short.replace("&", "&&"))
        width = button.sizeHint().width()
        if width > self.remaining:
            self.row = QHBoxLayout()
            self.row.setSpacing(6)
            self.row.setAlignment(Qt.AlignmentFlag.AlignLeft)
            self.rows.addLayout(self.row)
            self.remaining = self.available
        self.row.addWidget(button)
        self.remaining -= width + 6
        self.scroll.setFixedHeight(min(self.limit, self.rows.sizeHint().height()))

    def _picked(self, checked):
        if checked:
            self.nothing.setChecked(False)
        self.changed()

    def _open_picker(self):
        self.suggestions.choices = [
            name
            for name in dict.fromkeys((*self.chips, *self.game.hidden_options))
            if name not in self.chips or not self.chips[name].isChecked()
        ]
        self.tools.setCurrentIndex(1)
        self.field.setFocus()

    def _close_picker(self):
        self.field.clear()
        self.tools.setCurrentIndex(0)
        self.add.setFocus()

    def stage_reason(self):
        try:
            label = review_store.clean_label(self.field.text())
        except review_store.ReviewRefused as exc:
            self.field.setFocus()
            self.window().show_error(str(exc))
            return False
        names = (*self.chips, *self.game.hidden_options)
        key = review_store.fold(label)
        label = next((name for name in names if review_store.fold(name) == key), label)
        if label not in self.chips:
            self._append(label, False)
            self.scroll.show()
        chip = self.chips[label]
        chip.setChecked(True)
        self._close_picker()
        self.window().adjustSize()
        chip.setFocus()
        QTimer.singleShot(0, lambda: self.scroll.ensureWidgetVisible(chip))
        return True

    def _selected(self):
        return frozenset(label for label, chip in self.chips.items() if chip.isChecked())

    def dirty(self):
        return (
            self._selected() != self.game.picked
            or self.note.toPlainText().strip() != self.game.note
            or self.nothing.isChecked() != self.game.nothing_to_learn
            or bool(self.field.text().strip())
        )

    def edit(self):
        selected = self._selected()
        return post_game_review.Edit(
            self.game,
            selected,
            self.note.toPlainText(),
            nothing_to_learn=self.nothing.isChecked(),
            added=selected.difference(self.game.options),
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
        self.editor_game = None
        self.collapsed = False
        self.expanded_at = draft.expanded_at if draft else None
        self.minimized_at = draft.minimized_at if draft else None
        self.setFixedWidth(min(564, area.width() - 24))
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        self.full = QWidget(self)
        outer.addWidget(self.full)
        self.reminder = QPushButton("Resume review")
        self.reminder.setObjectName("restoreReview")
        self.reminder.setToolTip("Click to resume or drag to move")
        ReviewDrag(self.reminder, self._drag_to)
        self.reminder.clicked.connect(self.restore_review)
        self.reminder.hide()
        outer.addWidget(self.reminder)
        body = QVBoxLayout(self.full)
        body.setContentsMargins(18, 16, 18, 16)
        body.setSpacing(12)

        header = QHBoxLayout()
        self.title_bar = QWidget()
        self.title_bar.setToolTip("Drag to move the review")
        ReviewDrag(self.title_bar, self._drag_to)
        title = QHBoxLayout(self.title_bar)
        title.setContentsMargins(0, 0, 0, 0)
        self.result = _label("", "result")
        self.detail = _label("", "detail")
        for label in (self.result, self.detail):
            label.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        self.detail.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        self.score = ""
        if game.game_number and [g.game_number for g in games] == list(range(1, len(games) + 1)):
            wins = sum(g.outcome == "win" for g in games)
            self.score = f"Match score {wins}–{len(games) - wins}"
        # Only fixed labels and integer counters enter this rich text.
        self.detail.setTextFormat(Qt.TextFormat.RichText)
        title.addWidget(self.result)
        title.addStretch()
        title.addWidget(self.detail)
        header.addWidget(self.title_bar, 1)
        minimize = _icon_button("minimizeReview", "Minimize review")
        minimize.clicked.connect(self.minimize_review)
        header.addWidget(minimize)
        close = _icon_button("close", "Close review")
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
            if old and not old.dirty():
                old = None
            page = _ReviewPage(
                self.stack,
                old.game if old else item,
                height,
                self.width(),
                self._changed,
                old,
            )
            self.pages[item.game_id] = page
            self.stack.addWidget(page)
        body.addWidget(self.stack)
        self.error = _label("", "error")
        self.error.setWordWrap(True)
        self.error.hide()
        body.addWidget(self.error)

        self.footer = QStackedWidget()
        normal = QWidget()
        actions = QHBoxLayout(normal)
        actions.setContentsMargins(0, 0, 0, 0)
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
        self.footer.addWidget(normal)
        warning = QWidget()
        confirm = QHBoxLayout(warning)
        confirm.setContentsMargins(0, 0, 0, 0)
        message = "Discard edits on all tabs?" if multi else "Discard unsaved changes?"
        confirm.addWidget(_label(message, "error"))
        confirm.addStretch()
        self.keep = QPushButton("Keep editing")
        self.keep.clicked.connect(self._keep_editing)
        confirm.addWidget(self.keep)
        self.discard = QPushButton("Discard all" if multi else "Discard")
        self.discard.setObjectName("discard")
        self.discard.clicked.connect(lambda: self.done(QDialog.DialogCode.Rejected))
        confirm.addWidget(self.discard)
        self.footer.addWidget(warning)
        body.addWidget(self.footer)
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

    def _keep_editing(self):
        self.footer.setCurrentIndex(0)
        self.note.setFocus()

    def reject(self):
        # Close, Escape and Skip all reach here. An Arena transition hides
        # dirty drafts directly and must never ask for a decision mid-game.
        if self.footer.currentIndex():
            self._keep_editing()
        elif self.save_button.isEnabled():
            self.restore_review()
            self.footer.setCurrentIndex(1)
            self.keep.setFocus()
        else:
            super().reject()

    def minimize_review(self):
        self.footer.setCurrentIndex(0)
        self.collapsed = True
        count = len(self.pages)
        label = "Resume review"
        if self.game.game_number:
            label += "  ·  " + (f"Game {self.game.game_number}" if count == 1 else f"{count} games")
        self.reminder.setText(label)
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
        moved = self.minimized_at if self.collapsed else self.expanded_at
        if moved is not None:
            return QPoint(
                max(self.area.left(), min(moved.x(), self.area.right() + 1 - size.width())),
                max(self.area.top(), min(moved.y(), self.area.bottom() + 1 - size.height())),
            )
        center = self.center
        if self.collapsed:
            center = QPoint(self.area.center().x(), self.area.bottom() - 8 - size.height() // 2)
        return arena_window.centered(self.area, center, size)

    def _drag_to(self, point):
        self._placement_check.stop()
        if self.collapsed:
            self.minimized_at = point
        else:
            self.expanded_at = point
        self.move(self._top_left(self.size()))
        self._reserve_space()

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self.move(self._top_left(event.size()))

    def _position_panel(self, *, before_show=False):
        top_left = self._top_left(self.size())
        arena_window.position_panel(self, top_left, before_show=before_show)
        self._reserve_space()

    def _reserve_space(self):
        if self.editor_game:
            left = self.x() - self.area.left()
            live_api.reserve_review_space(
                self.editor_game, None if self.collapsed else left + self.width(), left
            )

    def present(self):
        self._position_panel(before_show=True)
        self.show()
        self._position_panel()
        # A fullscreen Space can still be sliding between screens at show time.
        if QGuiApplication.platformName() == "cocoa":
            self._placement_check.start(500)

    def sideboarding(self, game_id):
        if self.editor_game == game_id or game_id != next(reversed(self.pages)):
            return
        self.editor_game = game_id
        self._reserve_space()

    def leave_sideboarding(self):
        if self.editor_game:
            live_api.reserve_review_space(self.editor_game, None)
            self.editor_game = None

    def hideEvent(self, event):
        self._placement_check.stop()
        self.leave_sideboarding()
        self.footer.setCurrentIndex(0)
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
        self.footer.setCurrentIndex(0)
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
        line = ""
        if game.game_number:
            line = f"<b>Game {game.game_number}</b>"
            if self.score:
                line += f" &nbsp;·&nbsp; {self.score}"
        facts = []
        if game.on_play is not None:
            word, ink = ("play", "#5fd4c4") if game.on_play else ("draw", "#b79df7")
            facts.append(f'On the <b style="color:{ink}">{word}</b>')
        if game.turns:
            facts.append(f"{game.turns} turn" + ("s" if game.turns != 1 else ""))
        if game.duration_seconds is not None and game.duration_seconds >= 0:
            minutes, seconds = divmod(int(game.duration_seconds), 60)
            facts.append(f"{minutes}m {seconds:02d}s")
        if game.mulligans is not None:
            facts.append(f"{game.mulligans} mulligan" + ("s" if game.mulligans != 1 else ""))
        self.detail.setText("<br>".join(filter(None, (line, " &nbsp;·&nbsp; ".join(facts)))))

    def _changed(self):
        if not hasattr(self, "save_button"):
            return
        self.footer.setCurrentIndex(0)
        self.error.hide()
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
                if page.field.text().strip() and not page.stage_reason():
                    self.select_game(page.game.game_id)
                    page.field.setFocus()
                    return
                if page.dirty():
                    edits.append(page.edit())
            if change:
                game = self.matchup_game
                edits.append(post_game_review.Edit(game, game.picked, game.note, change))
            post_game_review.save_all(self.db_path, tuple(edits))
        except (ValueError, review_store.ReviewRefused, deck_name_edits.EditRefused) as exc:
            self.show_error(str(exc))
        except Exception:
            logging.exception("Could not save post-game review")
            self.show_error("Could not save this review. Please try again.")
        else:
            self.accept()

    def show_error(self, message):
        self.error.setText(message)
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
        self.resume_action = QAction("Resume Game Review", self)
        self.resume_action.setEnabled(False)
        self.resume_action.triggered.connect(self.resume)

    def _update_resume(self):
        self.resume_action.setEnabled(
            bool(self.drafts) and not (self.current and self.current.isVisible())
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

    def _open_saved(self, game_id, previous=None):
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
            elif previous and any(item.game_id in previous.pages for item in games):
                # Moving an untouched review doesn't create an editable draft.
                self.current.expanded_at = previous.expanded_at
                self.current.minimized_at = previous.minimized_at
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
                if self.current and self.current.isVisible():
                    self.current.sideboarding(game_id.game_id)
                return
            if game_id is None or isinstance(game_id, GameStarted):
                if self.current:
                    self.current.leave_sideboarding()
                    # Returning to the lobby dismisses only an untouched prompt.
                    # Preserve the live editor, cursor and selected tab on any edit.
                    if game_id is None and not self.current.save_button.isEnabled():
                        self._hide_current()
                return
            if not game_id or self.last_id == game_id:
                return
            previous = self.current if self.current and self.current.isVisible() else None
            self._hide_current()
            self.last_id = game_id
            if not settings.post_game_review_enabled():
                return
            self._open_saved(game_id, previous)
        except Exception:
            logging.exception("Could not open post-game review")
