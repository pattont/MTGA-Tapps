import json
import sqlite3

import pytest
from datetime import datetime, timedelta

from mtga_tracker.analytics import AnalyticsStore, SessionSnapshot
from mtga_tracker import live_api


def _store(tmp_path):
    store = AnalyticsStore(tmp_path / "tracker.sqlite3")
    store.connect()
    return store


def _session(session_id="S1", games=3, wins=2, losses=1):
    return SessionSnapshot(
        session_id=session_id,
        started_at=datetime(2026, 8, 23, 10, 0, 0),
        games_played=games,
        wins=wins,
        losses=losses,
        draws=0,
        unknown_results=0,
        runtime_seconds=1200,
    )


def _log_line(store, text, style=None, turn=None, lives=(20, 20), live=None, at=None):
    store.record_console_log(
        _session(),
        created_at=at or datetime.now(),
        match_started_at=None,
        elapsed_seconds=None,
        turn_number=turn,
        active_player=None,
        style=style,
        text=text,
        player_life=lives[0],
        opponent_life=lives[1],
        live=live,
    )


def _game_event(store, game_id, text, event_type=None, turn=None, actor=None, lives=(20, 20)):
    conn = store.connect()
    with conn:
        conn.execute(
            """
            INSERT INTO game_events (
                session_id, match_id, game_id, event_time, elapsed_seconds,
                turn_number, phase, step, participant_id, seat_id, actor_role,
                event_type, text, player_life, opponent_life
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "S1",
                "M1",
                game_id,
                datetime.now().isoformat(),
                30,
                turn,
                None,
                None,
                None,
                None,
                actor,
                event_type,
                text,
                lives[0],
                lives[1],
            ),
        )


def _live(now=None, **overrides):
    payload = {
        "session_id": "S1",
        "updated_at": (now or datetime.now()).isoformat(),
        "in_game": 1,
        "game_id": "G1",
        "match_id": "M1",
        "format": "Standard Brawl",
        "match_type": "best_of_1",
        "game_number": 1,
        "player_name": "Travis",
        "opponent_name": "Villain#12345",
        "deck_name": "Skellies",
        "turn_number": 7,
        "active_role": "opponent",
        "on_play": 1,
        "player_life": 18,
        "opponent_life": 11,
        "mulligans": 1,
        "game_started_at": datetime.now().isoformat(),
        "player_commanders": json.dumps(["Wilhelt, the Rotcleaver"]),
        "opponent_commanders": json.dumps(["Atraxa, Praetors' Voice"]),
    }
    payload.update(overrides)
    return payload


def test_live_payload_snapshot_today_and_events(tmp_path):
    store = _store(tmp_path)
    _log_line(store, "any console line", live=_live())
    # The feed serves game_events — the same rows the /game Timeline shows.
    _game_event(
        store,
        "G1",
        "Opponent: Casts [Atraxa, Praetors' Voice]",
        "cast",
        turn=7,
        actor="opponent",
        lives=(18, 11),
    )
    _game_event(store, "G2", "a different game's event", "cast", turn=2)
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "live"
    assert payload["now"]["opponent_name"] == "Villain#12345"
    assert payload["now"]["player_commanders"] == ["Wilhelt, the Rotcleaver"]
    assert payload["now"]["opponent_commanders"] == ["Atraxa, Praetors' Voice"]
    # Records count calendar days, never the tracker session.
    assert "session" not in payload
    assert payload["today"]["games"] == 0 and payload["today"]["win_rate"] is None
    # Only the current game's (G1) events; timeline-shaped rows.
    assert [event["text"] for event in payload["events"]] == [
        "Opponent: Casts [Atraxa, Praetors' Voice]"
    ]
    event = payload["events"][0]
    assert event["event_type"] == "cast"
    assert event["actor_role"] == "opponent"
    assert event["turn_number"] == 7
    assert isinstance(event["text_segments"], list) and event["text_segments"]
    assert payload["seq"] == event["id"]

    # Delta: nothing new after seq — only the refresh tail (already-sent
    # rows re-served so in-place corrections propagate; client merges by id).
    delta = live_api.build_live_payload(tmp_path / "tracker.sqlite3", since=payload["seq"])
    assert [event["text"] for event in delta["events"]] == [
        "Opponent: Casts [Atraxa, Praetors' Voice]"
    ]
    assert delta["seq"] == payload["seq"]


def test_feed_tail_and_colors_survive_game_end(tmp_path):
    """Arena flushes the endgame log lines in the same burst that completes
    the match, and the tracker's final live_status write clears game_id —
    the feed must still serve those trailing events, and the previous-game
    scoreboard must pick up colors from the persisted summary."""
    store = _store(tmp_path)
    _log_line(store, "mid game", live=_live())
    _game_event(store, "G1", "You: Casts [Llanowar Elves]", "cast", turn=7, actor="player")
    mid = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert len(mid["events"]) == 1

    # Game over: endgame events land, then live_status loses its game_id.
    _game_event(
        store,
        "G1",
        "Opponent: lost 4 life (now 0)",
        "life_loss",
        turn=9,
        actor="opponent",
        lives=(13, 0),
    )
    _log_line(
        store,
        "match complete",
        live=_live(in_game=0, game_id=None, match_id=None, player_life=None, opponent_life=None),
    )
    # The persisted game summary knows each side's colors.
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO participants (id, game_id, role) VALUES ('P1', 'G1', 'player'), ('P2', 'G1', 'opponent')"
        )
        conn.execute(
            "INSERT INTO cards (name, color_identity, first_seen_at) VALUES ('Llanowar Elves', 'G', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO cards (name, color_identity, first_seen_at) VALUES ('Lightning Helix', 'WR', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name, played_count) "
            "SELECT 'G1', 'P1', id, name, 1 FROM cards WHERE name = 'Llanowar Elves'"
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name, played_count) "
            "SELECT 'G1', 'P2', id, name, 2 FROM cards WHERE name = 'Lightning Helix'"
        )
    store.close()

    after = live_api.build_live_payload(tmp_path / "tracker.sqlite3", since=mid["seq"])
    assert after["tracker"]["state"] == "idle"
    # The tail event still arrives, under the finished game's id.
    assert "Opponent: lost 4 life (now 0)" in [event["text"] for event in after["events"]]
    assert after["now"]["game_id"] == "G1"
    # Colors fall back to the persisted summary once live_status goes blank.
    assert after["now"]["player_colors"] == "G"
    assert after["now"]["opponent_colors"] == "WR"


def test_fresh_session_starts_with_a_clean_feed(tmp_path):
    """A new tracker session (restart, next day) must not resurrect the
    previous session's last game: retention is scoped to the current
    session, so the feed and scoreboard stay consistent with an empty
    Today's Games rail after a date rollover."""
    store = _store(tmp_path)
    # Yesterday's session left events behind (helper writes session "S1").
    _game_event(store, "G1", "Opponent: cast [Boros Charm]", "cast", turn=9, actor="opponent")
    # The tracker restarted under a new session, nothing played yet.
    _log_line(
        store,
        "startup",
        live=_live(session_id="S2", in_game=0, game_id=None, match_id=None),
    )
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "idle"
    assert payload["events"] == []
    assert payload["now"]["game_id"] is None


def test_seat_colors_reports_colorless_deck(tmp_path):
    """An opponent whose every known card is colorless shows "C" (the
    colorless diamond), not blank — colorless is a real identity."""
    store = _store(tmp_path)
    _log_line(store, "any", live=_live())
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO participants (id, game_id, role) VALUES ('P1', 'G1', 'player'), ('P2', 'G1', 'opponent')"
        )
        conn.execute(
            "INSERT INTO cards (name, color_identity, first_seen_at) VALUES "
            "('Mind Stone', '', '2026-01-01'), ('Forsaken Monument', '', '2026-01-01'), ('Llanowar Elves', 'G', '2026-01-01')"
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name, played_count) "
            "SELECT 'G1', 'P2', id, name, 1 FROM cards WHERE color_identity = ''"
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name, played_count) "
            "SELECT 'G1', 'P1', id, name, 1 FROM cards WHERE name = 'Llanowar Elves'"
        )
        # Clear live colors so the payload uses the summary fallback.
        conn.execute("UPDATE live_status SET player_colors = NULL, opponent_colors = NULL")
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["now"]["player_colors"] == "G"
    assert payload["now"]["opponent_colors"] == "C"


def test_patched_event_text_reaches_delta_polls(tmp_path):
    """A target printed as "[ID: N]" (hidden object) gets patched in place
    once the object reveals — and the correction must reach a live page
    that already received the stale line (the delta re-serves a short tail
    the client merges by id)."""
    store = _store(tmp_path)
    _log_line(store, "any", live=_live())
    _game_event(
        store,
        "G1",
        "Opponent: cast [Flashback (Instant)] -> [ID: 301]",
        "cast",
        turn=9,
        actor="opponent",
    )
    first = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert "[ID: 301]" in first["events"][0]["text"]

    store.patch_event_texts(
        session_id="S1", game_id="G1", needle="[ID: 301]", replacement="[Boros Charm]"
    )
    store.close()

    # The already-sent row comes back corrected on the next delta poll.
    delta = live_api.build_live_payload(tmp_path / "tracker.sqlite3", since=first["seq"])
    texts = [event["text"] for event in delta["events"]]
    assert "Opponent: cast [Flashback (Instant)] -> [Boros Charm]" in texts
    assert not any("[ID: 301]" in text for text in texts)


def test_later_reveal_cannot_rewrite_earlier_target(tmp_path):
    from mtga_tracker.state import GameState
    from mtga_tracker.tracker_state_lookup import TrackerStateLookupMixin

    store = _store(tmp_path)
    _log_line(store, "any", live=_live())
    _game_event(
        store,
        "G1",
        "Opponent: cast [Flashback (Instant)] -> [ID: 301]",
        "cast",
        turn=9,
        actor="opponent",
    )

    class FakeCardDb:
        def get_card_name(self, grp_id):
            return "Boros Charm" if grp_id == 94149 else f"Card #{grp_id}"

    class Stub(TrackerStateLookupMixin):
        def __init__(self):
            self.game_state = GameState()
            self.game_state.in_match = True
            self.game_state.game_start_time = object()
            self.game_state.stack_items[448] = {"label": "[Flashback (Instant)] -> [ID: 301]"}
            self.card_db = FakeCardDb()
            self.session_id = "S1"

        def _lookup_object(self, instance_id, game_objects_by_id=None):
            return self.game_state.object_snapshots.get(instance_id) or {}

        def _refresh_fallback_name_text(self, name):
            return name

        def _current_game_id(self):
            return "G1"

        def _analytics_store(self):
            return store

    stub = Stub()
    stub._snapshot_game_objects(
        [
            {
                "instanceId": 301,
                "grpId": 94149,
                "visibility": "Visibility_Public",
                "cardTypes": ["CardType_Instant"],
            }
        ]
    )
    assert stub._object_display_label(stub._lookup_object(301), 301) == "Boros Charm"
    assert "ID: 301" in stub.game_state.stack_items[448]["label"]
    row = store.connect().execute("SELECT text FROM game_events WHERE game_id = 'G1'").fetchone()
    store.close()
    assert row[0] == "Opponent: cast [Flashback (Instant)] -> [ID: 301]"


def test_live_color_index_survives_missing_arena_color_column():
    """The live pips must not go blank when Arena's schema hides its color
    column: mana costs and the analytics DB's own cards table fill in."""
    import sqlite3

    from mtga_tracker.state import CardEvent
    from mtga_tracker.tracker_analytics import TrackerAnalyticsMixin

    class FakeCardDb:
        def mana_cost_index_by_name(self):
            return {"Lightning Helix": ("{R}{W}", 2.0), "Mind Stone": ("{2}", 2.0)}

        def color_identity_index_by_name(self):
            return {}  # Arena schema without a usable color column

    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE cards (name TEXT, color_identity TEXT)")
    conn.execute("INSERT INTO cards VALUES ('Llanowar Elves', 'G'), ('Mind Stone', '')")

    class FakeStore:
        def connect(self):
            return conn

    stub = TrackerAnalyticsMixin.__new__(TrackerAnalyticsMixin)
    stub.card_db = FakeCardDb()
    stub._analytics_store = lambda: FakeStore()  # type: ignore[method-assign]

    colors = stub._live_colors_for(
        [CardEvent("Llanowar Elves", "you"), CardEvent("Lightning Helix", "you")]
    )
    assert colors == "WRG"
    # All known cards colorless -> "C" (a real color identity in MTG);
    # unknown names alone contribute nothing.
    assert (
        stub._live_colors_for([CardEvent("Mind Stone", "you"), CardEvent("Mystery", "you")]) == "C"
    )
    assert stub._live_colors_for([CardEvent("Mystery", "you")]) == ""
    # A colorless card next to colored ones never repaints the side.
    assert (
        stub._live_colors_for([CardEvent("Mind Stone", "you"), CardEvent("Llanowar Elves", "you")])
        == "G"
    )


def test_offline_and_idle_states(tmp_path):
    store = _store(tmp_path)
    stale = datetime.now() - timedelta(minutes=5)
    _log_line(store, "old line", live=_live(now=stale, in_game=0))
    store.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "offline"

    store = _store(tmp_path)
    store.touch_live_status("S1", datetime.now())
    store.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "idle"


def test_handle_get_routes_and_parses_since(tmp_path):
    store = _store(tmp_path)
    _log_line(store, "hello", live=_live())
    _game_event(store, "G1", "You: Casts [Llanowar Elves]", "cast", turn=1, actor="player")
    store.close()
    db = tmp_path / "tracker.sqlite3"

    assert live_api.handle_get("/api/other", {}, db) is None
    status, body = live_api.handle_get("/api/live", {"since": ["not-a-number"]}, db)
    assert status == 200
    assert [event["text"] for event in body["events"]] == ["You: Casts [Llanowar Elves]"]


def test_handle_get_events_zero_skips_the_feed(tmp_path):
    """Stream widgets that show only the scoreboard ask for events=0."""
    store = _store(tmp_path)
    _log_line(store, "hello", live=_live())
    _game_event(store, "G1", "You: Casts [Llanowar Elves]", "cast", turn=1, actor="player")
    store.close()
    db = tmp_path / "tracker.sqlite3"

    status, body = live_api.handle_get("/api/live", {"events": ["0"], "since": ["7"]}, db)
    assert status == 200
    assert body["events"] == []
    assert body["seq"] == 7
    assert body["now"]["opponent_name"] == "Villain#12345"
    assert body["today"]["date"] == datetime.now().strftime("%Y-%m-%d")


def test_settings_tracker_info_reads_live_status_paths(monkeypatch, tmp_path):
    import os
    from pathlib import Path

    from mtga_tracker import settings, settings_api, startup

    monkeypatch.setattr(settings, "SETTINGS_PATH", tmp_path / "settings.json")
    monkeypatch.setattr(startup, "_launch_target", lambda: None)

    store = _store(tmp_path)
    home = str(Path.home())
    _log_line(
        store,
        "startup",
        live=_live(
            in_game=0,
            log_path=f"{home}/Library/Logs/Wizards Of The Coast/MTGA/Player.log",
            card_db_path=f"{home}/MTGA/Raw_CardDatabase_abc.mtga",
            db_path=str(tmp_path / "tracker.sqlite3"),
            tracker_version="9.9.9",
        ),
    )
    store.close()

    status, body = settings_api.handle_get("/api/settings", tmp_path / "tracker.sqlite3")
    assert status == 200
    info = body["tracker"]
    # The redacted form is platform-native: ~/... on macOS/Linux, %USERPROFILE%\... on Windows.
    from mtga_tracker.rendering import HOME_PLACEHOLDER

    def redacted(relative):
        return HOME_PLACEHOLDER + os.sep + str(Path(relative))

    assert info["monitoring"] == redacted("Library/Logs/Wizards Of The Coast/MTGA/Player.log")
    assert info["card_db"] == redacted("MTGA/Raw_CardDatabase_abc.mtga")
    assert info["version"] == "9.9.9"
    assert isinstance(info["deck_ai"], str) and info["deck_ai"]
    # Platform block drives the collection-export section + macOS warning.
    assert body["platform"]["system"] in {"macos", "windows", "other"}
    assert isinstance(body["platform"]["collection_export"], bool)
    assert body["startup"] == {
        "start_at_login": False,
        "open_dashboard_on_launch": True,
        "available": False,
        "registered": False,
        "error": None,
    }


def test_startup_settings_endpoint_validates_and_saves_independently(monkeypatch, tmp_path):
    from mtga_tracker import settings, settings_api, startup

    monkeypatch.setattr(settings, "SETTINGS_PATH", tmp_path / "settings.json")
    registrations = []
    monkeypatch.setattr(
        startup,
        "set_start_at_login",
        lambda enabled: registrations.append(enabled)
        or startup.StartupRegistrationStatus(True, enabled),
    )
    monkeypatch.setattr(
        startup,
        "registration_status",
        lambda: startup.StartupRegistrationStatus(
            True, registrations[-1] if registrations else False
        ),
    )

    status, body = settings_api.handle_post(
        "/api/settings/startup", {"open_dashboard_on_launch": False}
    )
    assert status == 200 and registrations == []
    assert body["startup"]["start_at_login"] is False
    assert body["startup"]["open_dashboard_on_launch"] is False

    status, body = settings_api.handle_post("/api/settings/startup", {"start_at_login": True})
    assert status == 200 and registrations == [True]
    assert body["startup"]["start_at_login"] is True
    assert body["startup"]["open_dashboard_on_launch"] is False

    status, body = settings_api.handle_post("/api/settings/startup", {"start_at_login": "yes"})
    assert status == 400
    assert "must be a boolean" in body["error"]


def test_settings_paths_use_the_windows_home_placeholder(monkeypatch, tmp_path):
    """On Windows the Settings page must not show ``~`` — Explorer cannot open
    it — but ``%USERPROFILE%``, which it expands (and which still hides the
    username)."""
    from pathlib import Path

    from mtga_tracker import rendering, settings_api

    monkeypatch.setattr(rendering, "HOME_PLACEHOLDER", "%USERPROFILE%")
    store = _store(tmp_path)
    home = Path.home()
    _log_line(
        store,
        "startup",
        live=_live(
            in_game=0,
            log_path=str(
                home / "AppData" / "LocalLow" / "Wizards Of The Coast" / "MTGA" / "Player.log"
            ),
            card_db_path=str(home / "MTGA" / "Raw_CardDatabase_abc.mtga"),
            db_path=str(home / "AppData" / "Local" / "MTGA Tracker" / "mtga_tracker.sqlite3"),
            tracker_version="9.9.9",
        ),
    )
    store.close()

    _status, body = settings_api.handle_get("/api/settings", tmp_path / "tracker.sqlite3")
    info = body["tracker"]
    for key in ("monitoring", "card_db", "log_db"):
        assert info[key].startswith("%USERPROFILE%"), info[key]
        assert "~" not in info[key] and str(home) not in info[key]
    assert info["log_db"].endswith("mtga_tracker.sqlite3")


def test_missing_live_status_table_is_offline(tmp_path):
    # A database that never saw the new tracker: build one and drop the table.
    store = _store(tmp_path)
    _log_line(store, "line")
    conn = store.connect()
    conn.execute("DROP TABLE live_status")
    conn.commit()
    store.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "offline"
    assert payload["now"] is None


def _seed_history(conn, games):
    """Insert finished games: (game_id, deck, opponent, archetype, outcome, date)."""
    conn.execute(
        "INSERT OR IGNORE INTO tracker_sessions (id, started_at) VALUES ('SH', '2026-08-01T00:00:00')"
    )
    for game_id, deck, opponent, archetype, outcome, day in games:
        conn.execute("INSERT INTO matches (id, session_id) VALUES (?, 'SH')", (f"m-{game_id}",))
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, started_at, outcome) VALUES (?, 'SH', ?, ?, ?)",
            (game_id, f"m-{game_id}", f"{day}T10:00:00", outcome),
        )
        conn.execute(
            "INSERT INTO participants (id, game_id, role, deck_name) VALUES (?, ?, 'player', ?)",
            (f"{game_id}-p", game_id, deck),
        )
        conn.execute(
            "INSERT INTO participants (id, game_id, role, display_name, deck_archetype) "
            "VALUES (?, ?, 'opponent', ?, ?)",
            (f"{game_id}-o", game_id, opponent, archetype),
        )
    conn.commit()


def test_live_payload_head_to_head_and_deck_record(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().strftime("%Y-%m-%d")
    _seed_history(
        conn,
        [
            ("h1", "Skellies", "Villain#12345", None, "win", "2026-08-01"),
            ("h2", "Skellies", "Villain#12345", None, "loss", "2026-08-02"),
            ("h3", "Skellies", "Someone Else", None, "win", today),
            ("h4", "Other Deck", "Villain#12345", None, "win", "2026-08-03"),
        ],
    )
    _log_line(store, "x", live=_live())  # in_game vs Villain#12345 with Skellies
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    now = payload["now"]
    # vs Villain: h1 win, h2 loss, h4 win (deck doesn't matter for h2h).
    assert now["head_to_head"] == {"wins": 2, "losses": 1}
    # Skellies lifetime: h1 win, h2 loss, h3 win; today: h3 only.
    assert now["deck_record"]["wins"] == 2
    assert now["deck_record"]["losses"] == 1
    assert now["deck_record"]["today_wins"] == 1
    assert now["deck_record"]["today_losses"] == 0


def test_live_payload_record_vs_opponent_commander(tmp_path):
    """Brawl: the scoreboard carries your lifetime record against the
    opponent's commander (current game excluded; unseen commanders omitted)."""
    store = _store(tmp_path)
    conn = store.connect()
    _seed_history(
        conn,
        [
            ("c1", "Skellies", "A", None, "win", "2026-08-01"),
            ("c2", "Skellies", "B", None, "loss", "2026-08-02"),
            ("c3", "Skellies", "C", None, "win", "2026-08-03"),
            ("c4", "Skellies", "D", None, "win", "2026-08-04"),
        ],
    )
    conn.executemany(
        "INSERT INTO participant_commanders (participant_id, card_name) VALUES (?, ?)",
        [
            ("c1-o", "Atraxa, Praetors' Voice"),
            ("c2-o", "Atraxa, Praetors' Voice"),
            ("c3-o", "Atraxa, Praetors' Voice"),
            ("c4-o", "Someone Else"),
        ],
    )
    conn.commit()
    _log_line(store, "x", live=_live())  # opponent commander: Atraxa
    store.close()

    now = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]
    assert now["commander_record"] == [
        {"commander": "Atraxa, Praetors' Voice", "wins": 2, "losses": 1}
    ]

    # Never faced this commander before -> nothing to show.
    store = _store(tmp_path)
    _log_line(store, "y", live=_live(opponent_commanders=json.dumps(["Brand New"])))
    store.close()
    now = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]
    assert now["commander_record"] == []


def test_live_payload_rank_context_only_for_ranked(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    conn.execute(
        "INSERT OR IGNORE INTO tracker_sessions (id, started_at) VALUES ('SH', '2026-08-01T00:00:00')"
    )
    conn.execute(
        """
        INSERT INTO rank_snapshots (
            session_id, captured_at, season_ordinal, rank_format,
            rank_class, rank_level, rank_step, rank_steps
        ) VALUES ('SH', '2026-08-28T10:00:00', 40, 'constructed', 'Platinum', 2, 3, 6)
        """
    )
    conn.commit()
    _log_line(store, "x", live=_live(format="Standard BO1 (Ranked)"))
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    rank = payload["now"]["rank"]
    assert rank["rank_class"] == "Platinum"
    assert rank["rank_level"] == 2
    assert rank["rank_format"] == "constructed"

    # Unranked format: no rank block.
    store2 = _store(tmp_path)
    _log_line(store2, "y", live=_live(format="Standard Brawl"))
    store2.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["now"]["rank"] is None


def test_live_payload_archetype_guess_from_revealed_cards(tmp_path):
    import json as _json

    store = _store(tmp_path)
    conn = store.connect()
    _seed_history(
        conn,
        [
            ("a1", "Skellies", "Foe1", "Izzet Prowess", "loss", "2026-08-01"),
            ("a2", "Skellies", "Foe2", "Izzet Prowess", "win", "2026-08-02"),
            ("a3", "Skellies", "Foe3", "Mono Green Stompy", "win", "2026-08-03"),
        ],
    )
    # Historical played cards per archetype.
    for pid, cards in (
        ("a1-o", ["Slickshot Show-Off", "Stormchaser's Talent", "Mountain"]),
        ("a2-o", ["Slickshot Show-Off", "Opt"]),
        ("a3-o", ["Llanowar Elves", "Forest"]),
    ):
        for name in cards:
            conn.execute(
                "INSERT INTO game_card_summary (game_id, participant_id, display_name, played_count) "
                "VALUES (?, ?, ?, 1)",
                (pid.split("-")[0], pid, name),
            )
    conn.commit()
    _log_line(
        store,
        "x",
        live=_live(
            opponent_cards=_json.dumps(["Slickshot Show-Off", "Stormchaser's Talent", "Island"])
        ),
    )
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    guess = payload["now"]["archetype_guess"]
    assert guess["archetype"] == "Izzet Prowess"
    assert guess["matched_cards"] == 2
    assert guess["wins"] == 1 and guess["losses"] == 1


def test_archetype_guess_ignores_lands_and_contradicting_colors(tmp_path):
    """The Gruul-vs-Mono-Red flip: basic lands match every deck ever faced, so
    they are not evidence; and a guess whose colour word excludes a colour
    already on the table is impossible and gets dropped."""
    import json as _json

    store = _store(tmp_path)
    conn = store.connect()
    _seed_history(
        conn,
        [
            ("b1", "Bears", "Foe1", "Mono-Red Aggro", "loss", "2026-08-01"),
            ("b2", "Bears", "Foe2", "Mono-Red Aggro", "win", "2026-08-02"),
            ("b3", "Bears", "Foe3", "Gruul Stompy", "win", "2026-08-03"),
        ],
    )
    for pid, cards in (
        (
            "b1-o",
            [
                ("Mountain", "Land"),
                ("Glimpse the Core", "Sorcery"),
                ("Monastery Swiftspear", "Creature"),
            ],
        ),
        ("b2-o", [("Mountain", "Land"), ("Glimpse the Core", "Sorcery")]),
        (
            "b3-o",
            [
                ("Forest", "Land"),
                ("Mountain", "Land"),
                ("Edge Rover", "Creature"),
                ("Glimpse the Core", "Sorcery"),
            ],
        ),
    ):
        for name, kind in cards:
            conn.execute(
                "INSERT INTO game_card_summary (game_id, participant_id, display_name, type_category, played_count) "
                "VALUES (?, ?, ?, ?, 1)",
                (pid.split("-")[0], pid, name, kind),
            )
    conn.commit()
    # Turn 4: Forest, Mountain, Edge Rover, Glimpse the Core revealed; table is RG.
    _log_line(
        store,
        "x",
        live=_live(
            opponent_cards=_json.dumps(["Forest", "Mountain", "Edge Rover", "Glimpse the Core"]),
            opponent_colors="RG",
        ),
    )
    store.close()
    guess = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]["archetype_guess"]
    # Mono-Red has as many nonland matches as Gruul would with lands counted,
    # but it cannot contain green — Gruul Stompy is the only legal answer.
    assert guess["archetype"] == "Gruul Stompy"
    assert guess["matched_cards"] == 2  # Edge Rover + Glimpse the Core; lands ignored

    # Only a Mountain and a Glimpse revealed, no green yet: one nonland match
    # is below the evidence bar, so no guess rather than a land-driven one.
    store = _store(tmp_path)
    _log_line(
        store,
        "y",
        live=_live(
            opponent_cards=_json.dumps(["Mountain", "Glimpse the Core"]), opponent_colors="R"
        ),
    )
    store.close()
    assert (
        live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]["archetype_guess"] is None
    )


def test_live_payload_rank_hidden_for_unranked(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    conn.execute(
        "INSERT OR IGNORE INTO tracker_sessions (id, started_at) VALUES ('SH', '2026-08-01T00:00:00')"
    )
    conn.execute(
        """
        INSERT INTO rank_snapshots (
            session_id, captured_at, season_ordinal, rank_format,
            rank_class, rank_level, rank_step, rank_steps
        ) VALUES ('SH', '2026-08-28T10:00:00', 40, 'constructed', 'Platinum', 3, 3, 6)
        """
    )
    conn.commit()
    # "Unranked" contains the substring "rank" — must NOT show the rank chip.
    _log_line(store, "x", live=_live(format="Standard BO1 (Unranked)"))
    store.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert payload["now"]["rank"] is None


def test_mark_live_status_stopped_flips_state_offline(tmp_path):
    """Stop Tracking stamps live_status stale immediately — the sidebar light
    and /live must not keep showing "Ready" until the heartbeat ages out."""
    store = _store(tmp_path)
    store.touch_live_status("S1", datetime.now())
    payload = live_api.build_status_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "idle"

    store.mark_live_status_stopped()

    payload = live_api.build_status_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "offline"
    store.close()


def test_mark_live_status_stopped_clears_in_game(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO live_status (id, updated_at, in_game) VALUES (1, ?, 1)",
            (datetime.now().isoformat(),),
        )

    store.mark_live_status_stopped()

    row = conn.execute("SELECT in_game FROM live_status WHERE id = 1").fetchone()
    assert row[0] == 0
    store.close()


def test_mark_live_status_stopped_without_row_is_noop(tmp_path):
    store = _store(tmp_path)
    store.mark_live_status_stopped()  # no live_status row yet — must not raise
    payload = live_api.build_status_payload(tmp_path / "tracker.sqlite3")
    assert payload["tracker"]["state"] == "offline"
    store.close()


def _frozen_row(session_id="S1"):
    return {
        "session_id": session_id,
        "in_game": 1,
        "game_id": "G1",
        "match_id": "M1",
        "deck_name": "Skellies",
        "player_name": "Tapps",
        "opponent_name": "Villain",
        "player_colors": "WB",
        "opponent_colors": "BR",
        "player_life": 18,
        "opponent_life": 19,
        "player_lands": 3,
        "opponent_lands": 2,
        "mulligans": 0,
    }


def test_frozen_last_game_serves_between_games(tmp_path):
    """A page load between games gets the previous game's full scoreboard
    (the tracker nulls the live fields, but the frozen snapshot fills in)."""
    store = _store(tmp_path)
    conn = store.connect()
    with conn:
        store._upsert_live_status(
            conn,
            {
                "session_id": "S1",
                "updated_at": datetime.now().isoformat(),
                "in_game": 0,
                "last_game_json": json.dumps(_frozen_row()),
            },
        )

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")

    now_block = payload["now"]
    assert now_block["in_game"] is False
    assert now_block["last_game_frozen"] is True
    assert now_block["deck_name"] == "Skellies"
    assert now_block["opponent_name"] == "Villain"
    assert now_block["player_colors"] == "WB"
    assert now_block["player_life"] == 18
    assert now_block["player_lands"] == 3
    assert now_block["game_id"] == "G1"
    store.close()


def test_frozen_last_game_ignored_across_sessions(tmp_path):
    """A tracker restart must not resurrect a game whose feed is gone: the
    frozen snapshot only serves for the session that recorded it."""
    store = _store(tmp_path)
    conn = store.connect()
    with conn:
        store._upsert_live_status(
            conn,
            {
                "session_id": "S2",
                "updated_at": datetime.now().isoformat(),
                "in_game": 0,
                "last_game_json": json.dumps(_frozen_row(session_id="S1")),
            },
        )

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")

    now_block = payload["now"]
    assert now_block["last_game_frozen"] is False
    assert now_block["deck_name"] is None
    store.close()


def test_frozen_last_game_not_used_while_in_game(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    with conn:
        store._upsert_live_status(
            conn,
            {
                "session_id": "S1",
                "updated_at": datetime.now().isoformat(),
                "in_game": 1,
                "deck_name": "Live Deck",
                "last_game_json": json.dumps(_frozen_row()),
            },
        )

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")

    now_block = payload["now"]
    assert now_block["last_game_frozen"] is False
    assert now_block["deck_name"] == "Live Deck"
    store.close()


def test_todays_games_score_the_whole_bo3_but_count_only_todays_games(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().date().isoformat()
    _seed_history(
        conn,
        [
            ("G1", "Our deck", "Foe", None, "loss", "2025-01-01"),
            ("G2", "Our deck", "Foe", None, "win", today),
            ("G3", "Our deck", "Foe", None, "win", today),
            ("single", "Our deck", "Foe", None, "loss", today),
        ],
    )
    with conn:
        conn.execute("UPDATE matches SET format = 'Constructed_BestOf3' WHERE id = 'm-G1'")
        conn.executemany(
            "UPDATE games SET match_id = 'm-G1', game_number = ? WHERE id = ?",
            [(1, "G1"), (2, "G2"), (3, "G3")],
        )
    store.close()
    body = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert (body["today"]["wins"], body["today"]["losses"]) == (2, 1)
    games = {row["id"]: row for row in body["games"]}
    assert set(games) == {"G2", "G3", "single"}
    assert "match_result" not in games["single"]
    for key in ("G2", "G3"):
        row = games[key]
        assert row["match_id"] == "m-G1" and row["best_of"] == 3
        assert (row["match_wins"], row["match_losses"], row["match_result"]) == (2, 1, "win")


def test_todays_games_wait_for_a_match_result_after_one_win(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().date().isoformat()
    _seed_history(conn, [("G1", "Our deck", "Foe", None, "win", today)])
    with conn:
        conn.execute("UPDATE matches SET best_of = 3")
    assert live_api._games_payload(conn, today)[0]["match_result"] is None
    with conn:
        conn.execute("UPDATE matches SET match_result = 'loss'")
    row = live_api._games_payload(conn, today)[0]
    assert row["outcome"] == "win" and row["match_result"] == "loss"
    store.close()


def test_todays_games_follow_deck_edits_and_named_colors(tmp_path):
    from mtga_tracker import deck_name_edits

    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().date().isoformat()
    _seed_history(conn, [("G1", "Our deck", "Foe", "Azorius Enchantments", "win", today)])
    with conn:
        conn.execute("UPDATE matches SET format = 'Play'")
    store.close()
    db = tmp_path / "tracker.sqlite3"

    def matchup():
        game = live_api.build_live_payload(db)["games"][0]
        return game["opponent_deck"], game["opponent_colors"]

    assert matchup() == ("Azorius Enchantments", "WU")
    deck_name_edits.create_rename(db, "Azorius Enchantments", "WU", "Auras")
    assert matchup() == ("Azorius Auras", "WU")
    deck_name_edits.set_game_name(db, "G1", "W", "Auras")
    assert matchup() == ("Mono-White Auras", "W")


def test_todays_games_use_observed_colors_for_generic_names(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().date().isoformat()
    _seed_history(conn, [("G1", "Our deck", "Foe", "4c Legends", "loss", today)])
    with conn:
        conn.execute("UPDATE matches SET format = 'Play'")
        conn.executemany(
            "INSERT INTO cards (name, color_identity, mana_cost, first_seen_at) "
            "VALUES (?, ?, ?, '2026-01-01')",
            [
                ("Skyward Spider", "WU", "{W/U}{W/U}"),
                ("Plains", "W", None),
                ("White spell", "W", "{W}"),
            ],
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name, played_count) "
            "SELECT 'G1', 'G1-o', id, name, 1 FROM cards"
        )
    game = live_api._games_payload(conn, today)[0]
    assert game["opponent_colors"] == "W"
    store.close()


def test_games_list_is_todays_games_and_the_most_recent_game(tmp_path):
    """23:58 → 00:05: the game just played is still the most recent game (the
    "Last game" line), but yesterday's other games, whatever their session,
    are not listed; today's games are."""
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().strftime("%Y-%m-%d")
    yesterday = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
    conn.execute(
        "INSERT OR IGNORE INTO tracker_sessions (id, started_at) VALUES ('S1', ?)",
        (f"{yesterday}T23:40:00",),
    )
    _seed_history(
        conn,
        [
            ("S1:match:1:game:1", "Skellies", "Villain", None, "win", yesterday),
            ("S1:match:2:game:1", "Skellies", "Late Foe", None, "loss", yesterday),
            ("SH:match:10:game:1", "Skellies", "New Foe", None, "win", today),
        ],
    )
    conn.execute(
        "UPDATE games SET started_at = ? WHERE id = 'S1:match:2:game:1'",
        (f"{yesterday}T23:58:00",),
    )
    conn.execute(
        "UPDATE games SET started_at = ? WHERE id = 'SH:match:10:game:1'",
        (f"{today}T00:00:00",),
    )
    with conn:
        store._upsert_live_status(
            conn,
            {"session_id": "S1", "updated_at": datetime.now().isoformat(), "in_game": 0},
        )
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    ids = [game["id"] for game in payload["games"]]
    assert ids == ["SH:match:10:game:1"]
    assert payload["today"]["games"] == 1


def test_games_list_always_has_the_most_recent_game(tmp_path):
    """A fresh session with nothing played today still gets the last game,
    so the scoreboard's "Last game: …" line has something to say."""
    store = _store(tmp_path)
    conn = store.connect()
    _seed_history(conn, [("SH:match:1:game:1", "Skellies", "Old Foe", None, "win", "2026-08-30")])
    with conn:
        store._upsert_live_status(
            conn, {"session_id": "S9", "updated_at": datetime.now().isoformat(), "in_game": 0}
        )
    store.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    assert [game["id"] for game in payload["games"]] == ["SH:match:1:game:1"]


def test_idle_polls_close_request_readers_even_on_error(monkeypatch, tmp_path):
    """Hold references so garbage collection cannot hide an unclosed connection."""
    store = _store(tmp_path)
    path = tmp_path / "tracker.sqlite3"
    opened = []
    real_open = live_api._open_readonly

    def record_open(*args, **kwargs):
        conn = real_open(*args, **kwargs)
        opened.append(conn)
        return conn

    def failed_read(conn):
        assert conn.in_transaction
        raise sqlite3.OperationalError("read failed")

    live_api.reset_poll_connections()
    monkeypatch.setattr(live_api, "_open_readonly", record_open)
    try:
        for _ in range(10):
            live_api.build_live_payload(path)
            live_api.build_live_payload(path, include_events=False)
            live_api.build_status_payload(path)
            live_api.build_overlay_payload(path)
        monkeypatch.setattr(live_api, "_live_status", failed_read)
        with pytest.raises(sqlite3.OperationalError, match="read failed"):
            live_api.build_live_payload(path)

        # Exactly one shared data_version reader can survive between polls.
        (shared,) = live_api._poll_connections.values()
        assert shared in opened and shared.execute("SELECT 1").fetchone()[0] == 1
        for conn in opened:
            if conn is not shared:
                with pytest.raises(sqlite3.ProgrammingError, match="closed"):
                    conn.execute("SELECT 1")
    finally:
        live_api.reset_poll_connections()
        store.close()
    with pytest.raises(sqlite3.ProgrammingError, match="closed"):
        shared.execute("SELECT 1")


def test_readonly_open_retries_once_on_cantopen(monkeypatch, tmp_path):
    """A `mode=ro` open that loses the WAL-checkpoint race (or hits the
    open-file limit) says "unable to open database file"; one retry a
    moment later is the difference between a blip and a red banner."""
    import sqlite3 as _sqlite3

    from mtga_tracker import live_api

    calls = []
    real_connect = _sqlite3.connect

    def flaky(*args, **kwargs):
        calls.append(args[0] if args else kwargs.get("database"))
        if len(calls) == 1:
            raise _sqlite3.OperationalError("unable to open database file")
        return real_connect(":memory:")

    monkeypatch.setattr(live_api.sqlite3, "connect", flaky)
    monkeypatch.setattr(live_api.time, "sleep", lambda _s: None)
    conn = live_api._open_readonly("file:/nowhere/x.sqlite3?mode=ro")
    assert len(calls) == 2
    conn.close()

    # Any other error is not retried.
    calls.clear()

    def locked(*args, **kwargs):
        calls.append(args[0] if args else kwargs.get("database"))
        raise _sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(live_api.sqlite3, "connect", locked)
    with pytest.raises(_sqlite3.OperationalError):
        live_api._open_readonly("file:/nowhere/x.sqlite3?mode=ro")
    assert len(calls) == 1


def test_game_activity_reads_heartbeat_flag_and_last_game(tmp_path):
    import sqlite3

    missing = live_api.game_activity(tmp_path / "missing.sqlite3")
    assert missing == {
        "tracker": "offline",
        "in_game": False,
        "updated_at": None,
        "last_game_ended_at": None,
    }

    bare = tmp_path / "bare.sqlite3"
    sqlite3.connect(bare).close()
    assert live_api.game_activity(bare)["tracker"] == "offline"

    db = tmp_path / "live.sqlite3"
    conn = sqlite3.connect(db)
    conn.execute(
        "CREATE TABLE live_status (id INTEGER PRIMARY KEY, updated_at TEXT, in_game INTEGER)"
    )
    conn.execute("CREATE TABLE games (id TEXT, ended_at TEXT)")
    now = datetime(2026, 10, 18, 12, 0, 0)
    conn.execute(
        "INSERT INTO live_status VALUES (1, ?, 1)", ((now - timedelta(seconds=5)).isoformat(),)
    )
    conn.execute(
        "INSERT INTO games VALUES ('G1', '2026-10-18T11:50:00'), ('G2', '2026-10-18T11:58:00')"
    )
    conn.commit()
    conn.close()

    fresh = live_api.game_activity(db, now=now)
    assert fresh["tracker"] == "live" and fresh["in_game"] is True
    assert fresh["last_game_ended_at"] == "2026-10-18T11:58:00"
    stale = live_api.game_activity(db, now=now + timedelta(minutes=5))
    # A dead tracker's flag is still reported raw, but the tracker is offline.
    assert stale["tracker"] == "offline" and stale["in_game"] is True


def test_deck_native_game_guard_delegates_to_game_activity(tmp_path):
    import sqlite3

    from mtga_tracker import deck_native_api

    db = tmp_path / "t.sqlite3"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE live_status (id INTEGER PRIMARY KEY, in_game INTEGER)")
    conn.execute("INSERT INTO live_status VALUES (1, 1)")
    conn.commit()
    conn.close()
    assert deck_native_api.game_in_progress(db) is True
    assert deck_native_api.game_in_progress(tmp_path / "missing.sqlite3") is False
    assert deck_native_api.job_active() is False


def test_game_activity_and_the_status_light_share_one_heartbeat_rule(tmp_path, monkeypatch):
    import sqlite3
    from datetime import timezone

    db = tmp_path / "live.sqlite3"
    conn = sqlite3.connect(db)
    conn.execute(
        "CREATE TABLE live_status (id INTEGER PRIMARY KEY, updated_at TEXT, in_game INTEGER)"
    )
    # An offset-aware heartbeat (the naive/aware mix used to raise).
    conn.execute(
        "INSERT INTO live_status VALUES (1, ?, 0)", (datetime.now(timezone.utc).isoformat(),)
    )
    conn.commit()
    conn.close()
    assert live_api.game_activity(db)["tracker"] == "idle"
    assert live_api.build_status_payload(db)["tracker"]["state"] == "idle"
    monkeypatch.setattr(live_api, "_tracker_state", lambda status, now: "sentinel")
    assert live_api.game_activity(db)["tracker"] == "sentinel"


def test_games_list_says_whether_each_game_was_on_the_play(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().strftime("%Y-%m-%d")
    _seed_history(
        conn,
        [
            ("SH:match:1:game:1", "Skellies", "Foe A", None, "win", today),
            ("SH:match:2:game:1", "Skellies", "Foe B", None, "loss", today),
            ("SH:match:3:game:1", "Skellies", "Foe C", None, "win", today),
        ],
    )
    conn.execute("UPDATE participants SET went_first = 1 WHERE id = 'SH:match:1:game:1-p'")
    conn.execute("UPDATE participants SET went_first = 0 WHERE id = 'SH:match:2:game:1-p'")
    conn.commit()
    store.close()
    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    went_first = {game["id"]: game["went_first"] for game in payload["games"]}
    assert went_first == {
        "SH:match:1:game:1": 1,
        "SH:match:2:game:1": 0,
        "SH:match:3:game:1": None,
    }


def test_deck_record_splits_and_recent_form(tmp_path):
    """The Stream Kit's deck stats: Deck Manager's ranked / unranked and
    play / draw splits, and the last results newest first."""
    store = _store(tmp_path)
    conn = store.connect()
    _seed_history(
        conn,
        [
            ("d1", "Skellies", "A", None, "win", "2026-08-01"),
            ("d2", "Skellies", "B", None, "loss", "2026-08-02"),
            ("d3", "Skellies", "C", None, "win", "2026-08-03"),
        ],
    )
    conn.execute("UPDATE matches SET format = 'Ladder', best_of = 1 WHERE id IN ('m-d1', 'm-d2')")
    conn.execute("UPDATE matches SET format = 'Play', best_of = 1 WHERE id = 'm-d3'")
    conn.execute("UPDATE participants SET went_first = 1 WHERE id IN ('d1-p', 'd3-p')")
    conn.execute("UPDATE participants SET went_first = 0 WHERE id = 'd2-p'")
    conn.commit()
    _log_line(store, "x", live=_live())
    store.close()

    record = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]["deck_record"]
    assert (record["wins"], record["losses"], record["win_rate"]) == (2, 1, 66.7)
    assert record["ranked"] == {"wins": 1, "losses": 1}
    assert record["unranked"] == {"wins": 1, "losses": 0}
    assert record["play"] == {"wins": 2, "losses": 0}
    assert record["draw"] == {"wins": 0, "losses": 1}
    assert record["recent"] == ["win", "loss", "win"]


def test_records_include_the_finished_game_between_games(tmp_path):
    """During a game its own result is left out; once it is over and frozen
    on screen, the deck record and match score count it."""
    store = _store(tmp_path)
    conn = store.connect()
    _seed_history(conn, [("G1", "Skellies", "Villain#12345", None, "win", "2026-08-01")])
    conn.execute(
        "INSERT INTO games (id, session_id, match_id, started_at, outcome) "
        "VALUES ('G0', 'SH', 'm-G1', '2026-08-01T09:00:00', 'loss')"
    )
    conn.execute(
        "INSERT INTO participants (id, game_id, role, deck_name) VALUES ('G0-p', 'G0', 'player', 'Skellies')"
    )
    conn.commit()
    _log_line(store, "x", live=_live(match_id="m-G1", game_id="G1"))
    store.close()
    now = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]
    assert (now["deck_record"]["wins"], now["deck_record"]["losses"]) == (0, 1)
    assert now["match_score"] == {"wins": 0, "losses": 1, "draws": 0}
    assert now["head_to_head"] is None

    store = _store(tmp_path)
    frozen = _live(match_id="m-G1", game_id="G1")
    _log_line(
        store,
        "y",
        live={
            **_live(in_game=0, game_id=None, match_id=None),
            "last_game_json": json.dumps(frozen),
        },
    )
    store.close()
    now = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]
    assert now["in_game"] is False and now["last_game_frozen"] is True
    assert (now["deck_record"]["wins"], now["deck_record"]["losses"]) == (1, 1)
    assert now["match_score"] == {"wins": 1, "losses": 1, "draws": 0}
    # The first game against this player is still on screen, not a prior meeting.
    assert now["head_to_head"] is None


def test_live_payload_passes_opponent_seen_and_draw_quality(tmp_path):
    store = _store(tmp_path)
    seen = [{"name": "Shock", "type": "Instant", "mana_cost": "{R}", "mana_value": 1, "count": 2}]
    quality = {"lands_seen": 5, "total_cards_seen": 12, "is_flood": False, "next_land_pct": 38.5}
    _log_line(
        store,
        "x",
        live=_live(
            opponent_seen=json.dumps(seen),
            draw_quality=json.dumps(quality),
            overlay_json=json.dumps(
                {
                    "opponent_zones": {
                        "library": 42,
                        "size": 60,
                        "hand": 0,
                        "graveyard": 5,
                        "graveyard_mv": 7,
                        "private": ["not a counter"],
                    }
                }
            ),
        ),
    )
    store.close()
    now = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]
    assert now["opponent_zones"] == {
        "library": 42,
        "size": 60,
        "hand": 0,
        "graveyard": 5,
        "graveyard_mv": 7,
    }
    assert now["opponent_seen"] == seen
    assert now["draw_quality"] == quality

    store = _store(tmp_path)
    _log_line(store, "y", live=_live(opponent_seen="not json", draw_quality=None))
    store.close()
    now = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]
    assert "opponent_zones" not in now
    assert now["opponent_seen"] == [] and now["draw_quality"] is None


def test_rank_start_is_the_rank_at_midnight(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    conn.execute(
        "INSERT OR IGNORE INTO tracker_sessions (id, started_at) VALUES ('SH', '2026-08-01T00:00:00')"
    )
    conn.executemany(
        """
        INSERT INTO rank_snapshots (
            session_id, captured_at, season_ordinal, rank_format,
            rank_class, rank_level, rank_step, rank_steps
        ) VALUES ('SH', ?, 40, 'constructed', ?, ?, 0, 6)
        """,
        [
            ("2026-08-20T10:00:00", "Silver", 1),
            ((datetime.now() - timedelta(days=1)).strftime("%Y-%m-%dT23:59:00"), "Gold", 2),
            # Today, from midnight: the climb starts from Gold 2.
            (datetime.now().strftime("%Y-%m-%dT00:00:00"), "Platinum", 4),
        ],
    )
    conn.commit()
    _log_line(store, "x", live=_live(format="Standard BO1 (Ranked)"))
    store.close()
    rank = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]["rank"]
    assert (rank["rank_class"], rank["rank_level"]) == ("Platinum", 4)
    assert (rank["start"]["rank_class"], rank["start"]["rank_level"]) == ("Gold", 2)


def test_today_record_splits_play_and_draw(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().strftime("%Y-%m-%d")
    _seed_history(
        conn,
        [
            ("t1", "Skellies", "A", None, "win", today),
            ("t2", "Skellies", "B", None, "loss", today),
            ("t3", "Other Deck", "C", None, "win", today),
            ("t4", "Other Deck", "D", None, "draw", today),
            ("o1", "Skellies", "E", None, "win", "2026-08-01"),
        ],
    )
    conn.execute("UPDATE participants SET went_first = 1 WHERE id IN ('t1-p', 't2-p', 'o1-p')")
    conn.execute("UPDATE participants SET went_first = 0 WHERE id = 't3-p'")
    conn.commit()
    _log_line(store, "x", live=_live(session_id="SH"))
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    # Today leaves out the older game; unknown turn order counts in neither side.
    assert payload["today"] == {
        "date": today,
        "games": 4,
        "wins": 2,
        "losses": 1,
        "draws": 1,
        "win_rate": 66.7,
        "started_at": f"{today}T10:00:00",
        "play": {"wins": 1, "losses": 1},
        "draw": {"wins": 1, "losses": 0},
        # Per deck, most played first; the drawn game counts for neither.
        "decks": [
            {"deck_name": "Skellies", "wins": 1, "losses": 1},
            {"deck_name": "Other Deck", "wins": 1, "losses": 0},
        ],
        # No draws were recorded for these games.
        "flood_games": 0,
        "screw_games": 0,
    }
    assert "session" not in payload


def test_today_counts_flood_and_screw_games(tmp_path, monkeypatch):
    from mtga_tracker import dashboard, game_derived

    def summary(flood=False, screw=False):
        return game_derived.DrawSummary(7, 3, 42.9, 0, 0, flood, screw, False)

    verdicts = {
        "t1-p": summary(flood=True),
        "t2-p": summary(screw=True),
        # Flood and screw at once reads as Flood, like every list's Draw Status.
        "t3-p": summary(flood=True, screw=True),
        "t4-p": summary(),
        "o1-p": summary(screw=True),
    }
    asked = []

    def fake_batch(conn, participants):
        asked.append(sorted(pid for pid, _size in participants))
        return {pid: verdicts[pid] for pid, _size in participants}, {}

    monkeypatch.setattr(dashboard, "_draw_summary_batch", fake_batch)
    live_api.reset_poll_connections()
    store = _store(tmp_path)
    conn = store.connect()
    today = datetime.now().strftime("%Y-%m-%d")
    _seed_history(
        conn,
        [
            ("t1", "Skellies", "A", None, "win", today),
            ("t2", "Skellies", "B", None, "loss", today),
            ("t3", "Skellies", "C", None, "win", today),
            ("t4", "Skellies", "D", None, "draw", today),
            ("o1", "Skellies", "E", None, "loss", "2026-08-01"),
        ],
    )
    _log_line(store, "x", live=_live(session_id="SH"))
    store.close()

    payload = live_api.build_live_payload(tmp_path / "tracker.sqlite3")
    # Today leaves out the older game.
    assert (payload["today"]["flood_games"], payload["today"]["screw_games"]) == (2, 1)
    games = payload["games"]
    assert {g["id"] for g in games if g.get("is_flood")} == {"t1", "t3"}
    assert {g["id"] for g in games if g.get("is_screw")} == {"t2"}
    # Only the player's rows of today's games were classified.
    assert asked == [["t1-p", "t2-p", "t3-p", "t4-p"]]


def test_live_payload_carries_the_record_against_the_opponents_colours(tmp_path, monkeypatch):
    from mtga_tracker import dashboard

    calls = []

    def fake_rows(conn, where, params):
        calls.append(where)
        return [
            {"color_label": "Azorius", "colors": "WU", "games": 10, "wins": 4, "losses": 6},
            {"color_label": "Mono-Red", "colors": "R", "games": 3, "wins": 0, "losses": 0},
        ]

    monkeypatch.setattr(dashboard, "_opponent_color_rows", fake_rows)
    live_api.reset_poll_connections()
    store = _store(tmp_path)
    constructed = {"player_commanders": "[]", "opponent_commanders": "[]"}
    _log_line(store, "x", live=_live(opponent_colors="UW", **constructed))
    db_path = tmp_path / "tracker.sqlite3"
    assert live_api.build_live_payload(db_path)["now"]["color_record"] == {
        "label": "Azorius",
        "wins": 4,
        "losses": 6,
    }
    # The buckets are built once per set of games, not on every poll or line.
    _log_line(store, "y", live=_live(opponent_colors="UW", **constructed))
    assert live_api.build_live_payload(db_path)["now"]["color_record"]["wins"] == 4
    assert len(calls) == 1
    # No decided game against these colours, no colour showing, or Brawl: nothing to say.
    _log_line(store, "z", live=_live(opponent_colors="R", **constructed))
    assert live_api.build_live_payload(db_path)["now"]["color_record"] is None
    _log_line(store, "z", live=_live(opponent_colors="", **constructed))
    assert live_api.build_live_payload(db_path)["now"]["color_record"] is None
    _log_line(store, "z", live=_live(opponent_colors="UW"))  # the fixture's Brawl game
    assert live_api.build_live_payload(db_path)["now"]["color_record"] is None
    store.close()


def test_deck_record_counts_today_from_midnight(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    now = datetime.now()
    _seed_history(
        conn,
        [
            ("s1", "Skellies", "A", None, "win", now.strftime("%Y-%m-%d")),
            ("s2", "Skellies", "B", None, "loss", (now - timedelta(days=1)).strftime("%Y-%m-%d")),
        ],
    )
    conn.execute(
        "UPDATE games SET started_at = ? WHERE id = 's1'", (now.strftime("%Y-%m-%dT00:00:00"),)
    )
    conn.execute(
        "UPDATE games SET started_at = ? WHERE id = 's2'",
        ((now - timedelta(days=1)).strftime("%Y-%m-%dT23:59:59"),),
    )
    conn.commit()
    _log_line(store, "x", live=_live(session_id="SH"))
    store.close()

    record = live_api.build_live_payload(tmp_path / "tracker.sqlite3")["now"]["deck_record"]
    assert (record["wins"], record["losses"]) == (1, 1)
    assert (record["today_wins"], record["today_losses"]) == (1, 0)
    assert "session_wins" not in record


def test_live_payload_is_memoised_until_something_commits(tmp_path, monkeypatch):
    """Twice a second from the Live Scoreboard and every two seconds from each
    Stream Kit source: an unchanged database must not rebuild the payload, and
    any commit — a console line, a finished game — must show at once."""
    store = _store(tmp_path)
    _log_line(store, "any console line", live=_live(player_life=18))
    _game_event(store, "G1", "Opponent: Casts [Atraxa, Praetors' Voice]", "cast", turn=7)
    store.close()
    db_path = tmp_path / "tracker.sqlite3"
    live_api.reset_poll_connections()
    builds = []
    real_body = live_api._live_body

    def counting_body(*args, **kwargs):
        builds.append(1)
        return real_body(*args, **kwargs)

    monkeypatch.setattr(live_api, "_live_body", counting_body)

    first = live_api.build_live_payload(db_path, include_events=False)
    second = live_api.build_live_payload(db_path, include_events=False)
    assert first == second and first["now"]["player_life"] == 18
    assert len(builds) == 1

    # The event feed is never memoised: a delta poll still reads game_events.
    with_events = live_api.build_live_payload(db_path, since=0)
    assert [event["text"] for event in with_events["events"]] == [
        "Opponent: Casts [Atraxa, Praetors' Voice]"
    ]
    assert len(builds) == 1

    # Another connection commits (the tracker writing a line): rebuilt, exact.
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE live_status SET player_life = 7 WHERE id = 1")
    third = live_api.build_live_payload(db_path, include_events=False)
    assert third["now"]["player_life"] == 7
    assert len(builds) == 2

    # The tracker falling silent flips the state without any commit.
    monkeypatch.setattr(live_api, "OFFLINE_AFTER_SECONDS", -1.0)
    offline = live_api.build_live_payload(db_path, include_events=False)
    assert offline["tracker"]["state"] == "offline"
    assert len(builds) == 3
    live_api.reset_poll_connections()


def test_live_feed_links_a_card_first_seen_in_a_new_game_summary(tmp_path):
    store = _store(tmp_path)
    _log_line(store, "any console line", live=_live())
    _game_event(store, "G1", "You: cast [Brand New Card]", "cast", turn=3)
    store.close()
    db_path = tmp_path / "tracker.sqlite3"
    live_api.reset_poll_connections()

    before = live_api.build_live_payload(db_path, since=0)
    kinds = [segment["kind"] for segment in before["events"][0]["text_segments"]]
    assert "card" not in kinds  # never in game_card_summary: plain text

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, display_name, type_category, played_count)"
            " VALUES ('G0', 'P0', 'Brand New Card', 'Creature', 1)"
        )
    after = live_api.build_live_payload(db_path, since=0)
    cards = [s for s in after["events"][0]["text_segments"] if s["kind"] == "card"]
    assert (
        cards and cards[0]["card_name"] == "Brand New Card" and cards[0]["card_type"] == "Creature"
    )
    live_api.reset_poll_connections()


# --------------------------------------------------------------------------
# Live deck names (deck_names.match over the cards seen so far)
# --------------------------------------------------------------------------

#: name, primary type, colour identity, mana value
_NAMED_CARDS = [
    ("Ethereal Armor", "Enchantment", "W", 1.0),
    ("Audacity", "Instant", "W", 1.0),
    ("Sheltered by Ghosts", "Enchantment", "W", 2.0),
    ("Plains", "Land", "W", 0.0),
    ("Sacred Foundry", "Land", "RW", 0.0),
    ("Heartfire Hero", "Creature", "R", 1.0),
    ("Emberheart Challenger", "Creature", "R", 2.0),
    ("Manifold Mouse", "Creature", "R", 2.0),
    ("Zada, Hedron Grinder", "Creature", "WR", 4.0),
]

_AURAS = ["Ethereal Armor (Enchantment)", "Audacity (Instant)", "Sheltered by Ghosts (Enchantment)"]
_RED = [
    "Heartfire Hero (Creature 1/1)",
    "Emberheart Challenger (Creature 2/2)",
    "Manifold Mouse (Creature 1/2)",
]


@pytest.fixture
def deck_file(monkeypatch):
    """The made-up deck-names file in use, and a way to swap it."""
    from mtga_tracker import deck_names, deck_names_file
    from tests.deck_names_fixtures import SAMPLE_FILE

    parsed = deck_names.parse_file(SAMPLE_FILE)

    def use(file):
        monkeypatch.setattr(deck_names_file, "current", lambda: file)
        monkeypatch.setattr(deck_names_file, "version", lambda: file.built if file else "")

    use(parsed)
    live_api.reset_poll_connections()
    yield parsed, use
    live_api.reset_poll_connections()


def _named_store(tmp_path):
    store = _store(tmp_path)
    conn = store.connect()
    conn.executemany(
        "INSERT INTO cards (name, primary_type, color_identity, mana_value, first_seen_at) "
        "VALUES (?, ?, ?, ?, '2026-11-01T00:00:00')",
        _NAMED_CARDS,
    )
    conn.commit()
    return store


def _named_live(cards, colors, **overrides):
    """A Standard game in progress whose opponent has shown `cards`."""
    fields = {
        "format": "Standard Best-of-1 (Ranked)",
        "player_commanders": None,
        "opponent_commanders": None,
        "opponent_cards": json.dumps(cards),
        "opponent_colors": colors,
        "overlay_json": json.dumps({"game_active": True}),
    }
    fields.update(overrides)
    return _live(**fields)


def _payloads(db_path):
    live_api.reset_poll_connections()
    now = live_api.build_live_payload(db_path, include_events=False)["now"]
    opponent = live_api.build_overlay_payload(db_path)["opponent"]
    return now, opponent


def _label_history(conn, archetype, cards, outcomes=("win", "loss")):
    """Earlier games against a Deck AI-labelled opponent who played `cards`."""
    _seed_history(
        conn,
        [
            (f"h{i}", "Skellies", f"Foe{i}", archetype, outcome, "2026-08-01")
            for i, outcome in enumerate(outcomes)
        ],
    )
    for i, _ in enumerate(outcomes):
        conn.executemany(
            "INSERT INTO game_card_summary (game_id, participant_id, display_name, played_count) "
            "VALUES (?, ?, ?, 1)",
            [(f"h{i}", f"h{i}-o", name) for name in cards],
        )
    conn.commit()


def test_live_names_the_deck_from_a_list_before_the_history_guess(tmp_path, deck_file, monkeypatch):
    from mtga_tracker import dashboard

    monkeypatch.setattr(
        dashboard,
        "_opponent_color_rows",
        lambda conn, where, params: [{"color_label": "Mono-White", "wins": 3, "losses": 2}],
    )
    store = _named_store(tmp_path)
    _label_history(store.connect(), "White Weenie", [name.split(" (")[0] for name in _AURAS])
    _log_line(store, "x", live=_named_live(_AURAS + ["Plains (Land)"], "W"))
    store.close()

    now, opponent = _payloads(tmp_path / "tracker.sqlite3")
    assert now["deck_match"] == {"name": "Mono-White Auras", "source": "list"}
    # The history guess is still sent as it was, for older pages.
    assert now["archetype_guess"]["archetype"] == "White Weenie"
    # A list name outranks the history guess, and carries no record: the only
    # one at hand is the colours', which is not a record against this deck.
    assert opponent["deck"] == {
        "label": "Mono-White Auras",
        "source": "list",
        "matched_cards": None,
    }
    assert opponent["record"] is None


def test_live_names_follow_a_rename_rule_without_a_query_per_poll(tmp_path, deck_file):
    from mtga_tracker import deck_name_edits

    store = _named_store(tmp_path)
    _label_history(store.connect(), "White Weenie", [name.split(" (")[0] for name in _AURAS])
    _log_line(store, "x", live=_named_live(_AURAS + ["Plains (Land)"], "W"))
    store.close()
    db_path = tmp_path / "tracker.sqlite3"
    now, opponent = _payloads(db_path)
    assert now["deck_match"] == {"name": "Mono-White Auras", "source": "list"}
    body, etag = live_api.overlay_response(db_path)

    deck_name_edits.create_rename(db_path, "Mono-White Auras", "W", "Enchantress")
    deck_name_edits.create_rename(db_path, "White Weenie", "W", "Weenie")

    now = live_api.build_live_payload(db_path, include_events=False)["now"]
    # The name follows the rule; the source stays the file's (pages order by it).
    assert now["deck_match"] == {"name": "Mono-White Enchantress", "source": "list"}
    assert now["archetype_guess"]["archetype"] == "Mono-White Weenie"
    body, new_etag = live_api.overlay_response(db_path)
    assert new_etag != etag
    assert json.loads(body)["opponent"]["deck"]["label"] == "Mono-White Enchantress"

    # Polls read the rules from memory.
    calls = []
    real = deck_name_edits.deck_names_games.renames
    deck_name_edits.deck_names_games.renames = lambda conn: calls.append(1) or real(conn)
    try:
        for _ in range(3):
            live_api.build_live_payload(db_path, include_events=False)
            live_api.build_overlay_payload(db_path)
    finally:
        deck_name_edits.deck_names_games.renames = real
    assert calls == []

    deck_name_edits.remove_rename(db_path, "Mono-White Auras")
    assert live_api.build_live_payload(db_path, include_events=False)["now"]["deck_match"] == {
        "name": "Mono-White Auras",
        "source": "list",
    }


def test_overlay_attaches_no_record_to_a_role_name_and_keeps_the_colours_one(
    tmp_path, deck_file, monkeypatch
):
    from mtga_tracker import dashboard

    monkeypatch.setattr(
        dashboard,
        "_opponent_color_rows",
        lambda conn, where, params: [
            {"color_label": "Mono-Red", "wins": 4, "losses": 1},
            {"color_label": "Mono-White", "wins": 3, "losses": 2},
        ],
    )
    store = _named_store(tmp_path)
    _log_line(store, "x", live=_named_live(_RED, "R"))
    store.close()
    now, opponent = _payloads(tmp_path / "tracker.sqlite3")
    assert opponent["deck"]["source"] == "role"
    assert opponent["record"] is None

    # The colour name keeps the colours' record.
    folder = tmp_path / "colours"
    folder.mkdir()
    store = _named_store(folder)
    _log_line(store, "x", live=_named_live(_AURAS[:2], "W"))
    store.close()
    now, opponent = _payloads(folder / "tracker.sqlite3")
    assert opponent["deck"]["source"] == "colors"
    assert opponent["record"] == {"wins": 3, "losses": 2}


def test_a_live_naming_that_raises_falls_back_to_the_colours_and_logs_once(
    tmp_path, deck_file, monkeypatch, capsys
):
    from mtga_tracker import deck_names_games

    calls = []

    def broken(*args, **kwargs):
        calls.append(1)
        raise KeyError("a bug in the matcher")

    monkeypatch.setattr(deck_names_games, "name_from_evidence", broken)
    store = _named_store(tmp_path)
    _log_line(store, "x", live=_named_live(_AURAS, "W"))
    store.close()
    db_path = tmp_path / "tracker.sqlite3"
    live_api.reset_poll_connections()

    now = live_api.build_live_payload(db_path, include_events=False)["now"]
    opponent = live_api.build_overlay_payload(db_path)["opponent"]
    live_api.build_overlay_payload(db_path)

    assert now["deck_match"] is None
    assert opponent["deck"] == {"label": "Mono-White", "source": "colors", "matched_cards": None}
    # Memoised under its key: one try and one line, not one per rebuild.
    assert len(calls) == 1
    errors = [line for line in capsys.readouterr().err.splitlines() if "Deck names" in line]
    assert len(errors) == 1
    live_api.reset_poll_connections()


def test_live_history_guess_outranks_a_role_name(tmp_path, deck_file):
    store = _named_store(tmp_path)
    _log_line(store, "x", live=_named_live(_RED + ["Sacred Foundry (Land)"], "RW"))
    db_path = tmp_path / "tracker.sqlite3"
    # The Sacred Foundry is a land: the colours are the spells' (red), not the row's.
    now, opponent = _payloads(db_path)
    assert now["deck_match"] == {"name": "Mono-Red Aggro", "source": "role"}
    assert opponent["deck"] == {"label": "Mono-Red Aggro", "source": "role", "matched_cards": None}

    _label_history(store.connect(), "Boros Heroes", [name.split(" (")[0] for name in _RED])
    store.close()
    now, opponent = _payloads(db_path)
    assert now["deck_match"] == {"name": "Mono-Red Aggro", "source": "role"}
    assert opponent["deck"] == {"label": "Boros Heroes", "source": "history", "matched_cards": 3}


def test_live_two_cards_seen_fall_back_to_the_colours(tmp_path, deck_file):
    store = _named_store(tmp_path)
    _log_line(store, "x", live=_named_live(_AURAS[:2], "W"))
    store.close()
    now, opponent = _payloads(tmp_path / "tracker.sqlite3")
    assert now["deck_match"] is None
    assert opponent["deck"] == {"label": "Mono-White", "source": "colors", "matched_cards": None}


def test_live_brawl_keeps_the_commander_and_adds_the_deck_type(tmp_path, deck_file):
    store = _named_store(tmp_path)
    _log_line(
        store,
        "x",
        live=_named_live(
            _RED,
            "R",
            format="Brawl",
            opponent_commanders=json.dumps(["Zada, Hedron Grinder"]),
        ),
    )
    store.close()
    now, opponent = _payloads(tmp_path / "tracker.sqlite3")
    # The commander's colours (Boros), not only the red cards seen.
    assert now["deck_match"] == {"name": "Boros Aggro", "source": "role"}
    assert opponent["deck"] == {
        "label": "Zada, Hedron Grinder",
        "source": "commander",
        "matched_cards": None,
        "type": "Boros Aggro",
    }


def test_live_names_follow_a_new_deck_names_file_without_a_commit(tmp_path, deck_file):
    _, use = deck_file
    use(None)
    store = _named_store(tmp_path)
    _log_line(store, "x", live=_named_live(_AURAS, "W"))
    store.close()
    db_path = tmp_path / "tracker.sqlite3"
    live_api.reset_poll_connections()
    assert live_api.build_live_payload(db_path, include_events=False)["now"]["deck_match"] is None
    body, etag = live_api.overlay_response(db_path)
    assert json.loads(body)["opponent"]["deck"]["source"] == "colors"

    use(deck_file[0])
    assert live_api.build_live_payload(db_path, include_events=False)["now"]["deck_match"] == {
        "name": "Mono-White Auras",
        "source": "list",
    }
    body, new_etag = live_api.overlay_response(db_path)
    assert new_etag != etag
    assert json.loads(body)["opponent"]["deck"]["label"] == "Mono-White Auras"
    live_api.reset_poll_connections()


def _today_answer(folder, mutate=None, **live):
    """Both payloads for the auras game in a database of its own under
    `folder`, changed by `mutate` first."""
    folder.mkdir()
    store = _named_store(folder)
    _log_line(store, "x", live=_named_live(_AURAS, "W", **live))
    store.close()
    db_path = folder / "tracker.sqlite3"
    if mutate:
        with sqlite3.connect(db_path) as conn:
            mutate(conn)
    return _payloads(db_path)


def test_live_naming_answers_as_before_without_file_columns_or_pool(tmp_path, deck_file):
    parsed, use = deck_file
    use(None)
    before_now, before_opponent = _today_answer(tmp_path / "no-file")
    # Today's answer: no name, the colour name, and no deck type.
    assert before_now["deck_match"] is None
    assert before_opponent["deck"] == {
        "label": "Mono-White",
        "source": "colors",
        "matched_cards": None,
    }

    use(parsed)

    def unmigrated(conn):
        for column in ("deck_match", "deck_match_source", "deck_match_period"):
            conn.execute(f"ALTER TABLE participants DROP COLUMN {column}")

    # A database the tracker has not migrated yet, with the file in use.
    old_now, old_opponent = _today_answer(tmp_path / "unmigrated", unmigrated)
    assert old_now["deck_match"] is None and old_opponent == before_opponent

    # A format with no deck pool (limited), with the file in use.
    draft_now, draft_opponent = _today_answer(tmp_path / "draft", format="Premier Draft - MSH")
    assert draft_now["deck_match"] is None and draft_opponent == before_opponent


@pytest.mark.parametrize(
    "stored_format, live_format, labels, commanders, expected",
    [
        (
            "Ladder",
            "Standard Best-of-1 (Ranked)",
            _AURAS + ["Plains (Land)", "Card #4521"],
            [],
            ("Mono-White Auras", "list"),
        ),
        (
            "Play_Brawl_Historic",
            "Brawl",
            [f"Made-Up Goblin {n} (Creature 1/1)" for n in range(1, 6)] + ["Sacred Foundry (Land)"],
            ["Zada, Hedron Grinder"],
            ("Boros Aggro", "makeup"),
        ),
    ],
)
def test_live_and_stored_names_agree_for_the_same_cards(
    tmp_path, deck_file, stored_format, live_format, labels, commanders, expected
):
    """The name shown during the game is the one stored when it ends: the
    same cards, format and start through `_live_match` and `name_match`."""
    from mtga_tracker import deck_names_games

    parsed, _ = deck_file
    store = _named_store(tmp_path)
    conn = store.connect()
    conn.executemany(
        "INSERT INTO cards (name, primary_type, color_identity, mana_value, first_seen_at) "
        "VALUES (?, 'Creature', 'R', 1.0, '2026-11-01T00:00:00')",
        [(f"Made-Up Goblin {n}",) for n in range(1, 6)],
    )
    started = "2026-11-26T20:15:00"
    conn.execute("INSERT INTO tracker_sessions (id, started_at) VALUES ('SN', ?)", (started,))
    conn.execute(
        "INSERT INTO matches (id, session_id, format) VALUES ('mn', 'SN', ?)", (stored_format,)
    )
    conn.execute(
        "INSERT INTO games (id, session_id, match_id, started_at) VALUES ('gn', 'SN', 'mn', ?)",
        (started,),
    )
    conn.execute("INSERT INTO participants (id, game_id, role) VALUES ('gn-o', 'gn', 'opponent')")
    conn.executemany(
        "INSERT INTO game_card_summary (game_id, participant_id, display_name, played_count) "
        "VALUES ('gn', 'gn-o', ?, 1)",
        [(label,) for label in labels],
    )
    conn.executemany(
        "INSERT INTO participant_commanders (participant_id, card_name) VALUES ('gn-o', ?)",
        [(name,) for name in commanders],
    )

    stored = deck_names_games.name_match(conn, "mn", parsed)
    found = deck_names_games.find_match(conn, "mn", parsed)
    live = live_api._live_match(conn, json.dumps(labels), live_format, commanders, started)
    store.close()
    assert (stored.name, stored.source) == expected
    assert found == stored and live == stored


def test_bo3_public_history_is_scoped_by_match_game_and_owner(tmp_path):
    from mtga_tracker.opponent_history import opponent_history

    store = _store(tmp_path)
    source = _live(
        game_id="G3",
        game_number=3,
        format="Traditional_Ladder",
        match_type="best_of_3",
        overlay_json=json.dumps({"game_active": True}),
    )
    _log_line(store, "g3", live=source)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO matches (id, session_id, best_of) VALUES ('M1','S1',3),('M2','S1',3)"
        )
        for game, match, num in [
            ("G1", "M1", 1),
            ("G2", "M1", 2),
            ("G3", "M1", 3),
            ("OTHER", "M2", 1),
        ]:
            conn.execute(
                "INSERT INTO games (id,session_id,match_id,game_number) VALUES (?, 'S1', ?, ?)",
                (game, match, num),
            )
            for role in ("player", "opponent"):
                pid = game + role
                conn.execute(
                    "INSERT INTO participants (id,game_id,role) VALUES (?,?,?)", (pid, game, role)
                )
                conn.executemany(
                    "INSERT INTO game_card_summary (game_id,participant_id,display_name,played_count,milled_count) VALUES (?,?,?,?,?)",
                    [
                        (game, pid, pid, 2, 1),
                        (game, pid, "Shock (Instant)", 0, 1),
                        (game, pid, "Card #76", 0, 1),
                    ],
                )
    _game_event(store, "G1", "[0:15] Opponent: revealed [Shock], [Negate], [Negate] from hand")
    _game_event(store, "G1", "[0:16] You: revealed [Duress] from hand")
    _game_event(store, "G3", "[0:16] Opponent: revealed [Current] from hand")
    _game_event(store, "OTHER", "[0:16] Opponent: revealed [Unrelated] from hand")
    history = opponent_history(conn, source, frozen=False)["opponent_history"]
    assert [g["game"] for g in history] == [1, 2]
    assert history[0]["cards"][-1]["name"] == "Negate"
    for game in history:
        assert [(c["name"], c["count"]) for c in game["cards"]] == [
            (f"G{game['game']}opponent", 2),
            ("Shock", 0),
        ] + ([("Negate", 0)] if game["game"] == 1 else [])
    second = dict(source, game_number=2, game_id="G2")
    assert opponent_history(conn, second, frozen=False)["opponent_history"] == history[:1]
    assert opponent_history(conn, second, frozen=True)["opponent_revealed"][0]["name"] == "Shock"
    assert not opponent_history(conn, dict(source, game_number=1), frozen=False)
    assert not opponent_history(conn, dict(source, match_id="missing"), frozen=False)
    db = tmp_path / "tracker.sqlite3"
    assert live_api.build_live_payload(db)["now"]["opponent_history"] == history
    assert live_api.build_overlay_payload(db)["opponent"]["opponent_history"] == history
    with conn:
        conn.execute("UPDATE matches SET best_of=1,format='Play' WHERE id='M1'")
    assert not opponent_history(conn, source, frozen=False)
    store.close()


def test_frozen_scoreboard_keeps_overlay_match_without_a_saved_name(tmp_path, deck_file):
    store = _named_store(tmp_path)
    snapshot = _named_live(_AURAS, "W")
    conn = store.connect()
    with conn:
        store._upsert_live_status(
            conn,
            {
                "session_id": "S1",
                "updated_at": datetime.now().isoformat(),
                "in_game": 0,
                "last_game_json": json.dumps(snapshot),
                "overlay_json": json.dumps({"game_over": True}),
            },
        )
    store.close()
    now, opponent = _payloads(tmp_path / "tracker.sqlite3")
    assert now["last_game_frozen"]
    assert now["deck_match"]["name"] == opponent["deck"]["label"] == "Mono-White Auras"


def _later_game(store, number, **overrides):
    source = _named_live(
        [],
        "",
        game_id=f"G{number}",
        game_number=number,
        match_type="best_of_3",
        format="Standard Best-of-3 (Ranked)",
        turn_number=1,
        opponent_lands=0,
    )
    _log_line(store, "new game", live={**source, **overrides})


def _prior_game(conn, number, name=None, kind=None, plays=()):
    game = f"G{number}"
    with conn:
        conn.execute(
            "INSERT OR IGNORE INTO matches (id, session_id, format, best_of) "
            "VALUES ('M1','S1','Traditional_Ladder',3)"
        )
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, game_number, outcome) "
            "VALUES (?, 'S1', 'M1', ?, 'loss')",
            (game, number),
        )
        conn.execute(
            "INSERT INTO participants (id, game_id, role, deck_match, deck_match_source) "
            "VALUES (?, ?, 'opponent', ?, ?)",
            (game + "-o", game, name, kind),
        )
        conn.executemany(
            "INSERT INTO game_card_summary "
            "(game_id, participant_id, card_id, display_name, type_category, played_count) "
            "SELECT ?, ?, id, name, primary_type, 1 FROM cards WHERE name = ?",
            [(game, game + "-o", card) for card in plays],
        )


def test_bo3_starts_with_previous_deck_and_updates_from_new_cards(tmp_path, deck_file):
    from mtga_tracker import deck_name_edits

    store = _named_store(tmp_path)
    _later_game(store, 2)
    _prior_game(store.connect(), 1, "Dimir Control", "list", ["Plains"])
    db = tmp_path / "tracker.sqlite3"
    deck_name_edits.create_rename(db, "Dimir Control", "UB", "Flash")
    now, opponent = _payloads(db)
    assert now["opponent_deck"] == opponent["deck"]["label"] == "Dimir Flash"
    assert now["opponent_colors"] == opponent["colors"] == "UB"
    assert now["opponent_seen"] == opponent["seen"] == []
    assert now["opponent_lands"] == opponent["lands"] == 0
    assert opponent["deck"]["source"] == "match" and opponent["record"] is None
    assert opponent["opponent_history"][0]["cards"][0]["name"] == "Plains"

    _later_game(store, 2, opponent_colors="U", opponent_cards='["Island (Land)"]')
    now, opponent = _payloads(db)
    assert now["opponent_deck"] == opponent["deck"]["label"] == "Dimir Flash"
    assert now["opponent_colors"] == opponent["colors"] == "UB"

    _later_game(store, 2, opponent_cards=json.dumps(_AURAS), opponent_colors="W")
    now, opponent = _payloads(db)
    assert "opponent_deck" not in now
    assert now["deck_match"]["name"] == opponent["deck"]["label"] == "Mono-White Auras"
    assert now["opponent_colors"] == opponent["colors"] == "W"
    store.close()


def test_bo3_third_game_finds_earlier_deck_and_follows_delayed_edits(tmp_path, deck_file):
    from mtga_tracker import deck_name_edits

    store = _named_store(tmp_path)
    _later_game(store, 3)
    conn = store.connect()
    _prior_game(conn, 1, plays=["Sacred Foundry"])
    _prior_game(conn, 2)
    db = tmp_path / "tracker.sqlite3"
    first, etag = live_api.overlay_response(db)
    assert json.loads(first)["opponent"]["deck"]["label"] == "Boros"
    assert live_api.build_live_payload(db)["now"]["opponent_colors"] == "WR"
    with conn:
        conn.execute("UPDATE participants SET deck_archetype='Boros Mice' WHERE game_id='G1'")
    second, changed = live_api.overlay_response(db)
    assert etag != changed
    assert json.loads(second)["opponent"]["deck"]["label"] == "Boros Mice"
    assert live_api.build_live_payload(db)["now"]["opponent_deck"] == "Boros Mice"

    deck_name_edits.set_game_name(db, "G1", "RW", "Equipment")
    third, updated = live_api.overlay_response(db)
    assert updated != changed
    assert json.loads(third)["opponent"]["deck"]["label"] == "Boros Equipment"
    _later_game(store, 3, opponent_cards=json.dumps(_AURAS), opponent_colors="W")
    now, opponent = _payloads(db)
    assert now["opponent_deck"] == opponent["deck"]["label"] == "Boros Equipment"
    assert now["opponent_colors"] == opponent["colors"] == "WR"
    store.close()


def test_bo3_recovers_unsaved_history_guess_only_for_this_match(tmp_path, deck_file):
    store = _named_store(tmp_path)
    _later_game(store, 2)
    conn = store.connect()
    cards = ["Audacity", "Ethereal Armor"]
    _label_history(conn, "Mono-White Weenie", cards)
    _prior_game(conn, 1, plays=cards)
    db = tmp_path / "tracker.sqlite3"
    now, opponent = _payloads(db)
    assert now["archetype_guess"]["archetype"] == opponent["deck"]["label"] == "Mono-White Weenie"
    assert opponent["seen"] == []
    for number, match in [(1, "M1"), (2, "unrelated")]:
        _later_game(store, number, match_id=match, game_id="fresh")
        now, opponent = _payloads(db)
        assert now["archetype_guess"] is None and opponent["deck"]["label"] is None
        assert now["opponent_colors"] == opponent["colors"] == ""
    with conn:
        conn.execute("UPDATE matches SET best_of=1, format='Play' WHERE id='M1'")
    _later_game(store, 2, match_type="best_of_1", format="Play")
    now, opponent = _payloads(db)
    assert "opponent_deck" not in now and opponent["deck"]["source"] == "none"
    store.close()
