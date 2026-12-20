"""Only synthetic input and temporary databases. No desktop app or game process."""

import json
import sqlite3
import threading
from http.client import HTTPConnection

import pytest

from mtga_tracker.analytics import AnalyticsStore
from scripts.parser_shadow import choose_primary, prepare
from scripts.parser_validation.compare import compare, event_changes, read_db, snapshot
from scripts.parser_validation.evidence import Evidence, RawTail
from scripts.parser_validation.monitor import Monitor, report
from scripts.parser_validation.server import serve


def store(path):
    target = AnalyticsStore(path)
    target.connect()
    target.close()
    return path


def test_current_database_never_adopted_or_opened_writable(tmp_path):
    normal = store(tmp_path / "main.db")
    with read_db(normal) as db:
        with pytest.raises(sqlite3.OperationalError):
            db.execute("DELETE FROM games")
    with pytest.raises(ValueError):
        prepare(tmp_path, normal)
    with pytest.raises(ValueError):
        choose_primary(None, [normal])
    folder = tmp_path / "test"
    out = prepare(folder, normal)
    assert prepare(folder, normal) == out
    with pytest.raises(ValueError):
        prepare(folder, tmp_path / "another.db")
    other = tmp_path / "unrelated"
    other.mkdir()
    (other / "real.txt").write_text("keep")
    with pytest.raises(ValueError):
        prepare(other, normal)


def test_refuse_hardlinked_shadow(tmp_path):
    import os

    normal = tmp_path / "primary"
    normal.write_text("original")
    out = prepare(tmp_path / "candidate", normal)
    os.link(normal, out)
    with pytest.raises(ValueError):
        prepare(out.parent, normal)
    assert normal.read_text() == "original"


def game_state(number, **state):
    info = {"matchID": "match", "gameNumber": number, "stage": "GameStage_Start"}
    data = {"gameInfo": info, **state}
    return (
        json.dumps({"greToClientEvent": {"greToClientMessages": [{"gameStateMessage": data}]}})
        + "\n"
    )


def test_raw_tail_split_rotation_bo3_seat_result_and_unreadable_message(tmp_path):
    log = tmp_path / "Player.log"
    log.write_bytes(b"previous history\n")
    stat = log.stat()
    raw = RawTail(log, (stat.st_dev, stat.st_ino), stat.st_size)
    line = game_state(1, turnInfo={"turnNumber": 4})
    with log.open("ab") as handle:
        handle.write(line[:-2].encode())
        handle.flush()
        raw.poll()
        assert not raw.evidence.games
        handle.write(line[-2:].encode())
    raw.poll()
    raw.poll()
    assert raw.evidence.games["match", 1]["turns"] == 4
    log.rename(tmp_path / "prev")
    room = {
        "gameRoomConfig": {
            "reservedPlayers": [{"userId": "local", "systemSeatId": 2, "teamId": 1}]
        },
        "finalMatchResult": {
            "matchId": "match",
            "resultList": [
                {"scope": "MatchScope_Game", "winningTeamId": 1},
                {"scope": "MatchScope_Game", "winningTeamId": 2},
            ],
        },
    }
    log.write_text(
        game_state(2, turnInfo={"turnNumber": 3})
        + "Match to local:\n"
        + json.dumps({"matchGameRoomStateChangedEvent": {"gameRoomInfo": room}})
        + '\n{"greToClientEvent":oops}\n'
    )
    raw.poll()
    assert raw.evidence.errors == 1
    assert raw.evidence.finished == {("match", 1), ("match", 2)}
    assert raw.evidence.games["match", 1]["win"] == 1
    assert raw.evidence.games["match", 2]["loss"] == 1
    assert raw.evidence.games["match", 2]["seat"] == 2


def test_same_card_retried_after_mana_and_two_real_plays():
    reader = Evidence()

    def cast(old, new):
        return [
            {
                "type": ["AnnotationType_ObjectIdChanged"],
                "details": [
                    {"key": "orig_id", "valueInt32": [old]},
                    {"key": "new_id", "valueInt32": [new]},
                ],
            },
            {
                "type": ["AnnotationType_ZoneTransfer"],
                "affectedIds": [new],
                "details": [{"key": "category", "valueString": ["CastSpell"]}],
            },
        ]

    for a, b in ((231, 362), (231, 364), (401, 403)):
        reader.line(game_state(1, annotations=cast(a, b)))
    alternate = cast(501, 502)
    alternate[1]["details"][0]["valueString"] = ["PlaySpell"]
    reader.line(game_state(1, annotations=alternate))
    land = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [304],
        "details": [{"key": "category", "valueString": ["PlayLand"]}],
    }
    for _ in range(2):
        reader.line(game_state(1, annotations=[land]))
    counts = reader.games["match", 1]
    assert counts["CastSpell"] == 3 and counts["PlayLand"] == 1


def test_repeated_defenses_and_extra_combat():
    raw = Evidence()
    for phase in ("Combat", "Combat", "Main", "Combat"):
        objects = (
            []
            if phase == "Main"
            else [
                {
                    "instanceId": 22,
                    "blockState": "BlockState_Declared",
                    "blockInfo": {"attackerIds": [33, 34]},
                }
            ]
        )
        raw.line(
            game_state(
                1, turnInfo={"turnNumber": 3, "phase": "Phase_" + phase}, gameObjects=objects
            )
        )
    assert raw.games["match", 1]["pairs"] == 4


def test_raw_truth_overrules_agreement_and_same_size_deck_change():
    raw = {"Result": "loss", "Local seat": 2, "Turns": 12, "Main deck": {"7": 1}, "Blocks": 1}
    event = (1, "draw", "You drew Forest", "player")
    before = dict(facts={**raw, "Opening hand": ("Forest",)}, events=[event], quality={})
    after = {**before, "facts": {**before["facts"], "Main deck": {"8": 1}}}
    result = compare(before, after, raw)
    assert result["status"] == "regression"
    assert any(x["label"] == "Main deck · Arena #7" for x in result["rows"])
    assert compare(after, before, raw)["status"] == "improved"
    assert compare(after, after, raw)["status"] == "review"
    assert compare(before, before, raw)["status"] == "match"
    assert compare(before, {**before, "quality": {"dropped": 1}}, raw)["status"] == "review"
    assert compare(before, before, {})["status"] == "review"
    assert event_changes([event, event], [event], {}) == [
        dict(old=event, new=None, status="review")
    ]


def test_silent_unknown_stack_outcome_needs_review_even_when_both_agree(tmp_path):
    path = store(tmp_path / "game.db")
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO matches(id, session_id) VALUES ('m', 's')")
        db.execute("INSERT INTO games(id, session_id, match_id) VALUES ('g', 's', 'm')")
        db.executemany(
            """INSERT INTO game_events(session_id,game_id,event_time,event_subtype,text,payload_json,visible)
                VALUES ('s','g','t','stack_fizzle','',?,?)""",
            [('{"stack_id":"s1"}', 1), ('{"stack_id":"s2","uncertain":true}', 0)],
        )
    with read_db(path) as db:
        data = snapshot(db, "g")
    assert data["facts"]["Unknown stack outcomes"] == 1
    assert len(data["events"]) == 1
    raw = {"Result": "win", "Turns": 2, "Local seat": 1, "Main deck": {"7": 1}}
    data["facts"].update(raw, **{"Opening hand": ("Forest",)})
    assert compare(data, data, raw)["status"] == "review"
    data["facts"]["Unknown stack outcomes"] = 0
    assert compare(data, data, raw)["status"] == "match"


def test_missing_delayed_excluded_and_duplicate_games():
    item = dict(number=1, at="time", seen=0)
    assert report(item, None, None, 1)["status"] == "waiting"
    assert report(item, None, None, 20)["status"] == "review"
    assert report({**item, "excluded": "Practice"}, None, None, 20)["status"] == "excluded"
    prior = dict(at="time", facts={"Result": "win"})
    assert report(item, prior, None, 20)["status"] == "regression"
    assert report({**item, "duplicate": True}, prior, None, 20)["status"] == "review"


def test_monitor_joins_two_writers_across_polls_and_restarts(tmp_path):
    primary, shadow = [store(tmp_path / n) for n in ("primary", "shadow")]
    log = tmp_path / "Player.log"
    log.touch()
    ledger = tmp_path / "report.json"

    def start():
        return Monitor(primary, shadow, ledger, RawTail(log, None, 0), "build")

    monitor = start()

    def save(path, key):
        with sqlite3.connect(path) as db:
            db.execute(
                "INSERT INTO matches(id,session_id,raw_match_id) VALUES (?,'session','match')",
                (key,),
            )
            db.execute(
                "INSERT INTO games(id,session_id,match_id,game_number,outcome,total_turns) VALUES (?,'session',?,2,'win',4)",
                (key, key),
            )

    save(primary, "A")
    assert monitor.poll({}, 100)["games"][0]["status"] == "waiting"
    assert monitor.poll({}, 120)["games"][0]["status"] == "regression"
    save(shadow, "B")
    assert monitor.poll({}, 130)["games"][0]["new_id"] == "B"
    results = start().poll({}, 160)
    assert len(results["games"]) == 1
    assert results["games"][0]["old_id"] == "A"
    assert results["games"][0]["number"] == 2
    assert results["audit"] is not None
    saved = json.loads((tmp_path / "comparisons.json").read_text())
    assert saved["games"][0]["new_id"] == "B"
    assert all(row["status"] != "match" for row in saved["games"][0]["rows"])


def test_validation_dashboard_releases_database_after_each_read(tmp_path, monkeypatch):
    from mtga_tracker import dashboard, db_audit, game_share

    path = store(tmp_path / "shadow.db")
    opened = []
    connect = sqlite3.connect

    def record_open(*args, **kwargs):
        conn = connect(*args, **kwargs)
        opened.append(conn)
        return conn

    monkeypatch.setattr(sqlite3, "connect", record_open)
    assert dashboard._analytics_fingerprint(path) is not None
    assert db_audit.audit_database(path, readonly=True) == []
    with pytest.raises(LookupError):
        game_share.game_share(path, "missing")
    assert len(opened) >= 3
    for conn in opened:
        with pytest.raises(sqlite3.ProgrammingError, match="closed"):
            conn.execute("SELECT 1")


def test_validation_server_is_loopback_and_blocks_non_test_actions(tmp_path):
    (tmp_path / "index.html").write_text("<html><head></head></html>")
    item = {"key": "1", "rows": [{"label": "Turn"}], "changes": []}
    server = serve(
        0, tmp_path / "shadow.db", tmp_path, {"primary_port": 8765, "report": {"games": [item]}}
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def request(path, method="GET", headers=None):
        conn = HTTPConnection(*server.server_address, timeout=4)
        try:
            conn.request(method, path, headers=headers or {})
            r = conn.getresponse()
            return r.status, r.read()
        finally:
            conn.close()

    try:
        assert server.server_address[0] == "127.0.0.1"
        assert b"Parser validation" in request("/validation")[1]
        assert b"Test parser" in request("/")[1]
        assert request("/api/validation", headers={"Host": "example.org"})[0] == 403
        assert "rows" not in json.loads(request("/api/validation")[1])["games"][0]
        assert json.loads(request("/api/validation?game=1")[1])["games"] == [item]
        for route in (
            "db/reset",
            "settings/restore-defaults",
            "ai-review/start",
            "backup/restore",
            "update/install",
            "deck-manager/native",
            "collection/scan",
        ):
            assert request("/api/" + route, "POST")[0] == 403
        assert request("/api/settings")[0] == 404
        assert request("/api/deck-manager/native")[0] == 404
        assert not json.loads(request("/api/ai-review/status")[1])["enabled"]
        assert not (tmp_path / "shadow.db").exists()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(3)


def test_raw_cast_rollback_requires_restored_source_and_never_removes_committed_cast():
    reader = Evidence()

    def try_spell(old, new, state, turn):
        reader.line(
            game_state(
                1,
                turnInfo={"turnNumber": turn},
                gameStateId=state,
                annotations=[
                    {
                        "type": ["AnnotationType_ObjectIdChanged"],
                        "details": [
                            {"key": "orig_id", "valueInt32": [old]},
                            {"key": "new_id", "valueInt32": [new]},
                        ],
                    },
                    {
                        "type": ["AnnotationType_ZoneTransfer"],
                        "affectedIds": [new],
                        "details": [
                            {"key": "category", "valueString": ["CastSpell"]},
                            {"key": "zone_src", "valueInt32": [31]},
                        ],
                    },
                ],
            )
        )

    def restore(source, previous):
        reader.line(
            game_state(
                1,
                type="GameStateType_Full",
                prevGameStateId=previous,
                zones=[{"zoneId": 31, "objectInstanceIds": [source]}],
            )
        )

    try_spell(173, 297, 65, 4)
    counts = reader.games["match", 1]
    restore(167, 64)
    assert counts["CastSpell"] == 1
    restore(173, 64)
    restore(173, 64)
    assert counts["CastSpell"] == 0
    try_spell(173, 314, 118, 6)
    reader.line(
        game_state(
            1, annotations=[{"type": ["AnnotationType_UserActionTaken"], "affectedIds": [314]}]
        )
    )
    try_spell(173, 314, 118, 6)  # A repeated transfer cannot reopen an accepted action.
    restore(173, 117)
    try_spell(167, 371, 288, 12)
    assert counts["CastSpell"] == 2
