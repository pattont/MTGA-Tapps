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


def test_silent_unknown_stack_outcome_is_tracked_separately(tmp_path):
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
    assert compare(data, data, raw)["status"] == "match"
    data["facts"]["Unknown stack outcomes"] = 0
    assert compare(data, data, raw)["status"] == "match"


def test_missing_delayed_excluded_and_duplicate_games():
    item = dict(number=1, at="time", seen=0)
    assert report(item, None, None, 1)["status"] == "waiting"
    assert report(item, None, None, 20)["status"] == "review"
    assert report({**item, "excluded": "Practice"}, None, None, 20)["status"] == "excluded"
    prior = dict(at="time", facts={"Result": "win"})
    assert report(item, prior, None, 20)["status"] == "regression"
    late = {**item, "excluded": "Joined mid-game"}
    assert report(late, prior, None, 20)["status"] == "excluded"
    assert report({**item, "excluded": "Practice"}, prior, None, 20)["status"] == "review"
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
    assert counts["CastSpell"] == 0 and 297 in reader.cast_attempts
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
    assert counts["CastSpell"] == 1 and 371 in reader.cast_attempts


def test_submitted_sideboard_overrides_offer_across_polls(tmp_path):
    log = tmp_path / "Player.log"
    log.write_text(game_state(1))
    s = log.stat()
    raw = RawTail(log, (s.st_dev, s.st_ino), 0)
    raw.poll()
    raw.evidence._message({"submitDeckReq": {"deck": {"deckCards": [10, 11]}}})
    response = json.dumps(
        {"payload": {"submitDeckResp": {"deck": {"deckCards": [11, 11], "sideboardCards": [10]}}}},
        indent=2,
    )
    for line in response.splitlines() + [game_state(2)]:
        with log.open("a") as f:
            f.write(line + "\n")
        raw.poll()
    counts = raw.evidence.games["match", 2]
    assert counts["deck"] == {11: 2} and counts["sideboard"] == {10: 1}
    assert raw.evidence.errors == 0


def test_board_evidence_only_compares_public_changes_and_clears_between_games():
    from scripts.parser_validation.compare import source_facts

    raw = Evidence()
    land = dict(
        instanceId=3,
        zoneId=28,
        visibility="Visibility_Public",
        grpId=7,
        cardTypes=["CardType_Land"],
    )
    copy = dict(
        land, overlayGrpId=8, cardTypes=["CardType_Creature"], power={}, toughness={"value": 5}
    )
    for obj in [land, dict(copy, visibility="Visibility_Hidden"), copy, copy, land]:
        raw.line(game_state(1, gameObjects=[obj], turnInfo={"turnNumber": 4}))
    raw.line(game_state(2, gameObjects=[land]))
    facts = source_facts(raw.games["match", 1])
    key = "Replay change · T4 · #8 Creature 0/5"
    assert facts[key] == 1 and facts["Replay change · T4 · #7 Land"] == 1
    assert not any(k.startswith("Replay change") for k in raw.games["match", 2])
    observed = dict(facts=facts, events=[], quality={})
    missed = dict(observed, facts={})
    assert compare(observed, missed, facts)["status"] == "regression"
    assert (
        next(r["status"] for r in compare(missed, observed, facts)["rows"] if r["label"] == key)
        == "improved"
    )


@pytest.mark.parametrize(
    "summary,known,grp,expected",
    [(True, False, 8, 1), (False, False, 8, 0), (True, True, 8, 0), (True, False, 9, 0)],
)
def test_gap_needs_confirmed_unseen_resolution(summary, known, grp, expected):
    raw = Evidence()
    raw.line(game_state(1, turnInfo={"turnNumber": 7}))
    raw.line(
        json.dumps(
            {"performActionResp": {"actions": [{"actionType": "ActionType_Cast", "grpId": 8}]}}
        )
    )
    if summary:
        raw.line("[Message summarized because of size]")

    def move(src, dest, category):
        return {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [5],
            "details": [
                {"key": "zone_src", "valueInt32": [src]},
                {"key": "zone_dest", "valueInt32": [dest]},
                {"key": "category", "valueString": [category]},
            ],
        }

    if known:
        raw.line(game_state(1, annotations=[move(29, 27, "Copy")]))
    assert not raw.games["match", 1]["recovered_casts"]
    raw.line(
        game_state(
            1,
            annotations=[
                move(27, 28, "Resolve"),
                {
                    "type": ["AnnotationType_ResolutionComplete"],
                    "affectorId": 5,
                    "affectedIds": [5],
                    "details": [{"key": "grpid", "valueInt32": [grp]}],
                },
            ],
        )
    )
    assert raw.games["match", 1]["recovered_casts"] == expected


def test_unfamiliar_return_checked_from_zones_alone():
    from scripts.parser_validation.compare import source_facts

    raw = Evidence()
    raw.line(
        game_state(1, zones=[{"zoneId": 35, "type": "ZoneType_Hand"}], turnInfo={"turnNumber": 15})
    )
    raw.line(
        game_state(
            1,
            annotations=[
                {
                    "type": ["AnnotationType_ZoneTransfer"],
                    "affectedIds": [888],
                    "details": [
                        {"key": "category", "valueString": ["Unfamiliar"]},
                        {"key": "zone_src", "valueInt32": [28]},
                        {"key": "zone_dest", "valueInt32": [35]},
                    ],
                }
            ],
        )
    )
    assert source_facts(raw.games["match", 1])["Battlefield to hand · T15"] == 1


@pytest.mark.parametrize(
    "terminal",
    [
        {"gameInfo": {"stage": "GameStage_GameOver"}},
        {"gameInfo": {"matchState": "MatchState_GameComplete"}},
        {"annotations": [{"type": ["AnnotationType_LossOfGame"], "affectedIds": [2]}]},
    ],
)
def test_archive_only_exempts_the_open_tail(tmp_path, terminal):
    from scripts.check_gameplay_capture import check

    log = tmp_path / "Player.log"
    db = store(tmp_path / "empty.db")
    log.write_text(game_state(1) + game_state(2, turnInfo={"turnNumber": 5}))
    counts = check(log, db)
    assert counts["incomplete_tail"] == 1
    assert counts["error_missing"] == 1

    with log.open("a") as handle:
        handle.write(game_state(2, **terminal))
    counts = check(log, db)
    assert counts["incomplete_tail"] == 0
    assert counts["error_missing"] == 2


def test_raw_cast_reassigned_to_unrelated_move():
    reader = Evidence()

    def transfer(origin, target, turn, category, committed=False):
        annotations = [
            {
                "type": ["AnnotationType_ObjectIdChanged"],
                "details": [
                    {"key": "orig_id", "valueInt32": [origin]},
                    {"key": "new_id", "valueInt32": [target]},
                ],
            },
            {
                "type": ["AnnotationType_ZoneTransfer"],
                "affectedIds": [target],
                "details": [
                    {"key": "category", "valueString": [category]},
                    {"key": "zone_src", "valueInt32": [31]},
                ],
            },
        ]
        if committed:
            annotations.append(
                {"type": ["AnnotationType_UserActionTaken"], "affectedIds": [target]}
            )
        reader.line(
            game_state(
                1, gameStateId=turn * 2, turnInfo={"turnNumber": turn}, annotations=annotations
            )
        )

    transfer(101, 201, 3, "CastSpell")
    counts = reader.games["match", 1]
    assert counts["CastSpell"] == 0 and 201 in reader.cast_attempts
    transfer(102, 201, 3, "Return")
    assert counts["CastSpell"] == 0
    transfer(101, 202, 4, "CastSpell", True)
    transfer(103, 202, 4, "Return")
    assert counts["CastSpell"] == 1
    transfer(110, 210, 5, "CastSpell")
    transfer(210, 211, 5, "Resolve")
    transfer(111, 210, 6, "Return")
    assert counts["CastSpell"] == 2


def test_confirmed_pre_deal_concession_requires_intact_evidence(tmp_path):
    from scripts.check_gameplay_capture import arena, check
    from scripts.parser_validation.compare import source_facts

    db = store(tmp_path / "test.db")
    with sqlite3.connect(db) as conn:
        conn.execute("INSERT INTO matches(id,session_id,raw_match_id) VALUES('m','s','match')")
        conn.execute(
            """INSERT INTO games(id,session_id,match_id,game_number,outcome,total_turns)
                     VALUES('g','s','m',1,'win',0)"""
        )
        conn.execute("INSERT INTO participants(id,game_id,role,seat_id) VALUES('p','g','player',1)")
        conn.execute(
            """INSERT INTO game_deck_cards(game_id,participant_id,arena_id,display_name,deck_zone,quantity)
                     VALUES('g','p',7,'Forest','deck',1)"""
        )
        conn.execute(
            """INSERT INTO game_events(session_id,game_id,event_time,event_subtype,text,visible)
                     VALUES('s','g','t','game_end','game_end',0)"""
        )

    log = tmp_path / "Player.log"
    hands = [{"zoneId": 30 + seat, "type": "ZoneType_Hand", "ownerSeatId": seat} for seat in (1, 2)]
    end = game_state(
        1,
        gameStateId=2,
        prevGameStateId=1,
        gameInfo={
            "stage": "GameStage_GameOver",
            "results": [{"scope": "MatchScope_Game", "reason": "ResultReason_Concede"}],
        },
    )
    room = {
        "gameRoomConfig": {
            "reservedPlayers": [{"userId": "local", "systemSeatId": 1, "teamId": 1}]
        },
        "finalMatchResult": {
            "matchId": "match",
            "resultList": [{"scope": "MatchScope_Game", "winningTeamId": 1}],
        },
    }

    def assess(zones, terminal=end):
        start = game_state(1, type="GameStateType_Full", gameStateId=1, zones=zones)
        log.write_text(
            start
            + terminal
            + "Match to local:\n"
            + json.dumps({"matchGameRoomStateChangedEvent": {"gameRoomInfo": room}})
        )
        raw = source_facts(arena(log).games["match", 1])
        raw["Main deck"] = {"7": 1}
        with read_db(db) as conn:
            data = snapshot(conn, "g")
        return compare(data, data, raw), check(log, db)

    result, archive = assess(hands)
    assert result["status"] == "match"
    assert "before either hand" in result["notes"][0]
    assert archive["before_deal"] == 1 and not archive["error_opening_hand"]
    for zones, terminal in [
        (hands[:1], end),
        ([hands[0], dict(hands[1], objectInstanceIds=[34])], end),
        (hands, end.replace('"prevGameStateId": 1', '"prevGameStateId": 0')),
    ]:
        result, archive = assess(zones, terminal)
        assert result["status"] == "review" and archive["error_opening_hand"] == 1
    with sqlite3.connect(db) as conn:
        conn.execute("DELETE FROM game_events")
    result, archive = assess(hands)
    assert result["status"] == "review" and archive["error_opening_hand"] == 1


def test_raw_evidence_tracks_public_control_and_resolved_targeted_triggers():
    from scripts.parser_validation.replay_checks import CONTROL, TARGETED

    raw = Evidence()
    card = dict(
        instanceId=90,
        grpId=12,
        ownerSeatId=1,
        controllerSeatId=1,
        zoneId=28,
        visibility="Visibility_Public",
    )
    ability = dict(type="GameObjectType_Ability", zoneId=27)

    def observe(objects, **kwargs):
        raw.line(game_state(1, turnInfo={"turnNumber": 4}, gameObjects=objects, **kwargs))

    def annotation(kind, *ids, **kwargs):
        return dict(type=["AnnotationType_" + kind], affectedIds=list(ids), **kwargs)

    observe([card])
    observe([dict(card, controllerSeatId=2)])
    observe([dict(card, visibility="Visibility_Private")])
    observe(
        [card, dict(ability, instanceId=101), dict(ability, instanceId=102)],
        annotations=[annotation("UserActionTaken", 102)],
        persistentAnnotations=[annotation("TargetSpec", 90, affectorId=i) for i in [101, 102]],
    )
    observe(
        [],
        annotations=[
            annotation("ResolutionStart", 101, 102),
            annotation("ResolutionComplete", 101, 102),
        ],
    )
    observe(
        [dict(ability, instanceId=102)], annotations=[annotation("AbilityInstanceCreated", 102)]
    )
    observe([], annotations=[annotation("ResolutionComplete", 102)])
    counts = raw.games["match", 1]
    assert counts[f"{CONTROL}T4 · seat 2"] == 1
    assert not counts[f"{CONTROL}T4 · seat 1"]
    assert counts[f"{TARGETED}T4"] == 1


def test_stream_checks_controller_and_unconfirmed_end_resolution():
    from scripts.parser_validation.replay_checks import CONTROL, TARGETED, PROBLEMS, stream_facts

    rows = [
        dict(
            id=1,
            event_subtype="stack_push",
            payload_json=json.dumps(dict(stack_id="s1", stack_kind="trigger", target_seats=[2])),
        ),
        dict(id=2, event_subtype="stack_resolve", payload_json=json.dumps(dict(stack_id="s1"))),
        dict(id=3, event_subtype="game_end"),
    ]
    move = {
        "kind": "move",
        "from": "hand",
        "to": "battlefield",
        "controller": 1,
        "owner": 1,
        "obj": 90,
        "turn": 4,
    }
    events = [
        move,
        {**move, "from": "battlefield", "controller": 2},
        dict(kind="attack", objs=[90], seat=2),
        dict(kind="stack_push", stack_id="s1", target_seats=[2]),
        dict(kind="stack_resolve", stack_id="s1", row_id=2, turn=4),
    ]
    stream = dict(cards={}, events=events)
    facts = stream_facts(rows, stream)
    assert facts[f"{CONTROL}T4 · seat 2"] == facts[f"{TARGETED}T4"] == 1
    assert not facts[PROBLEMS]
    events[2]["seat"] = 1
    events[4]["row_id"] = 3
    events[3]["target_seats"] = []
    assert stream_facts(rows, stream)[PROBLEMS] == 3
    events[3]["target_seats"] = [2]
    assert stream_facts(rows, stream)[PROBLEMS] == 2


def test_trial_separates_review_evidence_and_coverage(tmp_path):
    from scripts.parser_validation.monitor import capture_build, trial

    scripts = tmp_path / "scripts"
    scripts.mkdir()
    src = scripts / "parser_shadow.py"
    src.write_text("a")
    version = capture_build(tmp_path, "1.0+dev")
    src.write_text("b")
    assert version != capture_build(tmp_path, "1.0+dev")
    raw = {
        "Turns": 3,
        "Local seat": 1,
        "Result": "win",
        "Main deck": {"1": 1},
        "Sideboard": {"2": 1},
    }
    facts = {
        **raw,
        "Opening hand": ("Forest",),
        "Best of": 3,
        "Format": "Standard",
        "Unknown stack outcomes": 1,
    }
    sample = dict(at="t", facts=facts, quality={}, events=[("cast", "a")])
    entry = dict(number=2, seen=1, old="a", new="b", raw=raw, at="t")
    good = report(entry, sample, sample, 30)
    bad = report({**entry, "raw": {**raw, "Turns": 4}}, sample, sample, 30)
    assert bad["inherited"] == ["Turns"]
    summary = trial([good, dict(status="excluded"), bad, bad, good])
    assert summary["formats"] == {"Standard": 4}
    assert summary["counts"]["consecutive"] == 1
    assert summary["counts"]["sideboards"] == summary["counts"]["unknown_outcomes"] == 4
    assert summary["repeats"] == {"Turns": 2}


def test_equal_cast_totals_do_not_hide_an_actor_change():
    from scripts.parser_validation.replay_checks import CAST

    expected = f"{CAST}T4 · seat 1 · 90 · #1004"
    wrong = f"{CAST}T4 · seat 2 · 90 · #1004"
    raw = {"Turns": 4, "Result": "win", "Local seat": 1, "Main deck": {"7": 1}, "Casts": 1}
    common = {**raw, "Opening hand": ("Forest",)}
    old = dict(facts=common, quality={}, events=[("cast", "a")])
    new = dict(old, facts={**common, wrong: 1})
    evidence = {**raw, expected: 1}
    result = compare(old, new, evidence)
    assert result["status"] == "review"
    assert {r["label"] for r in result["rows"] if r["status"] == "review"} == {expected, wrong}
    assert compare(old, dict(old, facts={**common, expected: 1}), evidence)["status"] == "match"


def test_stream_checks_later_target_submission_by_stack_and_both_lists():
    from scripts.parser_validation.replay_checks import PROBLEMS, stream_facts

    data = dict(stack_id="s1", targets=[300], target_seats=[2])
    rows = [dict(id=9, event_subtype="stack_targets", payload_json=json.dumps(data))]
    event = dict(kind="stack_targets", row_id=9, stack_id="s1", targets=["300"], target_seats=[2])
    stream = dict(cards={}, events=[event])
    assert not stream_facts(rows, stream)[PROBLEMS]
    for wrong in (dict(targets=[]), dict(target_seats=[]), dict(stack_id="s2")):
        assert stream_facts(rows, dict(stream, events=[{**event, **wrong}]))[PROBLEMS]
    assert stream_facts(rows, dict(stream, events=[]))[PROBLEMS]


def test_stream_error_preserves_independent_replay_evidence(monkeypatch):
    from mtga_tracker import replay_builder, replay_stream
    from scripts.parser_validation.replay_checks import CAST, PROBLEMS, replay_facts

    row = dict(
        event_subtype="stack_push",
        controller_seat=2,
        arena_id=42,
        turn_number=3,
        payload_json=json.dumps(dict(stack_id="s1", stack_kind="spell", instance=123)),
    )
    rows = {"games": [{"replay_version": 4}], "game_events": [row]}
    monkeypatch.setattr(replay_builder, "load_replay_rows", lambda db, game: rows)
    monkeypatch.setattr(replay_builder, "build_recorded", lambda rows: dict(events=[], cards={}))
    monkeypatch.setattr(replay_stream, "validate_stream", lambda stream: ["hand negative"])
    facts = replay_facts(None, "g")
    assert facts[f"{CAST}T3 · seat 2 · 123 · #42"] == 1
    assert facts[PROBLEMS] == 2  # Invalid stream plus the absent stack push.


def test_archive_catches_a_missing_draw_even_when_both_readers_missed_it(tmp_path):
    from scripts.check_gameplay_capture import check

    db = store(tmp_path / "test.db")
    with sqlite3.connect(db) as conn:
        conn.execute("INSERT INTO matches(id,session_id,raw_match_id) VALUES('m','s','match')")
        conn.execute(
            """INSERT INTO games(id,session_id,match_id,game_number,outcome,total_turns)
                     VALUES('g','s','m',1,'loss',3)"""
        )
        conn.execute("INSERT INTO participants(id,game_id,role,seat_id) VALUES('p','g','player',1)")
    log = tmp_path / "Player.log"
    draw = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [42],
        "details": [{"key": "category", "valueString": ["Draw"]}],
    }
    log.write_text(game_state(1, turnInfo={"turnNumber": 3}, annotations=[draw]))
    assert check(log, db)["error_visible_Draw"] == 1
    with sqlite3.connect(db) as conn:
        conn.execute(
            """INSERT INTO game_events(session_id,game_id,event_time,event_type,text,visible)
                     VALUES('s','g','t','draw','Opponent drew a card',1)"""
        )
    assert check(log, db)["error_visible_Draw"] == 0
