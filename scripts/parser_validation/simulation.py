"""Exercise the production tail loop and dashboard using only disposable files."""

from __future__ import annotations

import json
import os
import random
import sqlite3
import threading
from collections import Counter
from contextlib import closing, contextmanager, redirect_stdout
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from mtga_tracker import dashboard, live_api, settings, tracker
from mtga_tracker.log_parser import MTGALogParser
from mtga_tracker.replay_stream import validate_stream

from ..check_gameplay_capture import check, compare, replay


def bursts(log):
    """Vary byte boundaries but leave time for each result and sideboard transition."""
    rng = random.Random(573)
    pending = bytearray()
    playing = False
    with log.open("rb") as source:
        for line in source:
            if (
                playing
                and b'"greToClientEvent"' in line
                and b'"turnNumber"' in line
                and b"GameStage_GameOver" not in line
                and line.rstrip().endswith(b"}")
            ):
                yield from split_bytes(pending, rng)
                pending.clear()
                yield line
                playing = False
                continue
            pending.extend(line)
            if b"GameStage_Play" in line:
                playing = True
            terminal = (
                b"GameStage_GameOver" in line or b"MatchGameRoomStateType_MatchCompleted" in line
            )
            if terminal:
                playing = False
            if terminal or len(pending) >= 192 * 1024:
                yield from split_bytes(pending, rng)
                pending.clear()
        if pending:
            yield from split_bytes(pending, rng)


def split_bytes(data, rng):
    start = 0
    if len(data) > 23:
        yield bytes(data[:23])
        start = 23
    while start < len(data):
        end = start + rng.choice((23, 7337, 31921, 76467, 192301))
        yield bytes(data[start:end])
        start = end


class Reader(tracker.CardTracker):
    def _start_opponent_archetype_lookup(self, *args, **kwargs):
        pass

    def _start_deck_name_work(self):
        pass

    def _live_heartbeat(self):
        super()._live_heartbeat()
        # Acknowledge only after the whole batch, including deferred saves.
        with self.condition:
            self.position = self.parser.last_position
            self.polls += 1
            self.condition.notify_all()


@contextmanager
def running_reader(path, db, normal_poll):
    reader = Reader(log_parser=MTGALogParser(str(path)))
    if reader.analytics.path != db or reader._diagnostic_text_path.parent != path.parent:
        raise RuntimeError("Simulation must use its own data directory")
    if not normal_poll:
        reader.POLL_SECONDS = 0.004
    reader.position = -1
    reader.polls = 0
    reader.condition = threading.Condition()
    error = []

    def run():
        try:
            reader.start()
        except Exception as exc:
            error.append(exc)
        finally:
            with reader.condition:
                reader.condition.notify_all()

    def wait(position, polls=0):
        with reader.condition:
            target = reader.polls + polls
            ready = reader.condition.wait_for(
                lambda: error or (reader.position == position and reader.polls >= target),
                timeout=45,
            )
            if error:
                raise error[0]
            if not ready:
                raise TimeoutError("Tracker did not finish a poll")

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    try:
        wait(path.stat().st_size)
        yield reader, wait
    finally:
        reader.request_stop()
        thread.join(45)
        if thread.is_alive():
            raise TimeoutError("Simulation reader did not stop")
        if error:
            raise error[0]


class ReadOnlyHandler(dashboard.DashboardHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get(
            "Host"
        ) != f"127.0.0.1:{self.server.server_port}" or self.path.partition("?")[0] not in (
            "/api/game",
            "/api/replay",
            "/api/live",
            "/api/overlay",
        ):
            return self.send_error(403)
        super().do_GET()

    def do_POST(self):
        self.send_error(405)


def get(client, path):
    client.request("GET", path)
    response = client.getresponse()
    body = response.read()
    if response.status != 200:
        raise RuntimeError(f"{path.partition('?')[0]} returned {response.status}")
    return json.loads(body)


@contextmanager
def dashboard_polls(db, counts):
    handler = type("SimulationHandler", (ReadOnlyHandler,), {"db_path": db})
    stop = threading.Event()
    errors = []

    def poll():
        seq = 0
        try:
            with closing(connect()) as client:
                while not stop.is_set():
                    live = get(client, f"/api/live?details=1&since={seq}")
                    seq = live["seq"]
                    counts["feed_reads"] += 1
                    if (live["now"] or {}).get("in_game"):
                        counts["in_game_reads"] += 1
                    get(client, "/api/overlay")
                    counts["overlay_reads"] += 1
                    stop.wait(0.01)
        except Exception as exc:
            errors.append(exc)

    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:

        def connect():
            return HTTPConnection("127.0.0.1", server.server_port, timeout=30)

        serving = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        client_thread = threading.Thread(target=poll, daemon=True)
        serving.start()
        client_thread.start()
        try:
            with closing(connect()) as client:
                yield client
        finally:
            stop.set()
            client_thread.join(65)
            server.shutdown()
            serving.join()
            live_api.reset_poll_connections()
            if client_thread.is_alive():
                raise TimeoutError("Dashboard polling did not stop")
            if errors:
                raise errors[0]


def check_result(client, game, counts):
    query = "?id=" + quote(game, safe="")
    detail = get(client, "/api/game" + query)
    if validate_stream(get(client, "/api/replay" + query)):
        counts["error_http_replay"] += 1
    counts["http_games"] += 1
    visible, details = {}, {}
    seq = 0
    while True:
        body = get(client, f"/api/live?details=1&since={seq}")
        now = body["now"] or {}
        if now.get("game_id") != game or not now.get("last_game_frozen"):
            counts["error_final_scoreboard"] += 1
            return
        for event in body["events"]:
            (details if event.get("detail") else visible)[event["id"]] = event
        if body["seq"] <= seq:
            break
        seq = body["seq"]

    def timeline(events):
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
        return [tuple(row.get(k) for k in fields) for row in events]

    if timeline(visible.values()) != timeline(detail["timeline"]):
        counts["error_http_timeline"] += 1
    if list(details.values()) != detail.get("timeline_details", []):
        counts["error_http_details"] += 1


def feed(log, path, conn, client, wait, counts, rotate):
    last = 0
    delayed = False
    for data in bursts(log):
        # Close each write. Windows must be able to replace the simulated file.
        replace = (
            rotate
            and b'"greToClientEvent"' in data
            and b'"turnNumber"' in data
            and data.rstrip().endswith(b"}")
            and data.endswith(b"\n")
            and b"GameStage_GameOver" not in data
            and conn.execute("SELECT in_game FROM live_status WHERE id=1").fetchone() == (1,)
        )
        with path.open("ab") as out:
            out.write(data)
            if replace:
                out.write(b"Unity diagnostic\n  at frame()\n\n")
            size = out.tell()
        wait(size)
        counts["writes"] += 1
        if not data.endswith(b"\n"):
            counts["split_writes"] += 1
            if not delayed:
                wait(size, polls=3)
                delayed = True
                counts["delayed_writes"] += 1
        for last, game in conn.execute(
            "SELECT rowid,id FROM games WHERE rowid>? ORDER BY rowid", (last,)
        ):
            check_result(client, game, counts)
        if replace:
            # The reader must have emitted the complete GRE packet before
            # the next file is installed, with no later header to release it.
            if not (get(client, "/api/live?details=1")["now"] or {}).get("in_game"):
                counts["error_rotation_outside_game"] += 1
            else:
                counts["in_game_reads"] += 1
            replacement = path.with_name("new.log")
            replacement.touch()
            replacement.replace(path)
            wait(0)
            counts["rotations"] += 1
            rotate = False


def simulate(log: Path, root: Path, *, normal_poll=False, rotate=True, seen_games=None):
    root = root.resolve()
    folder = root / "runtime"
    folder.mkdir()
    path = folder / "Player.log"
    path.touch()
    db = folder / "mtga_tracker.sqlite3"
    counts = Counter()
    with (
        open(os.devnull, "w") as quiet,
        redirect_stdout(quiet),
        patch.object(tracker, "DATA_DIR", folder),
        patch.object(settings, "SETTINGS_PATH", folder / "preferences.json"),
        patch.dict(os.environ, MTGA_TRACKER_DISABLE_UPDATES="1"),
        patch("urllib.request.urlopen", side_effect=OSError("Offline simulation")),
    ):
        with running_reader(path, db, normal_poll) as (reader, wait):
            with (
                dashboard_polls(db, counts) as client,
                closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn,
            ):
                feed(log, path, conn, client, wait, counts, rotate)
                wait(path.stat().st_size, polls=2)
                if conn.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                    counts["error_integrity"] += 1
                if seen_games is not None:
                    # The same game can appear in more than one copied log.
                    # Keep identifiers in memory only and reject overlapping archives.
                    for key in conn.execute(
                        "SELECT m.raw_match_id, g.game_number FROM games g "
                        "JOIN matches m ON m.id=g.match_id"
                    ):
                        if key in seen_games:
                            counts["error_duplicate_game"] += 1
                        seen_games.add(key)
                counts["error_incomplete_reads"] += reader.parser.incomplete_reads
        counts.update(check(log, db))
        counts.update(compare(replay(log, root / "reference"), db))
        if counts["http_games"] != counts["games"]:
            counts["error_missing_http_game"] += 1
        if not counts["overlay_reads"] or not counts["feed_reads"]:
            counts["error_no_poll"] += 1
    return counts
