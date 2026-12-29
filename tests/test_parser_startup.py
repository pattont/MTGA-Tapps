"""Exercise launch at a real byte boundary without starting either app."""

import json
import time

import pytest

from mtga_tracker.log_parser import MTGALogParser
from scripts.parser_validation.evidence import RawTail
from test_replay_capture import synthetic_tracker


def entry(**payload):
    header = "[UnityCrossThreadLogger]12/27/2026 10:48:48 PM: Match to test:\r\n"
    return (header + json.dumps(payload) + "\r\n").encode()


def gre(*messages, age=0):
    return entry(
        timestamp=int((time.time() - age) * 1000),
        greToClientEvent={"greToClientMessages": messages},
    )


def state(**values):
    return {"type": "GREMessageType_GameStateMessage", "gameStateMessage": values}


def start(number=1, match="match"):
    return state(
        gameStateId=1,
        type="GameStateType_Full",
        gameInfo={
            "matchID": match,
            "gameNumber": number,
            "stage": "GameStage_Start",
            "matchState": "MatchState_GameInProgress",
            "mulliganType": "MulliganType_London",
        },
    )


DECK = {"deckCards": [1004, 1004, 1003], "sideboardCards": [1001]}
CONNECT = {"type": "GREMessageType_ConnectResp", "connectResp": {"deckMessage": DECK}}
SUBMIT = {"type": "ClientMessageType_SubmitDeckResp", "submitDeckResp": {"deck": DECK}}
DEAL = state(
    gameStateId=2,
    zones=[
        {
            "zoneId": 35,
            "type": "ZoneType_Hand",
            "ownerSeatId": 2,
            "objectInstanceIds": list(range(11, 18)),
        }
    ],
)
TURN = state(gameStateId=3, turnInfo={"turnNumber": 1, "activePlayer": 2})
END = state(gameStateId=4, gameInfo={"matchID": "match", "stage": "GameStage_GameOver"})


def launch(tmp_path, before, during=b""):
    path = tmp_path / "Player.log"
    path.write_bytes(before)
    tracker = synthetic_tracker(tmp_path)
    parser = tracker.parser = MTGALogParser(str(path))
    parser.reset_position()
    with path.open("ab") as out:
        out.write(during)
    tracker._check_if_mid_game()
    return tracker


@pytest.mark.parametrize("number", [1, 2, 3])
@pytest.mark.parametrize("turn_one", [True, False])
def test_recover_only_active_opening_and_submitted_list(tmp_path, number, turn_one):
    prefix = "é\r\n".encode() + gre(CONNECT, start(), END)
    deck = gre(CONNECT) if number == 1 else entry(clientToGreMessage=SUBMIT)
    opening = deck + gre(start(number)) + gre(DEAL)
    if turn_one:
        opening += gre(TURN)
    t = launch(tmp_path, prefix + opening, gre(END))
    p = t.parser
    assert not t.waiting_for_next_game and p.last_position == len(prefix)
    raw = RawTail(tmp_path / "Player.log", p._identity, p.last_position)
    raw.poll()
    assert raw.evidence.games["match", number]["deck"] == {1004: 2, 1003: 1}
    entries = list(p.read_new_entries())
    assert len(entries) == 4 + turn_one
    assert list(p.read_new_entries()) == []
    for e in entries[:-1]:
        t._process_line(p._entry_to_legacy_line(e), timestamp=e.timestamp)
    assert t.game_state.submitted_deck_cards == DECK["deckCards"]
    assert t.game_state.submitted_sideboard_cards == [1001]
    assert t.game_state.game_number == number


@pytest.mark.parametrize(
    "tail",
    [
        gre(CONNECT, start(), END),
        gre(CONNECT, start(), state(turnInfo={"turnNumber": 2})),
        gre(CONNECT, start(2)),
        gre(CONNECT, start(), state(gameInfo={"matchID": "different"})),
        gre(CONNECT, start(), age=3600),
        gre(CONNECT, start()) + entry(clientToGreMessage={"type": "ClientMessageType_ConcedeReq"}),
        gre(CONNECT, start()) + gre(state(annotations=[{"type": ["AnnotationType_LossOfGame"]}])),
        gre(CONNECT, start(), END) + gre(start(match="another")),
    ],
)
def test_never_rewind_unsafe_openings(tmp_path, tail):
    assert launch(tmp_path, tail).parser.last_position == len(tail)


def test_incomplete_opening_waits_through_repeated_turn_one_then_processes_next_start(tmp_path):
    t = launch(tmp_path, gre(start(), DEAL))
    assert t.waiting_for_next_game
    t._process_line(gre(TURN).decode())
    assert t.waiting_for_next_game and not t.game_state.in_match
    t._process_line(gre(CONNECT, start(match="next")).decode())
    assert not t.waiting_for_next_game
    assert t.game_state.in_match and t.game_state.arena_match_id == "next"
    assert t.game_state.submitted_deck_cards == DECK["deckCards"]


def test_launch_between_connection_and_start_preserves_the_pending_deck(tmp_path):
    t = launch(tmp_path, gre(CONNECT), gre(start()))
    t._process_new_events()
    assert t.game_state.submitted_deck_cards == DECK["deckCards"]


def test_opening_read_is_bounded_and_ignores_a_replaced_file(tmp_path, monkeypatch):
    from mtga_tracker import tracker_startup

    monkeypatch.setattr(tracker_startup, "LOOKBACK_BYTES", len(gre(DEAL)) + 1)
    before = gre(CONNECT, start()) + gre(DEAL)
    t = launch(tmp_path, before)
    assert t.parser.last_position == len(before)
    assert t.waiting_for_next_game
    path = tmp_path / "Player.log"
    path.rename(tmp_path / "old.log")
    path.write_bytes(gre(CONNECT, start()))
    assert tracker_startup.startup_position(t.parser) == (None, False, None)


def test_partial_final_packet_survives_startup(tmp_path):
    complete = gre(CONNECT, start())
    packet = gre(DEAL)
    t = launch(tmp_path, complete + packet[:-25])
    assert t.parser.last_position == 0
    assert len(list(t.parser.read_new_entries())) == 1
    with (tmp_path / "Player.log").open("ab") as out:
        out.write(packet[-25:])
    assert len(list(t.parser.read_new_entries())) == 1
