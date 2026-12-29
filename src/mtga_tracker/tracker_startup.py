"""Find a safe starting point in the log snapshot taken when tracking starts."""

from __future__ import annotations

import os
import time
from io import BytesIO

from .log_entry import LineBuffer
from .log_timestamp import extract_entry_timestamp

LOOKBACK_BYTES = 2 * 1024 * 1024
OPENING_SECONDS = 300


def _entries(parser):
    """Read only through reset_position's EOF. Keep byte offsets even with CRLF."""
    end = parser.last_position
    start = max(0, end - LOOKBACK_BYTES)
    with open(parser.log_path, "rb") as source:
        stat = os.fstat(source.fileno())
        if (stat.st_dev, stat.st_ino) != parser._identity or stat.st_size < end:
            return
        source.seek(start)
        tail = BytesIO(source.read(end - start))
    if start:
        tail.readline()  # May start in the middle of an entry.
    offset = None
    lines = []
    for raw in tail:
        line = raw.decode("utf-8", "replace")
        if LineBuffer.detect_header(line):
            if lines:
                yield offset, "".join(lines)
            offset = start + tail.tell() - len(raw)
            lines = []
        if offset is not None:
            lines.append(line)
    if lines:
        yield offset, "".join(lines)


def _recent(data):
    try:
        stamp = int(data["timestamp"]) / 1000
    except (KeyError, TypeError, ValueError, OverflowError):
        return False
    return abs(time.time() - stamp) <= OPENING_SECONDS


def _ended(state, info):
    return (
        info.get("stage") == "GameStage_GameOver"
        or info.get("matchState") in ("MatchState_GameComplete", "MatchState_MatchComplete")
        or any(
            "AnnotationType_LossOfGame" in a.get("type", []) for a in state.get("annotations", [])
        )
    )


def startup_position(parser):
    """Return a safe replay offset, whether play started and the current Arena key.

    A connection supplies game one's deck. After sideboarding only the
    player's submission counts. Never cross another state to find a list.
    The normal reader does all capture, including handling a partial EOF.
    """
    deck = opening = game = None
    active = False
    for offset, body in _entries(parser):
        if any(
            token in body
            for token in (
                "MatchGameRoomStateType_MatchCompleted",
                "ClientMessageType_ConcedeReq",
                "MatchEndScene",
                "==> EventSetDeck",
                "==> DeckUpsert",
            )
        ):
            active = False
            deck = opening = game = None
            continue
        if '"submitDeckResp"' in body:
            deck = None
            opening = None
            for action in parser.extract_client_gre_payloads(body):
                if action.get("normalized", {}).get("deck_cards"):
                    submitted = extract_entry_timestamp(body)
                    deck = (
                        offset,
                        True,
                        submitted and abs(time.time() - submitted.timestamp()) <= OPENING_SECONDS,
                    )
            continue
        if '"greToClientEvent"' not in body:
            continue
        data = parser.parse_json_from_line(body)
        if not data:
            # If the very last write is incomplete, the normal reader will
            # buffer it on replay. Do not infer a start from malformed JSON.
            if body.endswith("\n"):
                deck = opening = None
            continue
        for message in (data.get("greToClientEvent") or {}).get("greToClientMessages") or []:
            if message.get("type") == "GREMessageType_ConnectResp":
                active = False
                opening = game = None
                cards = ((message.get("connectResp") or {}).get("deckMessage") or {}).get(
                    "deckCards"
                )
                deck = (offset, False, _recent(data)) if cards else None
            state = message.get("gameStateMessage") or message.get("queuedGameStateMessage")
            if not state:
                continue
            info = state.get("gameInfo") or {}
            if _ended(state, info):
                active = False
                deck = opening = game = None
                continue
            number = info.get("gameNumber", 1)
            if info.get("matchID"):
                key = (info["matchID"], number)
                if key != game:
                    opening = None
                    game = key
            if info.get("stage") == "GameStage_Start":
                active = True
                opening = None
                if (
                    info.get("matchID")
                    and state.get("type") == "GameStateType_Full"
                    and state.get("gameStateId") == 1
                    and deck
                    and deck[1] == (number > 1)
                    and _recent(data)
                ):
                    opening = deck[0]
            turn = (state.get("turnInfo") or {}).get("turnNumber", 0)
            if turn or any(
                z.get("objectInstanceIds")
                and z.get("type") in ("ZoneType_Hand", "ZoneType_Battlefield")
                for z in state.get("zones", [])
            ):
                active = True
            if turn > 1:
                opening = None
            deck = None
    # Launch can land between submission and the first game-state packet.
    # Preserve that one fresh, unconsumed list for the normal reader too.
    if not active and deck and deck[2]:
        opening = deck[0]
    return opening, active, game
