"""Small independent reader for the raw facts we can cross-check against Arena."""

from __future__ import annotations

import json
import os
import re
from collections import Counter, defaultdict


class Evidence:
    def __init__(self):
        self.games = defaultdict(Counter)
        self.finished = set()
        self.starts = set()
        self.errors = 0
        self.reset()

    def reset(self):
        self.key = None
        self.submission = None
        self.recipient = None
        self.seen = set()
        self.cast_attempts = {}
        self.phase = None
        self.combat = 0

    def line(self, line):
        recipient = re.search(r"Match to ([^:\s]+):", line)
        if recipient:
            self.recipient = recipient[1]
        if "{" not in line:
            return
        try:
            if "matchGameRoomStateChangedEvent" in line and "finalMatchResult" in line:
                self._room(json.loads(line[line.index("{") :]))
            elif "greToClientEvent" in line:
                data = json.loads(line[line.index("{") :])
                for message in data.get("greToClientEvent", {}).get("greToClientMessages", []):
                    self._message(message)
        except (ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError):
            self.errors += 1

    def _room(self, data):
        room = data["matchGameRoomStateChangedEvent"]["gameRoomInfo"]
        result = room["finalMatchResult"]
        config = room["gameRoomConfig"]
        players = config.get("reservedPlayers") or config.get("ReservedPlayers") or []
        local = next(
            (p for p in players if self.recipient and p.get("userId") == self.recipient), None
        )
        entries = [r for r in result["resultList"] if r["scope"] == "MatchScope_Game"]
        for number, item in enumerate(entries, 1):
            key = result.get("matchId") or config["matchId"], number
            self.finished.add(key)
            counts = self.games[key]
            if local:
                counts["seat"] = local["systemSeatId"]
                winner = item.get("winningTeamId")
                if winner or item.get("result") == "ResultType_Draw":
                    counts["win" if winner == local["teamId"] else "loss" if winner else "draw"] = 1
        self.recipient = None

    def _message(self, message):
        deck = (message.get("connectResp") or {}).get("deckMessage") or (
            message.get("submitDeckReq") or {}
        ).get("deck")
        if deck and deck.get("deckCards"):
            self.submission = Counter(deck["deckCards"])
        state = message.get("gameStateMessage") or {}
        info = state.get("gameInfo") or {}
        if info.get("matchID"):
            key = info["matchID"], info.get("gameNumber", 1)
            if key != self.key:
                self.key = key
                self.cast_attempts.clear()
                self.combat = 0
                self.phase = None
            if self.submission and "deck" not in self.games[key]:
                self.games[key]["deck"] = self.submission
                self.submission = None
            if info.get("stage") == "GameStage_Start" or "deck" in self.games[key]:
                self.starts.add(key)
            if info.get("stage") == "GameStage_GameOver":
                self.finished.add(key)
        if not self.key or not state:
            return
        counts = self.games[self.key]
        turn_info = state.get("turnInfo") or {}
        turn = turn_info.get("turnNumber") or counts["turns"]
        counts["turns"] = max(counts["turns"], turn)
        phase = turn_info.get("phase")
        if phase:
            if phase == "Phase_Combat" and self.phase != phase:
                self.combat += 1
            self.phase = phase
        for obj in state.get("gameObjects", []):
            key = self.key, turn, self.combat, obj.get("instanceId")
            if obj.get("attackState") in ("AttackState_Declared", "AttackState_Attacking"):
                if key not in self.seen:
                    self.seen.add(key)
                    counts["attacks"] += 1
            if obj.get("blockState") in ("BlockState_Declared", "BlockState_Blocking"):
                for target in obj.get("blockInfo", {}).get("attackerIds", []):
                    pair = key, target
                    if pair not in self.seen:
                        self.seen.add(pair)
                        counts["pairs"] += 1
        # Arena can undo a provisional cast while the player pays mana.
        # A second move of the same physical hand object is one cast. A
        # genuinely returned card has a new hand object, even on the same turn.
        # Count proposals immediately for sparse logs, then reverse only a
        # proven rollback. A full snapshot resumes before the proposed cast
        # with the same source object back in its original zone.
        if self.cast_attempts and state.get("type") == "GameStateType_Full":
            restored = {
                (zone.get("zoneId"), obj)
                for zone in state.get("zones", [])
                for obj in zone.get("objectInstanceIds") or []
            }
            previous = state.get("prevGameStateId")
            for stack_id, (action, source, proposed) in list(self.cast_attempts.items()):
                if isinstance(previous, int) and previous < proposed and source in restored:
                    counts["CastSpell"] -= 1
                    self.seen.discard(action)
                    del self.cast_attempts[stack_id]
        originals = {}
        committed = set()
        for ann in state.get("annotations", []):
            if any(
                kind in ann.get("type", [])
                for kind in ("AnnotationType_UserActionTaken", "AnnotationType_ResolutionStart")
            ):
                committed.update(ann.get("affectedIds") or [])
            if "AnnotationType_ObjectIdChanged" in ann.get("type", []):
                ids = {
                    d.get("key"): d["valueInt32"][0]
                    for d in ann.get("details", [])
                    if d.get("valueInt32")
                }
                if "orig_id" in ids and "new_id" in ids:
                    originals[ids["new_id"]] = ids["orig_id"]
        for ann in state.get("annotations", []):
            if "AnnotationType_Scry" in ann.get("type", []):
                counts["scries"] += 1
            if "AnnotationType_ZoneTransfer" in ann.get("type", []):
                for detail in ann.get("details", []):
                    if detail.get("key") == "category":
                        for category in detail.get("valueString", []):
                            if category == "PlaySpell":
                                category = "CastSpell"
                            if category in ("PlayLand", "CastSpell", "Draw"):
                                for obj in ann.get("affectedIds", []):
                                    origin = (
                                        originals.get(obj, obj) if category == "CastSpell" else obj
                                    )
                                    action = (self.key, category, turn, origin)
                                    if action not in self.seen:
                                        counts[category] += 1
                                        self.seen.add(action)
                                        if category == "CastSpell" and obj in originals:
                                            self._remember_cast(state, ann, obj, action)
        for obj in committed:
            self.cast_attempts.pop(obj, None)

    def _remember_cast(self, state, ann, obj, action):
        state_id = state.get("gameStateId")
        if not isinstance(state_id, int):
            return
        origin = action[-1]
        for detail in ann.get("details", []):
            if detail.get("key") == "zone_src" and detail.get("valueInt32"):
                source = (detail["valueInt32"][0], origin)
                self.cast_attempts[obj] = action, source, state_id
                break


class RawTail:
    """Read complete physical lines independently. Retain counts, never raw log copies."""

    def __init__(self, path, identity, offset):
        self.path = path
        self.identity = identity
        self.offset = offset
        self.evidence = Evidence()
        self.skipping = False

    def poll(self):
        with open(self.path, "rb") as source:
            stat = os.fstat(source.fileno())
            identity = (stat.st_dev, stat.st_ino)
            if identity != self.identity or stat.st_size < self.offset:
                self.offset = 0
                self.identity = identity
                self.evidence.reset()
                self.skipping = False
            source.seek(self.offset)
            while source.tell() < stat.st_size:
                chunk = source.readline(16 * 1024 * 1024)
                if not chunk.endswith(b"\n"):
                    if len(chunk) < 16 * 1024 * 1024:
                        break
                    self.evidence.errors += 1
                    self.skipping = True
                elif self.skipping:
                    self.skipping = False
                else:
                    self.evidence.line(chunk.decode("utf-8", "replace"))
                self.offset = source.tell()
