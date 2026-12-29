import json
import sqlite3
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from mtga_tracker import dashboard, game_derived
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.colors import normalize_colors
from mtga_tracker.dashboard import (
    _send_bytes,
    _timeline_text_segments,
    all_games,
    card_detail,
    DashboardHandler,
    dashboard_snapshot,
    deck_detail,
    game_detail,
    opponent_detail,
    audit_report,
    game_annotation,
    global_search,
    render_dashboard_html,
    reset_database,
    save_game_annotation,
    search_cards,
)


def _arena_closed():
    return False


def test_reset_database_wipes_history_but_keeps_schema_and_backup(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    result = reset_database(db_path, arena_probe=_arena_closed)

    from pathlib import Path

    assert result["ok"] is True
    backup = Path(result["backup"])
    assert backup.is_file() and ".pre-reset" in backup.name
    # The backup still holds the old games; the live DB is empty.
    with sqlite3.connect(backup) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] > 0
    with sqlite3.connect(db_path) as conn:
        for table in ("games", "matches", "participants", "tracker_sessions", "console_logs"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table
        # Schema, migrations, and the cards cache survive the reset.
        assert conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] > 0
    snapshot = dashboard_snapshot(db_path)
    assert snapshot["summary"]["games"] == 0
from mtga_tracker.format_normalizer import normalize_match_format


def test_reset_database_clears_scry_rows_and_keeps_the_deck_library(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        game_id = conn.execute("SELECT id FROM games LIMIT 1").fetchone()[0]
        conn.execute(
            "INSERT INTO game_library_events (game_id, kind) VALUES (?, 'scry')", (game_id,)
        )
        conn.execute(
            "INSERT INTO managed_decks (id, name, current_revision_id, created_at, updated_at) "
            "VALUES ('deck-1', 'Mono Red', 'rev-1', '2026-06-04T00:00:00', '2026-06-04T00:00:00')"
        )

    reset_database(db_path, arena_probe=_arena_closed)

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM game_library_events").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM managed_decks").fetchone()[0] == 1


def test_reset_database_refuses_during_a_game(tmp_path):
    from datetime import datetime

    from mtga_tracker.dashboard import GameInProgress

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO live_status (id, updated_at, in_game) VALUES (1, ?, 1)",
            (datetime.now().isoformat(),),
        )

    with pytest.raises(GameInProgress):
        reset_database(db_path, arena_probe=_arena_closed)

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] > 0
    assert not list(tmp_path.glob("*.pre-reset"))


@pytest.mark.parametrize(
    ("running", "platform_key", "message"),
    [
        (True, "darwin", "Close MTG Arena"),
        (None, "darwin", "Couldn't tell"),
        (None, "win32", "Couldn't tell"),
    ],
)
def test_reset_database_refuses_while_arena_is_open_or_unknown(
    tmp_path, monkeypatch, running, platform_key, message
):
    """Arena closed means no match can be open, not even between Bo3 games,
    which the in-game check alone lets through."""
    from mtga_tracker import paths
    from mtga_tracker.dashboard import ArenaRunning

    monkeypatch.setattr(paths, "current_platform_key", lambda: platform_key)
    db_path = _sample_dashboard_db(tmp_path)

    with pytest.raises(ArenaRunning, match=message):
        reset_database(db_path, arena_probe=lambda: running)

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] > 0
    assert not list(tmp_path.glob("*.pre-reset"))


def test_reset_database_without_an_arena_probe_relies_on_the_game_check(tmp_path, monkeypatch):
    """Linux has no Arena probe (it always answers None), so the reset falls
    back to the in-game check instead of never being allowed."""
    from mtga_tracker import paths

    monkeypatch.setattr(paths, "current_platform_key", lambda: "linux")
    db_path = _sample_dashboard_db(tmp_path)

    assert reset_database(db_path, arena_probe=lambda: None)["ok"] is True


def test_reset_database_clears_the_frozen_previous_game(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO live_status (id, updated_at, in_game, last_game_json) "
            "VALUES (1, '2026-06-04T00:00:00', 0, '{\"game_id\": \"old\"}')"
        )

    reset_database(db_path, arena_probe=_arena_closed)

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT last_game_json FROM live_status").fetchone() == (None,)


def test_every_table_is_either_reset_or_kept_on_purpose(tmp_path):
    """A new table must be sorted into RESET_TABLES or RESET_KEPT_TABLES, so
    tracked history can't silently survive a reset (scry rows once did)."""
    from mtga_tracker.dashboard import RESET_KEPT_TABLES, RESET_TABLES

    db_path = tmp_path / "fresh.sqlite3"
    conn = AnalyticsStore(db_path).connect()
    conn.close()
    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }

    assert not set(RESET_TABLES) & set(RESET_KEPT_TABLES)
    assert tables - set(RESET_TABLES) - set(RESET_KEPT_TABLES) == set()
    assert set(RESET_TABLES) - tables == set()


@pytest.mark.parametrize(
    ("text", "expected_cards"),
    [
        ("You: cast [Sheltered by Ghosts (Enchantment)]", ["Sheltered by Ghosts"]),
        (
            "You: [Sheltered by Ghosts] - exile target -> [Mouse Mentor (2/1)]",
            ["Sheltered by Ghosts", "Mouse Mentor"],
        ),
        (
            "Stack: [Sheltered by Ghosts (Enchantment)] [resolved]",
            ["Sheltered by Ghosts"],
        ),
        ("You: [Mouse Mentor] was exiled", ["Mouse Mentor"]),
        (
            "Combat: [Mouse Mentor (2/1)] dealt damage to [you]",
            ["Mouse Mentor"],
        ),
    ],
)
def test_timeline_text_segments_link_cards_across_event_formats(text, expected_cards):
    segments = _timeline_text_segments(
        text, {"Sheltered by Ghosts", "Mouse Mentor"}
    )

    assert [
        segment["card_name"] for segment in segments if segment["kind"] == "card"
    ] == expected_cards
    assert "".join(segment["text"] for segment in segments) == text


def test_timeline_text_segments_include_known_card_types():
    segments = _timeline_text_segments(
        "You: cast [Sheltered by Ghosts (Enchantment)]",
        {"Sheltered by Ghosts": "Enchantment"},
    )

    assert [segment for segment in segments if segment["kind"] == "card"] == [
        {
            "kind": "card",
            "text": "Sheltered by Ghosts",
            "card_name": "Sheltered by Ghosts",
            "card_type": "Enchantment",
        }
    ]


def _sample_dashboard_db(tmp_path):
    db_path = tmp_path / "analytics.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('session-1', '2026-06-04T00:00:00')"
        )
        conn.execute(
            """
            insert into matches (id, session_id, format, queue, event_name, best_of)
            values ('match-1', 'session-1', 'Play', 'Play', 'Play', 1)
            """
        )
        conn.execute(
            """
            insert into games (
                id, session_id, match_id, game_number, started_at, outcome,
                outcome_reason, duration_seconds, total_turns, player_turns, opponent_turns
            )
            values (
                'game-1', 'session-1', 'match-1', 1, '2026-06-04T00:01:00', 'win',
                'opponent_conceded', 240, 8, 4, 4
            )
            """
        )
        conn.execute(
            """
            insert into participants (
                id, game_id, seat_id, role, display_name, deck_name, went_first,
                mulligans, opening_hand_size, starting_life, ending_life
            )
            values (
                'player-1', 'game-1', 1, 'player', 'Tapps', 'Boros Mouse', 1,
                0, 7, 20, 12
            )
            """
        )
        conn.execute(
            """
            insert into participants (
                id, game_id, seat_id, role, display_name, starting_life, ending_life
            )
            values ('opponent-1', 'game-1', 2, 'opponent', 'Opponent', 20, 0)
            """
        )
        conn.execute(
            """
            insert into games (
                id, session_id, match_id, game_number, started_at, outcome,
                duration_seconds, total_turns, player_turns, opponent_turns
            )
            values ('game-2', 'session-1', 'match-1', 2, '2026-06-04T00:10:00', 'loss', 300, 10, 5, 5)
            """
        )
        conn.execute(
            """
            insert into participants (
                id, game_id, seat_id, role, display_name, deck_name, went_first,
                mulligans, opening_hand_size, starting_life, ending_life
            )
            values (
                'player-2', 'game-2', 1, 'player', 'Tapps', 'Boros Mouse', 0,
                1, 6, 20, 0
            )
            """
        )
        conn.execute(
            """
            insert into participants (
                id, game_id, seat_id, role, display_name, starting_life, ending_life
            )
            values ('opponent-2', 'game-2', 2, 'opponent', 'Opponent', 20, 7)
            """
        )
        conn.executemany(
            """
            insert into game_turns (
                game_id, turn_number, seat_id, duration_seconds, timing_source
            ) values (?, ?, ?, ?, ?)
            """,
            [
                ("game-1", 1, 1, 40, "live"),
                ("game-1", 2, 2, 30, "live"),
                ("game-1", 3, 1, 20, "estimated_header_events"),
                ("game-2", 1, 2, 45, "live"),
                ("game-2", 2, 1, 25, "live"),
                ("game-2", 3, 2, 35, "live"),
            ],
        )
        conn.executemany(
            """
            insert into game_deck_cards (
                game_id, participant_id, card_id, arena_id, display_name,
                type_category, deck_zone, quantity
            ) values (?, ?, NULL, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 90001, "Mountain", "Land", "deck", 24),
                ("game-1", "player-1", 90002, "Mouse Mentor", "Creature", "deck", 4),
                ("game-1", "player-1", 90003, "Shock", "Instant", "deck", 32),
                ("game-1", "player-1", 90004, "Sheltered by Ghosts", "Enchantment", "sideboard", 2),
                ("game-2", "player-2", 90001, "Mountain", "Land", "deck", 24),
                ("game-2", "player-2", 90002, "Mouse Mentor", "Creature", "deck", 2),
                ("game-2", "player-2", 90003, "Shock", "Instant", "deck", 32),
                ("game-2", "player-2", 90004, "Sheltered by Ghosts", "Enchantment", "deck", 2),
            ],
        )
        conn.executemany(
            """
            insert into game_participant_stats (
                game_id, participant_id, attack_steps, attacking_creatures,
                attackers_lost, blocking_creatures, blockers_lost, damage_dealt,
                damage_taken, life_lost, self_damage, life_gained, cards_played,
                cards_drawn, cards_discarded, cards_milled, cards_exiled, damage_to_permanents
            ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [
                ("game-1", "player-1", 4, 9, 1, 2, 3, 20, 6, 8, 2, 3, 12, 1, 0, 0, 1),
                ("game-1", "opponent-1", 2, 3, 3, 4, 1, 8, 18, 20, 2, 0, 10, 8, 1, 0, 0),
                ("game-2", "player-2", 2, 4, 2, 1, 0, 9, 18, 20, 2, 1, 9, 10, 2, 3, 0),
                ("game-2", "opponent-2", 3, 7, 1, 2, 2, 20, 8, 9, 1, 4, 11, 9, 0, 0, 2),
            ],
        )
        conn.execute(
            """
            insert into rank_snapshots (
                session_id, match_id, game_id, captured_at, season_ordinal,
                rank_class, rank_level, rank_step, rank_steps, raw_step,
                matches_won, matches_lost
            ) values (
                'session-1', 'match-1', 'game-1', '2026-06-04T00:05:01', 91,
                'Platinum', 3, 3, 6, 4, 60, 43
            )
            """
        )
        conn.execute(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, display_name, type_category, hand_position, copy_number
            )
            values ('game-1', 'player-1', 'Mountain', 'Land', 1, 1)
            """
        )
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category, draw_position, turn_number, copy_number
            )
            values ('game-1', 'player-1', 'Llanowar Elves', 'Creature', 1, 2, 1)
            """
        )
        conn.executemany(
            """
            insert into game_events (
                session_id, match_id, game_id, event_time, elapsed_seconds, turn_number,
                phase, step, actor_role, event_type, text, player_life, opponent_life
            )
            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    "session-1",
                    "match-1",
                    "game-1",
                    "2026-06-04T00:01:05",
                    5,
                    1,
                    "beginning",
                    "upkeep",
                    "player",
                    "turn",
                    "Turn 1 begins",
                    20,
                    20,
                ),
                (
                    "session-1",
                    "match-1",
                    "game-1",
                    "2026-06-04T00:03:00",
                    120,
                    4,
                    "combat",
                    "damage",
                    "player",
                    "damage",
                    (
                        "[0:20] Combat: [Mouse Mentor (2/1)] dealt 2 damage to "
                        "[Graveyard Trespasser (3/3)] [resolved] [you] [Skeleton Pirate]"
                    ),
                    12,
                    0,
                ),
            ],
        )
    return db_path


def _dashboard_handler_for(db_path):
    class TestDashboardHandler(DashboardHandler):
        pass

    TestDashboardHandler.db_path = db_path
    return TestDashboardHandler


def test_dashboard_snapshot_and_html_render_latest_game(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    snapshot = dashboard_snapshot(db_path)
    html = render_dashboard_html(snapshot)

    assert snapshot["summary"]["games"] == 2
    assert snapshot["summary"]["wins"] == 1
    assert snapshot["draw_quality"][1]["known_draws"] == 1
    assert snapshot["drawn_cards"][0]["display_name"] == "Llanowar Elves"
    assert snapshot["momentum"][0]["split"] == "After a win"
    assert snapshot["recent"][0]["total_turns"] == 10
    assert "player_avg_turn_seconds" not in snapshot["recent"][0]
    assert "opponent_avg_turn_seconds" not in snapshot["recent"][0]
    assert snapshot["recent"][0]["is_flood"] is False
    assert snapshot["recent"][0]["is_screw"] is False
    assert snapshot["rank_progress"][0]["rank_label"] == "Platinum 3 (4/6)"
    assert snapshot["rank_progress"][0]["rank_score"] == 82
    # Bo1 matches duplicate Recent Games rows, so the matches section is Bo3-only.
    assert snapshot["matches"] == []
    assert "sessions" not in snapshot
    assert snapshot["days_played"][0]["day"] == "2026-06-04"
    assert snapshot["days_played"][0]["games"] == 2
    # One game on the play, one on the draw: the Days table's Play / Draw.
    assert (snapshot["days_played"][0]["on_play"], snapshot["days_played"][0]["on_draw"]) == (1, 1)
    assert "Boros Mouse" in html
    assert "Draw Quality" in html
    assert "Visible Drawn Cards" in html
    assert "Momentum" in html
    assert "Llanowar Elves" in html
    assert "Standard Best-of-1" in html


def test_dashboard_snapshot_returns_every_day_played_and_preserves_filters(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for index in range(45):
            game_id = f"history-game-{index}"
            # Two games a day from 2026-09-01; the last of each day crosses midnight
            # and still belongs to the day it started.
            day = 1 + index // 2
            clock = "10:00:00" if index % 2 == 0 else "23:58:00"
            started_at = f"2026-09-{day:02d}T{clock}"
            conn.execute(
                "INSERT INTO tracker_sessions (id, started_at, runtime_seconds) VALUES (?, ?, 300)",
                (game_id, started_at),
            )
            conn.execute(
                "INSERT INTO matches (id, session_id, format, best_of) VALUES (?, ?, 'Play', 1)",
                (game_id, game_id),
            )
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, game_number, started_at, ended_at, "
                "duration_seconds, outcome) VALUES (?, ?, ?, 1, ?, ?, 600, ?)",
                (
                    game_id,
                    game_id,
                    game_id,
                    started_at,
                    (
                        f"2026-09-{day + 1:02d}T00:08:00"
                        if index % 2
                        else f"2026-09-{day:02d}T10:10:00"
                    ),
                    "win" if index % 3 else "loss",
                ),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, seat_id, role, deck_name) "
                "VALUES (?, ?, 1, 'player', ?)",
                (game_id, game_id, "Archived Brew" if index == 0 else "Current Brew"),
            )

    days = dashboard_snapshot(db_path)["days_played"]
    # 23 days in September plus the sample's day, newest first, no cap.
    assert len(days) == 24
    assert days[0]["day"] == "2026-09-23" and days[0]["games"] == 1
    assert days[-1]["day"] == "2026-06-04"
    assert sum(row["games"] for row in days) == 47
    first = next(row for row in days if row["day"] == "2026-09-01")
    assert first["games"] == 2
    assert (first["first_game_at"], first["last_game_at"]) == (
        "2026-09-01T10:00:00",
        "2026-09-02T00:08:00",
    )
    assert first["duration_seconds"] == 1200
    # 10:00–10:10, then 23:58: two separate stretches of play.
    assert first["sittings"] == 2
    # The sample day's two games, minutes apart, are one sitting.
    assert days[-1]["sittings"] == 1
    assert (first["wins"], first["losses"]) == (1, 1)
    filtered = dashboard_snapshot(db_path, deck="Archived Brew", fmt="Play")["days_played"]
    assert [row["day"] for row in filtered] == ["2026-09-01"]
    assert (filtered[0]["wins"], filtered[0]["losses"]) == (0, 1)
    assert dashboard_snapshot(db_path, since="2026-10-01")["days_played"] == []


def test_fatigue_counts_games_into_the_day_not_the_tracker_session(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # One tracker session across two days: six games on 09-01, then
        # one on 09-02 that is the first game of its day.
        for index in range(7):
            game_id = f"day-game-{index}"
            started_at = f"2026-09-01T1{index}:00:00" if index < 6 else "2026-09-02T09:00:00"
            if index == 0:
                conn.execute(
                    "INSERT INTO tracker_sessions (id, started_at) VALUES ('long', ?)",
                    (started_at,),
                )
                conn.execute(
                    "INSERT INTO matches (id, session_id, format, best_of) "
                    "VALUES ('long-m', 'long', 'Play', 1)"
                )
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, game_number, started_at, outcome) "
                "VALUES (?, 'long', 'long-m', 1, ?, 'win')",
                (game_id, started_at),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, seat_id, role, deck_name) "
                "VALUES (?, ?, 1, 'player', 'Day Brew')",
                (game_id, game_id),
            )
    snapshot = dashboard_snapshot(db_path, deck="Day Brew")
    fatigue = {row["label"]: row["games"] for row in snapshot["fatigue"]}
    assert fatigue == {"Games 1–4": 5, "Games 5–9": 2}


def test_dashboard_snapshot_missing_db_does_not_create_file(tmp_path):
    db_path = tmp_path / "missing.sqlite3"

    with pytest.raises(FileNotFoundError, match="Dashboard database not found"):
        dashboard_snapshot(db_path)

    assert not db_path.exists()


def test_fallback_recent_games_combines_lands_seen_with_ceiling_percentage(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category,
                draw_position, turn_number, copy_number
            ) values ('game-1', 'player-1', 'Mouse Mentor', 'Creature', 2, 3, 1)
            """
        )

    html = render_dashboard_html(dashboard_snapshot(db_path))

    assert "1 (34%)" in html
    assert "Mulligan(s)" in html
    assert "Total Turns" in html


def test_version_gives_feedback_the_tracker_platform_without_a_database(monkeypatch):
    from mtga_tracker import __version__, paths

    monkeypatch.setattr(paths, "current_platform_key", lambda: "win32")
    send = Mock()
    monkeypatch.setattr(dashboard, "_send_bytes", send)
    DashboardHandler.do_GET(SimpleNamespace(path="/api/version"))
    assert json.loads(send.call_args.args[2]) == {"version": __version__, "platform": "win32"}


def test_dashboard_handler_serves_snapshot_json(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/snapshot")
        response = conn.getresponse()
        body = response.read().decode("utf-8")
        tag = response.getheader("ETag")
        assert tag
        conn.request("GET", "/api/snapshot", headers={"If-None-Match": tag})
        same = conn.getresponse()
        assert same.status == 304 and same.read() == b""
        assert same.getheader("ETag") == tag
        assert same.getheader("Cache-Control") == "no-store"
        conn.request("GET", "/api/snapshot?deck=missing", headers={"If-None-Match": tag})
        changed = conn.getresponse()
        assert changed.status == 200 and changed.getheader("ETag") != tag
        assert json.loads(changed.read())["summary"]["games"] == 0
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    assert response.getheader("Content-Type") == "application/json; charset=utf-8"
    assert response.getheader("Cache-Control") == "no-store"
    payload = json.loads(body)
    assert payload["summary"]["games"] == 2
    assert payload["decks"][0]["deck_name"] == "Boros Mouse"
    assert payload["recent"][0]["format_label"] == "Standard Best-of-1 (Unranked)"


def test_dashboard_handler_treats_a_dropped_keep_alive_connection_as_a_close(tmp_path):
    """Regression: a client resetting an idle keep-alive connection (the
    overlay quitting with Arena) printed a socketserver traceback."""
    import socket
    import struct
    from threading import Event

    db_path = _sample_dashboard_db(tmp_path)
    done = Event()
    base = _dashboard_handler_for(db_path)

    class Handler(base):
        def handle(self):
            try:
                super().handle()
            finally:
                done.set()

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    errors = []
    server.handle_error = lambda request, address: errors.append(address)
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    try:
        client = socket.create_connection(server.server_address)
        client.sendall(b"GET /api/snapshot HTTP/1.1\r\nHost: x\r\n\r\n")
        reply = b""
        while b"\r\n\r\n" not in reply:
            reply += client.recv(65536)
        # Linger 0 makes close() send a reset while the server waits for the next request.
        client.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
        client.close()
        assert done.wait(5)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    assert reply.startswith(b"HTTP/1.1 200")
    assert errors == []


def test_dashboard_handler_serves_opponents_list(tmp_path):
    """Regression: the /api/opponents dispatch read db_path off the wrong
    object (self.server.db_path) and every request 500'd on the real server."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as db:
        db.execute("update participants set display_name = 'RealPerson' where id = 'opponent-1'")
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/opponents")
        response = conn.getresponse()
        body = response.read().decode("utf-8")
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    payload = json.loads(body)
    assert payload["total"] == 1
    assert payload["opponents"][0]["opponent_name"] == "RealPerson"
    assert payload["opponents"][0]["games"] == 1


def test_dashboard_handler_reports_missing_snapshot_db(tmp_path):
    db_path = tmp_path / "missing.sqlite3"
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/snapshot")
        response = conn.getresponse()
        body = response.read().decode("utf-8")
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 404
    assert response.getheader("Cache-Control") == "no-store"
    assert "Dashboard database not found" in body
    assert not db_path.exists()


def test_dashboard_handler_serves_built_frontend_index(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text("<!doctype html><div id='root'></div>", encoding="utf-8")
    handler = type(
        "TestDashboardHandler",
        (DashboardHandler,),
        {"db_path": db_path, "static_dir": dist_dir},
    )

    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/")
        response = conn.getresponse()
        body = response.read().decode("utf-8")
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    assert response.getheader("Content-Type") == "text/html; charset=utf-8"
    assert "<div id='root'></div>" in body


def test_dashboard_handler_blocks_static_path_escape(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (tmp_path / "secret.txt").write_text("secret", encoding="utf-8")
    handler = type(
        "TestDashboardHandler",
        (DashboardHandler,),
        {"db_path": db_path, "static_dir": dist_dir},
    )

    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/../secret.txt")
        response = conn.getresponse()
        response.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 404


def test_dashboard_handler_blocks_symlinked_static_directory_index_escape(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    dist_dir = tmp_path / "dist"
    sub_dir = dist_dir / "sub"
    sub_dir.mkdir(parents=True)
    secret_path = tmp_path / "secret.html"
    secret_path.write_text("<!doctype html>secret", encoding="utf-8")
    try:
        (sub_dir / "index.html").symlink_to(secret_path)
    except (NotImplementedError, OSError) as exc:
        pytest.skip(f"symlink creation unsupported: {exc}")
    handler = type(
        "TestDashboardHandler",
        (DashboardHandler,),
        {"db_path": db_path, "static_dir": dist_dir},
    )

    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/sub")
        response = conn.getresponse()
        response.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 404


def test_dashboard_snapshot_includes_local_only_deck_visual(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values ('game-1', 'player-1', 12345, 'Mouse Mentor', 'Creature', 3)
            """
        )

    snapshot = dashboard_snapshot(db_path)
    deck = snapshot["decks"][0]

    assert deck["deck_visual"]["card_name"] == "Mouse Mentor"
    assert deck["deck_visual"]["card_id"] == 12345
    assert deck["deck_visual"]["type_category"] == "Creature"
    assert deck["deck_visual"]["image_url"] == (
        "https://api.scryfall.com/cards/named?fuzzy=Mouse%20Mentor&format=image&version=art_crop"
    )
    assert deck["deck_visual"]["source"] == "local_metadata"


def test_dashboard_snapshot_includes_stable_game_ids(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    snapshot = dashboard_snapshot(db_path)

    assert snapshot["draw_quality"][0]["game_id"] == "game-2"
    assert snapshot["recent"][0]["game_id"] == "game-2"


def test_dashboard_snapshot_supports_deck_and_format_filters(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into matches (id, session_id, format, queue, event_name)
            values ('match-2', 'session-1', 'Constructed_BestOf3', 'Ladder', 'Ladder')
            """
        )
        conn.execute(
            """
            insert into games (id, session_id, match_id, started_at, outcome, duration_seconds)
            values ('game-3', 'session-1', 'match-2', '2026-06-05T00:01:00', 'win', 200)
            """
        )
        conn.execute(
            """
            insert into participants (id, game_id, role, deck_name, went_first, mulligans)
            values ('player-3', 'game-3', 'player', 'Izzet Wizards', 1, 0)
            """
        )

    unfiltered = dashboard_snapshot(db_path)
    assert unfiltered["summary"]["games"] == 3
    assert unfiltered["filters"] == {"deck": None, "format": None, "days": None, "season": None, "since": None, "until": None}
    assert "Izzet Wizards" in unfiltered["filter_options"]["decks"]
    assert {"raw_format": "Play", "format_label": "Standard Best-of-1 (Unranked)"} in unfiltered[
        "filter_options"
    ]["formats"]

    by_deck = dashboard_snapshot(db_path, deck="Izzet Wizards")
    assert by_deck["summary"]["games"] == 1
    assert by_deck["summary"]["wins"] == 1
    assert [row["deck_name"] for row in by_deck["decks"]] == ["Izzet Wizards"]
    assert [row["game_id"] for row in by_deck["recent"]] == ["game-3"]
    # Filter options stay global so the UI can switch between decks.
    assert "Boros Mouse" in by_deck["filter_options"]["decks"]

    by_format = dashboard_snapshot(db_path, fmt="Play")
    assert by_format["summary"]["games"] == 2
    assert [row["raw_formats"] for row in by_format["formats"]] == ["Play"]
    assert [row["format_label"] for row in by_format["formats"]] == [
        "Standard Best-of-1 (Unranked)"
    ]

    combined = dashboard_snapshot(db_path, deck="Boros Mouse", fmt="Constructed_BestOf3")
    assert combined["summary"]["games"] == 0


def test_overview_formats_count_only_timed_games_in_the_selected_period(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE games SET started_at = '2026-06-05T00:00:00', duration_seconds = NULL "
            "WHERE id = 'game-2'"
        )
    row, = dashboard_snapshot(db_path, deck="Boros Mouse")["formats"]
    assert deck_detail(db_path, "Boros Mouse")["formats"] == [row]
    assert (row["games"], row["timed_games"], row["duration_seconds"]) == (2, 1, 240)
    row, = dashboard_snapshot(db_path, until="2026-06-04")["formats"]
    assert (row["games"], row["timed_games"], row["duration_seconds"]) == (1, 1, 240)
    row, = dashboard_snapshot(db_path, since="2026-06-05", fmt="Play")["formats"]
    assert (row["games"], row["timed_games"], row["duration_seconds"]) == (1, 0, None)


def test_overview_formats_keep_every_queue_before_grouping_sets(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for index in range(22):
            conn.execute(
                "INSERT INTO matches (id, session_id, format, best_of) VALUES (?, 'session-1', ?, 1)",
                (f"event-{index}", f"TestEvent_{index}_20260604"),
            )
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, started_at, outcome, duration_seconds) "
                "VALUES (?, 'session-1', ?, '2026-06-04T02:00:00', 'draw', 60)",
                (f"draw-{index}", f"event-{index}"),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, role, deck_name) "
                "VALUES (?, ?, 'player', 'Boros Mouse')",
                (f"draw-player-{index}", f"draw-{index}"),
            )
    rows = dashboard_snapshot(db_path)["formats"]
    assert len(rows) == 23
    assert deck_detail(db_path, "Boros Mouse")["formats"] == rows
    assert sum(row["games"] for row in rows) == 24
    assert sum(row["duration_seconds"] for row in rows) == 540 + 22 * 60


def test_dashboard_snapshot_groups_formats_and_excludes_jump_in(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into matches (id, session_id, format, queue, event_name, best_of)
            values (?, 'session-1', ?, ?, ?, ?)
            """,
            [
                ("match-mwm1", "MWM_SlowStart_20260602", "MWM_SlowStart_20260602", "MWM", 1),
                ("match-mwm2", "MWM_Brawl_20260623", "MWM_Brawl_20260623", "MWM", 1),
                ("match-ladder", "Ladder", "Ladder", "Ladder", 1),
                ("match-unknown", "Unknown", None, None, 1),
                ("match-jump", "Jump_In_MSH", "Jump_In_MSH", "Jump_In", 1),
                ("match-bo3", "TraditionalLadder", "TraditionalLadder", "TraditionalLadder", 3),
            ],
        )
        games = [
            ("game-mwm1", "match-mwm1", "2026-06-02T00:01:00", "win"),
            ("game-mwm2", "match-mwm2", "2026-06-23T00:01:00", "loss"),
            ("game-ladder", "match-ladder", "2026-06-24T00:01:00", "win"),
            ("game-unknown", "match-unknown", "2026-06-24T01:01:00", "loss"),
            ("game-jump", "match-jump", "2026-06-25T00:01:00", "win"),
            ("game-bo3a", "match-bo3", "2026-06-26T00:01:00", "win"),
            ("game-bo3b", "match-bo3", "2026-06-26T00:20:00", "win"),
        ]
        conn.executemany(
            """
            insert into games (id, session_id, match_id, started_at, outcome, duration_seconds)
            values (?, 'session-1', ?, ?, ?, 200)
            """,
            games,
        )
        conn.executemany(
            """
            insert into participants (id, game_id, role, deck_name, went_first, mulligans)
            values (?, ?, 'player', 'Boros Mouse', 1, 0)
            """,
            [(f"player-{game_id}", game_id) for game_id, *_ in games],
        )

    snapshot = dashboard_snapshot(db_path)

    # Jump In and Midweek Magic games are fully untracked.
    assert snapshot["summary"]["games"] == 6
    excluded = {"game-jump", "game-mwm1", "game-mwm2"}
    assert all(row["game_id"] not in excluded for row in snapshot["recent"])
    assert all(
        "Jump" not in opt["raw_format"] and "MWM" not in opt["raw_format"]
        for opt in snapshot["filter_options"]["formats"]
    )

    by_label = {row["format_label"]: row for row in snapshot["formats"]}
    # Missing metadata remains unknown rather than being assumed to be Play.
    assert by_label["Standard Best-of-1 (Unranked)"]["games"] == 2
    assert by_label["Standard Best-of-1 (Unranked)"]["raw_formats"] == "Play"
    assert by_label["Unknown"]["games"] == 1
    assert by_label["Unknown"]["raw_formats"] == "Unknown"
    assert by_label["Standard Best-of-1 (Ranked)"]["games"] == 1
    assert by_label["Standard Best-of-3 (Ranked)"]["games"] == 2
    assert all("Midweek Magic" not in label for label in by_label)
    assert snapshot["midweek_formats"] == []
    assert all(
        not normalize_match_format(option["raw_format"]).is_midweek
        for option in snapshot["filter_options"]["formats"]
    )

    # Matches section only reports Bo3 matches.
    assert [row["match_id"] for row in snapshot["matches"]] == ["match-bo3"]
    assert snapshot["matches"][0]["record"] == "2-0"
    assert snapshot["matches"][0]["format_label"] == "Standard Best-of-3 (Ranked)"

    # Ticked in Settings → Saved game modes, those games are history like any
    # other, and the page's cache fingerprint changes with the choice.
    from mtga_tracker import dashboard, settings

    before = dashboard._analytics_fingerprint(db_path)
    settings.save_tracked_modes({"jump_in": True, "midweek_magic": True})
    dashboard.note_tracking_changed()
    assert dashboard._analytics_fingerprint(db_path) != before
    shown = dashboard_snapshot(db_path)
    assert shown["summary"]["games"] == 9
    assert excluded <= {row["game_id"] for row in shown["recent"]}
    options = {opt["raw_format"]: opt for opt in shown["filter_options"]["formats"]}
    assert {"Jump_In_MSH", "MWM_SlowStart_20260602"} <= set(options)
    # The UI keeps Midweek Magic out of format lists unless a row says it is saved.
    assert options["MWM_SlowStart_20260602"]["saved_mode"] is True
    assert "saved_mode" not in options["Ladder"]
    midweek_rows = [row for row in shown["formats"] if "Midweek Magic" in row["format_label"]]
    assert midweek_rows and all(row["saved_mode"] for row in midweek_rows)


def test_dashboard_snapshot_days_filter_keeps_recent_games(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    from datetime import datetime, timedelta

    recent_started = (datetime.now() - timedelta(hours=1)).isoformat(timespec="seconds")
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into games (id, session_id, match_id, started_at, outcome, duration_seconds)
            values ('game-3', 'session-1', 'match-1', ?, 'win', 200)
            """,
            (recent_started,),
        )
        conn.execute(
            """
            insert into participants (id, game_id, role, deck_name, went_first, mulligans)
            values ('player-3', 'game-3', 'player', 'Boros Mouse', 1, 0)
            """
        )

    snapshot = dashboard_snapshot(db_path, days=7)
    assert snapshot["summary"]["games"] == 1
    assert snapshot["recent"][0]["game_id"] == "game-3"
    assert snapshot["filters"]["days"] == 7


def test_last_n_days_is_whole_calendar_days(tmp_path, monkeypatch):
    """ "Last 7 days" is today and the six days before it, from local
    midnight: a game stays in for its whole last day and leaves at midnight
    with the rest of that day, not seven times 24 hours after it started."""
    from datetime import datetime

    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)  # games at 00:01 and 00:10 on 2026-06-04
    pinned = _pin_now(dash, monkeypatch, datetime(2026, 6, 10, 0, 30, 0))

    def games(**filters):
        return [row["game_id"] for row in dash.all_games(db_path, **filters)["games"]]

    both = games()
    assert len(both) == 2
    # More than seven times 24 hours after both games, at any hour of the
    # seventh day:
    assert games(days=7) == both
    pinned.current = datetime(2026, 6, 10, 23, 59, 59)
    assert games(days=7) == both
    # The same games a From date of that first day gives.
    assert games(since="2026-06-04") == both
    snapshot = dash.dashboard_snapshot(db_path, days=7)
    by_date = dash.dashboard_snapshot(db_path, since="2026-06-04")
    assert snapshot["summary"] == by_date["summary"]
    assert snapshot["trend"] == dash.dashboard_snapshot(db_path, trend_days=7)["trend"]
    assert len(snapshot["trend"]) == 2

    pinned.current = datetime(2026, 6, 11, 0, 0, 0)
    assert games(days=7) == []
    assert games(days=8) == both

    # One day is today.
    pinned.current = datetime(2026, 6, 4, 23, 0, 0)
    assert games(days=1) == both
    pinned.current = datetime(2026, 6, 5, 0, 5, 0)
    assert games(days=1) == []
    assert games(days=2) == both


def test_dashboard_snapshot_includes_win_rate_trend(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    snapshot = dashboard_snapshot(db_path)

    assert [row["game_id"] for row in snapshot["trend"]] == ["game-1", "game-2"]
    assert snapshot["trend"][0]["outcome"] == "win"
    assert snapshot["trend"][1]["outcome"] == "loss"


def test_win_rate_trend_period_is_independent_of_overview_period(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    from datetime import datetime, timedelta

    recent_started = (datetime.now() - timedelta(hours=1)).isoformat(timespec="seconds")
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """insert into games (id, session_id, match_id, started_at, outcome)
               values ('game-recent', 'session-1', 'match-1', ?, 'win')""",
            (recent_started,),
        )
        conn.execute(
            """insert into participants (id, game_id, role, deck_name)
               values ('player-recent', 'game-recent', 'player', 'Boros Mouse')"""
        )

    week = dashboard_snapshot(db_path, days=90, trend_days=7)
    all_time = dashboard_snapshot(db_path, days=7, trend_days=0)

    assert [row["game_id"] for row in week["trend"]] == ["game-recent"]
    assert [row["game_id"] for row in all_time["trend"]] == ["game-1", "game-2", "game-recent"]
    assert all_time["summary"]["games"] == 1


def test_all_time_win_rate_trend_includes_more_than_200_games(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """insert into games (id, session_id, match_id, started_at, outcome)
               values (?, 'session-1', 'match-1', ?, 'win')""",
            [
                (f'older-{index}', f'2025-01-01T{index // 60:02d}:{index % 60:02d}:00')
                for index in range(201)
            ],
        )

    snapshot = dashboard_snapshot(db_path, trend_days=0)

    assert len(snapshot["trend"]) == 203
    assert snapshot["trend"][0]["started_at"].startswith("2025-01-01")


def test_game_count_trend_includes_rolling_history(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """insert into games (id, session_id, match_id, started_at, outcome)
               values (?, 'session-1', 'match-1', ?, 'win')""",
            [
                (f'extra-{index:02d}', f'2026-07-01T00:{index:02d}:00')
                for index in range(45)
            ],
        )

    snapshot = dashboard_snapshot(db_path, trend_games=10)

    assert len(snapshot["trend"]) == 39
    assert snapshot["trend"][0]["game_id"] == "extra-06"
    assert snapshot["trend"][-1]["game_id"] == "extra-44"


@pytest.mark.parametrize("disconnect", [BrokenPipeError, ConnectionResetError])
def test_sending_response_ignores_client_disconnect(disconnect):
    handler = SimpleNamespace(
        send_response=Mock(),
        send_header=Mock(),
        end_headers=Mock(),
        wfile=SimpleNamespace(write=Mock(side_effect=disconnect)),
        close_connection=False,
    )

    _send_bytes(handler, 200, b"snapshot", "application/json")

    assert handler.close_connection is True


def test_dashboard_handler_applies_snapshot_query_filters(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/snapshot?deck=Boros%20Mouse&format=Play&days=bogus")
        response = conn.getresponse()
        body = response.read().decode("utf-8")
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    payload = json.loads(body)
    assert payload["summary"]["games"] == 2
    assert payload["filters"] == {"deck": "Boros Mouse", "format": "Play", "days": None, "season": None, "since": None, "until": None}


def test_deck_bottomed_cards_count_copies_in_filtered_player_hands(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    assert "bottomed" not in deck_detail(db_path, "Boros Mouse")
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE games SET started_at = '2026-06-03T23:56:00' WHERE id = 'game-1'")
        conn.execute("UPDATE participants SET mulligans = 2 WHERE id = 'player-1'")
        conn.executemany(
            """
            INSERT INTO game_mulligan_hands (
                game_id, participant_id, hand_number, hand_position, display_name, bottomed
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 1, 1, "Thrown back", 0),
                ("game-1", "player-1", 3, 1, "Mountain (Land)", 1),
                ("game-1", "player-1", 3, 2, "Mountain", 1),
                ("game-1", "player-1", 3, 3, "Kept", 0),
                ("game-2", "player-2", 2, 1, "Shock", 1),
                ("game-2", "opponent-2", 2, 1, "Their card", 1),
            ],
        )
    assert deck_detail(db_path, "Boros Mouse")["bottomed"] == {
        "games": 2,
        "cards": [
            {"display_name": "Mountain", "copies": 2},
            {"display_name": "Shock", "copies": 1},
        ],
    }
    assert deck_detail(db_path, "Boros Mouse", since="2026-06-04")["bottomed"] == {
        "games": 1,
        "cards": [{"display_name": "Shock", "copies": 1}],
    }
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE game_mulligan_hands")
    assert "bottomed" not in deck_detail(db_path, "Boros Mouse")


def test_deck_detail_reports_cards_openers_and_mulligans(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count, drawn_count
            )
            values (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 11, "Mouse Mentor (Creature 2/1)", "Creature", 2, 0),
                ("game-1", "player-1", 13, "Stolen Dragon (Creature 5/5)", "Creature", 1, 0),
                ("game-2", "player-2", 11, "Mouse Mentor (Creature 2/1)", "Creature", 1, 0),
                ("game-2", "player-2", 12, "Mountain (Land)", "Land", 3, 0),
            ],
        )
        conn.execute(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, display_name, type_category, hand_position, copy_number
            )
            values ('game-2', 'player-2', 'Mountain', 'Land', 1, 1)
            """
        )
        # Visible draws are recorded under the clean card name in game_drawn_cards.
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category, draw_position, turn_number, copy_number
            )
            values ('game-2', 'player-2', 'Mouse Mentor', 'Creature', 1, 3, 1)
            """
        )

    detail = deck_detail(db_path, "Boros Mouse")

    assert detail["deck_name"] == "Boros Mouse"
    assert detail["summary"] == {"games": 2, "wins": 1, "losses": 1, "draws": 0, "win_rate": 50.0}
    assert detail["profile"]["avg_mulligans"] == 0.5
    assert detail["profile"]["on_play_pct"] == 50.0
    assert detail["profile"]["avg_duration_seconds"] == 270.0

    mentor = next(row for row in detail["card_performance"] if row["display_name"] == "Mouse Mentor")
    assert mentor["games_seen"] == 2
    assert mentor["times_played"] == 3
    assert mentor["times_drawn"] == 1
    assert mentor["win_rate_when_seen"] == 50.0
    assert "Stolen Dragon" not in {
        row["display_name"] for row in detail["card_performance"]
    }

    # game-1 opener has a Mountain (from the shared fixture); game-2 adds another.
    mountain = next(row for row in detail["opening_hands"] if row["display_name"] == "Mountain")
    assert mountain["games_in_opener"] == 2

    assert detail["mulligans"] == [
        {"mulligans": 0, "games": 1, "wins": 1, "losses": 0, "win_rate": 100.0},
        {"mulligans": 1, "games": 1, "wins": 0, "losses": 1, "win_rate": 0.0},
    ]
    assert [row["game_id"] for row in detail["recent"]] == ["game-2", "game-1"]
    assert detail["recent"][0]["play_draw"] == "On the draw"
    assert [row["game_id"] for row in detail["trend"]] == ["game-1", "game-2"]

    # Per-deck streaks (win then loss in the fixture -> longest 1 each).
    assert detail["streaks"]["longest_win"] == 1
    assert detail["streaks"]["longest_loss"] == 1
    assert detail["streaks"]["current"] == {"kind": "loss", "length": 1}


def test_deck_detail_uses_submitted_deck_for_card_performance_and_arena_export(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # This test pins its own submitted decklist; drop the shared fixture's.
        conn.execute("delete from game_deck_cards")
        conn.executemany(
            """
            insert into cards (id, arena_id, name, primary_type, first_seen_at)
            values (?, ?, ?, ?, '2026-07-27')
            """,
            [
                (21, 1001, "Mouse Mentor", "Creature"),
                (22, 1002, "Unholy Annex", "Enchantment"),
                (23, 1003, "Duress", "Sorcery"),
                (24, 1004, "Stolen Dragon", "Creature"),
                (25, None, "Unholy Annex // Ritual Chamber", "Enchantment"),
            ],
        )
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values (?, 'player-1', ?, ?, ?, 1)
            """,
            [
                ("game-1", 21, "Mouse Mentor (Creature 2/1)", "Creature"),
                ("game-1", 22, "Unholy Annex (Enchantment)", "Enchantment"),
                ("game-1", 24, "Stolen Dragon (Creature 5/5)", "Creature"),
            ],
        )
        conn.executemany(
            """
            insert into game_deck_cards (
                game_id, participant_id, card_id, arena_id, display_name,
                type_category, deck_zone, quantity
            )
            values ('game-1', 'player-1', ?, ?, ?, ?, ?, ?)
            """,
            [
                (21, 1001, "Mouse Mentor", "Creature", "deck", 4),
                (22, 1002, "Unholy Annex", "Enchantment", "deck", 1),
                (23, 1003, "Duress", "Sorcery", "sideboard", 2),
            ],
        )

    detail = deck_detail(db_path, "Boros Mouse")

    assert [row["display_name"] for row in detail["card_performance"]] == [
        "Mouse Mentor",
        "Unholy Annex",
    ]
    assert detail["deck_export"]["available"] is True
    assert detail["deck_export"]["main_deck"] == [
        {"display_name": "Mouse Mentor", "quantity": 4, "type_category": "Creature"},
        {
            "display_name": "Unholy Annex // Ritual Chamber",
            "quantity": 1,
            "type_category": "Enchantment",
        },
    ]
    assert detail["deck_export"]["sideboard"] == [
        {"display_name": "Duress", "quantity": 2, "type_category": "Sorcery"}
    ]
    assert detail["deck_export"]["text"] == (
        "About\n"
        "Name Boros Mouse\n"
        "\n"
        "Deck\n"
        "4 Mouse Mentor\n"
        "1 Unholy Annex // Ritual Chamber\n"
        "\n"
        "Sideboard\n"
        "2 Duress"
    )


def test_deck_detail_applies_format_filter_to_all_sections(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into matches (id, session_id, format, queue, event_name, best_of)
            values ('match-2', 'session-1', 'Constructed_BestOf3', 'Ladder', 'Ladder', 3)
            """
        )
        conn.execute(
            """
            insert into games (id, session_id, match_id, started_at, outcome, duration_seconds, total_turns)
            values ('game-3', 'session-1', 'match-2', '2026-06-05T00:01:00', 'win', 200, 9)
            """
        )
        conn.execute(
            """
            insert into participants (id, game_id, role, deck_name, went_first, mulligans)
            values ('player-3', 'game-3', 'player', 'Boros Mouse', 1, 0)
            """
        )
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 11, "Mouse Mentor (Creature 2/1)", "Creature", 2),
                ("game-3", "player-3", 12, "Ladder Specialist (Creature 2/2)", "Creature", 1),
            ],
        )
        conn.execute(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, display_name, type_category, hand_position, copy_number
            )
            values ('game-3', 'player-3', 'Ladder Specialist', 'Creature', 1, 1)
            """
        )
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category, draw_position, turn_number, copy_number
            )
            values ('game-3', 'player-3', 'Ladder Specialist', 'Creature', 1, 2, 1)
            """
        )

    detail = deck_detail(db_path, "Boros Mouse", fmt="Constructed_BestOf3")

    assert detail["summary"]["games"] == 1
    assert [row["raw_formats"] for row in detail["formats"]] == ["Constructed_BestOf3"]
    assert [row["format_label"] for row in detail["formats"]] == [
        "Standard Best-of-3 (Unranked)"
    ]
    assert [row["game_id"] for row in detail["recent"]] == ["game-3"]
    assert [row["game_id"] for row in detail["trend"]] == ["game-3"]
    assert [row["display_name"] for row in detail["card_performance"]] == ["Ladder Specialist"]
    assert [row["display_name"] for row in detail["opening_hands"]] == ["Ladder Specialist"]
    assert detail["card_performance"][0]["times_drawn"] == 1


def test_deck_last_played_comes_from_recorded_games(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    deck = dashboard_snapshot(db_path)["decks"][0]
    assert deck["deck_name"] == "Boros Mouse"
    assert deck["last_played"] == "2026-06-04T00:10:00"

    # The deck page's "Last played" describes the deck, not the page filters.
    filtered = deck_detail(db_path, "Boros Mouse", since="2026-06-04", until="2026-06-04")
    assert filtered["last_played"] == "2026-06-04T00:10:00"
    with sqlite3.connect(db_path) as conn:
        conn.execute("update games set started_at = '2026-06-05T09:00:00' where id = 'game-2'")
    assert deck_detail(db_path, "Boros Mouse", since="2026-06-04", until="2026-06-04")[
        "last_played"
    ] == "2026-06-05T09:00:00"


def test_deck_detail_rejects_unknown_deck(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    with pytest.raises(LookupError, match="No recorded games for deck"):
        deck_detail(db_path, "Missing Deck")


def test_game_detail_reports_header_cards_and_timeline(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values ('game-1', 'player-1', 101, 'Mouse Mentor (Creature 2/1)', 'Creature', 2)
            """
        )
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category,
                played_count, discarded_count, exiled_count
            )
            values ('game-1', 'opponent-1', 102, 'Graveyard Trespasser (Creature)', 'Creature', 1, 1, 1)
            """
        )

    detail = game_detail(db_path, "game-1")

    assert detail["game"]["game_id"] == "game-1"
    assert detail["game"]["outcome"] == "win"
    assert detail["game"]["outcome_reason"] == "opponent_conceded"
    assert detail["game"]["format_label"] == "Standard Best-of-1 (Unranked)"
    assert detail["game"]["best_of"] == 1
    assert detail["game"]["total_turns"] == 8
    assert detail["player"]["deck_name"] == "Boros Mouse"
    assert detail["player"]["went_first"] == 1
    assert detail["player"]["mulligans"] == 0
    assert detail["player"]["opening_hand_size"] == 7
    assert detail["player"]["ending_life"] == 12
    assert detail["opponent"]["ending_life"] == 0
    assert detail["opening_hand"] == [
        {"display_name": "Mountain", "type_category": "Land", "hand_position": 1, "copy_number": 1}
    ]
    assert detail["mulligan_hands"] == []
    assert detail["drawn"] == [
        {
            "display_name": "Llanowar Elves",
            "type_category": "Creature",
            "turn_number": 2,
            "draw_position": 1,
            "copy_number": 1,
            "source": None,
        }
    ]
    quality = detail["draw_quality"]
    assert quality["total_draws"] == 1
    assert quality["identified_draws"] == 1
    assert quality["land_draws"] == 0
    assert quality["land_draw_pct"] == 0.0
    assert quality["total_cards_seen"] == 2
    assert quality["opening_lands"] == 1
    assert quality["lands_seen"] == 1
    assert quality["land_seen_pct"] == 50.0
    assert quality["expected_land_rate"] == 40.0
    assert quality["expected_lands_seen"] == 0.8
    assert quality["flood_probability_pct"] == 64.4
    assert quality["screw_probability_pct"] == 84.4
    assert quality["longest_land_streak"] == 0
    assert quality["max_lands_in_eight"] is None
    assert quality["longest_low_land_drought"] == 1
    assert quality["low_land_drought_lands"] == 1
    assert quality["flood_reasons"] == []
    assert quality["is_flood"] is False
    assert quality["screw_reasons"] == []
    assert quality["is_screw"] is False
    assert detail["turn_timing"] == {
        "player": {"total_seconds": 60, "turns_timed": 2, "avg_seconds": 30.0},
        "opponent": {"total_seconds": 30, "turns_timed": 1, "avg_seconds": 30.0},
    }
    assert detail["turns"] == [
        {
            "turn_number": 1,
            "seat_id": 1,
            "started_at": None,
            "ended_at": None,
            "duration_seconds": 40,
            "timing_source": "live",
            "role": "player",
        },
        {
            "turn_number": 2,
            "seat_id": 2,
            "started_at": None,
            "ended_at": None,
            "duration_seconds": 30,
            "timing_source": "live",
            "role": "opponent",
        },
        {
            "turn_number": 3,
            "seat_id": 1,
            "started_at": None,
            "ended_at": None,
            "duration_seconds": 20,
            "timing_source": "estimated_header_events",
            "role": "player",
        },
    ]
    assert detail["cards_played"] == [
        {
            "display_name": "Mouse Mentor",
            "type_category": "Creature",
            "played_count": 2,
            "turns_played": [],
        }
    ]
    assert detail["opponent_cards"] == [
        {
            "display_name": "Graveyard Trespasser",
            "type_category": "Creature",
            "played_count": 1,
            "drawn_count": 0,
            "discarded_count": 1,
            "milled_count": 0,
            "exiled_count": 1,
            "turns_played": [],
            "first_seen_turn": None,
        }
    ]
    assert [row["event_type"] for row in detail["timeline"]] == ["turn", "damage"]
    damage_event = detail["timeline"][1]
    assert "".join(segment["text"] for segment in damage_event["text_segments"]) == damage_event["text"]
    assert [
        segment
        for segment in damage_event["text_segments"]
        if segment["kind"] == "card"
    ] == [
        {
            "kind": "card",
            "text": "Mouse Mentor",
            "card_name": "Mouse Mentor",
            "card_type": "Creature",
        },
        {
            "kind": "card",
            "text": "Graveyard Trespasser",
            "card_name": "Graveyard Trespasser",
            "card_type": "Creature",
        },
    ]
    plain_timeline_text = "".join(
        segment["text"]
        for segment in damage_event["text_segments"]
        if segment["kind"] == "text"
    )
    assert "[0:20]" in plain_timeline_text
    assert "(2/1)" in plain_timeline_text
    assert "(3/3)" in plain_timeline_text
    assert "[resolved]" in plain_timeline_text
    assert "[you]" in plain_timeline_text
    assert "[Skeleton Pirate]" in plain_timeline_text
    assert detail["life_curve"] == [
        {"turn_number": 1, "player_life": 20, "opponent_life": 20},
        {"turn_number": 4, "player_life": 12, "opponent_life": 0},
    ]


def test_game_detail_reports_played_and_revealed_turns(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category,
                played_count, drawn_count, milled_count
            )
            values (?, ?, NULL, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", "Mouse Mentor (Creature 2/1)", "Creature", 2, 0, 0),
                ("game-1", "player-1", "Mountain (Land)", "Land", 1, 0, 0),
                ("game-1", "opponent-1", "Lightning Helix (Instant)", "Instant", 2, 0, 0),
                # Never cast: revealed only through a mill.
                ("game-1", "opponent-1", "Duress (Sorcery)", "Sorcery", 0, 0, 1),
            ],
        )
        conn.executemany(
            """
            insert into game_events (
                session_id, match_id, game_id, event_time, elapsed_seconds, turn_number,
                phase, step, actor_role, event_type, text, player_life, opponent_life
            )
            values ('session-1', 'match-1', 'game-1', ?, ?, ?, NULL, NULL, ?, ?, ?, NULL, NULL)
            """,
            [
                ("2026-06-04T00:01:05", 5, 1, "player", "land", "[0:05] You: played [Mountain (Land)]"),
                (
                    "2026-06-04T00:01:20",
                    20,
                    3,
                    "player",
                    "cast",
                    "[0:20] You: cast [Mouse Mentor (Creature 2/1)]",
                ),
                (
                    "2026-06-04T00:01:40",
                    40,
                    4,
                    "opponent",
                    "cast",
                    "[0:40] Opponent: cast [Lightning Helix (Instant)] -> [Mouse Mentor (2/1)]",
                ),
                (
                    "2026-06-04T00:01:55",
                    55,
                    5,
                    "player",
                    "cast",
                    "[0:55] You: cast [Mouse Mentor (Creature 2/1)]",
                ),
                (
                    "2026-06-04T00:02:05",
                    65,
                    6,
                    "opponent",
                    "cast",
                    "[1:05] Opponent: cast [Lightning Helix (Instant)]",
                ),
                (
                    "2026-06-04T00:02:15",
                    75,
                    7,
                    "opponent",
                    "zone",
                    "[1:15] Opponent: [Duress] was milled",
                ),
            ],
        )

    detail = game_detail(db_path, "game-1")

    played = {row["display_name"]: row for row in detail["cards_played"]}
    # Every cast turn is listed, one entry per cast.
    assert played["Mouse Mentor"]["turns_played"] == [3, 5]
    assert played["Mountain"]["turns_played"] == [1]

    opponent = {row["display_name"]: row for row in detail["opponent_cards"]}
    # First reveal = the first cast, even though it was cast twice...
    assert opponent["Lightning Helix"]["first_seen_turn"] == 4
    # ...and zone events (mill/discard/exile) count as reveals too.
    assert opponent["Duress"]["first_seen_turn"] == 7
    # The opponent's Helix targeting Mouse Mentor must NOT credit the player's
    # Mouse Mentor with a turn-4 play (only the event's primary card counts).
    assert played["Mouse Mentor"]["turns_played"] == [3, 5]


def test_opponent_detail_reports_head_to_head_history(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    detail = opponent_detail(db_path, "opponent")

    assert detail["opponent_name"] == "Opponent"
    assert detail["summary"] == {
        "games": 2,
        "wins": 1,
        "losses": 1,
        "draws": 0,
        "win_rate": 50.0,
        # The fixture keeps both games under one match row; a 1–1 split is
        # neither a match win nor a match loss.
        "matches": 1,
        "match_wins": 0,
        "match_losses": 0,
    }
    assert [row["game_id"] for row in detail["games"]] == ["game-2", "game-1"]
    assert detail["games"][0]["deck_name"] == "Boros Mouse"
    assert detail["games"][0]["play_draw"] == "On the draw"
    assert detail["games"][0]["format_label"] == "Standard Best-of-1 (Unranked)"


def test_opponent_detail_rejects_unknown_name(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    with pytest.raises(LookupError, match="No recorded games against opponent"):
        opponent_detail(db_path, "Missing Opponent")


def test_card_detail_combines_split_card_name_variants(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into cards (name, primary_type, first_seen_at)
            values ('Unholy Annex // Ritual Chamber', 'Enchantment', '2026-06-04T00:00:00')
            """
        )
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, display_name, type_category, played_count, drawn_count
            )
            values (?, ?, ?, 'Enchantment', ?, ?)
            """,
            [
                ("game-1", "player-1", "Unholy Annex (Enchantment)", 2, 0),
                ("game-1", "player-1", "Unholy Annex // Ritual Chamber", 0, 1),
                ("game-2", "player-2", "Ritual Chamber (Enchantment)", 1, 0),
            ],
        )

    detail = card_detail(db_path, "Unholy Annex")

    # Door plays, half plays, and full-name draws all count as one card.
    assert detail["card_name"] == "Unholy Annex // Ritual Chamber"
    assert detail["all_usage"]["games_seen"] == 2
    assert detail["all_usage"]["total_played"] == 3
    assert detail["summary"]["games_seen"] == 2

    # Looking it up by the other half or the full name gives the same card.
    assert card_detail(db_path, "Ritual Chamber")["all_usage"]["total_played"] == 3
    assert (
        card_detail(db_path, "Unholy Annex // Ritual Chamber")["all_usage"]["total_played"] == 3
    )


def test_game_detail_reports_opponent_color_combo(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into cards (name, primary_type, color_identity, first_seen_at)
            values (?, ?, ?, '2026-06-04T00:00:00')
            """,
            [
                ("Steam Vents", "Land", "UR"),
                ("Lightning Strike", "Instant", "R"),
                ("Sleight of Hand", "Sorcery", "U"),
            ],
        )
        card_ids = {
            name: conn.execute("select id from cards where name = ?", (name,)).fetchone()[0]
            for name in ("Steam Vents", "Lightning Strike", "Sleight of Hand")
        }
        conn.executemany(
            """
            insert into game_card_summary (game_id, participant_id, card_id, display_name, type_category, played_count)
            values ('game-1', 'opponent-1', ?, ?, ?, 1)
            """,
            [
                (card_ids["Steam Vents"], "Steam Vents", "Land"),
                (card_ids["Lightning Strike"], "Lightning Strike (Instant)", "Instant"),
                (card_ids["Sleight of Hand"], "Sleight of Hand (Sorcery)", "Sorcery"),
            ],
        )

    detail = game_detail(db_path, "game-1")

    assert detail["opponent"]["colors"] == "UR"
    assert detail["opponent"]["color_label"] == "Izzet"

    snapshot = dashboard_snapshot(db_path)
    colors = {row["color_label"]: row for row in snapshot["opponent_colors"]}
    assert "Izzet" in colors
    assert colors["Izzet"]["games"] == 1


def test_brawl_opponent_colors_use_commander_even_without_revealed_cards(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE matches SET format = 'Brawl_Ladder' WHERE id = 'match-1'")
        conn.execute("UPDATE games SET total_turns = 0 WHERE id = 'game-1'")
        conn.executemany(
            "INSERT INTO cards (name, color_identity, first_seen_at) "
            "VALUES (?, ?, '2026-06-04T00:00:00')",
            [("Brawl Commander", "WBR"), ("Mountain", "R")],
        )
        commander_id = conn.execute(
            "SELECT id FROM cards WHERE name = 'Brawl Commander'"
        ).fetchone()[0]
        mountain_id = conn.execute(
            "SELECT id FROM cards WHERE name = 'Mountain'"
        ).fetchone()[0]
        conn.executemany(
            "INSERT INTO participant_commanders (participant_id, card_id, card_name) "
            "VALUES (?, ?, 'Brawl Commander')",
            [("opponent-1", commander_id), ("opponent-2", commander_id)],
        )
        conn.execute(
            "INSERT INTO game_card_summary "
            "(game_id, participant_id, card_id, display_name, type_category, played_count) "
            "VALUES ('game-2', 'opponent-2', ?, 'Mountain', 'Land', 1)",
            (mountain_id,),
        )

    snapshot = {row["game_id"]: row for row in dashboard_snapshot(db_path)["recent"]}
    deck_rows = {row["game_id"]: row for row in deck_detail(db_path, "Boros Mouse")["recent"]}
    history = {row["game_id"]: row for row in all_games(db_path)["games"]}
    for rows in (snapshot, deck_rows, history):
        assert rows["game-1"]["opp_colors"] == "WBR"
        assert rows["game-2"]["opp_colors"] == "WBR"

    assert game_detail(db_path, "game-1")["opponent"]["colors"] == "WBR"
    color_rows = {row["colors"]: row for row in dashboard_snapshot(db_path)["opponent_colors"]}
    assert color_rows["WBR"]["games"] == 2

    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM participant_commanders WHERE participant_id = 'opponent-2'")
    # Older games without a recorded commander still use revealed cards.
    missing_commander = {row["game_id"]: row for row in all_games(db_path)["games"]}
    assert missing_commander["game-2"]["opp_colors"] == "R"

    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE matches SET format = 'Play' WHERE id = 'match-1'")
    # Commander metadata must not change the colors of a non-Brawl game.
    ordinary = {row["game_id"]: row for row in all_games(db_path)["games"]}
    assert ordinary["game-1"]["opp_colors"] == ""
    assert ordinary["game-2"]["opp_colors"] == "R"


def test_game_detail_groups_mulligan_hands_in_order(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_mulligan_hands (
                game_id, participant_id, hand_number, hand_position,
                display_name, type_category, bottomed
            )
            values ('game-1', 'player-1', ?, ?, ?, ?, ?)
            """,
            [
                (1, 1, "Swamp", "Land", 0),
                (1, 2, "Duress", "Sorcery", 0),
                (2, 1, "Mountain", "Land", 0),
                (2, 2, "Lightning Strike", "Instant", 1),
            ],
        )

    detail = game_detail(db_path, "game-1")

    assert detail["mulligan_hands"] == [
        {
            "hand_number": 1,
            "cards": [
                {"hand_position": 1, "display_name": "Swamp", "type_category": "Land", "bottomed": False},
                {"hand_position": 2, "display_name": "Duress", "type_category": "Sorcery", "bottomed": False},
            ],
        },
        {
            "hand_number": 2,
            "cards": [
                {"hand_position": 1, "display_name": "Mountain", "type_category": "Land", "bottomed": False},
                {"hand_position": 2, "display_name": "Lightning Strike", "type_category": "Instant", "bottomed": True},
            ],
        },
    ]


def test_game_detail_gives_the_kept_hand_local_pictures_by_name(tmp_path, monkeypatch):
    from mtga_tracker import card_art

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, hand_position, copy_number, display_name, type_category
            )
            values ('game-1', 'player-1', 2, 1, 'Shock (Instant)', 'Instant')
            """
        )
    asked = []

    def images(arena_id=None, name=None):
        asked.append(name)
        url = None if name == "Mountain" else "https://cards.scryfall.io/normal/front/a/b/shock.jpg"
        return {"image_url": url, "art_url": None, "print": None}

    monkeypatch.setattr(card_art, "card_images", images)

    detail = game_detail(db_path, "game-1")

    # Keyed by the hand's own display name, looked up by the clean card name;
    # a card with no local picture is left out for the page to look up.
    assert asked[:2] == ["Mountain", "Shock"]
    assert detail["opening_hand_images"] == {
        "Shock (Instant)": "https://cards.scryfall.io/normal/front/a/b/shock.jpg"
    }


def test_game_detail_has_no_hand_pictures_key_when_none_is_known(tmp_path, monkeypatch):
    from mtga_tracker import card_art

    def images(arena_id=None, name=None):
        raise RuntimeError("no card data")

    monkeypatch.setattr(card_art, "card_images", images)

    detail = game_detail(_sample_dashboard_db(tmp_path), "game-1")

    assert "opening_hand_images" not in detail
    assert [row["display_name"] for row in detail["opening_hand"]] == ["Mountain"]


def test_game_detail_gives_the_deck_the_game_was_played_with(tmp_path, monkeypatch):
    from mtga_tracker import card_art

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # A second printing of Shock under its "(Type)" name merges with the first.
        conn.execute(
            """
            insert into game_deck_cards (
                game_id, participant_id, arena_id, display_name, type_category, deck_zone, quantity
            ) values ('game-1', 'player-1', 90005, 'Shock (Instant)', 'Instant', 'deck', 2)
            """
        )
        conn.execute(
            "insert into cards (name, first_seen_at, mana_cost, mana_value) "
            "values ('Mouse Mentor', '2026-06-04T00:00:00', '{R}{W}', 2)"
        )
    asked = []

    def images(arena_id=None, name=None):
        asked.append((arena_id, name))
        url = None if name == "Mountain" else f"https://cards.scryfall.io/normal/{arena_id}.jpg"
        return {"image_url": url, "art_url": None, "print": None}

    monkeypatch.setattr(card_art, "card_images", images)

    detail = game_detail(db_path, "game-1")

    assert detail["deck_cards"] == [
        {"display_name": "Mountain", "quantity": 24, "type_category": "Land", "deck_zone": "deck"},
        {
            "display_name": "Mouse Mentor",
            "quantity": 4,
            "type_category": "Creature",
            "deck_zone": "deck",
        },
        {"display_name": "Shock", "quantity": 34, "type_category": "Instant", "deck_zone": "deck"},
        {
            "display_name": "Sheltered by Ghosts",
            "quantity": 2,
            "type_category": "Enchantment",
            "deck_zone": "sideboard",
        },
    ]
    # Local pictures by the deck's names, looked up by Arena id; none for Mountain.
    assert detail["deck_card_images"] == {
        "Mouse Mentor": "https://cards.scryfall.io/normal/90002.jpg",
        "Shock": "https://cards.scryfall.io/normal/90003.jpg",
        "Sheltered by Ghosts": "https://cards.scryfall.io/normal/90004.jpg",
    }
    # The deck's names are in card_mana, so the page has their costs.
    assert detail["card_mana"]["Mouse Mentor"] == {"mana_cost": "{R}{W}", "mana_value": 2.0}


def test_game_detail_puts_the_brawl_commander_first_in_the_deck(tmp_path, monkeypatch):
    from mtga_tracker import card_art

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into cards (arena_id, name, primary_type, first_seen_at) "
            "values (95001, 'Test Commander', 'Creature', '2026-06-04T00:00:00')"
        )
        conn.execute(
            "INSERT INTO participant_commanders (participant_id, card_name) "
            "VALUES ('player-1', 'Test Commander')"
        )
    monkeypatch.setattr(
        card_art,
        "card_images",
        lambda arena_id=None, name=None: {
            "image_url": "https://cards.scryfall.io/normal/c.jpg" if arena_id == 95001 else None
        },
    )

    detail = game_detail(db_path, "game-1")

    assert detail["deck_cards"][0] == {
        "display_name": "Test Commander",
        "quantity": 1,
        "type_category": "Creature",
        "deck_zone": "commander",
    }
    assert [row["deck_zone"] for row in detail["deck_cards"]] == [
        "commander",
        "deck",
        "deck",
        "deck",
        "sideboard",
    ]
    assert detail["deck_card_images"] == {
        "Test Commander": "https://cards.scryfall.io/normal/c.jpg"
    }


def test_game_detail_has_no_deck_keys_without_a_decklist(tmp_path, monkeypatch):
    from mtga_tracker import card_art

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("delete from game_deck_cards where game_id = 'game-1'")
    monkeypatch.setattr(
        card_art,
        "card_images",
        lambda arena_id=None, name=None: {"image_url": "https://cards.scryfall.io/x.jpg"},
    )

    detail = game_detail(db_path, "game-1")

    assert "deck_cards" not in detail
    assert "deck_card_images" not in detail


def test_game_detail_marks_flood_when_over_half_of_draws_are_lands(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert or replace into game_participant_stats (game_id, participant_id, cards_drawn)
            values ('game-1', 'player-1', 6)
            """
        )
        conn.executemany(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category,
                draw_position, turn_number, copy_number
            ) values ('game-1', 'player-1', ?, 'Land', ?, ?, 1)
            """,
            [
                ("Plains", 2, 3),
                ("Mountain", 3, 4),
                ("Restless Anchorage", 4, 5),
                ("Swamp", 5, 6),
            ],
        )

    detail = game_detail(db_path, "game-1")

    quality = detail["draw_quality"]
    assert quality["total_draws"] == 6
    assert quality["identified_draws"] == 5
    assert quality["land_draws"] == 4
    assert quality["land_draw_pct"] == 66.7
    assert quality["total_cards_seen"] == 7
    assert quality["lands_seen"] == 5
    assert quality["longest_land_streak"] == 4
    assert "4 of 6 post-opening draws were lands" in quality["flood_reasons"]
    assert quality["is_flood"] is True
    recent_games = {
        row["game_id"]: row for row in dashboard_snapshot(db_path)["recent"]
    }
    assert recent_games["game-1"]["is_flood"] is True
    assert "4 of 6 post-opening draws were lands" in recent_games["game-1"]["flood_reasons"]


def test_game_detail_does_not_mark_exactly_half_land_draws_as_flood(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert or replace into game_participant_stats (game_id, participant_id, cards_drawn)
            values ('game-1', 'player-1', 2)
            """
        )
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category,
                draw_position, turn_number, copy_number
            ) values ('game-1', 'player-1', 'Plains', 'Land', 2, 3, 1)
            """
        )

    quality = game_detail(db_path, "game-1")["draw_quality"]

    assert quality["land_draw_pct"] == 50.0
    assert quality["is_flood"] is False


def test_game_detail_marks_three_nonland_draws_while_stuck_on_one_land_as_screw(
    tmp_path,
):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, display_name, type_category,
                hand_position, copy_number
            ) values ('game-1', 'player-1', ?, 'Creature', ?, 1)
            """,
            [(f"Opening Nonland {position}", position) for position in range(2, 8)],
        )
        conn.execute(
            """
            insert or replace into game_participant_stats (game_id, participant_id, cards_drawn)
            values ('game-1', 'player-1', 3)
            """
        )
        conn.executemany(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category,
                draw_position, turn_number, copy_number
            ) values ('game-1', 'player-1', ?, 'Creature', ?, ?, 1)
            """,
            [
                ("Second Nonland", 2, 4),
                ("Third Nonland", 3, 6),
            ],
        )

    quality = game_detail(db_path, "game-1")["draw_quality"]

    assert quality["opening_lands"] == 1
    assert quality["land_draws"] == 0
    assert quality["longest_low_land_drought"] == 3
    assert quality["low_land_drought_lands"] == 1
    assert quality["screw_probability_pct"] <= 10.0
    assert quality["is_screw"] is True
    assert "3 consecutive nonland draws while stuck on 1 land" in quality["screw_reasons"]

    recent_games = {
        row["game_id"]: row for row in dashboard_snapshot(db_path)["recent"]
    }
    assert recent_games["game-1"]["is_screw"] is True


def test_game_detail_does_not_treat_unidentified_draws_as_nonland_drought(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert or replace into game_participant_stats (game_id, participant_id, cards_drawn)
            values ('game-1', 'player-1', 3)
            """
        )

    quality = game_detail(db_path, "game-1")["draw_quality"]

    assert quality["identified_draws"] == 1
    assert quality["longest_low_land_drought"] == 1
    assert quality["screw_probability_pct"] is None
    assert quality["is_screw"] is False


def test_game_detail_adds_an_unusual_land_streak_to_a_high_land_count(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert or replace into game_participant_stats (game_id, participant_id, cards_drawn)
            values ('game-1', 'player-1', 10)
            """
        )
        conn.executemany(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category,
                draw_position, turn_number, copy_number
            ) values ('game-1', 'player-1', ?, 'Land', ?, ?, 1)
            """,
            [(f"Land {position}", position, position) for position in range(2, 7)],
        )

    quality = game_detail(db_path, "game-1")["draw_quality"]

    assert quality["land_draw_pct"] == 50.0
    assert quality["longest_land_streak"] == 5
    # 6 of 11 cards seen were lands (4.4 expected), and five in a row was a
    # 4% chance in 10 draws: the streak backs up the flood.
    assert quality["is_flood"] is True
    assert quality["is_land_streak"] is True
    assert "5 land draws in a row (about a 4% chance in 10 draws)" in quality["flood_reasons"]


def test_game_detail_does_not_call_a_likely_land_cluster_flood(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert or replace into game_participant_stats (game_id, participant_id, cards_drawn)
            values ('game-1', 'player-1', 20)
            """
        )
        conn.executemany(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category,
                draw_position, turn_number, copy_number
            ) values ('game-1', 'player-1', ?, 'Land', ?, ?, 1)
            """,
            [(f"Land {position}", position, position) for position in (2, 3, 5, 6, 8, 9)],
        )

    quality = game_detail(db_path, "game-1")["draw_quality"]

    assert quality["land_draw_pct"] == 30.0
    assert quality["longest_land_streak"] == 2
    assert quality["max_lands_in_eight"] == 6
    # 7 lands seen against 8.4 expected, and six lands in some 8 of 20 draws
    # is about a 23% chance: neither flood nor an unusual streak.
    assert quality["land_window_probability_pct"] == 22.9
    assert quality["is_flood"] is False
    assert quality["is_land_streak"] is False
    assert quality["flood_reasons"] == []


def test_game_detail_rejects_unknown_game(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    with pytest.raises(LookupError, match="No recorded game"):
        game_detail(db_path, "missing-game")


def test_dashboard_handler_serves_game_detail(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/game?id=game-1")
        response = conn.getresponse()
        body = response.read().decode("utf-8")

        conn.request("GET", "/api/game?id=missing-game")
        missing_response = conn.getresponse()
        missing_response.read()

        conn.request("GET", "/api/game")
        bad_response = conn.getresponse()
        bad_response.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    payload = json.loads(body)
    assert payload["game"]["game_id"] == "game-1"
    assert payload["timeline"][0]["text"] == "Turn 1 begins"
    assert missing_response.status == 404
    assert bad_response.status == 400


def test_card_detail_reports_summary_by_deck_and_opener_impact(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 11, "Mouse Mentor (Creature 2/1)", "Creature", 2),
                ("game-2", "player-2", 11, "Mouse Mentor (Creature 2/1)", "Creature", 1),
                ("game-1", "opponent-1", 11, "Mouse Mentor (Creature 2/1)", "Creature", 1),
            ],
        )
        conn.execute(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, display_name, type_category, hand_position, copy_number
            )
            values ('game-2', 'player-2', 'Mouse Mentor', 'Creature', 2, 1)
            """
        )
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category, draw_position, turn_number, copy_number
            )
            values ('game-2', 'player-2', 'Mouse Mentor', 'Creature', 2, 4, 1)
            """
        )

    detail = card_detail(db_path, "Mouse Mentor")

    assert detail["card_name"] == "Mouse Mentor"
    assert detail["summary"] == {
        "games_seen": 2,
        "total_played": 3,
        "wins": 1,
        "losses": 1,
        "win_rate": 50.0,
    }
    assert detail["all_usage"] == {
        "games_seen": 2,
        "total_played": 4,
        "player_games_seen": 2,
        "player_played": 3,
        "opponent_games_seen": 1,
        "opponent_played": 1,
    }
    assert detail["by_role"] == [
        {
            "role": "player",
            "side_label": "You",
            "games_seen": 2,
            "total_played": 3,
            "wins": 1,
            "losses": 1,
            "win_rate": 50.0,
        },
        {
            "role": "opponent",
            "side_label": "Opponent",
            "games_seen": 1,
            "total_played": 1,
            "wins": 1,
            "losses": 0,
            "win_rate": 100.0,
        },
    ]
    assert detail["opponent_impact"] == {
        "games": 1,
        "plays": 1,
        "wins": 1,
        "losses": 0,
        "win_rate": 100.0,
        "loss_rate": 0.0,
    }
    assert detail["by_deck"] == [
        {
            "deck_name": "Boros Mouse",
            "games_seen": 2,
            "total_played": 3,
            "wins": 1,
            "losses": 1,
            "win_rate": 50.0,
        }
    ]
    assert detail["opener_impact"] == {
        "games_in_opener": 1,
        "wins": 0,
        "losses": 1,
        "win_rate": 0.0,
        "times_drawn": 1,
    }
    assert detail["image_url"] == (
        "https://api.scryfall.com/cards/named?fuzzy=Mouse%20Mentor&format=image&version=art_crop"
    )


def test_card_detail_rejects_unknown_card(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    with pytest.raises(LookupError, match="No recorded card"):
        card_detail(db_path, "Missing Card")


def test_card_detail_supports_cards_seen_only_from_opponents(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, display_name, type_category, played_count
            ) values ('game-1', 'opponent-1', 'Opponent Tech', 'Instant', 2)
            """
        )

    detail = card_detail(db_path, "Opponent Tech")

    assert detail["summary"]["games_seen"] == 0
    assert detail["all_usage"]["games_seen"] == 1
    assert detail["all_usage"]["opponent_played"] == 2
    assert detail["opponent_impact"] == {
        "games": 1,
        "plays": 2,
        "wins": 1,
        "losses": 0,
        "win_rate": 100.0,
        "loss_rate": 0.0,
    }
    assert detail["by_deck"] == []


def test_card_detail_excludes_revealed_only_cards_from_opponent_impact(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, display_name, type_category,
                played_count, exiled_count
            ) values ('game-1', 'opponent-1', 'Revealed Tech', 'Instant', 0, 1)
            """
        )

    detail = card_detail(db_path, "Revealed Tech")

    assert detail["all_usage"]["games_seen"] == 1
    assert detail["all_usage"]["opponent_games_seen"] == 0
    assert detail["opponent_impact"] == {
        "games": 0,
        "plays": 0,
        "wins": 0,
        "losses": 0,
        "win_rate": None,
        "loss_rate": None,
    }


def test_card_search_finds_partial_names_and_ranks_prefixes(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, display_name, type_category, played_count
            ) values (?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", "Sheltered by Ghosts (Enchantment)", "Enchantment", 1),
                ("game-2", "player-2", "Sheltered by Ghosts (Enchantment)", "Enchantment", 2),
                ("game-1", "opponent-1", "Sheltered by Ghosts (Enchantment)", "Enchantment", 2),
                ("game-1", "player-1", "Ghost Vacuum (Artifact)", "Artifact", 1),
            ],
        )

    results = search_cards(db_path, "ghost")

    assert [row["card_name"] for row in results] == ["Ghost Vacuum", "Sheltered by Ghosts"]
    sheltered = results[1]
    assert sheltered["type_category"] == "Enchantment"
    assert sheltered["games_seen"] == 2
    assert sheltered["deck_count"] == 1
    assert sheltered["total_played"] == 5


def test_dashboard_handler_serves_card_search(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, display_name, type_category, played_count
            ) values ('game-1', 'player-1', 'Sheltered by Ghosts', 'Enchantment', 1)
            """
        )
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/cards?q=ghost&limit=5")
        response = conn.getresponse()
        body = json.loads(response.read().decode("utf-8"))

        conn.request("GET", "/api/cards")
        bad_response = conn.getresponse()
        bad_response.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    assert response.status == 200
    assert body[0]["card_name"] == "Sheltered by Ghosts"
    assert bad_response.status == 400


def test_dashboard_handler_serves_card_detail(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values ('game-1', 'player-1', 11, 'Mouse Mentor (Creature 2/1)', 'Creature', 2)
            """
        )
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/card?name=Mouse%20Mentor")
        response = conn.getresponse()
        body = response.read().decode("utf-8")

        conn.request("GET", "/api/card?name=Missing%20Card")
        missing_response = conn.getresponse()
        missing_response.read()

        conn.request("GET", "/api/card")
        bad_response = conn.getresponse()
        bad_response.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    payload = json.loads(body)
    assert payload["card_name"] == "Mouse Mentor"
    assert payload["summary"]["games_seen"] == 1
    assert missing_response.status == 404
    assert bad_response.status == 400


def test_dashboard_handler_serves_deck_detail(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/deck?name=Boros%20Mouse&format=Play")
        response = conn.getresponse()
        body = response.read().decode("utf-8")

        conn.request("GET", "/api/deck?name=Missing%20Deck")
        missing_response = conn.getresponse()
        missing_response.read()

        conn.request("GET", "/api/deck")
        bad_response = conn.getresponse()
        bad_response.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert response.status == 200
    payload = json.loads(body)
    assert payload["deck_name"] == "Boros Mouse"
    assert payload["summary"]["games"] == 2
    assert missing_response.status == 404
    assert bad_response.status == 400


def test_dashboard_snapshot_deck_visual_prefers_nonland_cards(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 1, "Mountain (Land)", "Land", 9),
                ("game-1", "player-1", 2, "Emberheart Challenger (Creature)", "Creature", 2),
            ],
        )

    snapshot = dashboard_snapshot(db_path)
    deck = snapshot["decks"][0]

    assert deck["deck_visual"]["card_name"] == "Emberheart Challenger"
    assert deck["deck_visual"]["type_category"] == "Creature"


def test_dashboard_snapshot_deck_visual_ranking_has_stable_tiebreakers(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into games (id, session_id, match_id, started_at, outcome, duration_seconds)
            values ('game-3', 'session-1', 'match-1', '2026-06-04T00:20:00', 'win', 180)
            """
        )
        conn.execute(
            """
            insert into participants (id, game_id, role, deck_name, went_first, mulligans)
            values ('player-3', 'game-3', 'player', 'Boros Mouse', 1, 0)
            """
        )
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            )
            values (?, ?, ?, 'Shared Mascot', ?, 2)
            """,
            [
                ("game-1", "player-1", 11111, "Creature"),
                ("game-2", "player-2", 99999, "Artifact"),
                ("game-3", "player-3", 88888, "Artifact"),
            ],
        )

    snapshot = dashboard_snapshot(db_path)
    deck = snapshot["decks"][0]

    assert deck["deck_visual"]["card_name"] == "Shared Mascot"
    assert deck["deck_visual"]["card_id"] == 88888
    assert deck["deck_visual"]["type_category"] == "Artifact"
    assert deck["deck_visual"]["source"] == "local_metadata"


def test_dashboard_snapshot_reports_combat_profiles(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    snapshot = dashboard_snapshot(db_path)

    combat_decks = snapshot["combat_decks"]
    assert len(combat_decks) == 1
    deck = combat_decks[0]
    assert deck["deck_name"] == "Boros Mouse"
    assert deck["games"] == 2
    assert deck["avg_damage_dealt"] == 14.5
    assert deck["avg_damage_taken"] == 12.0
    assert deck["avg_attack_steps"] == 3.0
    assert deck["attackers_per_attack"] == 2.17
    assert deck["attackers_lost"] == 3
    assert deck["blockers_lost"] == 3
    assert deck["trade_ratio"] == 1.0
    assert deck["aggression_profile"] == "Aggro"

    split = {row["split"]: row for row in snapshot["combat_split"]}
    assert split["Wins"]["avg_damage_dealt"] == 20.0
    assert split["Losses"]["avg_damage_dealt"] == 9.0
    assert split["Losses"]["avg_cards_denied"] == 5.0
    assert split["Wins"]["avg_duration_seconds"] == 240
    assert split["Losses"]["avg_duration_seconds"] == 300


def test_deck_detail_includes_combat_profile(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    detail = deck_detail(db_path, "Boros Mouse")

    profile = detail["combat_profile"]
    assert profile is not None
    assert profile["deck_name"] == "Boros Mouse"
    assert profile["avg_damage_dealt"] == 14.5


def test_game_detail_includes_participant_stats(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    detail = game_detail(db_path, "game-1")

    stats = detail["participant_stats"]
    assert [row["role"] for row in stats] == ["player", "opponent"]
    assert stats[0]["damage_dealt"] == 20
    assert stats[0]["damage_taken"] == 6
    assert stats[1]["damage_dealt"] == 8


def test_deck_detail_reports_composition_and_versions(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    detail = deck_detail(db_path, "Boros Mouse")

    composition = {row["display_name"]: row for row in detail["composition"]}
    mountain = composition["Mountain"]
    assert mountain["games_in_deck"] == 2
    assert mountain["games_seen"] == 1
    assert mountain["times_seen"] == 1
    # game-1 saw 2 cards from a 60-card deck: expected 2*24/60 = 0.8
    assert mountain["expected_seen"] == 0.8
    assert mountain["games_seen_multiple"] == 0
    assert mountain["multiple_pct"] == 0.0
    assert mountain["win_rate_when_seen"] == 100.0
    assert mountain["win_rate_when_not_seen"] == 0.0

    # game-2 is the match's post-board game: its swaps are no new version,
    # and it counts under game 1's.
    versions = detail["versions"]
    assert len(versions) == 1
    assert versions[0]["games"] == 2
    assert versions[0]["wins"] == 1
    assert versions[0]["losses"] == 1
    assert versions[0]["added"] == [] and versions[0]["removed"] == []
    assert composition["Mouse Mentor"]["copies"] == 4
    assert composition["Sheltered by Ghosts"]["post_board_only"] is True
    assert "post_board_only" not in mountain

    sideboard = detail["sideboard"]
    assert sideboard is not None
    assert sideboard["matches"] == 1
    assert sideboard["game_one"]["wins"] == 1
    assert sideboard["post_board"]["losses"] == 1
    assert sideboard["boarded_in"][0]["display_name"] == "Sheltered by Ghosts"

    swaps = {row["display_name"]: row for row in sideboard["swaps"]}
    assert swaps["Sheltered by Ghosts"]["boarded_in"] == 2
    assert swaps["Sheltered by Ghosts"]["boarded_out"] == 0
    assert swaps["Sheltered by Ghosts"]["games_in"] == 1
    assert swaps["Sheltered by Ghosts"]["losses_in"] == 1
    assert swaps["Sheltered by Ghosts"]["win_rate_in"] == 0.0
    assert swaps["Mouse Mentor"]["boarded_out"] == 2
    assert swaps["Mouse Mentor"]["boarded_in"] == 0


def test_dashboard_snapshot_reports_mana_readiness(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # game-1: opening Mountain (1 land) + no land draws by turn 2 -> behind.
        # Give game-2 an opening hand with two lands and a land drawn on turn 2.
        conn.executemany(
            """
            insert into game_opening_hand_cards (
                game_id, participant_id, display_name, type_category, hand_position, copy_number
            ) values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-2", "player-2", "Mountain", "Land", 1, 1),
                ("game-2", "player-2", "Mountain", "Land", 2, 2),
                ("game-2", "player-2", "Shock", "Instant", 3, 1),
            ],
        )
        conn.execute(
            """
            insert into game_drawn_cards (
                game_id, participant_id, display_name, type_category, draw_position, turn_number, copy_number
            ) values ('game-2', 'player-2', 'Mountain', 'Land', 1, 2, 3)
            """
        )

    snapshot = dashboard_snapshot(db_path)

    readiness = {row["threshold"]: row for row in snapshot["mana_readiness"]}
    two = readiness[2]
    assert two["games"] == 2
    # game-1 has 1 land by turn 2 (behind, a win); game-2 has 3 (on time, a loss).
    assert two["on_time_games"] == 1
    assert two["on_time_pct"] == 50.0
    assert two["on_time_win_rate"] == 0.0
    assert two["behind_win_rate"] == 100.0


def test_dashboard_snapshot_counts_bo3_matches_once_and_splits_ranked(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into matches (id, session_id, format, queue, event_name, best_of) values (?, 'session-1', ?, ?, ?, ?)",
            [
                ("match-bo3", "Traditional_Ladder", "Traditional_Ladder", "Traditional_Ladder", 3),
                ("match-brawl", "Brawl_Ladder", "Brawl_Ladder", "Brawl_Ladder", 1),
            ],
        )
        games = [
            # Ranked Bo3 that went 2-1: one ranked match win, not three results.
            ("game-b1", "match-bo3", "2026-06-05T00:01:00", "win"),
            ("game-b2", "match-bo3", "2026-06-05T00:10:00", "loss"),
            ("game-b3", "match-bo3", "2026-06-05T00:20:00", "win"),
            # Ranked Brawl moves the same constructed rank as other ladder queues.
            ("game-br", "match-brawl", "2026-06-05T01:00:00", "win"),
        ]
        for game_id, match_id, started, outcome in games:
            conn.execute(
                """
                insert into games (id, session_id, match_id, game_number, started_at, outcome,
                                   duration_seconds, total_turns, player_turns, opponent_turns)
                values (?, 'session-1', ?, 1, ?, ?, 300, 10, 5, 5)
                """,
                (game_id, match_id, started, outcome),
            )
            conn.execute(
                """
                insert into participants (id, game_id, seat_id, role, display_name, deck_name,
                                          went_first, mulligans, opening_hand_size, starting_life, ending_life)
                values (?, ?, 1, 'player', 'Tapps', 'Boros Mouse', 1, 0, 7, 20, 12)
                """,
                (f"p-{game_id}", game_id),
            )

    snapshot = dashboard_snapshot(db_path)

    # Combined: 2 fixture Bo1 games (1-1) + Bo3 match (one win) + brawl win.
    match_summary = snapshot["match_summary"]
    assert match_summary["matches"] == 4
    assert match_summary["wins"] == 3
    assert match_summary["losses"] == 1
    assert match_summary["win_rate"] == 75.0
    # win, loss (fixture) then Bo3 win + brawl win back-to-back.
    assert match_summary["longest_win"] == 2
    assert match_summary["longest_loss"] == 1

    # Constructed ranked counts the Bo3 match once and Competitive Brawl once.
    ranked = snapshot["ranked_summary"]
    assert ranked == {
        "matches": 2,
        "wins": 2,
        "losses": 0,
        "win_rate": 100.0,
        "longest_win": 2,
        "longest_loss": 0,
    }


def test_dashboard_snapshot_splits_ranked_stats_by_season(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values ('match-l1', 'session-1', 'Ladder', 'Ladder', 'Ladder', 1)"
        )
        games = [
            # Season 92: one win (fixture itself carries seasons 90/91).
            ("game-s5", "2026-07-10T10:00:00", "win"),
            # Season 93: a win and a loss.
            ("game-s6a", "2026-08-10T10:00:00", "win"),
            ("game-s6b", "2026-08-11T10:00:00", "loss"),
        ]
        for game_id, started, outcome in games:
            conn.execute(
                """
                insert into games (id, session_id, match_id, game_number, started_at, outcome,
                                   duration_seconds, total_turns, player_turns, opponent_turns)
                values (?, 'session-1', 'match-l1', 1, ?, ?, 300, 10, 5, 5)
                """,
                (game_id, started, outcome),
            )
            conn.execute(
                """
                insert into participants (id, game_id, seat_id, role, display_name, deck_name,
                                          went_first, mulligans, opening_hand_size, starting_life, ending_life)
                values (?, ?, 1, 'player', 'Tapps', 'Boros Mouse', 1, 0, 7, 20, 12)
                """,
                (f"p-{game_id}", game_id),
            )
        conn.executemany(
            """
            insert into rank_snapshots (session_id, game_id, captured_at, season_ordinal,
                                        rank_format, rank_class, rank_level, rank_step, rank_steps)
            values ('session-1', ?, ?, ?, 'constructed', 'Gold', 4, 2, 6)
            """,
            [
                ("game-s5", "2026-07-10T10:05:00", 92),
                ("game-s6a", "2026-08-10T10:05:00", 93),
                ("game-s6b", "2026-08-11T10:05:00", 93),
            ],
        )

    latest = dashboard_snapshot(db_path)
    # Lifetime spans both seasons; the season row defaults to the latest (93).
    assert latest["ranked_summary"]["matches"] == 3
    season6 = latest["ranked_season_summary"]
    assert season6["season_ordinal"] == 93
    assert (season6["wins"], season6["losses"]) == (1, 1)

    season5 = dashboard_snapshot(db_path, season=92)["ranked_season_summary"]
    assert season5["season_ordinal"] == 92
    assert (season5["wins"], season5["losses"]) == (1, 0)


def test_ranked_brawl_matches_count_in_constructed_season_stats(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for index, (fmt, outcome) in enumerate(
            [
                ("Brawl_Ladder", "win"),
                ("Play_Brawl_Historic", "loss"),
                ("Brawl_Ladder", "win"),
                ("Brawl_Ladder", "loss"),
            ],
            start=1,
        ):
            match_id = f"brawl-match-{index}"
            game_id = f"brawl-game-{index}"
            started = f"2026-09-22T16:{index:02d}:00"
            conn.execute(
                "INSERT INTO matches (id, session_id, format, queue, event_name, best_of) "
                "VALUES (?, 'session-1', ?, ?, ?, 1)",
                (match_id, fmt, fmt, fmt),
            )
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, game_number, started_at, outcome) "
                "VALUES (?, 'session-1', ?, 1, ?, ?)",
                (game_id, match_id, started, outcome),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, role, deck_name) "
                "VALUES (?, ?, 'player', 'Brawl Deck')",
                (f"brawl-player-{index}", game_id),
            )
        conn.execute(
            "INSERT INTO rank_snapshots "
            "(session_id, match_id, game_id, captured_at, season_ordinal, rank_format, "
            "rank_class, rank_level, rank_step, rank_steps, matches_won, matches_lost) "
            "VALUES ('session-1', 'brawl-match-4', 'brawl-game-4', "
            "'2026-09-22T16:05:00', 93, 'constructed', 'Diamond', 3, 2, 6, 98, 72)"
        )

    snapshot = dashboard_snapshot(db_path)

    assert snapshot["rank_progress"][-1]["rank_label"] == "Diamond 3 (2/6)"
    assert snapshot["ranked_summary"] == {
        "matches": 3,
        "wins": 2,
        "losses": 1,
        "win_rate": 66.7,
        "longest_win": 2,
        "longest_loss": 1,
    }
    assert snapshot["ranked_season_summary"] == {
        **snapshot["ranked_summary"],
        "season_ordinal": 93,
    }


def test_card_detail_reports_multiplicity(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values ('game-1', 'player-1', NULL, 'Mountain', 'Land', 1)
            """
        )

    detail = card_detail(db_path, "Mountain")

    multiplicity = detail["multiplicity"]
    # Mountain is in both games' decklists (24 copies each).
    assert multiplicity["games"] == 2
    buckets = {row["copies_seen"]: row for row in multiplicity["buckets"]}
    # game-2 never saw it; game-1 saw one copy in the opener.
    assert buckets[0]["games"] == 1
    assert buckets[1]["games"] == 1
    assert buckets[1]["pct_of_games"] == 50.0
    assert buckets[1]["win_rate"] == 100.0
    assert buckets[1]["expected_pct_at_least"] is not None
    # Buckets 2–4+ are always emitted (even at zero games) so the expected
    # percentages for rare multiples stay visible.
    for key in (2, 3, 4):
        assert buckets[key]["games"] == 0
        assert buckets[key]["win_rate"] is None
        assert buckets[key]["expected_pct_at_least"] is not None
    assert buckets[4]["label"] == "4+"


def test_card_detail_reports_opponent_multiplicity(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category,
                played_count, drawn_count
            ) values (?, ?, NULL, 'Lightning Helix', 'Instant', ?, ?)
            """,
            [
                # game-1 (a win for the player): opponent resolved it 3 times.
                ("game-1", "opponent-1", 3, 0),
                # game-2 (a loss): one copy, visible as both a draw and a cast
                # (max, not sum, so it still counts as one copy).
                ("game-2", "opponent-2", 1, 1),
            ],
        )

    detail = card_detail(db_path, "Lightning Helix")

    opp = detail["opponent_multiplicity"]
    assert opp["games"] == 2
    buckets = {row["copies_seen"]: row for row in opp["buckets"]}
    assert set(buckets) == {1, 2, 3, 4}
    assert buckets[3]["games"] == 1
    assert buckets[3]["win_rate"] == 100.0
    assert buckets[3]["pct_at_least"] == 50.0
    assert buckets[1]["games"] == 1
    assert buckets[1]["win_rate"] == 0.0
    assert buckets[1]["pct_at_least"] == 100.0
    assert buckets[2]["games"] == 0
    assert buckets[2]["win_rate"] is None
    # At-least is cumulative over higher buckets even through empty ones.
    assert buckets[2]["pct_at_least"] == 50.0
    assert buckets[4]["games"] == 0
    assert buckets[4]["label"] == "4+"
    # No decklist knowledge for opponents: expectation is always absent.
    assert all(row["expected_pct_at_least"] is None for row in opp["buckets"])
    # Player-side multiplicity has no data for this card.
    assert detail["multiplicity"]["games"] == 0


def test_dashboard_snapshot_reports_schedule_fatigue_and_streaks(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    snapshot = dashboard_snapshot(db_path)

    weekdays = snapshot["schedule"]["by_weekday"]
    assert sum(row["games"] for row in weekdays) == 2
    assert all("label" in row for row in weekdays)
    time_buckets = snapshot["schedule"]["by_time_of_day"]
    assert sum(row["games"] for row in time_buckets) == 2

    fatigue = snapshot["fatigue"]
    assert fatigue[0]["label"] == "Games 1–4"
    assert fatigue[0]["games"] == 2

    streaks = snapshot["streaks"]
    assert streaks["games"] == 2
    assert streaks["longest_win"] == 1
    assert streaks["longest_loss"] == 1
    assert streaks["current"] == {"kind": "loss", "length": 1}

    reasons = {row["reason"]: row for row in snapshot["outcome_reasons"]}
    assert reasons["opponent_conceded"]["wins"] == 1

    # Bo1 games count individually at match level too.
    match_summary = snapshot["match_summary"]
    assert match_summary == {
        "matches": 2,
        "wins": 1,
        "losses": 1,
        "win_rate": 50.0,
        "longest_win": 1,
        "longest_loss": 1,
    }
    # The fixture's Play queue is unranked, so the ranked slice is empty.
    assert snapshot["ranked_summary"]["matches"] == 0

    opener = {row["lands"]: row for row in snapshot["opener_lands"]}
    # game-1 kept a 1-land opener and won; game-2 has no recorded opener rows
    # in the shared fixture, so only games with opener data are counted.
    assert opener[1]["games"] == 1
    assert opener[1]["win_rate"] == 100.0


def test_dashboard_snapshot_supports_rank_season_selection(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into rank_snapshots (
                session_id, captured_at, season_ordinal, rank_format,
                rank_class, rank_level, rank_step, rank_steps, raw_step
            ) values ('session-1', '2026-05-01T00:00:00', 90, 'constructed', 'Gold', 2, 1, 6, 1)
            """
        )

    latest = dashboard_snapshot(db_path)
    assert latest["filter_options"]["rank_seasons"] == [91, 90]
    assert all(row["season_ordinal"] == 91 for row in latest["rank_progress"])

    previous = dashboard_snapshot(db_path, season=90)
    assert previous["filters"]["season"] == 90
    assert all(row["season_ordinal"] == 90 for row in previous["rank_progress"])
    assert previous["rank_progress"][0]["rank_class"] == "Gold"


def test_dashboard_snapshot_reports_opponent_threats_and_matchups(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, NULL, ?, ?, ?)
            """,
            [
                ("game-1", "opponent-1", "Graveyard Trespasser (Creature 3/3)", "Creature", 1),
                ("game-2", "opponent-2", "Graveyard Trespasser (Creature 3/3)", "Creature", 2),
            ],
        )
        conn.execute(
            "update participants set deck_archetype = 'Dimir Midrange' where id = 'opponent-2'"
        )

    snapshot = dashboard_snapshot(db_path)

    threats = snapshot["opponent_threats"]
    assert threats[0]["display_name"] == "Graveyard Trespasser"
    assert threats[0]["games"] == 2
    assert threats[0]["plays"] == 3
    assert threats[0]["loss_rate"] == 50.0

    matchups = {(row["deck_name"], row["opponent_deck"]): row for row in snapshot["matchups"]}
    assert matchups[("Boros Mouse", "Dimir Midrange")]["losses"] == 1
    assert matchups[("Boros Mouse", None)]["wins"] == 1


def test_dashboard_snapshot_matchups_without_names_are_one_not_named_row(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    snapshot = dashboard_snapshot(db_path)

    # The fixture's match is a Bo1, so neither game counts in the Bo3 split.
    assert snapshot["matchups"] == [_matchup("Boros Mouse", None, 2, 1, 1, 50.0)]


def test_dashboard_snapshot_supports_custom_date_range(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    # Both fixture games start on 2026-06-04.
    inside = dashboard_snapshot(db_path, since="2026-06-04", until="2026-06-04")
    assert inside["summary"]["games"] == 2

    before = dashboard_snapshot(db_path, until="2026-06-03")
    assert before["summary"]["games"] == 0

    after = dashboard_snapshot(db_path, since="2026-06-05")
    assert after["summary"]["games"] == 0


def test_card_and_opponent_details_honor_filters(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, NULL, 'Mountain', 'Land', 1)
            """,
            [("game-1", "player-1"), ("game-2", "player-2")],
        )

    unfiltered = card_detail(db_path, "Mountain")
    assert unfiltered["summary"]["games_seen"] == 2

    filtered = card_detail(db_path, "Mountain", until="2026-06-04")
    assert filtered["summary"]["games_seen"] == 2

    # No games in range -> the card lookup itself 404s.
    try:
        card_detail(db_path, "Mountain", since="2026-06-05")
        raised = False
    except LookupError:
        raised = True
    assert raised

    opponent = opponent_detail(db_path, "Opponent")
    assert opponent["summary"]["games"] == 2

    try:
        opponent_detail(db_path, "Opponent", since="2026-06-05")
        opponent_raised = False
    except LookupError:
        opponent_raised = True
    assert opponent_raised


def test_global_search_returns_cards_decks_and_opponents(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values ('game-1', 'player-1', NULL, 'Mouse Mentor (Creature 2/1)', 'Creature', 1)
            """
        )
        conn.execute("update participants set display_name = 'MouseFan#12345' where id = 'opponent-1'")

    result = global_search(db_path, "Mouse")

    assert any(card["card_name"] == "Mouse Mentor" for card in result["cards"])
    assert result["decks"][0]["deck_name"] == "Boros Mouse"
    assert result["decks"][0]["games"] == 2
    assert result["opponents"][0]["display_name"] == "MouseFan#12345"


def test_search_endpoint_serves_global_results(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/api/search?q=Boros")
        response = conn.getresponse()
        assert response.status == 200
        payload = json.loads(response.read().decode("utf-8"))
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()
    assert payload["decks"][0]["deck_name"] == "Boros Mouse"
    assert "cards" in payload and "opponents" in payload


def test_game_annotation_round_trip(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    saved = save_game_annotation(db_path, "game-1", note="Misplayed turn 4", tags=["misplay", "flood"])
    assert saved == {"game_id": "game-1", "note": "Misplayed turn 4", "tags": ["misplay", "flood"]}

    detail = game_detail(db_path, "game-1")
    assert detail["annotation"]["note"] == "Misplayed turn 4"
    assert detail["annotation"]["tags"] == ["misplay", "flood"]

    # Clearing removes the row.
    save_game_annotation(db_path, "game-1", note="", tags=[])
    assert game_annotation(db_path, "game-1")["note"] == ""

    try:
        save_game_annotation(db_path, "missing-game", note="x")
        raised = False
    except LookupError:
        raised = True
    assert raised


def test_annotation_post_endpoint(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        body = json.dumps({"game_id": "game-1", "note": "great game", "tags": ["fun"]})
        conn.request("POST", "/api/game/annotation", body=body, headers={"Content-Type": "application/json"})
        response = conn.getresponse()
        assert response.status == 200
        payload = json.loads(response.read().decode("utf-8"))

        conn.request("POST", "/api/game/annotation", body="{}", headers={"Content-Type": "application/json"})
        bad = conn.getresponse()
        bad_status = bad.status
        bad.read()
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()
    assert payload["note"] == "great game"
    # The note alone is saved: tags became review reasons (review_tags.py).
    assert payload["tags"] == []
    assert bad_status == 400


def test_audit_endpoint_reports_findings(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    report = audit_report(db_path)

    assert "findings" in report and "total" in report and "by_code" in report
    assert report["total"] == len(report["findings"])


def test_audit_report_works_while_a_writer_holds_the_lock(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    writer = sqlite3.connect(db_path)
    writer.execute("BEGIN IMMEDIATE")
    try:
        report = audit_report(db_path)
    finally:
        writer.rollback()
        writer.close()
    assert "findings" in report


def test_all_games_returns_full_history_with_flags(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)

    result = all_games(db_path)

    assert result["total"] == 2
    rows = {row["game_id"]: row for row in result["games"]}
    assert rows["game-1"]["deck_name"] == "Boros Mouse"
    assert rows["game-1"]["format_label"] == "Standard Best-of-1 (Unranked)"
    assert rows["game-1"]["match_wins"] == 1
    assert rows["game-1"]["match_losses"] == 1
    assert "is_flood" in rows["game-1"] and "is_screw" in rows["game-1"]
    assert rows["game-1"]["cards_seen"] == 2

    filtered = all_games(db_path, since="2026-06-05")
    assert filtered["total"] == 0


def test_game_detail_timeline_not_truncated_for_long_games(tmp_path):
    """A 35-turn grind produced 667 events; the old LIMIT 500 silently cut the
    timeline (and life curve) after mid-game. Long games must return complete."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("DELETE FROM game_events WHERE game_id = 'game-1'")
        rows = []
        for index in range(700):
            turn = index // 20 + 1
            rows.append(
                (
                    "session-1",
                    "match-1",
                    "game-1",
                    f"2026-06-04T00:{index // 60:02d}:{index % 60:02d}",
                    index,
                    turn,
                    "main",
                    "main",
                    "player",
                    "cast" if index % 3 else "turn",
                    f"Event {index}",
                    20,
                    20,
                )
            )
        conn.executemany(
            """
            insert into game_events (
                session_id, match_id, game_id, event_time, elapsed_seconds, turn_number,
                phase, step, actor_role, event_type, text, player_life, opponent_life
            )
            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )

    detail = game_detail(db_path, "game-1")

    assert len(detail["timeline"]) == 700
    assert detail["timeline"][-1]["turn_number"] == 35
    assert detail["timeline"][-1]["text"] == "Event 699"


def test_game_detail_reports_bo3_match_games(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE matches SET best_of = 3 WHERE id = 'match-1'")

    detail = game_detail(db_path, "game-1")

    match_games = detail["match_games"]
    assert [row["game_id"] for row in match_games] == ["game-1", "game-2"]
    assert [row["outcome"] for row in match_games] == ["win", "loss"]
    assert match_games[1]["game_number"] == 2
    assert match_games[1]["total_turns"] == 10


def test_game_detail_bo1_single_game_has_no_match_games(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            insert into matches (id, session_id, format, best_of)
            values ('match-9', 'session-1', 'Play', 1)
            """
        )
        conn.execute(
            """
            insert into games (id, session_id, match_id, game_number, started_at, outcome)
            values ('game-9', 'session-1', 'match-9', 1, '2026-06-06T00:01:00', 'win')
            """
        )
        conn.execute(
            """
            insert into participants (id, game_id, role, deck_name)
            values ('player-9', 'game-9', 'player', 'Boros Mouse')
            """
        )
        conn.execute(
            """
            insert into participants (id, game_id, role)
            values ('opponent-9', 'game-9', 'opponent')
            """
        )
    detail = game_detail(db_path, "game-9")
    assert detail["match_games"] == []


def test_snapshot_recent_rows_carry_match_identity(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    snapshot = dashboard_snapshot(db_path)
    row = snapshot["recent"][0]
    assert row["match_id"] == "match-1"
    assert "game_number" in row


def test_game_detail_deck_changes_compare_against_match_original(tmp_path):
    """Post-board games show cumulative deck changes vs the ORIGINAL deck."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE matches SET best_of = 3 WHERE id = 'match-1'")

    detail = game_detail(db_path, "game-2")

    assert detail["sideboard_changes"] == {
        "added": ["2x Sheltered by Ghosts"],
        "removed": ["2x Mouse Mentor"],
    }
    changes = detail["deck_changes"]
    assert changes["base_game_number"] == 1
    assert changes["deck_total"] == 60
    assert changes["base_deck_total"] == 60
    assert changes["lands"] == 24
    assert changes["base_lands"] == 24
    by_name = {row["display_name"]: row for row in changes["cards"]}
    assert by_name["Sheltered by Ghosts"]["delta"] == 2
    assert by_name["Mouse Mentor"]["delta"] == -2
    assert by_name["Mouse Mentor"]["quantity"] == 2
    assert by_name["Mountain"]["delta"] == 0
    assert changes["removed"] == []
    # Game 1 itself has no changes section.
    assert game_detail(db_path, "game-1")["deck_changes"] is None


def test_deck_detail_interaction_profile_and_mode_splits(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # game-1 has full interaction telemetry; game-2 predates it (all NULL).
        conn.execute(
            """
            update game_participant_stats set
              removal_played = 4, removal_drawn = 6, wipes_played = 1, wipes_drawn = 1,
              bounces_played = 2, bounces_drawn = 3, counters_played = 3, counters_drawn = 4,
              creatures_removed = 2, noncreatures_removed = 1,
              creatures_bounced = 1, noncreatures_bounced = 0,
              lands_lost = 2, lands_replaced = 1,
              tokens_created = 5, tokens_destroyed = 2, tokens_sacrificed = 1, tokens_exiled = 0
            where game_id = 'game-1' and participant_id = 'player-1'
            """
        )
        conn.execute(
            "update game_participant_stats set spells_countered = 2 "
            "where game_id = 'game-1' and participant_id = 'opponent-1'"
        )
        # A ranked Bo1 match, a Bo3 match, a Competitive Brawl match, and a
        # draft match (excluded from every split) for the same deck.
        extra = [
            ("match-l", "Ladder", 1, "game-l", "win"),
            ("match-b3", "Constructed_BestOf3", 3, "game-b3", "loss"),
            ("match-cb", "Brawl_Ladder", 1, "game-cb", "win"),
            ("match-d", "PremierDraft_MSH_20260623", 1, "game-d", "win"),
        ]
        for match_id, fmt, best_of, game_id, outcome in extra:
            conn.execute(
                "insert into matches (id, session_id, format, queue, event_name, best_of) "
                "values (?, 'session-1', ?, ?, ?, ?)",
                (match_id, fmt, fmt, fmt, best_of),
            )
            conn.execute(
                "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
                "values (?, 'session-1', ?, 1, '2026-06-05T00:01:00', ?)",
                (game_id, match_id, outcome),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, deck_name) "
                "values (?, ?, 1, 'player', 'Boros Mouse')",
                (f"{game_id}-p", game_id),
            )

    detail = deck_detail(db_path, "Boros Mouse")

    interaction = detail["interaction_profile"]
    # Only game-1 carries telemetry; game-2's NULLs never dilute the averages.
    assert interaction["games_tracked"] == 1
    you = interaction["player"]
    assert you["removal_played"] == 4
    assert you["removal_drawn"] == 6
    assert you["counters_landed"] == 2  # opponent's spells_countered
    assert you["counters_failed"] == 1  # 3 played - 2 landed
    assert you["creatures_removed"] == 2
    assert you["lands_lost"] == 2
    assert you["lands_unreplaced"] == 1  # 2 destroyed - 1 replaced
    assert you["land_replacement_pct"] == 50
    assert you["tokens_created"] == 5
    assert you["tokens_destroyed"] == 2
    opp = interaction["opponent"]
    assert opp["removal_played"] is None  # opponent row never got the columns
    assert opp["counters_landed"] is None  # player spells_countered is NULL

    splits = detail["mode_splits"]
    standard = splits["standard"]
    # Fixture Play games: 1-1 unranked Bo1; Ladder adds a ranked Bo1 win;
    # Constructed_BestOf3 adds an unranked Bo3 loss. Draft contributes nothing.
    assert standard["ranked"]["matches"] == 1 and standard["ranked"]["wins"] == 1
    assert standard["unranked"]["matches"] == 3
    assert standard["unranked"]["wins"] == 1 and standard["unranked"]["losses"] == 2
    assert standard["bo1"]["matches"] == 3 and standard["bo1"]["wins"] == 2
    assert standard["bo3"]["matches"] == 1 and standard["bo3"]["losses"] == 1
    brawl = splits["brawl"]
    assert brawl["competitive"]["matches"] == 1 and brawl["competitive"]["wins"] == 1
    assert brawl["casual"] is None


def test_deck_detail_mode_splits_absent_for_nonstandard_decks(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # Re-point the deck's only matches at a draft queue.
        conn.execute(
            "update matches set format = 'PremierDraft_MSH_20260623', "
            "queue = 'PremierDraft_MSH_20260623' where id = 'match-1'"
        )

    detail = deck_detail(db_path, "Boros Mouse")
    assert detail["mode_splits"] is None
    assert detail["interaction_profile"] is None  # fixture rows have NULL interaction stats


def test_deck_detail_turn_timing_and_draw_quality_averages(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    detail = deck_detail(db_path, "Boros Mouse")

    timing = detail["turn_timing"]
    # Fixture turns: player seat 1 -> 40+20 (game-1) + 25 (game-2) = 85 over 3
    # turns in 2 games; opponent seat 2 -> 30 + 45+35 = 110 over 3 turns.
    assert timing["player"]["turns_timed"] == 3
    assert timing["player"]["avg_total_seconds"] == 42.5
    assert timing["player"]["avg_turn_seconds"] == 28.3
    assert timing["opponent"]["avg_total_seconds"] == 55.0

    profile = detail["land_profile"]
    assert profile["avg_cards_seen"] is not None
    assert profile["classified_games"] >= 1


def test_deck_detail_played_mana_inputs(tmp_path):
    """played_mana ships per-seat play totals + turns for the UI's mana math."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 11, "Mouse Mentor (Creature 2/1)", "Creature", 2),
                ("game-2", "player-2", 11, "Mouse Mentor (Creature 2/1)", "Creature", 1),
                ("game-1", "player-1", 12, "Mountain (Land)", "Land", 3),
                ("game-1", "opponent-1", 21, "Duress", "Sorcery", 2),
                ("game-2", "player-2", 13, "Shock", "Instant", 0),  # never played
            ],
        )

    detail = deck_detail(db_path, "Boros Mouse")

    played = detail["played_mana"]
    # Each seat took 4 turns in game-1 and 5 in game-2.
    assert played["player"]["turns"] == 9
    assert played["opponent"]["turns"] == 9
    player_cards = {row["display_name"]: row for row in played["player"]["cards"]}
    # "(Creature 2/1)"-style suffixes are cleaned and copies merged across games.
    assert player_cards["Mouse Mentor"]["times_played"] == 3
    assert player_cards["Mouse Mentor"]["type_category"] == "Creature"
    assert player_cards["Mountain"]["times_played"] == 3
    assert "Shock" not in player_cards
    opponent_cards = {row["display_name"]: row for row in played["opponent"]["cards"]}
    assert opponent_cards["Duress"]["times_played"] == 2


def test_deck_and_game_payloads_ship_arena_mana_costs(tmp_path):
    """card_mana maps display names to Arena-derived costs from the cards table."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", 11, "Mouse Mentor (Creature 2/1)", "Creature", 2),
                ("game-1", "opponent-1", 21, "Duress", "Sorcery", 1),
            ],
        )
        conn.executemany(
            "insert into cards (name, first_seen_at, mana_cost, mana_value) "
            "values (?, '2026-08-01T00:00:00', ?, ?)",
            [
                ("Mouse Mentor", "{R}{W}", 2.0),
                ("Duress", "{B}", 1.0),
                ("Swamp", "", 0.0),  # lands carry an empty (not NULL) cost
            ],
        )

    detail = deck_detail(db_path, "Boros Mouse")
    assert detail["card_mana"]["Mouse Mentor"] == {"mana_cost": "{R}{W}", "mana_value": 2.0}

    game = game_detail(db_path, "game-1")
    assert game["card_mana"]["Mouse Mentor"] == {"mana_cost": "{R}{W}", "mana_value": 2.0}
    assert game["card_mana"]["Duress"] == {"mana_cost": "{B}", "mana_value": 1.0}


def test_card_mana_shows_the_front_face_cost_of_a_two_part_card():
    """A Room has a cost stored under its joined name and under each door.
    The lookup once walked those names as a set, so which cost a page showed
    changed from one launch to the next."""
    from mtga_tracker.dashboard import _card_mana_map

    conn = sqlite3.connect(":memory:")
    AnalyticsStore.ensure_schema(conn)
    conn.executemany(
        "insert into cards (name, first_seen_at, mana_cost, mana_value) "
        "values (?, '2026-08-01T00:00:00', ?, ?)",
        [
            ("Unholy Annex // Ritual Chamber", "{2}{B}{3}{B}{B}", 8.0),
            ("Ritual Chamber", "{3}{B}{B}", 5.0),
            ("Unholy Annex", "{2}{B}", 3.0),
            ("Cease // Desist", "{1}{B/G}{4}{G/W}{G/W}", 8.0),
            ("Porcelain Gallery", "{4}{W}{W}", 6.0),
        ],
    )

    costs = _card_mana_map(
        conn,
        [
            "Unholy Annex // Ritual Chamber (Enchantment)",
            "Cease // Desist",
            "Dollmaker's Shop // Porcelain Gallery",
            "Unholy Annex",
        ],
    )

    assert costs["Unholy Annex // Ritual Chamber (Enchantment)"] == {
        "mana_cost": "{2}{B}",
        "mana_value": 3.0,
    }
    assert costs["Unholy Annex"] == {"mana_cost": "{2}{B}", "mana_value": 3.0}
    # No row for the front face: the joined name, then the other face.
    assert costs["Cease // Desist"]["mana_cost"] == "{1}{B/G}{4}{G/W}{G/W}"
    assert costs["Dollmaker's Shop // Porcelain Gallery"]["mana_cost"] == "{4}{W}{W}"


def test_deck_colors_come_from_newest_decklist_casting_costs(tmp_path):
    """Deck colors use mana costs (not identity) from the latest decklist."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into cards (name, first_seen_at, mana_cost, color_identity) values (?, ?, ?, ?)",
            [
                ("Mountain", "2026-06-01T00:00:00", "", "R"),
                ("Mouse Mentor", "2026-06-01T00:00:00", "{R}{W}", "RW"),
                # Costs only {R}, but a {U} ability gives it UR identity —
                # identity must NOT leak blue into the deck's colors.
                ("Shock", "2026-06-01T00:00:00", "{R}", "UR"),
                ("Sheltered by Ghosts", "2026-06-01T00:00:00", "{1}{W}", "W"),
            ],
        )
        card_ids = {
            name: card_id
            for card_id, name in conn.execute("select id, name from cards")
        }
        for name, card_id in card_ids.items():
            conn.execute(
                "update game_deck_cards set card_id = ? where display_name = ?",
                (card_id, name),
            )

    snapshot = dashboard_snapshot(db_path)
    deck_row = next(row for row in snapshot["decks"] if row["deck_name"] == "Boros Mouse")
    assert deck_row["colors"] == "WR"

    detail = deck_detail(db_path, "Boros Mouse")
    assert detail["deck_colors"] == "WR"


def test_game_lists_use_each_games_submitted_deck_colors(tmp_path):
    """A revised draft deck must not repaint earlier games in history."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into cards (name, first_seen_at, mana_cost, color_identity) "
            "values (?, '2026-06-01T00:00:00', '', ?)",
            [("Mountain", "R"), ("Island", "U")],
        )
        card_ids = {
            name: card_id
            for card_id, name in conn.execute(
                "select id, name from cards where name in ('Mountain', 'Island')"
            )
        }
        conn.execute("delete from game_deck_cards")
        conn.executemany(
            """
            insert into game_deck_cards (
                game_id, participant_id, card_id, arena_id, display_name,
                type_category, deck_zone, quantity
            ) values (?, ?, ?, ?, ?, 'Land', 'deck', 24)
            """,
            [
                ("game-1", "player-1", card_ids["Mountain"], 90001, "Mountain"),
                ("game-2", "player-2", card_ids["Island"], 90002, "Island"),
            ],
        )

    recent = {row["game_id"]: row for row in dashboard_snapshot(db_path)["recent"]}
    assert recent["game-1"]["deck_colors"] == "R"
    assert recent["game-2"]["deck_colors"] == "U"

    assert game_detail(db_path, "game-1")["player"]["colors"] == "R"
    assert game_detail(db_path, "game-2")["player"]["colors"] == "U"

    history = {row["game_id"]: row for row in all_games(db_path)["games"]}
    assert history["game-1"]["deck_colors"] == "R"
    assert history["game-2"]["deck_colors"] == "U"


def test_card_detail_opponent_playable_counts_color_covered_games(tmp_path):
    """'Could have played it' = games whose revealed opponent colors cover the cost."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into cards (name, first_seen_at, mana_cost, color_identity) values (?, ?, ?, ?)",
            [
                ("Duress", "2026-06-01T00:00:00", "{B}", "B"),
                ("Swamp", "2026-06-01T00:00:00", "", "B"),
                ("Shock", "2026-06-01T00:00:00", "{R}", "R"),
            ],
        )
        card_ids = {
            name: card_id for card_id, name in conn.execute("select id, name from cards")
        }
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, ?, ?, ?, ?)
            """,
            [
                # game-1 opponent showed black mana and cast Duress.
                ("game-1", "opponent-1", card_ids["Swamp"], "Swamp", "Land", 3),
                ("game-1", "opponent-1", card_ids["Duress"], "Duress", "Sorcery", 1),
                # game-2 opponent was mono-red: Duress was never castable there.
                ("game-2", "opponent-2", card_ids["Shock"], "Shock", "Instant", 2),
            ],
        )

    detail = card_detail(db_path, "Duress")

    playable = detail["opponent_playable"]
    assert playable["required_colors"] == "B"
    assert playable["games_possible"] == 1  # game-2's red opponent excluded
    assert playable["games_played"] == 1
    assert playable["pct"] == 100.0


def test_card_detail_opponent_playable_hybrid_costs(tmp_path):
    """A hybrid pip is castable off EITHER of its colors: Boros Reckoner
    ({R/W}{R/W}{R/W}) counts for white opponents, red opponents, and both —
    and it is NOT 'no colored mana needed'."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into cards (name, first_seen_at, mana_cost, color_identity) values (?, ?, ?, ?)",
            [
                ("Boros Reckoner", "2026-06-01T00:00:00", "{R/W}{R/W}{R/W}", "WR"),
                ("Plains", "2026-06-01T00:00:00", "", "W"),
                ("Shock", "2026-06-01T00:00:00", "{R}", "R"),
                ("Duress", "2026-06-01T00:00:00", "{B}", "B"),
            ],
        )
        card_ids = {
            name: card_id for card_id, name in conn.execute("select id, name from cards")
        }
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, ?, ?, ?, ?)
            """,
            [
                # game-1 opponent showed white and cast the Reckoner.
                ("game-1", "opponent-1", card_ids["Plains"], "Plains", "Land", 3),
                ("game-1", "opponent-1", card_ids["Boros Reckoner"], "Boros Reckoner", "Creature", 1),
                # game-2 opponent showed only red — {R/W} pips still payable.
                ("game-2", "opponent-2", card_ids["Shock"], "Shock", "Instant", 2),
            ],
        )

    playable = card_detail(db_path, "Boros Reckoner")["opponent_playable"]
    # Both colors of the hybrid pips are reported, so the UI never claims
    # the card needs no colored mana.
    assert playable["required_colors"] == "WR"
    assert playable["games_possible"] == 2  # white-only AND red-only both count

    # A mono-black opponent could not cast it: rewrite game-2 to black. If
    # hybrids were treated as "no colored mana", this game would still count.
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update game_card_summary set card_id = ?, display_name = 'Duress' "
            "where game_id = 'game-2'",
            (card_ids["Duress"],),
        )
    playable = card_detail(db_path, "Boros Reckoner")["opponent_playable"]
    assert playable["games_possible"] == 1


def test_deck_color_scoring_rules():
    """Lands lead; hybrids never force a color; single-card colors drop."""
    from mtga_tracker.dashboard import _score_deck_colors

    rows = [
        ("Land", "", "B", 22),  # 22 Swamps -> B score 44
        ("Creature", "{1}{B}", "B", 4),
        # Hybrid blue-or-black: castable off Swamps alone, adds NO blue.
        ("Creature", "{1}{U/B}", "UB", 4),
        # One off-color splash card: a single card never adds a color.
        ("Sorcery", "{2}{G}", "G", 1),
    ]
    assert _score_deck_colors(rows) == "B"

    # Two green cards but no green sources still stay off (score 2 < 3);
    # add a couple of dual lands and green becomes real.
    rows_with_duals = rows + [
        ("Sorcery", "{2}{G}", "G", 2),
        ("Land", "", "BG", 2),
    ]
    assert _score_deck_colors(rows_with_duals) == "BG"


def test_deck_colors_fall_back_to_observed_cards(tmp_path):
    """Decks tracked before decklist capture still get colors from play."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into cards (name, first_seen_at, mana_cost, color_identity) values (?, ?, ?, ?)",
            [
                ("Mountain", "2026-06-01T00:00:00", "", "R"),
                ("Mouse Mentor", "2026-06-01T00:00:00", "{R}{W}", "RW"),
            ],
        )
        card_ids = {
            name: card_id for card_id, name in conn.execute("select id, name from cards")
        }
        # No submitted decklist at all for this deck...
        conn.execute("delete from game_deck_cards")
        # ...but the tracker saw it play Mountains and Mouse Mentors.
        conn.executemany(
            """
            insert into game_card_summary (
                game_id, participant_id, card_id, display_name, type_category, played_count
            ) values (?, ?, ?, ?, ?, ?)
            """,
            [
                ("game-1", "player-1", card_ids["Mountain"], "Mountain", "Land", 6),
                ("game-1", "player-1", card_ids["Mouse Mentor"], "Mouse Mentor", "Creature", 3),
            ],
        )

    snapshot = dashboard_snapshot(db_path)
    deck_row = next(row for row in snapshot["decks"] if row["deck_name"] == "Boros Mouse")
    assert deck_row["colors"] == "WR"


def test_deck_and_game_detail_carry_brawl_commanders(tmp_path):
    """Brawl: the deck page gets its commander(s) + record vs each opponent
    commander; the game page gets both seats' commanders with colors."""
    db_path = tmp_path / "analytics.sqlite3"
    conn = sqlite3.connect(db_path)
    AnalyticsStore.ensure_schema(conn)
    with conn:
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('s1', '2026-08-12T10:00:00')"
        )
        conn.execute(
            "INSERT INTO cards (name, color_identity, first_seen_at) "
            "VALUES ('Belladonna Took', 'WB', '2026-08-12T10:00:00')"
        )
        for n, (outcome, theirs) in enumerate(
            (("win", "The Unbeatable Squirrel Girl"), ("loss", "Kaalia of the Vast")), start=1
        ):
            conn.execute(
                "INSERT INTO matches (id, session_id, format) VALUES (?, 's1', 'Historic Brawl')",
                (f"m{n}",),
            )
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, started_at, ended_at, outcome) "
                "VALUES (?, 's1', ?, ?, '2026-08-12T10:10:00', ?)",
                (f"g{n}", f"m{n}", f"2026-08-12T10:0{n}:00", outcome),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, role, display_name, deck_name) "
                "VALUES (?, ?, 'player', 'Tapps', 'MWM Bella')",
                (f"g{n}:p", f"g{n}"),
            )
            conn.execute(
                "INSERT INTO participant_commanders (participant_id, card_name) "
                "VALUES (?, 'Belladonna Took')",
                (f"g{n}:p",),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, role, display_name) "
                "VALUES (?, ?, 'opponent', 'them')",
                (f"g{n}:o", f"g{n}"),
            )
            conn.execute(
                "INSERT INTO participant_commanders (participant_id, card_name) VALUES (?, ?)",
                (f"g{n}:o", theirs),
            )
    conn.close()

    detail = deck_detail(db_path, "MWM Bella")
    assert detail["commanders"] == [{"card_name": "Belladonna Took", "colors": "WB"}]
    faced = {row["commander"]: (row["wins"], row["losses"]) for row in detail["faced_commanders"]}
    assert faced == {"The Unbeatable Squirrel Girl": (1, 0), "Kaalia of the Vast": (0, 1)}

    game = game_detail(db_path, "g1")
    assert game["player"]["commanders"] == [{"card_name": "Belladonna Took", "colors": "WB"}]
    assert game["opponent"]["commanders"] == [
        {"card_name": "The Unbeatable Squirrel Girl", "colors": ""}
    ]


def test_export_text_gains_commander_block_for_brawl():
    from mtga_tracker.dashboard import _with_commander_block

    text = "About\nName MWM Bella\n\nDeck\n40 Plains\n49 Hare Apparent"
    patched = _with_commander_block(text, [{"card_name": "Belladonna Took", "colors": "WB"}])
    assert patched == (
        "About\nName MWM Bella\n\nCommander\n1 Belladonna Took\n\nDeck\n40 Plains\n49 Hare Apparent"
    )
    # Idempotent, and untouched for non-Brawl decks.
    assert _with_commander_block(patched, [{"card_name": "Belladonna Took", "colors": "WB"}]) == patched
    assert _with_commander_block(text, []) == text
    assert _with_commander_block(None, [{"card_name": "X", "colors": ""}]) is None


def test_opponents_count_bo3_matches_once(tmp_path):
    """A Bo3 is one pairing: opponent lists count it as one match decided by
    its games, and the opponent page carries match rollup fields."""
    from mtga_tracker.dashboard import opponents_list

    db_path = tmp_path / "analytics.sqlite3"
    conn = sqlite3.connect(db_path)
    AnalyticsStore.ensure_schema(conn)
    with conn:
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('s1', '2026-08-12T10:00:00')"
        )
        conn.execute(
            "INSERT INTO matches (id, session_id, format, best_of) VALUES ('m1', 's1', 'Play', 3)"
        )
        for n, outcome in enumerate(("win", "loss", "win"), start=1):
            conn.execute(
                "INSERT INTO games (id, session_id, match_id, game_number, started_at, ended_at, outcome) "
                "VALUES (?, 's1', 'm1', ?, ?, ?, ?)",
                (f"g{n}", n, f"2026-08-12T10:0{n}:00", f"2026-08-12T10:0{n}:30", outcome),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, role, display_name, deck_name) "
                "VALUES (?, ?, 'player', 'Tapps', 'Deck')",
                (f"g{n}:p", f"g{n}"),
            )
            conn.execute(
                "INSERT INTO participants (id, game_id, role, display_name) "
                "VALUES (?, ?, 'opponent', 'IvanRehder')",
                (f"g{n}:o", f"g{n}"),
            )
    conn.close()

    listing = opponents_list(db_path)
    row = listing["opponents"][0]
    assert row["opponent_name"] == "IvanRehder"
    assert (row["games"], row["wins"], row["losses"], row["win_rate"]) == (1, 1, 0, 100.0)

    snapshot = dashboard_snapshot(db_path)
    top = snapshot["top_opponents"][0]
    assert (top["games"], top["wins"], top["losses"]) == (1, 1, 0)

    detail = opponent_detail(db_path, "IvanRehder")
    assert detail["summary"]["games"] == 3
    assert detail["summary"]["matches"] == 1
    assert detail["summary"]["match_wins"] == 1
    assert detail["summary"]["match_losses"] == 0
    assert all(game["match_id"] == "m1" for game in detail["games"])
    assert detail["games"][0]["match_wins"] == 2
    assert detail["games"][0]["match_losses"] == 1


def test_top_opponents_lists_the_fifty_most_faced(tmp_path):
    """The People view pages its rows, so the snapshot holds the 50 most faced
    opponents in view (it once held only five), most faced first, then by name.
    The count beside them is still every opponent."""
    db_path = tmp_path / "analytics.sqlite3"
    conn = sqlite3.connect(db_path)
    AnalyticsStore.ensure_schema(conn)
    faced = {f"Opponent {i:02d}": 1 + (i % 3) for i in range(53)}
    with conn:
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('s1', '2026-08-12T10:00:00')"
        )
        n = 0
        for name, matches in faced.items():
            for _ in range(matches):
                n += 1
                stamp = f"{10 + n // 60:02d}:{n % 60:02d}"
                conn.execute(
                    "INSERT INTO matches (id, session_id, format, best_of) "
                    "VALUES (?, 's1', 'Play', 1)",
                    (f"m{n}",),
                )
                conn.execute(
                    "INSERT INTO games (id, session_id, match_id, game_number, started_at, "
                    "ended_at, outcome) VALUES (?, 's1', ?, 1, ?, ?, 'win')",
                    (f"g{n}", f"m{n}", f"2026-08-12T{stamp}:00", f"2026-08-12T{stamp}:30"),
                )
                conn.execute(
                    "INSERT INTO participants (id, game_id, role, display_name, deck_name) "
                    "VALUES (?, ?, 'player', 'Tapps', 'Deck')",
                    (f"g{n}:p", f"g{n}"),
                )
                conn.execute(
                    "INSERT INTO participants (id, game_id, role, display_name) "
                    "VALUES (?, ?, 'opponent', ?)",
                    (f"g{n}:o", f"g{n}", name),
                )
    conn.close()

    snapshot = dashboard_snapshot(db_path)
    rows = [(row["opponent_name"], row["games"]) for row in snapshot["top_opponents"]]
    assert rows == sorted(faced.items(), key=lambda item: (-item[1], item[0]))[:50]
    assert snapshot["opponents_total"] == 53


def test_game_detail_expected_lands_borrow_nearest_decklist(tmp_path):
    """A game with no captured decklist uses the same deck's nearest submitted
    decklist for Expected Lands instead of the generic 40% heuristic."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("delete from game_deck_cards where game_id = 'game-1'")
        conn.execute(
            "update game_deck_cards set quantity = 22 "
            "where game_id = 'game-2' and display_name = 'Mountain'"
        )

    quality = game_detail(db_path, "game-1")["draw_quality"]
    # game-2's decklist: 22 lands / 58 cards.
    assert quality["expected_land_rate"] == 37.9
    assert quality["land_rate_source"] == "deck_history"

    # A deck with no decklist anywhere still falls back to the estimate.
    with sqlite3.connect(db_path) as conn:
        conn.execute("delete from game_deck_cards")
    quality = game_detail(db_path, "game-1")["draw_quality"]
    assert quality["expected_land_rate"] == 40.0
    assert quality["land_rate_source"] == "estimate"


def test_deck_land_profile_expected_lands_from_newest_decklist(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update game_deck_cards set quantity = 22 "
            "where game_id = 'game-2' and display_name = 'Mountain'"
        )
        # game-2 opens a match of its own: its list is a registered one, not
        # game 1's list with sideboard swaps.
        conn.execute(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values ('match-2', 'session-1', 'Play', 'Play', 'Play', 1)"
        )
        conn.execute("update games set match_id = 'match-2', game_number = 1 where id = 'game-2'")

    profile = deck_detail(db_path, "Boros Mouse")["land_profile"]
    assert profile["deck_size"] == 58
    assert profile["lands"] == 22
    assert profile["expected_land_pct"] == 37.9
    assert profile["avg_lands_seen"] is not None
    assert profile["avg_lands_drawn"] is not None
    assert profile["expected_lands_seen"] == round(
        profile["avg_cards_seen"] * 37.9 / 100.0, 1
    )


def test_draw_quality_batch_matches_per_game_helper(tmp_path):
    """The set-based batch must agree with the per-game helper it replaces,
    including the nearest-decklist fallback and the estimate fallback."""
    from mtga_tracker.dashboard import _draw_quality_batch, _game_draw_quality

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        # game-1 loses its decklist -> borrows game-2's (22 lands / 58).
        conn.execute("delete from game_deck_cards where game_id = 'game-1'")
        conn.execute(
            "update game_deck_cards set quantity = 22 "
            "where game_id = 'game-2' and display_name = 'Mountain'"
        )
        rows = conn.execute(
            "select game_id, id, deck_size from participants where role = 'player'"
        ).fetchall()
        batch = _draw_quality_batch(conn, [(pid, size) for _, pid, size in rows])
        for game_id, pid, size in rows:
            single = _game_draw_quality(conn, game_id, pid, size)
            assert batch[pid] == single, game_id
        assert batch["player-1"]["land_rate_source"] == "deck_history"
        assert batch["player-1"]["expected_land_rate"] == 37.9

        conn.execute("delete from game_deck_cards")
        batch = _draw_quality_batch(conn, [(pid, size) for _, pid, size in rows])
        assert batch["player-1"]["land_rate_source"] == "estimate"
        assert _draw_quality_batch(conn, []) == {}


def test_split_card_index_resolves_faces(tmp_path):
    from mtga_tracker.dashboard import _arena_export_card_name, _split_card_index

    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into cards (name, primary_type, first_seen_at) "
            "values ('Fire // Ice', 'Instant', '2026-06-01')"
        )
        index = _split_card_index(conn)
        assert index["Fire"] == "Fire // Ice"
        assert index["Ice"] == "Fire // Ice"
        assert _arena_export_card_name(conn, "Fire (Instant)", index) == "Fire // Ice"
        assert _arena_export_card_name(conn, "Fire // Ice", index) == "Fire // Ice"
        assert _arena_export_card_name(conn, "Mountain (Land)", index) == "Mountain"
        # Without a prebuilt index it builds its own.
        assert _arena_export_card_name(conn, "Ice") == "Fire // Ice"


def test_response_cache_serves_until_analytics_change(tmp_path):
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    dash.clear_response_cache()
    calls = []

    def compute():
        calls.append(1)
        return b'{"n": %d}' % len(calls)

    first = dash.cached_response(db_path, "/api/snapshot", "", compute)
    again = dash.cached_response(db_path, "/api/snapshot", "", compute)
    assert first == again == b'{"n": 1}'
    assert len(calls) == 1
    # A different query string is a different entry.
    assert dash.cached_response(db_path, "/api/snapshot", "days=30", compute) == b'{"n": 2}'

    # A finished game (new games row) moves the fingerprint -> recompute.
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
            "values ('game-9', 'session-1', 'match-1', 3, '2026-06-05T00:00:00', 'win')"
        )
    assert dash.cached_response(db_path, "/api/snapshot", "", compute) == b'{"n": 3}'

    # So does a late AI archetype landing on an opponent row.
    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set deck_archetype = 'Izzet Prowess' where id = 'opponent-1'")
    assert dash.cached_response(db_path, "/api/snapshot", "", compute) == b'{"n": 4}'

    # And an explicit clear (every POST does this).
    dash.clear_response_cache()
    assert dash.cached_response(db_path, "/api/snapshot", "", compute) == b'{"n": 5}'

    # A database with no fingerprint tables bypasses the cache entirely.
    empty = tmp_path / "empty.sqlite3"
    sqlite3.connect(empty).close()
    assert dash.cached_response(empty, "/api/snapshot", "", compute) == b'{"n": 6}'
    assert dash.cached_response(empty, "/api/snapshot", "", compute) == b'{"n": 7}'


def test_a_game_in_progress_only_invalidates_the_pages_that_show_its_events(tmp_path):
    """The event log grows with every line of a live game. Keyed on it, the
    Overview was rebuilt on every poll for as long as a game lasted."""
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    dash.clear_response_cache()
    calls = {"/api/snapshot": 0, "/api/games": 0, "/api/deck": 0, "/api/game": 0}

    def ask(path):
        def compute():
            calls[path] += 1
            return b"{}"

        return dash.cached_response(db_path, path, "", compute)

    for path in calls:
        ask(path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into game_events (session_id, event_time, event_type, text) "
            "values ('session-1', '2026-06-05T00:00:00', 'draw', 'You draw a card')"
        )
    for path in calls:
        ask(path)

    assert calls == {"/api/snapshot": 1, "/api/games": 1, "/api/deck": 1, "/api/game": 2}
    dash.clear_response_cache()


def test_a_page_asked_for_twice_at_once_is_built_once(tmp_path):
    import threading

    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    dash.clear_response_cache()
    started, release = threading.Event(), threading.Event()
    builds = []
    bodies = []

    def compute():
        builds.append(1)
        started.set()
        assert release.wait(5)
        return b'{"built": %d}' % len(builds)

    def ask():
        bodies.append(dash.cached_response(db_path, "/api/snapshot", "", compute))

    first = threading.Thread(target=ask)
    first.start()
    assert started.wait(5)
    second = threading.Thread(target=ask)
    second.start()
    # Another page is not held up by the one being built.
    assert dash.cached_response(db_path, "/api/games", "", lambda: b"[]") == b"[]"
    release.set()
    first.join(5)
    second.join(5)

    assert bodies == [b'{"built": 1}', b'{"built": 1}']
    assert len(builds) == 1
    assert dash._response_builds == {}

    # A build that fails leaves nothing behind, and the next request builds.
    def broken():
        raise RuntimeError("no such deck")

    with pytest.raises(RuntimeError):
        dash.cached_response(db_path, "/api/deck", "name=x", broken)
    assert dash._response_builds == {}
    assert dash.cached_response(db_path, "/api/deck", "name=x", lambda: b"{}") == b"{}"
    dash.clear_response_cache()


def test_response_cache_is_bounded_by_bytes(tmp_path, monkeypatch):
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    dash.clear_response_cache()
    monkeypatch.setattr(dash, "_RESPONSE_CACHE_MAX_BYTES", 100)
    built = []

    def page(name, size):
        def compute():
            built.append(name)
            return b"x" * size

        return dash.cached_response(db_path, "/api/games", name, compute)

    page("a", 40)
    page("b", 40)
    page("c", 40)  # 120 bytes held: the oldest body goes
    page("b", 40)
    page("c", 40)
    assert built == ["a", "b", "c"]
    page("a", 40)
    assert built == ["a", "b", "c", "a"]
    # A body larger than the whole allowance is still kept while it is the newest.
    page("huge", 500)
    page("huge", 500)
    assert built[-2:] == ["a", "huge"]
    assert len(dash._response_cache) == 1
    dash.clear_response_cache()


def test_response_cache_keeps_a_slow_page_longer(tmp_path, monkeypatch):
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    dash.clear_response_cache()
    clock = {"now": 1000.0}
    monkeypatch.setattr(dash.time, "monotonic", lambda: clock["now"])
    # How long a body is kept, on its own: no page here counts as slow enough
    # to be sent past its TTL (the tests below).
    monkeypatch.setattr(dash, "_WARM_MIN_BUILD_SECONDS", 1e9)
    built = []

    def page(seconds):
        def compute():
            built.append(seconds)
            clock["now"] += seconds
            return b"{}"

        return compute

    dash.cached_response(db_path, "/api/snapshot", "fast", page(0.2))
    dash.cached_response(db_path, "/api/snapshot", "slow", page(5.0))
    clock["now"] += 90.0
    # The quick page's minute has passed; the five-second page is kept longer.
    dash.cached_response(db_path, "/api/snapshot", "fast", page(0.2))
    dash.cached_response(db_path, "/api/snapshot", "slow", page(5.0))
    assert built == [0.2, 5.0, 0.2]
    clock["now"] += 90.0
    dash.cached_response(db_path, "/api/snapshot", "slow", page(5.0))
    assert built == [0.2, 5.0, 0.2, 5.0]
    # Never longer than the cap, however slow the page.
    dash.cached_response(db_path, "/api/snapshot", "glacial", page(120.0))
    clock["now"] += dash._RESPONSE_CACHE_TTL_MAX_SECONDS + 1.0
    dash.cached_response(db_path, "/api/snapshot", "glacial", page(120.0))
    assert built[-2:] == [120.0, 120.0]
    dash.clear_response_cache()


def _keep_ready(dash, monkeypatch, clock=None):
    """Every page counts as slow, and a game-end watch takes milliseconds."""
    dash.clear_response_cache()
    dash.forget_warm_views()
    monkeypatch.setattr(dash, "_WARM_MIN_BUILD_SECONDS", 0.0)
    monkeypatch.setattr(dash, "_WARM_SETTLE_SECONDS", 0.01)
    monkeypatch.setattr(dash, "_WARM_WATCH_SECONDS", 0.5)
    if clock is not None:
        monkeypatch.setattr(dash.time, "monotonic", lambda: clock["now"])


def _pin_now(dash, monkeypatch, moment):
    from datetime import datetime

    class Pinned(datetime):
        current = moment

        @classmethod
        def now(cls, tz=None):
            return cls.current

    monkeypatch.setattr(dash, "datetime", Pinned)
    return Pinned


def _add_game(db_path, game_id, started_at):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
            "values (?, 'session-1', 'match-1', 9, ?, 'win')",
            (game_id, started_at),
        )


def test_a_slow_page_past_its_ttl_is_sent_at_once_and_rebuilt_behind(tmp_path, monkeypatch):
    import threading

    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    clock = {"now": 1000.0}
    _keep_ready(dash, monkeypatch, clock)
    started, release = threading.Event(), threading.Event()
    builds = []

    def compute():
        builds.append(1)
        if len(builds) == 2:
            started.set()
            assert release.wait(5)
        return b'{"built": %d}' % len(builds)

    def ask():
        return dash.cached_response(db_path, "/api/snapshot", "", compute)

    assert ask() == b'{"built": 1}'
    clock["now"] += dash._RESPONSE_CACHE_TTL_SECONDS + 1.0
    # Past its TTL with nothing changed: the body it has, without waiting for
    # the rebuild, which is held here until released.
    assert ask() == b'{"built": 1}'
    assert started.wait(5)
    key = (str(db_path), "/api/snapshot", "")
    refresh = dash._refreshing[key]
    # More requests during the rebuild start no second one.
    assert ask() == b'{"built": 1}'
    release.set()
    refresh.join(5)
    assert ask() == b'{"built": 2}'
    assert len(builds) == 2
    assert dash._refreshing == {} and dash._response_builds == {}

    # A changed fingerprint is never answered from the old body.
    _add_game(db_path, "game-9", "2026-06-05T00:00:00")
    assert ask() == b'{"built": 3}'

    # A rebuild that fails behind a request leaves no body: the next request
    # builds the page itself and reports the error.
    def broken():
        raise RuntimeError("database went away")

    clock["now"] += dash._RESPONSE_CACHE_TTL_SECONDS + 1.0
    assert dash.cached_response(db_path, "/api/snapshot", "", broken) == b'{"built": 3}'
    for thread in list(dash._refreshing.values()):
        thread.join(5)
    with pytest.raises(RuntimeError):
        dash.cached_response(db_path, "/api/snapshot", "", broken)
    dash.clear_response_cache()
    dash.forget_warm_views()


def test_a_page_is_sent_past_its_ttl_only_while_the_clock_cannot_change_it(tmp_path, monkeypatch):
    """ "Last N days" is the one way a page reads the clock, and its window
    moves only at midnight. It keeps its games until the midnight that drops
    its oldest game's day; from then on the body is rebuilt before it is
    sent, as it always was."""
    from datetime import datetime, timedelta

    from mtga_tracker import dashboard as dash
    from mtga_tracker.dashboard import all_games, render_snapshot_json

    db_path = _sample_dashboard_db(tmp_path)
    clock = {"now": 1000.0}
    _keep_ready(dash, monkeypatch, clock)
    # The sample's games start at 00:01 and 00:10 on 2026-06-04.
    built_at = datetime(2026, 6, 10, 12, 0, 0)
    pinned = _pin_now(dash, monkeypatch, built_at)
    day_leaves = datetime(2026, 6, 11, 0, 0, 0)

    assert dash._clock_valid_until(db_path, {7}, built_at) == day_leaves
    assert dash._clock_valid_until(db_path, {7, 30}, built_at) == day_leaves
    assert dash._clock_valid_until(db_path, {30}, built_at) == datetime(2026, 7, 4)
    # No window, or a window holding no game: the clock never changes the body.
    assert dash._clock_valid_until(db_path, set(), built_at) == datetime.max
    assert dash._clock_valid_until(db_path, {1}, built_at) == datetime.max
    assert dash._clock_valid_until(db_path, {6}, built_at) == datetime.max
    # The oldest game's time not written the way the cutoff is: it cannot be
    # counted forward.
    _add_game(db_path, "game-odd", "2026-06-06 00:00:30")
    assert dash._clock_valid_until(db_path, {6}, built_at) is None
    with sqlite3.connect(db_path) as conn:
        conn.execute("delete from games where id = 'game-odd'")
    assert dash._clock_valid_until(tmp_path / "missing.sqlite3", {7}, built_at) is None

    # The claim itself, on a real page: the same body all day, whatever the
    # hour it was built at, and another one from midnight.
    def page():
        return render_snapshot_json(all_games(db_path, days=7))

    at_build = page()
    pinned.current = datetime(2026, 6, 10, 0, 0, 0)
    assert page() == at_build
    pinned.current = day_leaves - timedelta(seconds=1)
    assert page() == at_build
    pinned.current = day_leaves
    assert page() != at_build

    # And through the cache.
    pinned.current = built_at
    builds = []

    def compute():
        builds.append(1)
        return page()

    def ask():
        return dash.cached_response(db_path, "/api/games", "days=7", compute)

    first = ask()
    key = (str(db_path), "/api/games", "days=7")
    assert dash._response_cache[key].clock_until == day_leaves
    clock["now"] += dash._RESPONSE_CACHE_TTL_SECONDS + 1.0
    pinned.current = day_leaves - timedelta(seconds=1)
    assert ask() == first
    for thread in list(dash._refreshing.values()):
        thread.join(5)
    assert len(builds) == 2  # sent at once, rebuilt behind

    clock["now"] += dash._RESPONSE_CACHE_TTL_SECONDS + 1.0
    pinned.current = day_leaves
    after = ask()
    assert after != first  # the request waited for the rebuild
    assert len(builds) == 3 and dash._refreshing == {}
    # (the window is empty now: the clock can no longer change this page)
    assert dash._response_cache[key].clock_until == datetime.max
    dash.clear_response_cache()
    dash.forget_warm_views()


def test_a_quick_page_is_never_kept_ready(tmp_path, monkeypatch):
    """A normal history builds every page in well under the threshold, so
    nothing is sent past its TTL and nothing is rebuilt at game end."""
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    clock = {"now": 1000.0}
    _keep_ready(dash, monkeypatch, clock)
    monkeypatch.setattr(dash, "_WARM_MIN_BUILD_SECONDS", 0.25)
    builds = []

    def compute():
        builds.append(1)
        return b"%d" % len(builds)

    assert dash.cached_response(db_path, "/api/snapshot", "", compute) == b"1"
    assert dash._warm_views == {}
    assert dash.note_game_finished(db_path) is None
    clock["now"] += dash._RESPONSE_CACHE_TTL_SECONDS + 1.0
    assert dash.cached_response(db_path, "/api/snapshot", "", compute) == b"2"
    assert dash._refreshing == {}
    dash.clear_response_cache()


def test_slow_pages_asked_for_lately_are_rebuilt_when_a_game_ends(tmp_path, monkeypatch):
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    _keep_ready(dash, monkeypatch)
    builds = []

    def page(name):
        def compute():
            builds.append(name)
            return b"%s %d" % (name.encode(), builds.count(name))

        return compute

    def ask(path, name):
        return dash.cached_response(db_path, path, name, page(name))

    assert ask("/api/snapshot", "overview") == b"overview 1"
    assert ask("/api/games", "games") == b"games 1"
    # One game's page is not rebuilt by a later game.
    assert ask("/api/game", "one-game") == b"one-game 1"
    assert [view.query for view in dash._warm_views.values()] == ["overview", "games"]

    _add_game(db_path, "game-9", "2026-06-05T00:00:00")
    # The tracker may spell the path another way.
    watch = dash.note_game_finished(tmp_path / "." / "analytics.sqlite3")
    assert watch is not None
    # A second game during the watch extends it; no second thread.
    assert dash.note_game_finished(db_path) is None
    watch.join(10)
    assert not watch.is_alive()
    assert sorted(builds) == ["games", "games", "one-game", "overview", "overview"]
    assert dash._warm_watches == {}
    # Ready: opening them builds nothing.
    assert ask("/api/snapshot", "overview") == b"overview 2"
    assert ask("/api/games", "games") == b"games 2"
    assert len(builds) == 5

    # Another database's game end touches none of them.
    assert dash.note_game_finished(tmp_path / "other.sqlite3") is None
    # Emptying the cache (every POST does) keeps the record of what to rebuild.
    dash.clear_response_cache()
    assert len(dash._warm_views) == 2
    dash.forget_warm_views()
    assert dash.note_game_finished(db_path) is None


def test_a_rebuild_nobody_waits_for_gives_way_to_a_request(tmp_path, monkeypatch):
    """Two builds at once share one interpreter lock, so a rebuild behind the
    scenes starts only when no request is building a page of its own."""
    import threading

    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    _keep_ready(dash, monkeypatch)
    order = []
    started, release = threading.Event(), threading.Event()

    def overview():
        order.append("overview")
        return b"overview"

    def deck():
        order.append("deck starts")
        started.set()
        assert release.wait(5)
        order.append("deck ends")
        return b"deck"

    assert dash.cached_response(db_path, "/api/snapshot", "", overview) == b"overview"
    _add_game(db_path, "game-9", "2026-06-05T00:00:00")
    # A request is building the deck page when the game-end rebuild is due.
    request = threading.Thread(
        target=lambda: dash.cached_response(db_path, "/api/deck", "name=x", deck)
    )
    request.start()
    assert started.wait(5)
    watch = dash.note_game_finished(db_path)
    watch.join(0.3)  # several settle intervals: the rebuild is due and held
    assert order == ["overview", "deck starts"]
    release.set()
    request.join(5)
    watch.join(10)
    assert order[:4] == ["overview", "deck starts", "deck ends", "overview"]
    assert dash._requests_building == [0]
    dash.clear_response_cache()
    dash.forget_warm_views()


def test_only_the_last_few_slow_pages_are_kept_ready_and_not_for_ever(tmp_path, monkeypatch):
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    clock = {"now": 1000.0}
    _keep_ready(dash, monkeypatch, clock)
    monkeypatch.setattr(dash, "_WARM_VIEWS_MAX", 2)

    def ask(name):
        clock["now"] += 1.0
        return dash.cached_response(db_path, "/api/deck", name, lambda: name.encode())

    for name in ("a", "b", "c"):
        ask(name)
    assert [view.query for view in dash._warm_views.values()] == ["b", "c"]
    ask("b")  # asked for again: now the most recent
    assert [view.query for view in dash._warm_views.values()] == ["c", "b"]

    database = db_path.resolve()
    assert len(dash._views_to_warm(database, clock["now"])) == 2
    clock["now"] += dash._WARM_VIEW_IDLE_SECONDS
    assert dash._views_to_warm(database, clock["now"]) == []
    assert dash.note_game_finished(db_path) is None
    dash.clear_response_cache()
    dash.forget_warm_views()


def test_combat_profile_covers_every_deck_not_just_the_first_forty(tmp_path):
    """A player with many small decks lost the Profile and combat columns on
    every deck past the 40th. The Decks table must also include history beyond
    Arena's 100 active-deck slots, with no cap on recorded deck names."""
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        for index in range(130):
            game_id = f"deck-game-{index}"
            conn.execute(
                "insert into games (id, session_id, match_id, game_number, started_at, outcome, "
                "duration_seconds, total_turns, player_turns, opponent_turns) "
                "values (?, 'session-1', 'match-1', 1, ?, 'win', 300, 10, 5, 5)",
                (game_id, f"2026-06-{10 + index // 20:02d}T00:{index % 60:02d}:00"),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, deck_name, "
                "went_first, mulligans, opening_hand_size, starting_life, ending_life) "
                "values (?, ?, 1, 'player', 'Tapps', ?, 1, 0, 7, 20, 20)",
                (f"{game_id}-p", game_id, f"Deck {index:02d}"),
            )
            conn.execute(
                "insert into game_participant_stats (game_id, participant_id, attack_steps, "
                "attacking_creatures, attackers_lost, blocking_creatures, blockers_lost, damage_dealt, "
                "damage_taken, life_lost, self_damage, life_gained, cards_played, cards_drawn, "
                "cards_discarded, cards_milled, cards_exiled, damage_to_permanents) "
                "values (?, ?, 3, 6, 0, 0, 0, 20, 4, 4, 0, 0, 8, 6, 0, 0, 0, 0)",
                (game_id, f"{game_id}-p"),
            )

    snapshot = dashboard_snapshot(db_path)
    combat_names = {row["deck_name"] for row in snapshot["combat_decks"]}
    deck_names = {row["deck_name"] for row in snapshot["decks"]}
    expected_names = {f"Deck {index:02d}" for index in range(130)}
    assert expected_names <= deck_names
    assert deck_names == set(snapshot["filter_options"]["decks"])
    assert deck_names <= combat_names
    profiles = {row["deck_name"]: row["aggression_profile"] for row in snapshot["combat_decks"]}
    assert profiles["Deck 129"] == "Aggro"  # 20 damage over 5 turns
    play_draw_decks = {row["deck_name"] for row in snapshot["deck_play_draw"]}
    assert deck_names == play_draw_decks

    filtered = dashboard_snapshot(db_path, deck="Deck 129", fmt="Play")
    assert [row["deck_name"] for row in filtered["decks"]] == ["Deck 129"]
    assert filtered["decks"][0]["games"] == 1
    assert filtered["decks"][0]["wins"] == 1
    assert deck_detail(db_path, deck_name="Deck 129")["summary"]["games"] == 1


def test_scry_totals_reach_the_game_and_deck_pages(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update game_participant_stats set removal_played = 0, "
            "scries = 2, scry_cards = 3, scry_top = 1, scry_bottom = 2 "
            "where game_id = 'game-1' and participant_id = 'player-1'"
        )
        conn.execute(
            "update game_participant_stats set scries = 1, scry_cards = 1, scry_top = 1, scry_bottom = 0 "
            "where game_id = 'game-1' and participant_id = 'opponent-1'"
        )
        conn.executemany(
            "insert into game_library_events (game_id, participant_id, turn_number, event_time, kind, "
            "looked, kept_top, bottomed, to_graveyard, source_card, top_names, bottom_names) "
            "values (?, ?, ?, ?, 'scry', ?, ?, ?, 0, ?, ?, ?)",
            [
                ("game-1", "player-1", 2, "2026-06-05T00:02:00", 2, 1, 1, "Opt",
                 json.dumps(["Monastery Swiftspear"]), json.dumps(["Mountain"])),
                ("game-1", "player-1", 5, "2026-06-05T00:05:00", 1, 0, 1, "Opt",
                 json.dumps([]), json.dumps(["Mountain"])),
                ("game-1", "opponent-1", 3, "2026-06-05T00:03:00", 1, 1, 0, None, None, None),
            ],
        )

    game = game_detail(db_path, "game-1")
    player = next(row for row in game["participant_stats"] if row["role"] == "player")
    assert (player["scries"], player["scry_cards"], player["scry_top"], player["scry_bottom"]) == (
        2, 3, 1, 2,
    )
    opponent = next(row for row in game["participant_stats"] if row["role"] == "opponent")
    assert (opponent["scry_cards"], opponent["scry_top"], opponent["scry_bottom"]) == (1, 1, 0)
    events = game["library_events"]
    assert [event["role"] for event in events] == ["player", "player", "opponent"]
    assert events[0]["top_names"] == ["Monastery Swiftspear"]
    assert events[0]["bottom_names"] == ["Mountain"]
    assert events[2]["top_names"] is None  # opponent: counts only

    deck = deck_detail(db_path, "Boros Mouse")
    interaction = deck["interaction_profile"]
    you = interaction["player"]
    # game-1 is the only game with the columns filled; game-2 is NULL (untracked).
    assert (you["scries"], you["scry_cards"], you["scry_top"], you["scry_bottom"]) == (2, 3, 1, 2)
    # The per-event rows (with the bottomed card names) are kept but not
    # surfaced on the deck page for now.
    assert "bottomed_most" not in interaction


def test_dashboard_static_files_are_cached_and_connections_reused(tmp_path):
    """Hashed assets are immutable; index.html revalidates by Last-Modified;
    one HTTP/1.1 connection serves several requests."""
    db_path = _sample_dashboard_db(tmp_path)
    dist_dir = tmp_path / "dist"
    (dist_dir / "assets").mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><div id='root'></div>", encoding="utf-8")
    (dist_dir / "assets" / "index-AbC123.js").write_text("console.log(1)", encoding="utf-8")
    handler = type(
        "TestDashboardHandler",
        (DashboardHandler,),
        {"db_path": db_path, "static_dir": dist_dir},
    )

    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    conn = None
    thread.start()
    try:
        conn = HTTPConnection("127.0.0.1", server.server_address[1])
        conn.request("GET", "/assets/index-AbC123.js")
        asset = conn.getresponse()
        asset.read()
        sock = conn.sock
        conn.request("GET", "/")
        index = conn.getresponse()
        index.read()
        conn.request("GET", "/", headers={"If-Modified-Since": index.getheader("Last-Modified")})
        revalidated = conn.getresponse()
        revalidated.read()
        conn.request("GET", "/", headers={"If-Modified-Since": "Thu, 01 Jan 2015 00:00:00 GMT"})
        stale = conn.getresponse()
        stale.read()
        reused = conn.sock is sock
    finally:
        if conn is not None:
            conn.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert asset.version == 11 and reused
    assert asset.status == 200
    assert asset.getheader("Cache-Control") == "public, max-age=31536000, immutable"
    assert index.status == 200
    assert index.getheader("Cache-Control") == "no-cache"
    assert index.getheader("Last-Modified")
    assert revalidated.status == 304
    assert stale.status == 200


def test_challenges_lists_only_direct_challenge_games_with_a_record_per_friend(tmp_path):
    from mtga_tracker.dashboard import challenges

    db_path = _sample_dashboard_db(tmp_path)
    assert challenges(db_path) == {"games": [], "friends": [], "total": 0}

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update matches set format = 'Historic', event_name = 'Traditional_DirectGame' "
            "where id = 'match-1'"
        )
        conn.execute("update participants set display_name = 'Pal#123' where role = 'opponent'")
        conn.execute("update games set outcome = 'win' where id = 'game-2'")

    result = challenges(db_path)
    assert result["total"] == 2
    assert [row["game_id"] for row in result["games"]] == ["game-2", "game-1"]
    assert result["friends"] == [
        {
            "friend": "Pal#123",
            "matches": 1,
            "games": 2,
            "wins": 1,
            "losses": 0,
            "last_played": "2026-06-04T00:10:00",
            "win_rate": 100.0,
        }
    ]
    # All Games still lists them.
    assert all_games(db_path)["total"] == 2


DECK_MATCH_COLUMNS = ("deck_match", "deck_match_source", "deck_match_period")


def _opponent_saw_red(db_path):
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "insert into cards (name, primary_type, color_identity, first_seen_at) "
            "values ('Lightning Strike', 'Instant', 'R', '2026-06-04T00:00:00')"
        )
        card_id = conn.execute("select id from cards where name = 'Lightning Strike'").fetchone()[0]
        conn.execute(
            "insert into game_card_summary "
            "(game_id, participant_id, card_id, display_name, type_category, played_count) "
            "values ('game-1', 'opponent-1', ?, 'Lightning Strike (Instant)', 'Instant', 1)",
            (card_id,),
        )


def _drop_deck_match_columns(db_path):
    """The participants table as a build before migration 40 left it."""
    with sqlite3.connect(db_path) as conn:
        for column in DECK_MATCH_COLUMNS:
            conn.execute(f"alter table participants drop column {column}")
        present = {row[1] for row in conn.execute("pragma table_info(participants)")}
    assert not set(DECK_MATCH_COLUMNS) & present


def test_game_detail_shows_a_list_name_before_the_ai_name(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    _opponent_saw_red(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update participants set deck_match = 'Mono-Red Aggro', deck_match_source = 'list', "
            "deck_archetype = 'Red Burn' where id = 'opponent-1'"
        )

    opponent = game_detail(db_path, "game-1")["opponent"]

    assert opponent["deck_label"] == "Mono-Red Aggro"
    assert opponent["deck_label_source"] == "list"
    assert opponent["deck_match"] == "Mono-Red Aggro"
    assert opponent["deck_match_source"] == "list"
    assert opponent["deck_archetype"] == "Red Burn"
    assert opponent["color_label"] == "Mono-Red"


def test_game_detail_shows_the_ai_name_before_a_role_name(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    _opponent_saw_red(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update participants set deck_match = 'Mono-Red Prowess', deck_match_source = 'role', "
            "deck_archetype = 'Red Burn' where id = 'opponent-1'"
        )

    opponent = game_detail(db_path, "game-1")["opponent"]

    assert (opponent["deck_label"], opponent["deck_label_source"]) == ("Red Burn", "ai")
    assert (opponent["deck_match"], opponent["deck_match_source"]) == ("Mono-Red Prowess", "role")


def test_game_detail_falls_back_to_the_colour_label(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set deck_match_source = 'none' where id = 'opponent-1'")
    # Nothing seen: no colours, so no label at all (the page says Unknown).
    opponent = game_detail(db_path, "game-1")["opponent"]
    assert (opponent["deck_label"], opponent["deck_label_source"]) == (None, "colors")

    _opponent_saw_red(db_path)
    opponent = game_detail(db_path, "game-1")["opponent"]
    assert (opponent["deck_label"], opponent["deck_label_source"]) == ("Mono-Red", "colors")
    assert (opponent["deck_match"], opponent["deck_match_source"]) == (None, "none")


def test_game_detail_on_a_database_without_the_deck_match_columns(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    _opponent_saw_red(db_path)
    _drop_deck_match_columns(db_path)

    opponent = game_detail(db_path, "game-1")["opponent"]
    assert (opponent["deck_label"], opponent["deck_label_source"]) == ("Mono-Red", "colors")
    assert (opponent["deck_match"], opponent["deck_match_source"]) == (None, None)

    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set deck_archetype = 'Red Burn' where id = 'opponent-1'")
    opponent = game_detail(db_path, "game-1")["opponent"]
    assert (opponent["deck_label"], opponent["deck_label_source"]) == ("Red Burn", "ai")
    assert (opponent["deck_match"], opponent["deck_match_source"]) == (None, None)


def test_fingerprint_moves_when_a_deck_name_is_stored(tmp_path):
    from mtga_tracker import dashboard as dash

    db_path = _sample_dashboard_db(tmp_path)
    before = dash._analytics_fingerprint(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "update participants set deck_match = 'Mono-Red Aggro', deck_match_source = 'list' "
            "where id = 'opponent-1'"
        )
    after = dash._analytics_fingerprint(db_path)
    assert after is not None and after != before

    # Replacing a stored name keeps the count of tried rows: the fingerprint
    # must still move, for a better source...
    def replace(name, source):
        with sqlite3.connect(db_path) as conn:
            conn.execute(
                "update participants set deck_match = ?, deck_match_source = ? "
                "where id = 'opponent-1'",
                (name, source),
            )
        return dash._analytics_fingerprint(db_path)

    named = replace("Izzet Spells", "role")
    upgraded = replace("Izzet Spells", "list")
    assert upgraded != named
    # ...and for another name of the same source and the same length.
    renamed = replace("Izzet Prowls", "list")
    assert len("Izzet Prowls") == len("Izzet Spells")
    assert renamed != upgraded
    # The same rows give the same fingerprint.
    assert dash._analytics_fingerprint(db_path) == renamed

    # A database without the columns fingerprints as before: the same fields
    # in the same places, without the deck-name term.
    _drop_deck_match_columns(db_path)
    without = dash._analytics_fingerprint(db_path)
    assert without is not None
    assert without[:-1] == renamed[:-2]
    assert without[-1] == renamed[-1]


def _matchup_db(tmp_path):
    """Hand-counted games for the Matchups rows.

    Boros Mouse meets "Mono-Red Aggro" (a list name) in a Bo1 Standard win and
    a Bo3 Standard match whose first game, by start time, is a loss (the ids
    sort the other way round); "Dimir Midrange" (an AI name only) in a
    Historic loss; "Izzet Prowess" (a role name) in an Explorer win; and an
    unnamed opponent in a two-game Bo1 match (a draw, an unknown result).
    Izzet Spells beats "Dimir Midrange" in Historic. A named Brawl game and a
    named draft game are left out.
    """
    db_path = tmp_path / "matchups.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-03T00:00:00')"
        )
        matches = [
            ("bo1-std", "Ladder", 1),
            ("bo1-hist", "Historic_Ladder", 1),
            ("bo1-exp", "Explorer_Ladder", 1),
            ("bo1-none", "Ladder", 1),
            ("bo3-std", "Traditional_Ladder", 3),
            ("bo1-izzet", "Historic_Ladder", 1),
            ("brawl", "Play_Brawl_Historic", 1),
            ("draft", "QuickDraft_FDN_20260101", 1),
        ]
        conn.executemany(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values (?, 's', ?, ?, ?, ?)",
            [(match_id, fmt, fmt, fmt, best_of) for match_id, fmt, best_of in matches],
        )
        # (game, match, number, started_at, outcome, own deck,
        #  deck_match, deck_match_source, deck_archetype)
        games = [
            (
                "a1",
                "bo1-std",
                1,
                "2026-06-03T01:00:00",
                "win",
                "Boros Mouse",
                "Mono-Red Aggro",
                "list",
                "Red Burn",
            ),
            (
                "a2",
                "bo1-hist",
                1,
                "2026-06-03T02:00:00",
                "loss",
                "Boros Mouse",
                None,
                "none",
                "Dimir Midrange",
            ),
            (
                "a3",
                "bo1-exp",
                1,
                "2026-06-03T03:00:00",
                "win",
                "Boros Mouse",
                "Izzet Prowess",
                "role",
                None,
            ),
            ("a4", "bo1-none", 1, "2026-06-03T04:00:00", "draw", "Boros Mouse", None, "none", None),
            ("a5", "bo1-none", 2, "2026-06-03T04:20:00", None, "Boros Mouse", "", "role", " "),
            (
                "m5-c",
                "bo3-std",
                1,
                "2026-06-04T23:50:00",
                "loss",
                "Boros Mouse",
                "Mono-Red Aggro",
                "list",
                None,
            ),
            (
                "m5-b",
                "bo3-std",
                2,
                "2026-06-05T00:10:00",
                "win",
                "Boros Mouse",
                "Mono-Red Aggro",
                "list",
                None,
            ),
            (
                "m5-a",
                "bo3-std",
                3,
                "2026-06-05T00:30:00",
                "win",
                "Boros Mouse",
                "Mono-Red Aggro",
                "list",
                None,
            ),
            (
                "i1",
                "bo1-izzet",
                1,
                "2026-06-03T05:00:00",
                "win",
                "Izzet Spells",
                "Dimir Midrange",
                "rule",
                None,
            ),
            (
                "br",
                "brawl",
                1,
                "2026-06-03T06:00:00",
                "win",
                "Boros Mouse",
                "Mono-Red Aggro",
                "list",
                "Red Burn",
            ),
            (
                "dr",
                "draft",
                1,
                "2026-06-03T07:00:00",
                "loss",
                "Boros Mouse",
                "Mono-Red Aggro",
                "list",
                "Red Burn",
            ),
        ]
        for game_id, match_id, number, started_at, outcome, deck, match, source, ai in games:
            conn.execute(
                "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
                "values (?, 's', ?, ?, ?, ?)",
                (game_id, match_id, number, started_at, outcome),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, deck_name) "
                "values (?, ?, 1, 'player', 'Tapps', ?)",
                (f"p-{game_id}", game_id, deck),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, "
                "deck_match, deck_match_source, deck_archetype) "
                "values (?, ?, 2, 'opponent', 'Opponent', ?, ?, ?)",
                (f"o-{game_id}", game_id, match, source, ai),
            )
    return db_path


def _matchup(deck, opponent, games, wins, losses, win_rate, g1=(0, 0), later=(0, 0)):
    return {
        "deck_name": deck,
        "opponent_deck": opponent,
        "games": games,
        "wins": wins,
        "losses": losses,
        "win_rate": win_rate,
        "g1_wins": g1[0],
        "g1_losses": g1[1],
        "later_wins": later[0],
        "later_losses": later[1],
    }


BOROS_MATCHUPS = [
    _matchup("Boros Mouse", "Mono-Red Aggro", 4, 3, 1, 75.0, g1=(0, 1), later=(2, 0)),
    _matchup("Boros Mouse", None, 2, 0, 0, None),
    _matchup("Boros Mouse", "Dimir Midrange", 1, 0, 1, 0.0),
    _matchup("Boros Mouse", "Izzet Prowess", 1, 1, 0, 100.0),
]


def test_matchup_rows_group_by_the_shown_deck_name(tmp_path):
    db_path = _matchup_db(tmp_path)

    assert dashboard_snapshot(db_path)["matchups"] == BOROS_MATCHUPS + [
        _matchup("Izzet Spells", "Dimir Midrange", 1, 1, 0, 100.0),
    ]


def test_matchup_rows_keep_the_game_number_under_a_date_filter(tmp_path):
    """A date filter that leaves out game 1 of a match does not make game 2
    the first."""
    db_path = _matchup_db(tmp_path)

    rows = dashboard_snapshot(db_path, since="2026-06-05")["matchups"]

    assert rows == [_matchup("Boros Mouse", "Mono-Red Aggro", 2, 2, 0, 100.0, later=(2, 0))]


def test_matchup_rows_split_bo3_games_by_the_stored_game_number(tmp_path):
    """A match whose only saved game is game 2 (game 1 was never persisted)
    counts it as a later game; a Bo3 game without a number counts in neither
    half but still in the totals."""
    db_path = _matchup_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into matches (id, session_id, format, queue, event_name, best_of) "
            "values (?, 's', 'Traditional_Ladder', 'Traditional_Ladder', "
            "'Traditional_Ladder', 3)",
            [("bo3-late",), ("bo3-unnumbered",)],
        )
        for game_id, match_id, number, outcome in (
            ("late", "bo3-late", 2, "win"),
            ("unnumbered", "bo3-unnumbered", None, "loss"),
        ):
            conn.execute(
                "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
                "values (?, 's', ?, ?, '2026-06-06T01:00:00', ?)",
                (game_id, match_id, number, outcome),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, deck_name) "
                "values (?, ?, 1, 'player', 'Tapps', 'Orzhov Tokens')",
                (f"p-{game_id}", game_id),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, "
                "deck_match, deck_match_source) "
                "values (?, ?, 2, 'opponent', 'Opponent', 'Azorius Control', 'list')",
                (f"o-{game_id}", game_id),
            )

    rows = dashboard_snapshot(db_path, deck="Orzhov Tokens")["matchups"]

    assert rows == [_matchup("Orzhov Tokens", "Azorius Control", 2, 1, 1, 50.0, later=(1, 0))]


def test_matchup_rows_without_the_deck_match_columns_use_the_ai_name(tmp_path):
    db_path = _matchup_db(tmp_path)
    _drop_deck_match_columns(db_path)

    assert dashboard_snapshot(db_path)["matchups"] == [
        _matchup("Boros Mouse", None, 6, 3, 1, 75.0, g1=(0, 1), later=(2, 0)),
        _matchup("Boros Mouse", "Dimir Midrange", 1, 0, 1, 0.0),
        _matchup("Boros Mouse", "Red Burn", 1, 1, 0, 100.0),
        _matchup("Izzet Spells", None, 1, 1, 0, 100.0),
    ]


def test_deck_detail_carries_the_decks_matchups(tmp_path):
    db_path = _matchup_db(tmp_path)

    assert deck_detail(db_path, "Boros Mouse")["matchups"] == BOROS_MATCHUPS


def _named_opponents_db(tmp_path, games):
    """One Bo1 match per game. Each game is (id, format, outcome, own deck,
    deck_match, deck_match_source, deck_archetype, colours the opponent
    revealed: a card of each letter, "C" a colourless one)."""
    db_path = tmp_path / "named-opponents.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-03T00:00:00')"
        )
        card_ids = {}
        for letter in "WUBRGC":
            identity = "" if letter == "C" else letter
            cursor = conn.execute(
                "insert into cards (name, primary_type, color_identity, first_seen_at) "
                "values (?, 'Instant', ?, '2026-06-03T00:00:00')",
                (f"Test {letter} Spell", identity),
            )
            card_ids[letter] = cursor.lastrowid
        for number, (game_id, fmt, outcome, deck, match, source, ai, colours) in enumerate(games):
            conn.execute(
                "insert into matches (id, session_id, format, queue, event_name, best_of) "
                "values (?, 's', ?, ?, ?, 1)",
                (f"m-{game_id}", fmt, fmt, fmt),
            )
            conn.execute(
                "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
                "values (?, 's', ?, 1, ?, ?)",
                (
                    game_id,
                    f"m-{game_id}",
                    f"2026-06-03T{number // 60:02d}:{number % 60:02d}:00",
                    outcome,
                ),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, deck_name) "
                "values (?, ?, 1, 'player', 'Tapps', ?)",
                (f"p-{game_id}", game_id, deck),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, "
                "deck_match, deck_match_source, deck_archetype) "
                "values (?, ?, 2, 'opponent', 'Opponent', ?, ?, ?)",
                (f"o-{game_id}", game_id, match, source, ai),
            )
            for letter in colours:
                conn.execute(
                    "insert into game_card_summary "
                    "(game_id, participant_id, card_id, display_name, type_category, played_count) "
                    "values (?, ?, ?, ?, 'Instant', 1)",
                    (game_id, f"o-{game_id}", card_ids[letter], f"Test {letter} Spell"),
                )
    return db_path


def _read_only(db_path):
    return sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)


def _matchup_decks(db_path, where="1 = 1", params=()):
    conn = _read_only(db_path)
    try:
        return dashboard._matchup_deck_info(conn, where, list(params))
    finally:
        conn.close()


def _deck_info(name, colors, source, type_text=None, group=None):
    """A ``matchup_decks`` entry; ``type`` and ``group`` default to what
    ``deck_names`` makes of the name (their own test gives them by hand)."""
    from mtga_tracker import deck_names

    return {
        "opponent_deck": name,
        "colors": colors,
        "source": source,
        "type": deck_names.split_name(name, source)[1] if type_text is None else type_text,
        "group": deck_names.group_of(name, source) if group is None else group,
    }


def test_matchup_deck_info_carries_type_and_group(tmp_path):
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("w1", "Ladder", "win", "Boros Mouse", "Mono-White Lifegain", "rule", None, "W"),
            ("w2", "Ladder", "win", "Boros Mouse", "Mono-White Lifegain", "rule", None, "W"),
            ("o1", "Ladder", "loss", "Boros Mouse", "Orzhov Lifegain", "list", None, "WB"),
            ("o2", "Ladder", "loss", "Boros Mouse", None, "none", "Orzhov lifegain", "WB"),
            ("a1", "Ladder", "win", "Boros Mouse", "Azorius Control", "list", None, "WU"),
            ("d1", "Ladder", "win", "Boros Mouse", "Dimir Control", "rule", None, "UB"),
            ("y1", "Ladder", "win", "Boros Mouse", "Yore Dinosaurs", "list", None, "WUBR"),
            ("y2", "Ladder", "win", "Boros Mouse", None, "none", "Dune Chanter Ramp", "WBRG"),
            ("m1", "Ladder", "win", "Boros Mouse", None, "none", "Mardu", "WBR"),
        ],
    )

    by_name = {entry["opponent_deck"]: entry for entry in _matchup_decks(db_path)}
    assert {name: (entry["type"], entry["group"]) for name, entry in by_name.items()} == {
        "Azorius Control": ("Control", "Azorius Control"),
        "Dimir Control": ("Control", "Dimir Control"),
        "Dune Chanter Ramp": ("Dune Chanter Ramp", "Dune Chanter Ramp"),
        "Mardu": ("", "Mardu"),
        "Mono-White Lifegain": ("Lifegain", "Lifegain"),
        "Orzhov Lifegain": ("Lifegain", "Lifegain"),
        # Groups are one without regard to case, spelled as the most-faced name's.
        "Orzhov lifegain": ("lifegain", "Lifegain"),
        "Yore Dinosaurs": ("Dinosaurs", "Dinosaurs"),
    }
    # The keys before them are as they were.
    assert list(by_name["Azorius Control"]) == [
        "opponent_deck",
        "colors",
        "source",
        "type",
        "group",
    ]


def test_matchup_deck_info_takes_colours_from_the_name_first(tmp_path):
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("a1", "Ladder", "win", "Boros Mouse", "Azorius Control", "list", None, "R"),
            ("a2", "Ladder", "loss", "Boros Mouse", "Azorius Control", "list", None, "R"),
        ],
    )

    assert _matchup_decks(db_path) == [_deck_info("Azorius Control", "WU", "list")]


def test_matchup_deck_info_shows_a_colorless_name_as_colorless(tmp_path):
    # A name the player sets as "Colorless <type>" states no colour to
    # ``colors_in_name``; its pips must not be the colours seen.
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("c1", "Ladder", "win", "Boros Mouse", "Colorless Eldrazi", "user", None, "RG"),
            ("c2", "Ladder", "loss", "Boros Mouse", "No-Color Artifacts", "rule", None, "U"),
            ("f1", "Ladder", "win", "Boros Mouse", "4c Legends", "user", None, "WUBR"),
        ],
    )

    assert _matchup_decks(db_path) == [
        # A four-colour name keeps the colours seen: the name holds no letters.
        _deck_info("4c Legends", "WUBR", "user"),
        _deck_info("Colorless Eldrazi", "C", "user"),
        _deck_info("No-Color Artifacts", "C", "rule"),
    ]


def test_matchup_deck_info_falls_back_to_colours_seen_in_half_the_games(tmp_path):
    lifegain = [
        (f"l{n}", "Ladder", "win", "Boros Mouse", "Lifegain", "rule", None, colours)
        for n, colours in enumerate(("W", "W", "W", "W", "WB", ""))
    ]
    burn = [
        (f"b{n}", "Ladder", "loss", "Boros Mouse", "Burn", "role", None, colours)
        for n, colours in enumerate(("R", "W", "U"))
    ]
    eldrazi = [
        (f"e{n}", "Ladder", "loss", "Boros Mouse", "Eldrazi Ramp", "makeup", None, colours)
        for n, colours in enumerate(("C", ""))
    ]
    db_path = _named_opponents_db(tmp_path, lifegain + burn + eldrazi)

    assert _matchup_decks(db_path) == [
        # Each colour seen once in three: none reaches half, and the tie goes
        # to the first in WUBRG.
        _deck_info("Burn", "W", "role"),
        # Colourless only when no colour was seen.
        _deck_info("Eldrazi Ramp", "C", "makeup"),
        # White in all five games that showed a colour; black in one.
        _deck_info("Lifegain", "W", "rule"),
    ]


def test_matchup_deck_info_reports_the_commonest_source(tmp_path):
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("d1", "Ladder", "win", "Boros Mouse", "Dimir Midrange", "rule", None, "UB"),
            ("d2", "Ladder", "win", "Boros Mouse", "Dimir Midrange", "rule", None, "UB"),
            ("d3", "Ladder", "win", "Boros Mouse", None, "none", "Dimir Midrange", "UB"),
            # A tie goes to the stronger source.
            ("i1", "Ladder", "win", "Boros Mouse", "Izzet Prowess", "list", None, "UR"),
            ("i2", "Ladder", "win", "Boros Mouse", None, "none", "Izzet Prowess", "UR"),
        ],
    )

    assert _matchup_decks(db_path) == [
        _deck_info("Dimir Midrange", "UB", "rule"),
        _deck_info("Izzet Prowess", "UR", "list"),
    ]


def test_matchup_deck_info_leaves_out_brawl_limited_and_unnamed_games(tmp_path):
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("c1", "Ladder", "win", "Boros Mouse", "Mono-Red Aggro", "list", None, "R"),
            ("br", "Play_Brawl_Historic", "win", "Boros Mouse", "Golgari Food", "list", None, "BG"),
            ("dr", "QuickDraft_FDN_20260101", "loss", "Boros Mouse", None, None, "Selesnya", "WG"),
            ("un", "Ladder", "loss", "Boros Mouse", None, "none", None, "UB"),
        ],
    )

    assert _matchup_decks(db_path) == [_deck_info("Mono-Red Aggro", "R", "list")]


def test_matchup_deck_info_without_the_deck_match_columns_or_game_derived(tmp_path):
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("r1", "Ladder", "win", "Boros Mouse", "Mono-Red Aggro", "list", "Red Burn", "R"),
            ("r2", "Ladder", "win", "Boros Mouse", "Mono-Red Aggro", "list", None, "R"),
            ("r3", "Ladder", "loss", "Boros Mouse", None, None, "Red Burn", "R"),
        ],
    )
    expected = [
        _deck_info("Mono-Red Aggro", "R", "list"),
        _deck_info("Red Burn", "R", "ai"),
    ]
    assert _matchup_decks(db_path) == expected
    # Counted from stored values, the same.
    game_derived.run_backfill(db_path, pause=0)
    with sqlite3.connect(db_path) as conn:
        assert conn.execute(f"select count(*) from {game_derived.TABLE}").fetchone()[0] == 3
    assert _matchup_decks(db_path) == expected

    _drop_deck_match_columns(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(f"drop table {game_derived.TABLE}")

    assert _matchup_decks(db_path) == [_deck_info("Red Burn", "R", "ai")]


#: Opponents of three of your decks (one unnamed), over constructed, Brawl and
#: limited queues; one game showed no colour.
GRID_GAMES = [
    ("g1", "Ladder", "win", "Boros Mouse", "Azorius Control", "list", None, "R"),
    ("g2", "Ladder", "loss", "Boros Mouse", "Azorius Control", "list", None, "WU"),
    ("g3", "Ladder", "win", "Izzet Spells", "Azorius Control", "list", None, "WU"),
    ("g4", "Historic_Ladder", "loss", "Izzet Spells", None, "none", "Lifegain", "W"),
    ("g5", "Historic_Ladder", "draw", None, None, "none", "Lifegain", "W"),
    ("g6", "Ladder", "win", None, None, "none", None, "R"),
    ("g7", "Play_Brawl_Historic", "win", "Boros Mouse", "Mono-Red Aggro", "list", None, "R"),
    ("g8", "QuickDraft_FDN_20260101", "loss", "Boros Mouse", None, None, None, "WU"),
    ("g9", "Ladder", None, "Boros Mouse", None, None, None, ""),
    ("g10", "Ladder", "loss", "Izzet Spells", None, "none", "Lifegain", "WB"),
]


def test_opponent_color_deck_rows_sum_to_opponent_color_rows(tmp_path):
    db_path = _named_opponents_db(tmp_path, GRID_GAMES)
    conn = _read_only(db_path)
    try:
        by_color = dashboard._opponent_color_rows(conn, "1 = 1", [])
        by_deck = dashboard._opponent_color_deck_rows(conn, "1 = 1", [])
    finally:
        conn.close()

    assert by_deck == [
        {
            "color_label": "Azorius",
            "colors": "WU",
            "deck_name": "Boros Mouse",
            "games": 2,
            "wins": 0,
            "losses": 2,
        },
        {
            "color_label": "Azorius",
            "colors": "WU",
            "deck_name": "Izzet Spells",
            "games": 1,
            "wins": 1,
            "losses": 0,
        },
        {
            "color_label": "Mono-Red",
            "colors": "R",
            "deck_name": "Boros Mouse",
            "games": 2,
            "wins": 2,
            "losses": 0,
        },
        {
            "color_label": "Mono-Red",
            "colors": "R",
            "deck_name": "(unknown)",
            "games": 1,
            "wins": 1,
            "losses": 0,
        },
        {
            "color_label": "Mono-White",
            "colors": "W",
            "deck_name": "(unknown)",
            "games": 1,
            "wins": 0,
            "losses": 0,
        },
        {
            "color_label": "Mono-White",
            "colors": "W",
            "deck_name": "Izzet Spells",
            "games": 1,
            "wins": 0,
            "losses": 1,
        },
        {
            "color_label": "Orzhov",
            "colors": "WB",
            "deck_name": "Izzet Spells",
            "games": 1,
            "wins": 0,
            "losses": 1,
        },
    ]
    for row in by_color:
        decks = [deck for deck in by_deck if deck["color_label"] == row["color_label"]]
        for key in ("games", "wins", "losses"):
            assert sum(deck[key] for deck in decks) == row[key], (row["color_label"], key)
        assert {deck["colors"] for deck in decks} == {row["colors"]}
    assert {row["color_label"] for row in by_color} == {row["color_label"] for row in by_deck}


#: The Overview's colour and matchup rows of ``GRID_GAMES`` as they were before
#: the new lists were added.
GRID_OPPONENT_COLORS = [
    {
        "color_label": "Azorius",
        "colors": "WU",
        "games": 3,
        "wins": 1,
        "losses": 2,
        "win_rate": 33.3,
        "pct_of_games": 33.3,
    },
    {
        "color_label": "Mono-Red",
        "colors": "R",
        "games": 3,
        "wins": 3,
        "losses": 0,
        "win_rate": 100.0,
        "pct_of_games": 33.3,
    },
    {
        "color_label": "Mono-White",
        "colors": "W",
        "games": 2,
        "wins": 0,
        "losses": 1,
        "win_rate": 0.0,
        "pct_of_games": 22.2,
    },
    {
        "color_label": "Orzhov",
        "colors": "WB",
        "games": 1,
        "wins": 0,
        "losses": 1,
        "win_rate": 0.0,
        "pct_of_games": 11.1,
    },
]
GRID_MATCHUPS = [
    _matchup("(unknown)", "Lifegain", 1, 0, 0, None),
    _matchup("(unknown)", None, 1, 1, 0, 100.0),
    _matchup("Boros Mouse", "Azorius Control", 2, 1, 1, 50.0),
    _matchup("Boros Mouse", None, 1, 0, 0, None),
    _matchup("Izzet Spells", "Lifegain", 2, 0, 2, 0.0),
    _matchup("Izzet Spells", "Azorius Control", 1, 1, 0, 100.0),
]


def test_snapshot_and_deck_detail_carry_the_new_lists(tmp_path):
    db_path = _named_opponents_db(tmp_path, GRID_GAMES)
    conn = _read_only(db_path)
    try:
        color_decks = dashboard._opponent_color_deck_rows(conn, "1 = 1", [])
        matchup_decks = dashboard._matchup_deck_info(conn, "1 = 1", [])
    finally:
        conn.close()

    snapshot = dashboard_snapshot(db_path)

    assert snapshot["opponent_colors"] == GRID_OPPONENT_COLORS
    assert snapshot["matchups"] == GRID_MATCHUPS
    assert snapshot["opponent_color_decks"] == color_decks
    assert (
        snapshot["matchup_decks"]
        == matchup_decks
        == [
            _deck_info("Azorius Control", "WU", "list"),
            _deck_info("Lifegain", "W", "ai"),
        ]
    )
    # Over the deck's own games: black in one of Lifegain's two is half.
    assert deck_detail(db_path, "Izzet Spells")["matchup_decks"] == [
        _deck_info("Azorius Control", "WU", "list"),
        _deck_info("Lifegain", "WB", "ai"),
    ]
    assert deck_detail(db_path, "Boros Mouse")["matchup_decks"] == [
        # Colours from the name, though Boros Mouse saw them show red.
        _deck_info("Azorius Control", "WU", "list"),
    ]


def test_the_overview_tallies_opponent_colours_twice(tmp_path, monkeypatch):
    """Once split by your deck for both colour tables, once by opponent deck name."""
    db_path = _named_opponents_db(tmp_path, GRID_GAMES)
    calls = []
    tallies = dashboard._opponent_color_tallies

    def counting(conn, where, params, group_sql=()):
        calls.append(tuple(group_sql))
        return tallies(conn, where, params, group_sql)

    monkeypatch.setattr(dashboard, "_opponent_color_tallies", counting)
    dashboard_snapshot(db_path)

    assert len(calls) == 2
    assert calls[0] == (dashboard._PLAYER_DECK_SQL,)


def test_opponent_color_tallies_take_braces_in_a_group_expression(tmp_path):
    db_path = _named_opponents_db(
        tmp_path,
        [
            ("b1", "Ladder", "win", "Boros Mouse", "Mono-Red Aggro", "list", None, "R"),
            ("b2", "Ladder", "loss", "Boros Mouse", "Mono-Red Aggro", "list", None, "R"),
        ],
    )
    expected = {("Ladder", "R", "win", "{x}"): 1, ("Ladder", "R", "loss", "{x}"): 1}

    def tallies():
        conn = _read_only(db_path)
        try:
            counted = dashboard._opponent_color_tallies(conn, "1 = 1", [], ("'{x}'",))
        finally:
            conn.close()
        # Computed and stored letters are spelt differently ("RC", "CR").
        return {
            (fmt, normalize_colors(letters), outcome, *groups): count
            for (fmt, letters, _commander, outcome, *groups), count in counted.items()
        }

    # Every game computed, then every game counted from its stored row.
    assert tallies() == expected
    game_derived.run_backfill(db_path, pause=0)
    assert tallies() == expected


def _matchup_sums(rows, opponent_deck):
    """The focus view's totals from the Matchups rows of one opponent deck."""
    rows = [row for row in rows if row["opponent_deck"] == opponent_deck]
    return {
        "games": sum(row["games"] for row in rows),
        "wins": sum(row["wins"] for row in rows),
        "losses": sum(row["losses"] for row in rows),
        "g1": {
            "wins": sum(row["g1_wins"] for row in rows),
            "losses": sum(row["g1_losses"] for row in rows),
        },
        "later": {
            "wins": sum(row["later_wins"] for row in rows),
            "losses": sum(row["later_losses"] for row in rows),
        },
    }


def _name_games(detail):
    """The names of a matchup detail with their games alone."""
    return [{"name": entry["name"], "games": entry["games"]} for entry in detail["names"]]


def _focus_totals(detail):
    """The detail's totals and its Bo3 halves (game 1, games 2 and 3), as the
    Matchups rows split them."""
    return {
        **{key: detail[key] for key in ("games", "wins", "losses")},
        "g1": {key: detail["game1"][key] for key in ("wins", "losses")},
        "later": {
            key: detail["game2"][key] + detail["game3"][key] for key in ("wins", "losses")
        },
    }


def test_matchup_detail_totals_equal_the_matchup_rows(tmp_path):
    db_path = _matchup_db(tmp_path)
    checked = 0
    for filters in ({}, {"deck": "Boros Mouse"}, {"deck": "Izzet Spells"}, {"since": "2026-06-05"}):
        rows = dashboard_snapshot(db_path, **filters)["matchups"]
        names = {row["opponent_deck"] for row in rows if row["opponent_deck"] is not None}
        assert names
        for name in names:
            detail = dashboard.matchup_detail(db_path, name, **filters)
            assert _focus_totals(detail) == _matchup_sums(rows, name), (filters, name)
            expected_rate = dashboard._win_rate(detail["wins"], detail["losses"])
            assert detail["win_rate"] == expected_rate
            checked += 1
    assert checked >= 6

    detail = dashboard.matchup_detail(db_path, "Mono-Red Aggro")
    assert _focus_totals(detail) == {
        "games": 4,
        "wins": 3,
        "losses": 1,
        "g1": {"wins": 0, "losses": 1},
        "later": {"wins": 2, "losses": 0},
    }
    assert detail["win_rate"] == 75.0
    assert detail["last_faced"] == "2026-06-05T00:30:00"
    assert (detail["opponent_deck"], detail["colors"], detail["source"]) == (
        "Mono-Red Aggro",
        "R",
        "list",
    )


def test_matchup_detail_splits_play_and_draw_by_went_first(tmp_path):
    db_path = _matchup_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "update participants set went_first = ? where id = ?",
            [(1, "p-a1"), (1, "p-m5-c"), (0, "p-m5-b"), (None, "p-m5-a")],
        )

    detail = dashboard.matchup_detail(db_path, "Mono-Red Aggro")

    assert (detail["wins"], detail["losses"]) == (3, 1)
    # m5-a, a win with no turn order, counts in neither.
    assert detail["play"] == {"wins": 1, "losses": 1}
    assert detail["draw"] == {"wins": 1, "losses": 0}


def _opponent_cards(db_path, rows):
    """(game, card name, type, times played) rows for the opponent of each game."""
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into game_card_summary "
            "(game_id, participant_id, display_name, type_category, played_count) "
            "values (?, ?, ?, ?, ?)",
            [(game, f"o-{game}", name, kind, played) for game, name, kind, played in rows],
        )


def test_matchup_detail_lists_nonland_cards_by_games_played(tmp_path):
    db_path = _matchup_db(tmp_path)
    mono_red = ("a1", "m5-c", "m5-b", "m5-a")
    rows = [
        # Two names of one card, one game holding both: two games.
        ("a1", "Opt", "Instant", 1),
        ("a1", "Opt (Instant)", "Instant", 1),
        ("m5-c", "Opt (Instant)", "Instant", 2),
        # Lands, by type or by the name's suffix, and a card never played.
        *((game, "Mountain", "Land", 2) for game in mono_red),
        *((game, "Swiftwater Cliffs (Land)", None, 1) for game in mono_red),
        *((game, "Shock", "Instant", 0) for game in mono_red),
        *((game, "Monastery Swiftspear (Creature)", "Creature", 1) for game in mono_red[:3]),
        # Thirteen cards of one game each: only the first ten by name fit.
        *(("m5-b", f"Card {letter}", "Creature", 1) for letter in "MLKJIHGFEDCBA"),
        # The same name's Brawl and draft games are not its games.
        ("br", "Brawl Only Card", "Creature", 1),
        ("dr", "Draft Only Card", "Creature", 1),
        ("br", "Opt", "Instant", 1),
        ("dr", "Opt", "Instant", 1),
        # Another deck's cards.
        ("a2", "Dimir Card", "Creature", 1),
        ("i1", "Dimir Card", "Creature", 1),
    ]
    _opponent_cards(db_path, rows)

    cards = dashboard.matchup_detail(db_path, "Mono-Red Aggro")["cards"]

    assert cards == [
        {"display_name": "Monastery Swiftspear", "type_category": "Creature", "games": 3},
        {"display_name": "Opt", "type_category": "Instant", "games": 2},
        *(
            {"display_name": f"Card {letter}", "type_category": "Creature", "games": 1}
            for letter in "ABCDEFGHIJ"
        ),
    ]
    # Observed cards and art are useful even on the first encounter.
    dimir = dashboard.matchup_detail(db_path, "Dimir Midrange", deck="Izzet Spells")
    assert dimir["games"] == 1
    assert dimir["cards"] == [{"display_name": "Dimir Card", "type_category": "Creature", "games": 1}]
    assert dimir["art"]["card_name"] == "Dimir Card"
    assert dashboard.matchup_detail(db_path, "Mono-Red Aggro", deck="Boros Mouse")["cards"] == cards
    filtered = dashboard.matchup_detail(db_path, "Mono-Red Aggro", since="2026-06-05")
    assert len(filtered["cards"]) == 12
    assert filtered["cards"][0]["games"] == 1


def test_matchup_detail_recent_is_the_newest_thirty_as_all_games_rows(tmp_path):
    outcomes = ["loss", "win"] * 17
    games = [
        (f"l{n:02d}", "Ladder", outcome, "Boros Mouse", "Lifegain", "rule", None, "W")
        for n, outcome in enumerate(outcomes)
    ]
    # Newer than all of them, but a Brawl game.
    games.append(("br", "Play_Brawl_Historic", "win", "Boros Mouse", "Lifegain", "rule", None, "W"))
    db_path = _named_opponents_db(tmp_path, games)
    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set went_first = 1 where id = 'p-l33'")
        conn.execute("update participants set deck_name = NULL where id = 'p-l32'")

    detail = dashboard.matchup_detail(db_path, "Lifegain")

    assert detail["games"] == 34
    assert [game["game_id"] for game in detail["recent"]] == [f"l{n:02d}" for n in range(33, 3, -1)]
    # Each row is the All Games row of that game, with the opponent's shown name.
    every_game = {row["game_id"]: row for row in dashboard.all_games(db_path)["games"]}
    for row in detail["recent"]:
        assert {key: value for key, value in row.items() if key != "opponent_deck"} == (
            every_game[row["game_id"]]
        )
        assert row["opponent_deck"] == "Lifegain"
    newest = detail["recent"][0]
    assert (newest["outcome"], newest["went_first"], newest["deck_name"]) == (
        "win",
        1,
        "Boros Mouse",
    )
    assert newest["format_label"] == "Standard Best-of-1 (Ranked)"
    assert newest["opp_colors"] == "W"
    assert {"is_flood", "is_screw", "cards_seen", "lands_seen", "replay"} <= set(newest)
    assert detail["recent"][1]["deck_name"] == "(unknown)"
    assert detail["last_faced"] == detail["recent"][0]["started_at"]


def test_matchup_detail_recent_rows_of_a_group_name_each_game(tmp_path, monkeypatch):
    db_path = _lifegain_db(tmp_path)
    whole = dashboard.matchup_detail(db_path, group="Lifegain")
    assert [(row["game_id"], row["opponent_deck"]) for row in whole["recent"]] == [
        ("l5", "Selesnya lifegain"),
        ("l4", "Mono-White Lifegain"),
        ("l3", "Orzhov Lifegain"),
        ("l2", "Orzhov Lifegain"),
        ("l1", "Orzhov Lifegain"),
    ]
    # Read a name at a time, the merged rows are the same.
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 1)
    monkeypatch.setattr(dashboard, "_MATCHUP_RECENT_GAMES", 3)
    sliced = dashboard.matchup_detail(db_path, group="Lifegain")
    assert sliced["recent"] == whole["recent"][:3]


def test_matchup_detail_art_is_the_most_played_card(tmp_path):
    db_path = _lifegain_db(tmp_path)
    # Even a single game can supply art.
    assert dashboard.matchup_detail(db_path, "Selesnya lifegain")["art"]["card_name"] == "Test G Spell"
    with sqlite3.connect(db_path) as conn:
        cursor = conn.execute(
            "insert into cards (name, arena_id, primary_type, color_identity, first_seen_at) "
            "values ('Ajani''s Pridemate', 91234, 'Creature', 'W', '2026-06-03T00:00:00')"
        )
        card_id = cursor.lastrowid
    _opponent_cards(
        db_path,
        [
            *((game, "Plains", "Land", 1) for game in ("l1", "l2", "l3", "l4", "l5")),
            ("l1", "Sheltered by Ghosts", "Enchantment", 1),
            ("l4", "Sheltered by Ghosts", "Enchantment", 1),
        ],
    )
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "insert into game_card_summary "
            "(game_id, participant_id, card_id, display_name, type_category, played_count) "
            "values (?, ?, ?, 'Ajani''s Pridemate (Creature)', 'Creature', 1)",
            # Every game, as many as the colour test cards: first by name.
            [(game, f"o-{game}", card_id) for game in ("l1", "l2", "l3", "l4", "l5")],
        )

    detail = dashboard.matchup_detail(db_path, group="Lifegain")

    # The Plains of every game is never the art: the list holds no lands.
    assert detail["cards"][0]["display_name"] == "Ajani's Pridemate"
    assert detail["art"] == {
        "card_name": "Ajani's Pridemate",
        "image_url": "https://api.scryfall.com/cards/arena/91234?format=image&version=art_crop",
        "image_fallback_url": (
            "https://api.scryfall.com/cards/named?fuzzy=Ajani%27s%20Pridemate"
            "&format=image&version=art_crop"
        ),
    }
    # A card the cards table does not know goes by name.
    with sqlite3.connect(db_path) as conn:
        conn.execute("delete from cards where id = ?", (card_id,))
    dashboard.clear_response_cache()
    art = dashboard.matchup_detail(db_path, group="Lifegain")["art"]
    assert art["image_url"].startswith("https://api.scryfall.com/cards/named?fuzzy=Ajani")
    assert art["image_fallback_url"] is None


def test_matchup_detail_leaves_out_brawl_and_limited_games(tmp_path):
    db_path = _matchup_db(tmp_path)

    detail = dashboard.matchup_detail(db_path, "Mono-Red Aggro")

    assert detail["games"] == 4
    assert {game["game_id"] for game in detail["recent"]} == {"a1", "m5-c", "m5-b", "m5-a"}
    # A name faced only in Brawl or limited has no games here.
    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set deck_match = 'Golgari Food' where id = 'o-br'")
        conn.execute("update participants set deck_match = 'Selesnya Go Wide' where id = 'o-dr'")
    for name in ("Golgari Food", "Selesnya Go Wide"):
        with pytest.raises(LookupError):
            dashboard.matchup_detail(db_path, name)


def test_matchup_detail_without_the_deck_match_columns_uses_the_ai_name(tmp_path):
    db_path = _matchup_db(tmp_path)
    _drop_deck_match_columns(db_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute(f"drop table if exists {game_derived.TABLE}")

    detail = dashboard.matchup_detail(db_path, "Red Burn")

    assert _focus_totals(detail) == {
        "games": 1,
        "wins": 1,
        "losses": 0,
        "g1": {"wins": 0, "losses": 0},
        "later": {"wins": 0, "losses": 0},
    }
    assert (detail["colors"], detail["source"]) == ("", "ai")
    assert [game["game_id"] for game in detail["recent"]] == ["a1"]
    assert dashboard.matchup_detail(db_path, "Dimir Midrange")["games"] == 1
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, "Mono-Red Aggro")


def test_matchup_detail_of_several_names_sums_them_and_lists_them(tmp_path):
    db_path = _matchup_db(tmp_path)
    rows = dashboard_snapshot(db_path)["matchups"]
    one = dashboard.matchup_detail(db_path, "Mono-Red Aggro")
    other = dashboard.matchup_detail(db_path, "Dimir Midrange")

    both = dashboard.matchup_detail(db_path, ["Dimir Midrange", "Mono-Red Aggro", "No Such Deck"])

    sums = _matchup_sums(rows, "Mono-Red Aggro")
    for key, value in _matchup_sums(rows, "Dimir Midrange").items():
        sums[key] = (
            {half: sums[key][half] + value[half] for half in value}
            if isinstance(value, dict)
            else sums[key] + value
        )
    assert _focus_totals(both) == sums
    # The first name asked for; the names found, most games first.
    assert both["opponent_deck"] == "Dimir Midrange"
    assert _name_games(both) == [
        {"name": "Mono-Red Aggro", "games": one["games"]},
        {"name": "Dimir Midrange", "games": other["games"]},
    ]
    # Colours and source are the most-faced name's.
    assert (both["colors"], both["source"]) == (one["colors"], one["source"])
    assert both["last_faced"] == max(one["last_faced"], other["last_faced"])
    assert len(both["recent"]) == min(8, one["games"] + other["games"])


def test_matchup_detail_of_one_name_only_gains_names(tmp_path):
    db_path = _matchup_db(tmp_path)
    detail = dashboard.matchup_detail(db_path, "Mono-Red Aggro")
    assert detail["names"] == [
        {"name": "Mono-Red Aggro", "games": 4, "colors": "R", "source": "list", "type": "Aggro"}
    ]
    assert dashboard.matchup_detail(db_path, ["Mono-Red Aggro"]) == detail
    assert dashboard.matchup_detail(db_path, ["Mono-Red Aggro", "Mono-Red Aggro"]) == detail
    assert list(detail) == [
        "opponent_deck",
        "group",
        "colors",
        "source",
        "games",
        "wins",
        "losses",
        "win_rate",
        "last_faced",
        "play",
        "draw",
        "ranked",
        "unranked",
        "bo1",
        "bo3",
        "game1",
        "game2",
        "game3",
        "bo3_matches",
        "cards",
        "art",
        "recent",
        "names",
        "decks",
        "plan_group",
        "insights",
    ]
    assert detail["group"] is None
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, [])
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, ["", "  "])


def _lifegain_db(tmp_path):
    """Three Lifegain names (one written in another case), an Aggro name and
    a Brawl Lifegain game, against two of your decks."""
    games = [
        ("l1", "Ladder", "win", "Boros Mouse", "Orzhov Lifegain", "rule", None, "WB"),
        ("l2", "Ladder", "loss", "Boros Mouse", "Orzhov Lifegain", "rule", None, "WB"),
        ("l3", "Ladder", "win", "Izzet Spells", "Orzhov Lifegain", "rule", None, "WB"),
        ("l4", "Ladder", "win", "Boros Mouse", "Mono-White Lifegain", "rule", None, "W"),
        ("l5", "Historic_Ladder", "loss", "Izzet Spells", "Selesnya lifegain", "rule", None, "GW"),
        ("r1", "Ladder", "loss", "Boros Mouse", "Mono-Red Aggro", "list", None, "R"),
        ("br", "Play_Brawl_Historic", "win", "Boros Mouse", "Azorius Lifegain", "rule", None, "WU"),
    ]
    return _named_opponents_db(tmp_path, games)


def _without_request_keys(detail):
    return {key: value for key, value in detail.items() if key not in ("opponent_deck", "group")}


def test_matchup_detail_of_a_group_is_the_detail_of_its_names(tmp_path):
    db_path = _lifegain_db(tmp_path)
    info = _matchup_decks(db_path)
    names = [entry["opponent_deck"] for entry in info if entry["group"].casefold() == "lifegain"]
    assert names == ["Mono-White Lifegain", "Orzhov Lifegain", "Selesnya lifegain"]

    detail = dashboard.matchup_detail(db_path, group="lifegain")

    # The group as the data spells it (the most-faced name's), and its names'
    # detail, the Brawl game and the Aggro name left out.
    assert (detail["opponent_deck"], detail["group"]) == ("Lifegain", "Lifegain")
    assert _without_request_keys(detail) == _without_request_keys(
        dashboard.matchup_detail(db_path, names)
    )
    assert detail["games"] == 5
    assert [entry["name"] for entry in detail["names"]] == [
        "Orzhov Lifegain",
        "Mono-White Lifegain",
        "Selesnya lifegain",
    ]
    for key in ("games", "wins", "losses"):
        assert sum(entry[key] for entry in detail["names"]) == detail[key]
        for entry in detail["names"]:
            assert entry[key] == dashboard.matchup_detail(db_path, entry["name"])[key]
    # A group is asked for by its name alone: names beside it are not read.
    assert dashboard.matchup_detail(db_path, "Mono-Red Aggro", group=" Lifegain ") == detail
    # The filters choose the names: under Boros Mouse, only two have games.
    narrowed = dashboard.matchup_detail(db_path, group="Lifegain", deck="Boros Mouse")
    assert [entry["name"] for entry in narrowed["names"]] == [
        "Orzhov Lifegain",
        "Mono-White Lifegain",
    ]
    assert narrowed["games"] == 3


def test_matchup_detail_of_a_group_with_no_names_in_view_raises_lookup_error(tmp_path):
    db_path = _lifegain_db(tmp_path)
    for group in ("Tokens", "Orzhov", "Azorius Lifegain"):
        with pytest.raises(LookupError):
            dashboard.matchup_detail(db_path, group=group)
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, group="Lifegain", since="2027-01-01")
    # An empty group is no group: the name is required again.
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, group="  ")


def test_matchup_detail_decks_are_the_matchup_rows_by_your_deck(tmp_path):
    db_path = _matchup_db(tmp_path)
    for filters in ({}, {"deck": "Boros Mouse"}, {"since": "2026-06-05"}):
        rows = dashboard_snapshot(db_path, **filters)["matchups"]
        for name in {row["opponent_deck"] for row in rows if row["opponent_deck"] is not None}:
            expected = sorted(
                (
                    {
                        "deck_name": row["deck_name"],
                        "games": row["games"],
                        "wins": row["wins"],
                        "losses": row["losses"],
                        "win_rate": row["win_rate"],
                    }
                    for row in rows
                    if row["opponent_deck"] == name
                ),
                key=lambda row: (-row["games"], row["deck_name"].casefold()),
            )
            assert dashboard.matchup_detail(db_path, name, **filters)["decks"] == expected


def test_matchup_detail_reads_the_names_a_slice_at_a_time(tmp_path, monkeypatch):
    db_path = _lifegain_db(tmp_path)
    _opponent_cards(
        db_path,
        [
            *((game, "Sheltered by Ghosts", "Enchantment", 1) for game in ("l1", "l3", "l4", "l5")),
            ("l2", "Lightning Helix", "Instant", 1),
        ],
    )
    whole = dashboard.matchup_detail(db_path, group="Lifegain")
    by_name = dashboard.matchup_detail(db_path, ["Orzhov Lifegain", "Mono-White Lifegain"])
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 1)
    assert dashboard.matchup_detail(db_path, group="Lifegain") == whole
    assert dashboard.matchup_detail(db_path, ["Orzhov Lifegain", "Mono-White Lifegain"]) == by_name
    # A card's games across two slices count once each.
    assert {
        "display_name": "Sheltered by Ghosts",
        "type_category": "Enchantment",
        "games": 4,
    } in whole["cards"]
    assert [game["game_id"] for game in whole["recent"]] == ["l5", "l4", "l3", "l2", "l1"]


def test_matchup_route_takes_a_group(tmp_path):
    db_path = _lifegain_db(tmp_path)
    replies = _get_all(
        db_path,
        [
            "/api/matchup?group=Lifegain&deck=Boros%20Mouse",
            "/api/matchup?group=",
            "/api/matchup?group=%20",
            "/api/matchup?group=Tokens",
            "/api/matchup?group=Lifegain&since=2027-01-01",
        ],
    )
    status, cache_control, body = replies[0]
    assert (status, cache_control) == (200, "no-store")
    assert json.loads(body) == dashboard.matchup_detail(
        db_path, group="Lifegain", deck="Boros Mouse"
    )
    assert [reply[0] for reply in replies[1:]] == [400, 400, 404, 404]


def _split_db(tmp_path, games):
    """Games against named opponents with their matches spelt out. Each game is
    (id, match id, format, best of, game number, outcome, opponent deck name);
    games of one match id share its format and best-of."""
    db_path = tmp_path / "splits.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "insert into tracker_sessions (id, started_at) values ('s', '2026-06-03T00:00:00')"
        )
        seen = set()
        for number, (game_id, match_id, fmt, best_of, game_number, outcome, name) in enumerate(
            games
        ):
            if match_id not in seen:
                seen.add(match_id)
                conn.execute(
                    "insert into matches (id, session_id, format, queue, event_name, best_of) "
                    "values (?, 's', ?, ?, ?, ?)",
                    (match_id, fmt, fmt, fmt, best_of),
                )
            conn.execute(
                "insert into games (id, session_id, match_id, game_number, started_at, outcome) "
                "values (?, 's', ?, ?, ?, ?)",
                (game_id, match_id, game_number, f"2026-06-03T00:{number:02d}:00", outcome),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, deck_name) "
                "values (?, ?, 1, 'player', 'Tapps', 'Boros Mouse')",
                (f"p-{game_id}", game_id),
            )
            conn.execute(
                "insert into participants (id, game_id, seat_id, role, display_name, "
                "deck_match, deck_match_source) values (?, ?, 2, 'opponent', 'Opponent', ?, 'rule')",
                (f"o-{game_id}", game_id, name),
            )
    return db_path


def _record(games, wins, losses):
    return {"games": games, "wins": wins, "losses": losses}


_NO_GAMES = {"games": 0, "wins": 0, "losses": 0}


def test_matchup_detail_splits_ranked_and_unranked_queues(tmp_path):
    db_path = _split_db(
        tmp_path,
        [
            ("r1", "m-r1", "Ladder", 1, 1, "win", "Orzhov Lifegain"),
            ("r2", "m-r2", "Historic_Ladder", 1, 1, "loss", "Orzhov Lifegain"),
            ("u1", "m-u1", "Play", 1, 1, "win", "Orzhov Lifegain"),
            ("u2", "m-u2", "Play", 1, 1, "loss", "Orzhov Lifegain"),
            ("u3", "m-u3", "Historic_Play", 1, 1, "loss", "Orzhov Lifegain"),
            ("u4", "m-u4", "Play", 1, 1, "draw", "Orzhov Lifegain"),
        ],
    )
    for fmt in ("Ladder", "Historic_Ladder"):
        assert dashboard._is_constructed_ranked_format(fmt)
    for fmt in ("Play", "Historic_Play"):
        assert not dashboard._is_constructed_ranked_format(fmt)

    detail = dashboard.matchup_detail(db_path, "Orzhov Lifegain")

    assert detail["ranked"] == _record(2, 1, 1)
    # A draw is a game, neither a win nor a loss.
    assert detail["unranked"] == _record(4, 1, 2)
    # Every game here is Bo1.
    assert detail["bo1"] == _record(6, 2, 3)
    for split in ("bo3", "game1", "game2", "game3"):
        assert detail[split] == _NO_GAMES
    assert detail["bo3_matches"] == {"matches": 0, "wins": 0, "losses": 0}
    # One side only: the other side is there, with no games.
    only_ranked = dashboard.matchup_detail(db_path, "Orzhov Lifegain", fmt="Ladder")
    assert only_ranked["ranked"] == _record(1, 1, 0)
    assert only_ranked["unranked"] == _NO_GAMES


def test_matchup_detail_splits_bo3_games_by_game_number_and_counts_matches_once(tmp_path):
    db_path = _split_db(
        tmp_path,
        [
            # Won 2-1 over three games.
            ("a1", "m-a", "Traditional_Ladder", 3, 1, "loss", "Mono-Red Aggro"),
            ("a2", "m-a", "Traditional_Ladder", 3, 2, "win", "Mono-Red Aggro"),
            ("a3", "m-a", "Traditional_Ladder", 3, 3, "win", "Mono-Red Aggro"),
            # Lost 0-2.
            ("b1", "m-b", "Constructed_BestOf3", 3, 1, "loss", "Mono-Red Aggro"),
            ("b2", "m-b", "Constructed_BestOf3", 3, 2, "loss", "Mono-Red Aggro"),
            # Won 2-0.
            ("c1", "m-c", "Traditional_Ladder", 3, 1, "win", "Mono-Red Aggro"),
            ("c2", "m-c", "Traditional_Ladder", 3, 2, "win", "Mono-Red Aggro"),
            # Left at 1-1: a match, neither won nor lost.
            ("d1", "m-d", "Traditional_Ladder", 3, 1, "win", "Mono-Red Aggro"),
            ("d2", "m-d", "Traditional_Ladder", 3, 2, "loss", "Mono-Red Aggro"),
        ],
    )

    detail = dashboard.matchup_detail(db_path, "Mono-Red Aggro")

    assert detail["bo1"] == _NO_GAMES
    assert detail["bo3"] == _record(9, 5, 4)
    assert detail["game1"] == _record(4, 2, 2)
    assert detail["game2"] == _record(4, 2, 2)
    assert detail["game3"] == _record(1, 1, 0)
    assert detail["bo3_matches"] == {"matches": 4, "wins": 2, "losses": 1}
    assert detail["ranked"] == _record(7, 5, 2)
    assert detail["unranked"] == _record(2, 0, 2)
    # A filter that keeps one game of a match counts the match by that game.
    since = dashboard.matchup_detail(db_path, "Mono-Red Aggro", since="2026-06-03T00:02:00")
    assert since["bo3_matches"]["matches"] == 4


def test_matchup_detail_splits_a_mixed_history(tmp_path):
    db_path = _matchup_db(tmp_path)

    detail = dashboard.matchup_detail(db_path, "Mono-Red Aggro")

    # a1 (Bo1, won) and a Bo3 match lost in game 1, then won in games 2 and 3.
    assert detail["bo1"] == _record(1, 1, 0)
    assert detail["bo3"] == _record(3, 2, 1)
    assert (detail["game1"], detail["game2"], detail["game3"]) == (
        _record(1, 0, 1),
        _record(1, 1, 0),
        _record(1, 1, 0),
    )
    assert detail["bo3_matches"] == {"matches": 1, "wins": 1, "losses": 0}
    # Ladder and Traditional_Ladder are both ranked; the Brawl and draft games are not counted.
    assert detail["ranked"] == _record(4, 3, 1)
    assert detail["unranked"] == _NO_GAMES
    for split in ("ranked", "unranked"):
        assert detail[split]["games"] <= detail["games"]
    assert detail["ranked"]["games"] + detail["unranked"]["games"] == detail["games"]
    assert detail["bo1"]["games"] + detail["bo3"]["games"] == detail["games"]


def test_matchup_detail_counts_a_match_spanning_two_names_once(tmp_path, monkeypatch):
    # Without the deck-name columns a game is named by its own Deck AI reply,
    # so one match can carry two names of a group, here in two slices.
    db_path = _split_db(
        tmp_path,
        [
            ("a1", "m-a", "Traditional_Ladder", 3, 1, "win", "Orzhov Lifegain"),
            ("a2", "m-a", "Traditional_Ladder", 3, 2, "loss", "Mono-White Lifegain"),
            ("a3", "m-a", "Traditional_Ladder", 3, 3, "win", "Orzhov Lifegain"),
            ("b1", "m-b", "Ladder", 1, 1, "loss", "Mono-White Lifegain"),
        ],
    )
    whole = dashboard.matchup_detail(db_path, group="Lifegain")
    assert whole["bo3_matches"] == {"matches": 1, "wins": 1, "losses": 0}
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 1)
    sliced = dashboard.matchup_detail(db_path, group="Lifegain")
    assert sliced == whole
    assert sliced["bo3"] == _record(3, 2, 1)
    assert sliced["bo1"] == _record(1, 0, 1)
    assert _without_request_keys(sliced) == _without_request_keys(
        dashboard.matchup_detail(db_path, [entry["name"] for entry in sliced["names"]])
    )


def test_matchup_detail_unknown_or_empty_name_raises_lookup_error(tmp_path):
    db_path = _matchup_db(tmp_path)

    for name in ("", "   ", None, "No Such Deck", "mono-red aggro"):
        with pytest.raises(LookupError):
            dashboard.matchup_detail(db_path, name)
    # A filter that leaves none of its games.
    with pytest.raises(LookupError):
        dashboard.matchup_detail(db_path, "Dimir Midrange", since="2026-06-05")
    with pytest.raises(FileNotFoundError):
        dashboard.matchup_detail(tmp_path / "missing.sqlite3", "Mono-Red Aggro")


def test_matchup_route_answers_an_awkward_name(tmp_path):
    from urllib.parse import quote

    awkward = 'R&D "Burn" / 100%? #1'
    db_path = _matchup_db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set deck_match = ? where id = 'o-a3'", (awkward,))
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    replies = []
    thread.start()
    try:
        for path in (
            f"/api/matchup?opponent_deck={quote(awkward, safe='')}&deck=Boros%20Mouse",
            "/api/matchup",
            "/api/matchup?opponent_deck=",
            "/api/matchup?opponent_deck=No%20Such%20Deck",
        ):
            conn = HTTPConnection("127.0.0.1", server.server_address[1])
            try:
                conn.request("GET", path)
                response = conn.getresponse()
                reply = (response.status, response.getheader("Cache-Control"), response.read())
                replies.append(reply)
            finally:
                conn.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    status, cache_control, body = replies[0]
    assert (status, cache_control) == (200, "no-store")
    payload = json.loads(body)
    assert payload["opponent_deck"] == awkward
    assert (payload["games"], payload["wins"]) == (1, 1)
    assert payload["recent"][0]["game_id"] == "a3"
    assert [reply[0] for reply in replies[1:]] == [400, 400, 404]


def _get_all(db_path, paths):
    """(status, Cache-Control, body) for each GET of ``paths`` from a dashboard."""
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    replies = []
    thread.start()
    try:
        for path in paths:
            conn = HTTPConnection("127.0.0.1", server.server_address[1])
            try:
                conn.request("GET", path)
                response = conn.getresponse()
                replies.append(
                    (response.status, response.getheader("Cache-Control"), response.read())
                )
            finally:
                conn.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
    return replies


def test_matchup_route_takes_opponent_deck_more_than_once(tmp_path):
    from urllib.parse import quote

    db_path = _matchup_db(tmp_path)
    awkward = 'R&D "Burn" / 100%? #1'
    with sqlite3.connect(db_path) as conn:
        conn.execute("update participants set deck_match = ? where id = 'o-a3'", (awkward,))
    replies = _get_all(
        db_path,
        [
            "/api/matchup?opponent_deck=Mono-Red%20Aggro"
            f"&opponent_deck={quote(awkward, safe='')}&opponent_deck=",
            "/api/matchup?opponent_deck=Mono-Red%20Aggro",
            "/api/matchup?opponent_deck=&opponent_deck=",
        ],
    )

    status, _cache, body = replies[0]
    assert status == 200
    payload = json.loads(body)
    assert payload["opponent_deck"] == "Mono-Red Aggro"
    assert _name_games(payload) == [
        {"name": "Mono-Red Aggro", "games": 4},
        {"name": awkward, "games": 1},
    ]
    assert payload["games"] == 5
    assert json.loads(replies[1][2]) == dashboard.matchup_detail(db_path, "Mono-Red Aggro")
    assert replies[2][0] == 400


def test_deck_types_route(tmp_path, monkeypatch):
    from mtga_tracker import deck_names, deck_names_file
    from tests.deck_names_fixtures import SAMPLE_FILE

    db_path = _matchup_db(tmp_path)
    paths = [
        "/api/deck-types?format=Ladder",
        "/api/deck-types?format=Traditional_Ladder&by_color=1",
        "/api/deck-types?format=QuickDraft_FDN_20260101",
        "/api/deck-types",
    ]
    monkeypatch.setattr(deck_names_file, "current", lambda: deck_names.parse_file(SAMPLE_FILE))
    with_file = _get_all(db_path, paths)
    monkeypatch.setattr(deck_names_file, "current", lambda: None)
    without_file = _get_all(db_path, paths[:1])

    standard = ["Auras", "Prowess", "Energy", *deck_names.ROLE_TYPES]
    assert [json.loads(body) for _status, _cache, body in with_file] == [
        {"types": standard},
        {"types": standard, "by_color": {"W": ["Auras"], "UR": ["Prowess"]}},
        {"types": []},  # a format with no deck pool
        {"types": []},
    ]
    assert {(status, cache) for status, cache, _body in with_file} == {(200, "no-store")}
    # No file: the six roles.
    assert json.loads(without_file[0][2]) == {"types": list(deck_names.ROLE_TYPES)}


def test_chart_context_keeps_an_earlier_prefix_and_the_match_result(tmp_path):
    db_path = _sample_dashboard_db(tmp_path)
    today = dashboard.datetime.now().date().isoformat()
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE games SET started_at='2025-01-01T00:00:00' WHERE id='game-2'")
        conn.execute("UPDATE matches SET best_of=3, match_result='loss'")
        conn.execute("UPDATE games SET started_at=? WHERE id='game-1'", (today + "T00:00:00",))
        conn.executemany(
            """INSERT INTO games (id, session_id, match_id, started_at, outcome)
               VALUES (?, 'session-1', 'match-1', '2025-01-01T00:00:00', 'win')""",
            [(f"extra-{index:02d}",) for index in range(75)],
        )
    for options, count in [({"trend_days": 1}, 1), ({"trend_games": 10}, 10)]:
        args = dict(options, chart_context=True, days=7)
        body = json.loads(dashboard.snapshot_body(db_path, **args))
        assert body == dashboard_snapshot(db_path, **args)
        assert len(body["trend"]) == 59 + count
        assert all(row.get("before_range") for row in body["trend"][:-count])
        assert all("before_range" not in row for row in body["trend"][-count:])
        assert body["trend"][-1]["game_id"] == "game-1"
        assert body["rank_progress"][0]["match_result"] == "loss"
        assert body["rank_progress"][0]["outcome"] == "win"
    scoped = dashboard.snapshot_trend(db_path, "Boros Mouse", "Play", 1, chart_context=True)
    assert {row["game_id"] for row in scoped} <= {"game-1", "game-2"}
    assert not dashboard.snapshot_trend(db_path, fmt="Draft", trend_days=1, chart_context=True)
    assert len(json.loads(dashboard.snapshot_body(db_path, trend_days=1))["trend"]) == 1
