"""Read a saved result and commit the desktop prompt's edits together."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import FrozenSet, Optional, Tuple

from . import (
    dashboard,
    deck_name_edits,
    deck_names,
    deck_names_file,
    deck_names_games,
    review_edits,
    review_store,
)
from .colors import color_combo_label, colors_from_label, colors_in_name
from .format_normalizer import deck_pool


@dataclass(frozen=True)
class OpponentDeck:
    label: str
    colors: str
    type_text: str
    pool: Optional[str]
    user_name: Optional[str]


@dataclass(frozen=True)
class GameReview:
    game_id: str
    outcome: str
    deck: str
    turns: Optional[int]
    on_play: Optional[int]
    game_number: Optional[int]
    options: Tuple[str, ...]
    picked: FrozenSet[str]
    note: str
    opponent: Optional[OpponentDeck] = None
    deck_colors: str = ""
    match_id: Optional[str] = None
    draw_status: str = "normal"
    mulligans: Optional[int] = None
    duration_seconds: Optional[int] = None
    nothing_to_learn: bool = False
    suggested: Optional[str] = None
    hidden_options: Tuple[str, ...] = ()


def _opponent(
    conn: sqlite3.Connection, game_id: str, raw_format: Optional[str]
) -> Optional[OpponentDeck]:
    pool = deck_pool(raw_format)
    if not pool or pool == "brawl" or not deck_names_games.columns_ready(conn):
        row = conn.execute(
            "SELECT id FROM participants WHERE game_id = ? AND role = 'opponent'", (game_id,)
        ).fetchone()
        if not row:
            return None
        colors = dashboard._opponent_color_letters(conn, game_id, row[0], raw_format)
        commander = ""
        if pool == "brawl":
            commander = " / ".join(
                item[0]
                for item in conn.execute(
                    "SELECT card_name FROM participant_commanders WHERE participant_id = ? ORDER BY id",
                    (row[0],),
                )
            )
        return OpponentDeck(
            commander or color_combo_label(colors) or "Unknown", colors, "", None, None
        )
    row = conn.execute(
        "SELECT id, deck_match, deck_match_source, deck_archetype FROM participants "
        "WHERE game_id = ? AND role = 'opponent'",
        (game_id,),
    ).fetchone()
    if not row:
        return None
    name, source = deck_names_games.shown_name(*row[1:], deck_names_games.renames(conn))
    word, kind = deck_names.split_name(name, source)
    # Keep the named colours even when only part of the deck was revealed.
    colors = colors_in_name(word) or colors_from_label(word)
    if not colors:
        colors = dashboard._opponent_color_letters(conn, game_id, row[0])
    return OpponentDeck(
        name or color_combo_label(colors) or "Unknown",
        colors,
        kind,
        pool,
        name if source == deck_names_games.USER_SOURCE else None,
    )


def type_suggestions(db_path: Path, pool: str) -> Tuple[str, ...]:
    """Read the format and personal suggestions only when Change is opened."""
    types = deck_names.deck_types(deck_names_file.current(), pool)
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)) as conn:
        types.extend(deck_name_edits.used_types(conn))
    unique = {}
    for kind in types:
        unique.setdefault(kind.casefold(), kind)
    return tuple(unique.values())


def load(db_path: Path, game_id: str) -> Optional[GameReview]:
    uri = db_path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as conn:
        return _load(conn, game_id)


def _load(conn: sqlite3.Connection, game_id: str) -> Optional[GameReview]:
    row = conn.execute(
        """SELECT g.outcome, p.deck_name, g.total_turns, p.went_first,
                  g.game_number, m.best_of, a.note, m.format, p.id, g.match_id, p.deck_size,
                  p.mulligans, g.duration_seconds
           FROM games g LEFT JOIN matches m ON m.id = g.match_id
           LEFT JOIN participants p ON p.game_id = g.id AND p.role = 'player'
           LEFT JOIN game_annotations a ON a.game_id = g.id
           WHERE g.id = ? AND g.ended_at IS NOT NULL AND g.outcome IN ('win', 'loss')""",
        (game_id,),
    ).fetchone()
    if not row or not review_store.tables_ready(conn):
        return None
    (
        outcome,
        deck,
        turns,
        on_play,
        number,
        best_of,
        note,
        fmt,
        player_id,
        match_id,
        size,
        mulligans,
        duration,
    ) = row
    summaries, _ = dashboard._draw_summary_batch(conn, [(player_id, size)])
    summary = summaries.get(player_id)
    bo3 = (best_of or 1) >= 3
    picked = frozenset(review_store.reasons_by_game(conn, [game_id]).get(game_id, []))
    available = [
        item
        for item in review_store.reason_options(conn, outcome)
        if item["label"] in picked or bo3 or not item["bo3_only"]
    ]
    options = tuple(
        item["label"] for item in available if not item["hidden"] or item["label"] in picked
    )
    status = review_store.draw_status(summary._asdict()) if summary else "normal"
    return GameReview(
        game_id,
        outcome,
        deck or "",
        turns,
        on_play,
        number if bo3 else None,
        options,
        picked,
        note or "",
        _opponent(conn, game_id, fmt),
        dashboard._participant_deck_color_map(conn, [player_id]).get(player_id, ""),
        match_id,
        draw_status=status,
        mulligans=mulligans,
        duration_seconds=duration,
        nothing_to_learn=game_id in review_store.nothing_to_learn(conn, [game_id]),
        suggested=review_store.suggestions(conn).get(status) if outcome == "loss" else None,
        hidden_options=tuple(item["label"] for item in available if item["label"] not in options),
    )


def series(db_path: Path, game: GameReview) -> Tuple[GameReview, ...]:
    """Use the recorded match boundary, never a time window or a rematch."""
    if not game.game_number:
        return (game,)
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)) as conn:
        rows = conn.execute(
            """SELECT g.id FROM games anchor
               JOIN matches m ON m.id = anchor.match_id AND m.best_of = 3
               JOIN games g ON g.match_id = m.id
               JOIN participants a ON a.game_id = anchor.id AND a.role = 'opponent'
               JOIN participants b ON b.game_id = g.id AND b.role = 'opponent'
                   AND b.display_name = a.display_name
               WHERE anchor.id = ? AND g.ended_at IS NOT NULL
                   AND g.outcome IN ('win','loss') AND g.game_number > 0
               ORDER BY g.game_number""",
            (game.game_id,),
        ).fetchall()
        games = [game if key == game.game_id else _load(conn, key) for (key,) in rows]
    return tuple(item for item in games if item) if game in games else (game,)


@dataclass(frozen=True)
class Edit:
    game: GameReview
    selected: FrozenSet[str]
    note: str
    deck_change: Optional[Tuple[str, str]] = None
    nothing_to_learn: Optional[bool] = None
    added: FrozenSet[str] = frozenset()


def save(
    db_path: Path,
    game: GameReview,
    selected: FrozenSet[str],
    note: str,
    deck_change: Optional[Tuple[str, str]] = None,
) -> None:
    save_all(db_path, (Edit(game, selected, note, deck_change),))


def save_all(db_path: Path, edits: Tuple[Edit, ...]) -> None:
    def commit(conn: sqlite3.Connection) -> None:
        for edit in edits:
            try:
                _apply(conn, edit)
            except ValueError as exc:
                if edit.game.game_number:
                    raise ValueError(f"Game {edit.game.game_number} — {exc}") from exc
                raise

    review_store._write(db_path, commit)
    dashboard.clear_response_cache()


def _apply(conn: sqlite3.Connection, edit: Edit) -> None:
    game, selected, note, deck_change = edit.game, edit.selected, edit.note, edit.deck_change
    note = note.strip()
    if len(note) > dashboard.MAX_ANNOTATION_NOTE_LENGTH:
        raise ValueError("Shorten the note to 4,000 characters.")
    if not selected.difference(edit.added).issubset(game.options):
        raise ValueError("Choose a reason from this game.")

    outcome, _ = review_store._game(conn, game.game_id)
    if outcome != game.outcome:
        raise ValueError("The game result changed. Open the game in Review.")
    if deck_change is not None:
        if not game.opponent or not game.opponent.pool:
            raise ValueError("This game's opponent deck cannot be edited.")
        # A draft can outlive another game of this match. Protect a newer
        # manual correction, but let the player override a late AI guess.
        manual = conn.execute(
            "SELECT deck_match FROM participants WHERE game_id = ? AND role = 'opponent' "
            "AND deck_match_source = ?",
            (game.game_id, deck_names_games.USER_SOURCE),
        ).fetchone()
        if (manual[0] if manual else None) != game.opponent.user_name:
            raise ValueError("The opponent deck changed elsewhere. Check it in Game Detail.")
        deck_name_edits.change_game_name(conn, game.game_id, *deck_change)
    # Only apply the player's changes. Preserve other picks and legacy tags.
    for label in selected ^ game.picked:
        if label in edit.added and label in selected:
            label = review_store.clean_label(label)
            # Picking a hidden reason for one game leaves its visibility alone.
            if label not in game.hidden_options and not review_store._resolve(conn, label, outcome):
                label, _ = review_edits._add_own(conn, label, outcome)
        review_store.change_reason(conn, game.game_id, label, label in selected)
    # A new pick clears the flag. Allow an explicit subsequent mark to keep both.
    flag = edit.nothing_to_learn
    if flag is not None and (flag != game.nothing_to_learn or (flag and selected - game.picked)):
        review_store._set_nothing(conn, [game.game_id], flag)
    if note == game.note:
        return
    previous = conn.execute(
        "SELECT note, tags FROM game_annotations WHERE game_id = ?", (game.game_id,)
    ).fetchone() or ("", "")
    if (previous[0] or "") != game.note:
        raise ValueError("The note changed elsewhere. Check it in Review before saving.")
    if not note and not previous[1]:
        conn.execute("DELETE FROM game_annotations WHERE game_id = ?", (game.game_id,))
    else:
        conn.execute(
            """INSERT INTO game_annotations (game_id, note, updated_at)
               VALUES (?, ?, datetime('now'))
               ON CONFLICT(game_id) DO UPDATE SET
                   note = excluded.note, updated_at = excluded.updated_at""",
            (game.game_id, note),
        )
