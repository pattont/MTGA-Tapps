"""Check one complete Arena log against its isolated, already replayed SQLite DB.

Usage: python scripts/check_gameplay_capture.py <log> [<scratch.sqlite3> [--compare burst.sqlite3]]
Without a database, replay the complete log and a split copy in temporary storage.
Use an archived log, as the source must remain unchanged throughout the check.
Requires full logs of saved modes. Prints counts only. Exits nonzero for gaps.
"""

import argparse
import json
import os
import sqlite3
from collections import Counter
from contextlib import closing, redirect_stdout
from itertools import zip_longest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from mtga_tracker.dashboard import game_detail
from mtga_tracker.live_api import _feed_page


if __package__:
    from .parser_validation.evidence import Evidence
    from .parser_validation.replay_checks import (
        BOARD_CHECKS,
        PROBLEMS,
        ORPHANS,
        only_game_end,
        replay_facts,
    )
else:
    from parser_validation.evidence import Evidence
    from parser_validation.replay_checks import (
        BOARD_CHECKS,
        PROBLEMS,
        ORPHANS,
        only_game_end,
        replay_facts,
    )


def arena(log):
    """Independent of the tracker's parser, seat selection and winner logic."""
    evidence = Evidence()
    with log.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            evidence.line(line)
    if evidence.errors:
        raise ValueError(f"Unreadable Arena records: {evidence.errors}")
    return evidence


def check(log, database):
    evidence = arena(log)
    expected = evidence.games
    result = Counter()
    fields = (
        "id",
        "turn_number",
        "phase",
        "step",
        "actor_role",
        "event_type",
        "text",
        "player_life",
        "opponent_life",
        "text_segments",
    )
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as conn:
        for match, number, outcome, turns, seat, game in conn.execute(
            """
            SELECT m.raw_match_id,g.game_number,g.outcome,g.total_turns,p.seat_id,g.id
            FROM games g JOIN matches m ON m.id=g.match_id
            JOIN participants p ON p.game_id=g.id AND p.role='player'"""
        ):
            result["games"] += 1
            counts = expected.pop((match, number), Counter())
            for name, actual in (("seat", seat), ("turns", turns), (outcome, 1)):
                if counts[name] != actual:
                    result["error_" + str(name)] += 1
            if counts.get("deck"):
                deck = Counter()
                for card, quantity in conn.execute(
                    "SELECT arena_id, quantity FROM game_deck_cards WHERE game_id=? AND deck_zone='deck'",
                    (game,),
                ):
                    deck[card] += quantity
                result["checked_lists"] += 1
                if deck != counts["deck"]:
                    result["error_list"] += 1
            if "sideboard" in counts:
                board = Counter()
                for card, quantity in conn.execute(
                    "SELECT arena_id, quantity FROM game_deck_cards WHERE game_id=? AND deck_zone='sideboard'",
                    (game,),
                ):
                    board[card] += quantity
                result["checked_sideboards"] += 1
                if board != counts["sideboard"]:
                    result["error_sideboard"] += 1
            replay = replay_facts(conn, game)
            for key in (PROBLEMS, ORPHANS):
                if replay.get(key):
                    result["error_" + key] += replay[key]
            for key in set(counts) | set(replay):
                if key.startswith(BOARD_CHECKS):
                    result["checked_changes"] += counts[key]
                    if counts[key] != replay.get(key, 0):
                        result["error_replay_change"] += 1
            result["recovered_casts"] += counts["recovered_casts"]
            counts["CastSpell"] += counts["recovered_casts"]
            detail = game_detail(database, game)
            if not detail.get("deck_cards"):
                result["error_deck_cards"] += 1
            if not detail.get("opening_hand"):
                if counts["before_deal"] and turns == 0 and only_game_end(conn, game):
                    result["before_deal"] += 1
                else:
                    result["error_opening_hand"] += 1
            for name, query in (
                (
                    "pairs",
                    "SELECT SUM(json_array_length(payload_json,'$.pairs')) FROM game_events WHERE event_subtype='block' AND game_id=?",
                ),
                (
                    "scries",
                    "SELECT COUNT(*) FROM game_library_events WHERE kind='scry' AND game_id=?",
                ),
            ):
                actual = conn.execute(query, (game,)).fetchone()[0] or 0
                if counts[name] != actual:
                    result["error_" + name] += 1
                result[name] += actual
            timeline = detail["timeline"]
            visible = Counter(event["event_type"] for event in timeline)
            for name, style in (
                ("pairs", "block"),
                ("scries", "scry"),
                ("CastSpell", "cast"),
                ("Draw", "draw"),
            ):
                if visible[style] != counts[name]:
                    result["error_visible_" + name] += 1
            # Reassemble a stream from short polls, including the patch tail.

            live = {}
            details = {}
            seq = 0
            with patch("mtga_tracker.live_api.MAX_EVENT_LINES", 32):
                while True:
                    rows, current = _feed_page(conn, game, seq, include_details=True)
                    for row in rows:
                        target = details if row.get("detail") else live
                        target[row["id"]] = row
                    if current <= seq:
                        break
                    seq = current
            if [[r.get(k) for k in fields] for r in live.values()] != [
                [r.get(k) for k in fields] for r in timeline
            ]:
                result["error_timeline"] += 1
            if detail.get("timeline_details", []) != list(details.values()):
                result["error_details"] += 1
            result["visible"] += len(live)
            result["details"] += len(details)
    # Only the open game at EOF can be an unfinished archive tail.
    # An earlier disappearing game or a terminal result still needs review.
    if evidence.key in expected and evidence.key not in evidence.finished:
        result["incomplete_tail"] += 1
        expected.pop(evidence.key)
    result["error_missing"] += len(expected)
    return result


def compare(first, second):
    """Compare independent captures in insertion order, disregarding run-local IDs."""
    result = Counter()

    def rows(db, table):
        excluded = {
            "id",
            "session_id",
            "game_id",
            "match_id",
            "participant_id",
            "winner_participant_id",
            "capture_json",
        }
        columns = [r[1] for r in db.execute(f"PRAGMA table_info({table})") if r[1] not in excluded]
        # Include game boundaries and the participant owning each fact even
        # when both runs allocated different session IDs.
        fields = [f"t.{key}" for key in columns]
        if table != "games":
            fields.append("(SELECT rowid FROM games WHERE id=t.game_id)")
        if table not in ("games", "participants", "game_turns"):
            fields.append("(SELECT role FROM participants WHERE id=t.participant_id)")
        return db.execute(f"SELECT {','.join(fields)} FROM {table} t ORDER BY t.rowid")

    def read(path):
        return closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True))

    with read(first) as a, read(second) as b:
        for table in (
            "games",
            "participants",
            "game_events",
            "game_participant_stats",
            "game_card_summary",
            "game_library_events",
            "game_opening_hand_cards",
            "game_mulligan_hands",
            "game_drawn_cards",
            "game_deck_cards",
            "game_turns",
        ):
            for left, right in zip_longest(rows(a, table), rows(b, table)):
                result["compared_" + table] += 1
                if left != right:
                    result["error_" + table] += 1
    return result


def replay(log, directory, chunk=None):
    """Append to a private copy for burst tests. Never start the app or Deck AI."""
    from mtga_tracker import tracker
    from mtga_tracker.log_parser import MTGALogParser

    directory.mkdir()
    path = directory / "Player.log" if chunk else log
    if chunk:
        path.touch()
    parser = MTGALogParser(str(path))
    with (
        open(os.devnull, "w") as quiet,
        redirect_stdout(quiet),
        patch.object(tracker, "DATA_DIR", directory),
    ):
        reader = tracker.CardTracker(log_parser=parser, output_stream=quiet)
        reader._start_opponent_archetype_lookup = lambda *args, **kwargs: None
        try:
            reader.analytics.connect()
            if chunk:
                with log.open("rb") as source, path.open("ab") as target:
                    while data := source.read(chunk):
                        target.write(data)
                        target.flush()
                        reader._process_new_events()
            else:
                reader._process_new_events()
            reader._process_new_events()
        finally:
            reader.analytics.close()
    return reader._console_db_path


def verify(log, chunk=24573):
    with TemporaryDirectory() as folder:
        root = Path(folder)
        whole = replay(log, root / "whole")
        split = replay(log, root / "split", chunk)
        result = check(log, whole)
        result.update(compare(whole, split))
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path)
    parser.add_argument("database", type=Path, nargs="?")
    parser.add_argument("--compare", type=Path)
    args = parser.parse_args()
    if args.compare and not args.database:
        parser.error("--compare requires a reference database")
    counts = check(args.log, args.database) if args.database else verify(args.log)
    if args.compare:
        counts.update(compare(args.database, args.compare))
    print(dict(counts))
    raise SystemExit(int(any(v for k, v in counts.items() if k.startswith("error_"))))
