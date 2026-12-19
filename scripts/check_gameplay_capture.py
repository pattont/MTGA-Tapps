"""Check one complete Arena log against its isolated, already replayed SQLite DB.

Usage: python scripts/check_gameplay_capture.py <log> [<scratch.sqlite3> [--compare burst.sqlite3]]
Without a database, replay the complete log and a split copy in temporary storage.
Use an archived log, as the source must remain unchanged throughout the check.
Requires full logs of saved modes. Prints counts only. Exits nonzero for gaps.
"""

import argparse
import json
import os
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing, redirect_stdout
from itertools import zip_longest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from mtga_tracker.dashboard import game_detail
from mtga_tracker.live_api import _feed_page


def arena(log):
    """Independent of the tracker's parser, seat selection and winner logic."""
    games = defaultdict(Counter)
    key = None
    previous = ""
    submission = None
    seen = set()
    with log.open(errors="replace") as handle:
        for line in handle:
            if "finalMatchResult" in line and "matchGameRoomStateChangedEvent" in line:
                body = json.loads(line[line.index("{") :])
                room = body["matchGameRoomStateChangedEvent"]["gameRoomInfo"]
                result = room["finalMatchResult"]
                user = re.search(r"Match to ([^:\s]+):", previous + line)
                players = room["gameRoomConfig"]["reservedPlayers"]
                local = next(p for p in players if p["userId"] == user[1])
                entries = [r for r in result["resultList"] if r["scope"] == "MatchScope_Game"]
                for number, item in enumerate(entries, 1):
                    counts = games[result["matchId"], number]
                    counts["seat"] = local["systemSeatId"]
                    winner = item.get("winningTeamId")
                    counts["win" if winner == local["teamId"] else "loss" if winner else "draw"] = 1
            previous = line
            if "greToClientEvent" not in line or "{" not in line:
                continue
            data = json.loads(line[line.index("{") :])
            for message in data.get("greToClientEvent", {}).get("greToClientMessages", []):
                deck = (message.get("connectResp") or {}).get("deckMessage") or (
                    message.get("submitDeckReq") or {}
                ).get("deck")
                if deck and deck.get("deckCards"):
                    submission = Counter(deck["deckCards"])
                state = message.get("gameStateMessage") or {}
                info = state.get("gameInfo") or {}
                if info.get("matchID"):
                    key = info["matchID"], info.get("gameNumber", 1)
                    if submission and "deck" not in games[key]:
                        games[key]["deck"] = submission
                        submission = None
                if not key:
                    continue
                counts = games[key]
                turn = (state.get("turnInfo") or {}).get("turnNumber") or counts["turns"]
                counts["turns"] = max(counts["turns"], turn)
                for obj in state.get("gameObjects", []):
                    if obj.get("blockState") in ("BlockState_Declared", "BlockState_Blocking"):
                        for target in obj.get("blockInfo", {}).get("attackerIds", []):
                            pair = key, turn, obj["instanceId"], target
                            if pair not in seen:
                                counts["pairs"] += 1
                                seen.add(pair)
                for ann in state.get("annotations", []):
                    if "AnnotationType_Scry" in ann.get("type", []):
                        counts["scries"] += 1
    return games


def check(log, database):
    expected = arena(log)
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
            detail = game_detail(database, game)
            for name in ("opening_hand", "deck_cards"):
                if not detail.get(name):
                    result["error_" + name] += 1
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
            for name, style in (("pairs", "block"), ("scries", "scry")):
                if sum(event["event_type"] == style for event in timeline) != counts[name]:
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
