"""A tiny synthetic Arena log for offline source and packaged tracker checks."""

import json
import time


def game():
    def entry(gre=None, **data):
        if gre:
            data["timestamp"] = int(time.time() * 1000)
            data["greToClientEvent"] = {"greToClientMessages": [gre]}
        header = "[UnityCrossThreadLogger]12/27/2026 10:48:48 PM: Match to local:\n"
        return (header + json.dumps(data) + "\n").encode()

    def state(number, **data):
        data["gameStateId"] = number
        return entry({"type": "GREMessageType_GameStateMessage", "gameStateMessage": data})

    match = {"matchID": "offline-match", "gameNumber": 1}
    deck = {"deckCards": [1001] * 60}
    ids = list(range(101, 108))
    cards = [
        dict(
            instanceId=i,
            grpId=1001,
            type="GameObjectType_Card",
            zoneId=35,
            ownerSeatId=2,
            controllerSeatId=2,
            visibility="Visibility_Private",
        )
        for i in ids
    ]
    result = dict(
        scope="MatchScope_Game",
        result="ResultType_WinLoss",
        winningTeamId=2,
        reason="ResultReason_Concede",
    )
    start = entry({"type": "GREMessageType_ConnectResp", "connectResp": {"deckMessage": deck}})
    start += state(
        1,
        type="GameStateType_Full",
        gameInfo=dict(
            match,
            stage="GameStage_Start",
            matchState="MatchState_GameInProgress",
            mulliganType="MulliganType_London",
        ),
    )
    start += state(
        2,
        zones=[dict(zoneId=35, type="ZoneType_Hand", ownerSeatId=2, objectInstanceIds=ids)],
        gameObjects=cards,
    )
    start += state(
        3, gameInfo=dict(match, stage="GameStage_Play"), turnInfo=dict(turnNumber=1, activePlayer=2)
    )
    draw = dict(
        id=1,
        type=["AnnotationType_ZoneTransfer"],
        affectedIds=[108],
        details=[
            dict(key="zone_src", valueInt32=[34]),
            dict(key="zone_dest", valueInt32=[35]),
            dict(key="category", valueString=["Draw"]),
        ],
    )
    turn = state(
        4,
        turnInfo=dict(turnNumber=1, activePlayer=2, phase="Phase_Beginning", step="Step_Draw"),
        gameObjects=[dict(cards[0], instanceId=108)],
        annotations=[draw],
        zones=[
            dict(zoneId=34, type="ZoneType_Library", ownerSeatId=2),
            dict(zoneId=35, type="ZoneType_Hand", ownerSeatId=2, objectInstanceIds=ids + [108]),
        ],
    )
    end = state(
        5,
        gameInfo=dict(
            match,
            stage="GameStage_GameOver",
            matchState="MatchState_GameComplete",
            results=[result],
        ),
    )
    room = dict(
        gameRoomConfig=dict(reservedPlayers=[dict(userId="local", systemSeatId=2, teamId=2)]),
        finalMatchResult=dict(matchId="offline-match", resultList=[result]),
    )
    end += entry(matchGameRoomStateChangedEvent={"gameRoomInfo": room})
    return start, turn, end
