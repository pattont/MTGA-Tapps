"""Small independent reader for the raw facts we can cross-check against Arena."""

from __future__ import annotations

import json
import os
import re
from collections import Counter, defaultdict

from .replay_checks import BoardEvidence, CAST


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
        self.sideboard = None
        self.response = ""
        self.board = BoardEvidence()
        self.recipient = None
        self.seen = set()
        self.cast_attempts = {}
        self.empty_start = None
        self.phase = None
        self.combat = 0

    def _client_response(self, line):
        # Outgoing messages span physical lines and can cross polls. Buffer
        # just the action or deck fragment, bounded even if the log ends mid-response.
        if '"submitDeckResp"' in line or '"performActionResp"' in line:
            self.action = '"performActionResp"' in line
            field = '"performActionResp"' if self.action else '"submitDeckResp"'
            self.response = line.split(field, 1)[1].partition(":")[2]
        elif self.response:
            if line.lstrip().startswith(("[Unity", "[Client", '{ "transactionId')):
                self.response = ""
                return
            self.response += line
        if not self.response:
            return
        if len(self.response) > 128 * 1024:
            self.response = ""
            self.errors += 1
            return
        if "}" not in line:
            return
        try:
            response, _ = json.JSONDecoder().raw_decode(self.response.lstrip())
        except ValueError:
            return
        self.response = ""
        if self.action:
            casts = [
                a for a in response.get("actions", []) if a.get("actionType") == "ActionType_Cast"
            ]
            self.board.request = None
            if self.key and len(casts) == 1 and casts[0].get("grpId"):
                self.board.gap = None
                self.board.request = casts[0]["grpId"], self.games[self.key]["turns"]
            return
        deck = response.get("deck") or {}
        if deck.get("deckCards"):
            self.submission = Counter(deck["deckCards"])
            self.sideboard = Counter(deck.get("sideboardCards") or [])

    def line(self, line):
        try:
            self._client_response(line)
            if "Message summarized because" in line:
                self.board.summary()
        except (TypeError, AttributeError, RecursionError):
            self.errors += 1
            self.response = ""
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

    def _observe_deal(self, state, info, counts):
        # Only adjacent GRE states prove there was no deal. A zero turn
        # count alone also occurs when a log stops during mulligans.
        previous, self.empty_start = self.empty_start, None
        if counts["turns"] or state.get("annotations") or state.get("gameObjects"):
            return
        hands = [z for z in state.get("zones", []) if z.get("type") == "ZoneType_Hand"]
        if any(z.get("objectInstanceIds") for z in hands):
            return
        if (
            info.get("stage") == "GameStage_Start"
            and state.get("type") == "GameStateType_Full"
            and {z.get("ownerSeatId") for z in hands} == {1, 2}
        ):
            self.empty_start = state.get("gameStateId")
        elif (
            isinstance(previous, int)
            and state.get("prevGameStateId") == previous
            and state.get("gameStateId") == previous + 1
            and info.get("stage") == "GameStage_GameOver"
        ):
            results = [r for r in info.get("results", []) if r.get("scope") == "MatchScope_Game"]
            if (
                results
                and len(results) == self.key[1]
                and results[-1].get("reason") == "ResultReason_Concede"
            ):
                counts["before_deal"] = 1

    def _message(self, message):
        deck = (message.get("connectResp") or {}).get("deckMessage") or (
            message.get("submitDeckReq") or {}
        ).get("deck")
        if message.get("connectResp"):
            self.submission = self.sideboard = None
        if self.sideboard is None and deck and deck.get("deckCards"):
            self.submission = Counter(deck["deckCards"])
        state = message.get("gameStateMessage") or {}
        info = state.get("gameInfo") or {}
        if info.get("matchID"):
            key = info["matchID"], info.get("gameNumber", 1)
            if key != self.key:
                self.key = key
                self.board = BoardEvidence()
                self.cast_attempts.clear()
                self.empty_start = None
                self.combat = 0
                self.phase = None
            if self.submission and "deck" not in self.games[key]:
                self.games[key]["deck"] = self.submission
                if self.sideboard is not None:
                    self.games[key]["sideboard"] = self.sideboard
                    self.sideboard = None
                self.submission = None
            if info.get("stage") == "GameStage_Start" or "deck" in self.games[key]:
                self.starts.add(key)
        if not self.key or not state:
            return
        # A final diff can omit the match ID or carry only the losing seat.
        # Keep terminal evidence separate from the independently verified winner.
        if (
            info.get("stage") == "GameStage_GameOver"
            or info.get("matchState") in ("MatchState_GameComplete", "MatchState_MatchComplete")
            or any(
                "AnnotationType_LossOfGame" in (ann.get("type") or [])
                and any(seat in (1, 2) for seat in ann.get("affectedIds") or [])
                for field in ("annotations", "persistentAnnotations")
                for ann in state.get(field) or []
            )
        ):
            self.finished.add(self.key)
        counts = self.games[self.key]
        turn_info = state.get("turnInfo") or {}
        turn = turn_info.get("turnNumber") or counts["turns"]
        counts["turns"] = max(counts["turns"], turn)
        if self.empty_start is not None or info.get("stage") == "GameStage_Start":
            self._observe_deal(state, info, counts)
        self.board.observe(state, turn, counts)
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
        # Keep numbered attempts separate until confirmed. A full snapshot resumes before the proposed cast
        # with the same source object back in its original zone.
        if self.cast_attempts and state.get("type") == "GameStateType_Full":
            restored = {
                (zone.get("zoneId"), obj)
                for zone in state.get("zones", [])
                for obj in zone.get("objectInstanceIds") or []
            }
            previous = state.get("prevGameStateId")
            for stack_id, (action, source, proposed, _) in list(self.cast_attempts.items()):
                if isinstance(previous, int) and previous < proposed and source in restored:
                    self.seen.discard(action)
                    del self.cast_attempts[stack_id]
        originals = {}
        committed = set()
        for ann in state.get("annotations", []):
            if any(
                kind in ann.get("type", [])
                for kind in (
                    "AnnotationType_UserActionTaken",
                    "AnnotationType_ResolutionStart",
                    "AnnotationType_ResolutionComplete",
                )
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
        # A missing rollback snapshot can leave a tentative cast behind.
        # An ID assigned from a different source is now a different object.
        for obj, origin in originals.items():
            attempt = self.cast_attempts.get(obj)
            if attempt and attempt[1][1] != origin:
                self.seen.discard(attempt[0])
                del self.cast_attempts[obj]
        for ann in state.get("annotations", []):
            if "AnnotationType_Scry" in ann.get("type", []):
                counts["scries"] += 1
            if "AnnotationType_ZoneTransfer" in ann.get("type", []):
                if any(
                    d.get("key") == "category"
                    and d.get("valueString") in (["Resolve"], ["Countered"])
                    for d in ann.get("details", [])
                ) or any(
                    d.get("key") == "zone_src" and d.get("valueInt32") == [self.board.stack]
                    for d in ann.get("details", [])
                ):
                    for obj in ann.get("affectedIds", []):
                        committed.update((obj, originals.get(obj, obj)))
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
                                        self.seen.add(action)
                                        if category == "CastSpell" and obj in originals:
                                            self._remember_cast(state, ann, obj, action)
                                            if obj in self.cast_attempts:
                                                continue
                                        counts[category] += 1
        for obj in committed:
            attempt = self.cast_attempts.pop(obj, None)
            if attempt:
                counts["CastSpell"] += 1
                if attempt[3]:
                    counts[attempt[3]] += 1

    def _remember_cast(self, state, ann, obj, action):
        state_id = state.get("gameStateId")
        if not isinstance(state_id, int) or state.get("type") == "GameStateType_Full":
            return
        origin = action[-1]
        for detail in ann.get("details", []):
            if detail.get("key") == "zone_src" and detail.get("valueInt32"):
                source = (detail["valueInt32"][0], origin)
                card = next(
                    (o for o in state.get("gameObjects", []) if o.get("instanceId") == obj), {}
                )
                actor = card.get("controllerSeatId")
                arena = card.get("grpId")
                identity = None
                if (
                    card.get("visibility") == "Visibility_Public"
                    and not card.get("isFacedown")
                    and actor in (1, 2)
                    and arena
                ):
                    identity = f"{CAST}T{action[2]} · seat {actor} · {obj} · #{arena}"
                self.cast_attempts[obj] = action, source, state_id, identity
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
