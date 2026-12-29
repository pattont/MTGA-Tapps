"""Regression tests for winner parsing and combat events in tracker."""

import json
import re
import sqlite3
import sys
from datetime import datetime, timedelta

from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.tracker import CardEvent, CardTracker, GameState


class DummyParser:
    """Minimal parser stub for tracker unit tests."""

    log_path = "/tmp/Player.log"

    @staticmethod
    def parse_json_from_line(line: str):
        match = re.search(r"\{.*\}", line)
        if not match:
            return None
        return json.loads(match.group(0))

    @staticmethod
    def extract_game_state_events(line: str):
        data = DummyParser.parse_json_from_line(line)
        if not isinstance(data, dict):
            return []
        if "gameStateMessage" in data and isinstance(data["gameStateMessage"], dict):
            return [{"type": "game_state", "data": data["gameStateMessage"]}]
        if "greToClientEvent" in data and isinstance(data["greToClientEvent"], dict):
            out = []
            for message in data["greToClientEvent"].get("greToClientMessages", []) or []:
                if not isinstance(message, dict):
                    continue
                if message.get("type") != "GREMessageType_GameStateMessage":
                    continue
                game_state = message.get("gameStateMessage")
                if isinstance(game_state, dict):
                    out.append({"type": "game_state", "data": game_state})
            return out
        return []

    @staticmethod
    def extract_client_gre_payloads(line: str):
        data = DummyParser.parse_json_from_line(line)
        if not isinstance(data, dict):
            return []
        direct = data.get("clientToGreMessage")
        if isinstance(direct, dict):
            payload = direct.get("payload")
            if isinstance(payload, dict):
                return [{"type": "client_gre_message", "data": payload}]
            if direct.get("type"):
                return [{"type": "client_gre_message", "data": direct}]
        if data.get(
            "clientToMatchServiceMessageType"
        ) == "ClientToMatchServiceMessageType_ClientToGREMessage" and isinstance(
            data.get("payload"), dict
        ):
            return [{"type": "client_gre_message", "data": data["payload"]}]
        return []

    @staticmethod
    def extract_card_events(line: str):
        events = DummyParser.extract_game_state_events(line)
        return events[0] if events else None


class DummyCardDB:
    """Simple card DB stub that returns deterministic names."""

    def __init__(self):
        self.cache = {}
        self.log_cache = {}
        self.names = {}
        self.ability_texts = {}

    def _save_cache(self):
        return None

    def get_card_name(self, grp_id: int) -> str:
        return self.names.get(grp_id, f"Card{grp_id}")

    def get_card_ability_text(self, grp_id: int, ability_grp_id: int):
        return self.ability_texts.get((grp_id, ability_grp_id))

    def get_ability_text(self, ability_grp_id: int):
        return self.ability_texts.get(ability_grp_id)


def make_tracker() -> CardTracker:
    """Create tracker instance without heavy constructor dependencies."""
    tracker = CardTracker.__new__(CardTracker)
    tracker.parser = DummyParser()
    tracker.card_db = DummyCardDB()
    tracker.game_state = GameState()
    tracker.player_cards = []
    tracker.opponent_cards = []
    tracker.running = False
    tracker.match_games = []
    tracker.waiting_for_next_game = False
    tracker._pending_game_summary = False
    tracker.session_start_time = datetime.now()
    tracker.session_games_played = 0
    tracker.session_wins = 0
    tracker.session_losses = 0
    tracker.session_draws = 0
    tracker.session_unknown = 0
    tracker.session_player_cards_played = 0
    tracker.session_opponent_cards_played = 0
    tracker.session_total_mulligans = 0
    tracker.session_game_runtime_seconds = 0
    tracker.session_player_went_first = 0
    tracker.session_opponent_went_first = 0
    tracker.session_first_unknown = 0
    tracker.session_id = "test-session"
    tracker._session_stats_recorded_this_game = False
    tracker._deck_candidates = {}
    tracker._active_deck_candidate_key = None
    tracker._metadata_backfilled = False
    tracker._format_from_backfill = False
    tracker._parsing_backfilled_metadata = False
    tracker._require_explicit_game_start = False
    tracker.use_colors = False
    tracker._ansi_styles = {}
    tracker._ansi_reset = ""
    tracker._console_db_path = None
    tracker._diagnostic_text_path = None
    tracker._arena_match_ordinal_by_id = {}
    tracker._pending_bo3_continuation = None
    return tracker


def test_check_game_end_parses_structured_result_winner():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_GameComplete",
                                "results": [
                                    {
                                        "scope": "MatchScope_Game",
                                        "result": "ResultType_WinLoss",
                                        "winningTeamId": 2,
                                        "reason": "ResultReason_Concede",
                                    }
                                ],
                            }
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_end(line)

    assert tracker.game_state.winner_seat == 2
    assert tracker.game_state.match_complete is True
    assert tracker._pending_game_summary is True


def test_winner_parsing_uses_latest_game_scope_result_in_bo3():
    tracker = make_tracker()

    winner = tracker._try_parse_winner_from_json(
        {
            "gameInfo": {
                "results": [
                    {
                        "scope": "MatchScope_Game",
                        "result": "ResultType_WinLoss",
                        "winningTeamId": 1,
                    },
                    {
                        "scope": "MatchScope_Game",
                        "result": "ResultType_WinLoss",
                        "winningTeamId": 2,
                    },
                    {
                        "scope": "MatchScope_Game",
                        "result": "ResultType_WinLoss",
                        "winningTeamId": 1,
                    },
                    {
                        "scope": "MatchScope_Match",
                        "result": "ResultType_WinLoss",
                        "winningTeamId": 1,
                    },
                ]
            }
        }
    )

    assert winner == 1


def test_winner_parsing_game_scope_beats_stale_nested_winner_key():
    tracker = make_tracker()

    winner = tracker._try_parse_winner_from_json(
        {
            "winningTeamId": 1,
            "gameInfo": {
                "results": [
                    {"scope": "MatchScope_Game", "result": "ResultType_WinLoss", "winningTeamId": 2}
                ]
            },
        }
    )

    assert winner == 2


def test_winner_parsing_match_scope_is_only_fallback():
    tracker = make_tracker()

    winner = tracker._try_parse_winner_from_json(
        {
            "finalMatchResult": {
                "resultList": [
                    {
                        "scope": "MatchScope_Match",
                        "result": "ResultType_WinLoss",
                        "winningTeamId": 2,
                    }
                ]
            }
        }
    )

    assert winner == 2


def test_check_game_end_handles_forced_draw_result():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 5, 9, 23, 7, 40)

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "matchState": "MatchState_MatchComplete",
                                "results": [
                                    {
                                        "scope": "MatchScope_Match",
                                        "result": "ResultType_Draw",
                                        "reason": "ResultReason_Force",
                                    }
                                ],
                            }
                        },
                    },
                    {
                        "type": "GREMessageType_IntermissionReq",
                        "intermissionReq": {
                            "result": {
                                "scope": "MatchScope_Match",
                                "result": "ResultType_Draw",
                                "reason": "ResultReason_Force",
                            }
                        },
                    },
                ]
            }
        }
    )

    tracker._check_game_end(line)

    assert tracker.game_state.match_complete is True
    assert tracker.game_state.winner_seat is None
    assert tracker.game_state.result_type == "ResultType_Draw"
    assert tracker._resolve_game_outcome() == ("draw", "Match ended in a forced draw")


def test_final_match_result_draw_marks_match_complete():
    tracker = make_tracker()
    tracker.game_state.in_match = True

    line = json.dumps(
        {
            "matchGameRoomStateChangedEvent": {
                "gameRoomInfo": {
                    "stateType": "MatchGameRoomStateType_MatchCompleted",
                    "finalMatchResult": {
                        "resultList": [
                            {
                                "scope": "MatchScope_Match",
                                "result": "ResultType_Draw",
                                "reason": "ResultReason_Force",
                            }
                        ]
                    },
                }
            }
        }
    )

    tracker._check_game_end(line)

    assert tracker.game_state.match_complete is True
    assert tracker._resolve_game_outcome()[0] == "draw"


def test_record_session_outcome_counts_draws_separately():
    tracker = make_tracker()

    tracker._record_session_outcome("draw")

    assert tracker.session_games_played == 1
    assert tracker.session_draws == 1
    assert tracker.session_unknown == 0
    assert "D:1" in tracker._session_stats_line()


def test_process_line_records_explicit_mulligan_response():
    tracker = make_tracker()

    tracker._process_line(
        json.dumps(
            {
                "clientToMatchServiceMessageType": "ClientToMatchServiceMessageType_ClientToGREMessage",
                "payload": {
                    "type": "ClientMessageType_MulliganResp",
                    "mulliganResp": {"decision": "MulliganOption_Mulligan"},
                },
            }
        )
    )

    assert tracker.game_state.explicit_mulligan_count == 1
    assert tracker.game_state.opening_mulligan_prompt_seen is True


def test_capture_opening_hand_uses_explicit_mulligan_response_count():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.explicit_mulligan_count = 1
    tracker.game_state.opening_mulligan_prompt_seen = True

    data = {
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [11, 12, 13, 14, 15, 16],
            }
        ],
        "gameObjects": [
            {"instanceId": 11, "grpId": 101},
            {"instanceId": 12, "grpId": 102},
            {"instanceId": 13, "grpId": 103},
            {"instanceId": 14, "grpId": 104},
            {"instanceId": 15, "grpId": 105},
            {"instanceId": 16, "grpId": 106},
        ],
        "turnInfo": {"turnNumber": 1},
    }

    tracker._capture_opening_hand(data)

    assert tracker.game_state.mulligan_count == 1
    assert len(tracker.game_state.starting_hand) == 6


def test_process_line_records_opening_selectn_response():
    tracker = make_tracker()
    tracker.game_state.opening_keep_confirmed = True

    tracker._process_line(
        json.dumps(
            {
                "clientToMatchServiceMessageType": "ClientToMatchServiceMessageType_ClientToGREMessage",
                "payload": {
                    "type": "ClientMessageType_SelectNResp",
                    "selectNResp": {"ids": [444, 445]},
                },
            }
        )
    )

    assert tracker.game_state.opening_select_n_ids == [444, 445]


def test_check_game_end_infers_winner_from_pending_loss_status():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    line = json.dumps(
        {
            "gameStateMessage": {
                "gameInfo": {
                    "stage": "GameStage_GameOver",
                    "matchState": "MatchState_GameComplete",
                },
                "players": [
                    {"systemSeatNumber": 1, "status": "PlayerStatus_InGame"},
                    {"systemSeatNumber": 2, "status": "PlayerStatus_PendingLoss"},
                ],
            }
        }
    )

    tracker._check_game_end(line)

    assert tracker.game_state.winner_seat == 1
    assert tracker.game_state.match_complete is True


def test_check_game_end_ignores_match_complete_without_game_complete():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_MatchComplete",
                                "results": [
                                    {
                                        "scope": "MatchScope_Match",
                                        "result": "ResultType_WinLoss",
                                        "winningTeamId": 2,
                                        "reason": "ResultReason_Concede",
                                    }
                                ],
                            }
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_end(line)

    assert tracker.game_state.winner_seat == 2
    assert tracker.game_state.match_complete is False
    assert tracker._pending_game_summary is False


def test_check_game_start_ignores_game_over_payload_with_mulligan_type(capsys):
    tracker = make_tracker()

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_GameComplete",
                                "mulliganType": "MulliganType_London",
                            }
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_start(line)

    assert tracker.game_state.in_match is False
    assert capsys.readouterr().out == ""


def test_check_game_start_waiting_for_next_game_ignores_game_over_mulligan_payload(capsys):
    tracker = make_tracker()
    tracker.waiting_for_next_game = True

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_MatchComplete",
                                "mulliganType": "MulliganType_London",
                            }
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_start(line)

    assert tracker.waiting_for_next_game is True
    assert tracker.game_state.in_match is False
    assert capsys.readouterr().out == ""


def test_attack_state_events_are_announced_once(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    data = {
        "gameObjects": [
            {
                "instanceId": 9001,
                "grpId": 101,
                "ownerSeatId": 2,
                "power": {"value": 2},
                "toughness": {"value": 2},
                "attackState": "AttackState_Attacking",
                "attackInfo": {"targetId": 1},
            }
        ]
    }

    tracker._process_game_events(data)
    first_output = capsys.readouterr().out
    assert "attacking [you] with [Card101 (2/2)]" in first_output

    tracker._process_game_events(data)
    second_output = capsys.readouterr().out
    assert second_output == ""


def test_attack_state_dedupe_survives_combat_cache_reset(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 3
    tracker.game_state.active_player = 2
    tracker.game_state.last_opponent_turn_number = 3

    data = {
        "gameObjects": [
            {
                "instanceId": 9001,
                "grpId": 101,
                "ownerSeatId": 2,
                "power": {"value": 2},
                "toughness": {"value": 2},
                "attackState": "AttackState_Attacking",
                "attackInfo": {"targetId": 1},
            }
        ]
    }

    tracker._process_game_events(data)
    first = capsys.readouterr().out
    assert "attacking [you] with [Card101 (2/2)]" in first

    # Simulate transient combat cache reset from later out-of-order phase packets.
    tracker.game_state.attackers = []
    tracker.game_state.current_combat_attackers = {}

    tracker._process_game_events(data)
    second = capsys.readouterr().out
    assert second == ""


def test_declare_blockers_req_only_updates_snapshots_no_block_output(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 5

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameObjects": [
                                {
                                    "instanceId": 30,
                                    "grpId": 303,
                                    "ownerSeatId": 1,
                                    "power": {"value": 1},
                                    "toughness": {"value": 3},
                                },
                                {"instanceId": 40, "grpId": 404, "ownerSeatId": 2},
                            ]
                        },
                    },
                    {
                        "type": "GREMessageType_DeclareBlockersReq",
                        "declareBlockersReq": {
                            "blockers": [
                                {
                                    "blockerInstanceId": 30,
                                    "attackerInstanceIds": [40, 41],
                                    "maxAttackers": 1,
                                }
                            ]
                        },
                    },
                ]
            }
        }
    )

    tracker._process_blocker_requests_from_line(line)
    out = capsys.readouterr().out
    assert out == ""
    assert 30 in tracker.game_state.object_snapshots
    assert 40 in tracker.game_state.object_snapshots


def test_user_action_taken_logs_db_backed_ability_text(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 8
    tracker.game_state.active_player = 1
    tracker.game_state.last_player_turn_number = 8
    tracker.card_db.names[100546] = "Cool but Rude"
    tracker.card_db.ability_texts[(100546, 143758)] = "{o1oR}: Level 2"

    game_objects = [{"instanceId": 328, "grpId": 100546, "ownerSeatId": 1, "controllerSeatId": 1}]
    create_annotation = {
        "affectorId": 328,
        "affectedIds": [337],
        "type": ["AnnotationType_AbilityInstanceCreated"],
    }
    action_annotation = {
        "affectorId": 1,
        "affectedIds": [337],
        "type": ["AnnotationType_UserActionTaken"],
        "details": [
            {"key": "actionType", "valueInt32": [4]},
            {"key": "abilityGrpId", "valueInt32": [143758]},
        ],
    }

    tracker._process_annotation(create_annotation, game_objects)
    tracker._process_annotation(action_annotation, game_objects)
    out = capsys.readouterr().out

    assert "[0:00] You: [Cool but Rude] - 1R: Level 2" in out


def test_ability_text_formats_tap_and_mana_symbols_for_display():
    assert (
        CardTracker._normalize_ability_text(
            "{1}, {T}, Sacrifice this token: Target creature you control explores."
        )
        == "1, tap, Sacrifice this token: Target creature you control explores."
    )


def test_target_spec_adds_target_to_triggered_ability_resolution(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 8
    tracker.game_state.last_player_turn_number = 7
    tracker.card_db.names[100510] = "Sewer-veillance Cam"
    tracker.card_db.names[92134] = "The Mindskinner"
    tracker.card_db.ability_texts[(100510, 203096)] = (
        "When this artifact enters or leaves the battlefield, you may tap or untap target creature."
    )

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {"instanceId": 325, "grpId": 100510, "ownerSeatId": 1, "controllerSeatId": 1},
                    {"instanceId": 331, "grpId": 203096, "ownerSeatId": 1, "controllerSeatId": 1},
                ],
                "annotations": [
                    {
                        "affectorId": 325,
                        "affectedIds": [331],
                        "type": ["AnnotationType_AbilityInstanceCreated"],
                    },
                    {
                        "affectorId": 1,
                        "affectedIds": [331],
                        "type": ["AnnotationType_PlayerSelectingTargets"],
                    },
                ],
            },
        }
    )
    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {
                        "instanceId": 314,
                        "grpId": 92134,
                        "ownerSeatId": 2,
                        "controllerSeatId": 2,
                        "cardTypes": ["CardType_Creature"],
                        "power": {"value": 10},
                        "toughness": {"value": 1},
                    }
                ],
                "persistentAnnotations": [
                    {
                        "affectorId": 331,
                        "affectedIds": [314],
                        "type": ["AnnotationType_TargetSpec"],
                        "details": [{"key": "promptParameters", "valueInt32": [331]}],
                    }
                ],
                "annotations": [
                    {
                        "affectorId": 331,
                        "affectedIds": [331],
                        "type": ["AnnotationType_ResolutionStart"],
                        "details": [{"key": "grpid", "valueInt32": [203096]}],
                    }
                ],
            },
        }
    )
    out = capsys.readouterr().out

    assert (
        "[Sewer-veillance Cam] - When this artifact enters or leaves the battlefield, you may tap or untap target creature. -> [The Mindskinner (10/1)]"
        in out
    )


def test_non_mana_tap_result_logs_source_and_target(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 8
    tracker.card_db.names[100510] = "Sewer-veillance Cam"
    tracker.card_db.names[92134] = "The Mindskinner"
    tracker.card_db.ability_texts[(100510, 203096)] = "Tap or untap target creature."
    tracker.game_state.ability_instance_sources[331] = 325
    tracker.game_state.object_snapshots[325] = {
        "instanceId": 325,
        "grpId": 100510,
        "ownerSeatId": 1,
    }
    tracker.game_state.object_snapshots[331] = {
        "instanceId": 331,
        "grpId": 203096,
        "ownerSeatId": 1,
    }

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {
                        "instanceId": 314,
                        "grpId": 92134,
                        "ownerSeatId": 2,
                        "cardTypes": ["CardType_Creature"],
                        "power": {"value": 10},
                        "toughness": {"value": 1},
                    }
                ],
                "annotations": [
                    {
                        "affectorId": 331,
                        "affectedIds": [314],
                        "type": ["AnnotationType_TappedUntappedPermanent"],
                        "details": [{"key": "tapped", "valueInt32": [1]}],
                    }
                ],
            },
        }
    )
    out = capsys.readouterr().out

    assert "You: [Sewer-veillance Cam] tapped [The Mindskinner (10/1)]" in out


def test_target_selecting_spell_defers_cast_until_target_spec(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 9
    tracker.game_state.last_opponent_turn_number = 9
    tracker.card_db.names[91001] = "Fell"
    tracker.card_db.names[91002] = "Synthesizer Labship"

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {
                        "instanceId": 369,
                        "grpId": 91001,
                        "ownerSeatId": 2,
                        "controllerSeatId": 2,
                        "cardTypes": ["CardType_Sorcery"],
                    },
                    {
                        "instanceId": 452,
                        "grpId": 91002,
                        "ownerSeatId": 1,
                        "controllerSeatId": 1,
                        "cardTypes": ["CardType_Artifact"],
                    },
                ],
                "annotations": [
                    {
                        "affectorId": 369,
                        "affectedIds": [369],
                        "type": ["AnnotationType_ZoneTransfer"],
                        "details": [{"key": "category", "valueString": ["CastSpell"]}],
                    },
                    {
                        "affectorId": 2,
                        "affectedIds": [369],
                        "type": ["AnnotationType_PlayerSelectingTargets"],
                    },
                ],
            },
        }
    )
    first = capsys.readouterr().out
    assert "cast [Fell" not in first

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {
                        "instanceId": 369,
                        "grpId": 91001,
                        "ownerSeatId": 2,
                        "controllerSeatId": 2,
                        "cardTypes": ["CardType_Sorcery"],
                    },
                    {
                        "instanceId": 452,
                        "grpId": 91002,
                        "ownerSeatId": 1,
                        "controllerSeatId": 1,
                        "cardTypes": ["CardType_Artifact"],
                    },
                ],
                "persistentAnnotations": [
                    {
                        "affectorId": 369,
                        "affectedIds": [452],
                        "type": ["AnnotationType_TargetSpec"],
                        "details": [{"key": "promptParameters", "valueInt32": [369]}],
                    }
                ],
                "annotations": [
                    {
                        "affectorId": 2,
                        "affectedIds": [369],
                        "type": ["AnnotationType_UserActionTaken"],
                        "details": [{"key": "actionType", "valueInt32": [1]}],
                    }
                ],
            },
        }
    )
    second = capsys.readouterr().out

    assert "Opponent: cast [Fell (Sorcery)] -> [Synthesizer Labship]" in second


def test_modified_life_logs_source_card_when_available(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = 19
    tracker.game_state.turn_number = 9
    tracker.card_db.names[95000] = "Starting Town"
    tracker.game_state.ability_instance_sources[384] = 320
    tracker.game_state.object_snapshots[320] = {"instanceId": 320, "grpId": 95000, "ownerSeatId": 1}

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "annotations": [
                    {
                        "affectorId": 384,
                        "affectedIds": [1],
                        "type": ["AnnotationType_ModifiedLife"],
                        "details": [{"key": "life", "valueInt32": [-1]}],
                    }
                ]
            },
        }
    )
    out = capsys.readouterr().out

    assert "You: lost 1 life [Starting Town] (now 18)" in out


def test_return_zone_transfer_logs_source_spell_and_sneak_cost(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 12
    tracker.game_state.last_player_turn_number = 11
    tracker.game_state.last_opponent_turn_number = 12
    tracker.game_state.combat_phase_active = True
    tracker.card_db.names[94027] = "Unsummon"
    tracker.card_db.names[94851] = "Memory Guardian"
    tracker.card_db.names[100496] = "Donatello's Technique"
    tracker.card_db.names[92142] = "Silent Hallcreeper"
    tracker.game_state.object_snapshots[369] = {
        "instanceId": 369,
        "grpId": 94027,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
    }
    tracker.game_state.object_snapshots[321] = {
        "instanceId": 321,
        "grpId": 94851,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
    }
    tracker.game_state.object_snapshots[421] = {
        "instanceId": 421,
        "grpId": 100496,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
    }
    tracker.game_state.object_snapshots[397] = {
        "instanceId": 397,
        "grpId": 92142,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
    }
    tracker.game_state.stack_items[421] = {
        "seat": 2,
        "label": "[Donatello's Technique]",
        "kind": "spell",
        "status": "pending",
    }

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "annotations": [
                    {
                        "affectedIds": [321],
                        "type": ["AnnotationType_ObjectIdChanged"],
                        "details": [
                            {"key": "orig_id", "valueInt32": [321]},
                            {"key": "new_id", "valueInt32": [370]},
                        ],
                    },
                    {
                        "affectorId": 369,
                        "affectedIds": [370],
                        "type": ["AnnotationType_ZoneTransfer"],
                        "details": [
                            {"key": "zone_src", "valueInt32": [28]},
                            {"key": "zone_dest", "valueInt32": [31]},
                            {"key": "category", "valueString": ["Return"]},
                        ],
                    },
                    {
                        "affectedIds": [397],
                        "type": ["AnnotationType_ObjectIdChanged"],
                        "details": [
                            {"key": "orig_id", "valueInt32": [397]},
                            {"key": "new_id", "valueInt32": [423]},
                        ],
                    },
                    {
                        "affectorId": 421,
                        "affectedIds": [423],
                        "type": ["AnnotationType_ZoneTransfer"],
                        "details": [
                            {"key": "zone_src", "valueInt32": [28]},
                            {"key": "zone_dest", "valueInt32": [35]},
                            {"key": "category", "valueString": ["Return"]},
                        ],
                    },
                ]
            },
        }
    )
    out = capsys.readouterr().out

    assert "Opponent: [Unsummon] returned [Memory Guardian] to your hand" in out
    assert (
        "Opponent: returned [Silent Hallcreeper] to hand as cost for [Donatello's Technique]" in out
    )


def test_targeted_equip_action_logs_once_with_target(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 13
    tracker.card_db.names[100520] = "Improvised Arsenal"
    tracker.card_db.names[94851] = "Memory Guardian"
    tracker.card_db.ability_texts[(100520, 203146)] = "Equip {R}"

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {"instanceId": 406, "grpId": 100520, "ownerSeatId": 1, "controllerSeatId": 1},
                    {"instanceId": 451, "grpId": 203146, "ownerSeatId": 1, "controllerSeatId": 1},
                ],
                "annotations": [
                    {
                        "affectorId": 406,
                        "affectedIds": [451],
                        "type": ["AnnotationType_AbilityInstanceCreated"],
                    },
                    {
                        "affectorId": 1,
                        "affectedIds": [451],
                        "type": ["AnnotationType_PlayerSelectingTargets"],
                    },
                ],
            },
        }
    )
    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "gameObjects": [
                    {
                        "instanceId": 405,
                        "grpId": 94851,
                        "ownerSeatId": 1,
                        "cardTypes": ["CardType_Creature"],
                        "power": {"value": 3},
                        "toughness": {"value": 4},
                    }
                ],
                "persistentAnnotations": [
                    {
                        "affectorId": 451,
                        "affectedIds": [405],
                        "type": ["AnnotationType_TargetSpec"],
                        "details": [{"key": "promptParameters", "valueInt32": [451]}],
                    }
                ],
                "annotations": [
                    {
                        "affectorId": 1,
                        "affectedIds": [451],
                        "type": ["AnnotationType_UserActionTaken"],
                        "details": [
                            {"key": "actionType", "valueInt32": [2]},
                            {"key": "abilityGrpId", "valueInt32": [203146]},
                        ],
                    }
                ],
            },
        }
    )
    out = capsys.readouterr().out

    assert out.count("[Improvised Arsenal] - Equip R") == 1
    assert "[Improvised Arsenal] - Equip R -> [Memory Guardian (3/4)]" in out


def test_resolution_start_logs_hidden_ability_text_for_source_card(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 8
    tracker.game_state.active_player = 1
    tracker.game_state.last_player_turn_number = 8
    tracker.card_db.names[100546] = "Cool but Rude"
    tracker.card_db.ability_texts[(100546, 203139)] = (
        "Whenever you discard a card, this Class deals 2 damage to each opponent."
    )

    game_objects = [{"instanceId": 328, "grpId": 100546, "ownerSeatId": 1, "controllerSeatId": 1}]
    create_annotation = {
        "affectorId": 328,
        "affectedIds": [337],
        "type": ["AnnotationType_AbilityInstanceCreated"],
    }
    resolution_annotation = {
        "affectorId": 337,
        "affectedIds": [337],
        "type": ["AnnotationType_ResolutionStart"],
        "details": [{"key": "grpid", "valueInt32": [203139]}],
    }

    tracker._process_annotation(create_annotation, game_objects)
    tracker._process_annotation(resolution_annotation, game_objects)
    out = capsys.readouterr().out

    assert (
        "You: [Cool but Rude] - Whenever you discard a card, this Class deals 2 damage to each opponent."
        in out
    )


def test_process_game_events_orders_activated_ability_before_discard_cost(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 10
    tracker.game_state.active_player = 2
    tracker.game_state.last_player_turn_number = 9
    tracker.card_db.names[1001] = "Iron-Shield Elf"
    tracker.card_db.names[1002] = "Watery Grave"
    tracker.card_db.ability_texts[(1001, 152701)] = (
        "Discard a card: This creature gains indestructible until end of turn. Tap it."
    )

    data = {
        "gameObjects": [
            {"instanceId": 332, "grpId": 1001, "ownerSeatId": 1, "controllerSeatId": 1},
            {"instanceId": 362, "grpId": 1002, "ownerSeatId": 1, "controllerSeatId": 1},
        ],
        "annotations": [
            {
                "affectorId": 361,
                "affectedIds": [362],
                "type": ["AnnotationType_ZoneTransfer"],
                "details": [{"key": "category", "valueString": ["Discard"]}],
            },
            {
                "affectorId": 332,
                "affectedIds": [361],
                "type": ["AnnotationType_AbilityInstanceCreated"],
            },
            {
                "affectorId": 1,
                "affectedIds": [361],
                "type": ["AnnotationType_UserActionTaken"],
                "details": [{"key": "abilityGrpId", "valueInt32": [152701]}],
            },
        ],
    }

    tracker._process_game_events(data)
    out = capsys.readouterr().out

    ability_idx = out.index("[Iron-Shield Elf] - Discard a card")
    discard_idx = out.index("[Watery Grave] was discarded")
    assert ability_idx < discard_idx


def test_game_over_modified_life_annotation_records_final_life_loss(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.player_life = 14
    tracker.game_state.opponent_life = 3
    tracker.game_state.turn_number = 10
    tracker.game_state.active_player = 2
    tracker.game_state.last_player_turn_number = 9
    tracker.card_db.names[95039] = "Monument to Endurance"
    tracker.card_db.ability_texts[(95039, 176655)] = "Each opponent loses 3 life."
    tracker.game_state.object_snapshots[304] = {
        "instanceId": 304,
        "grpId": 95039,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Artifact"],
    }
    tracker.game_state.ability_instance_sources[365] = 304

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "players": [
                    {"systemSeatNumber": 1, "lifeTotal": 14},
                    {"systemSeatNumber": 2, "status": "PlayerStatus_PendingLoss"},
                ],
                "diffDeletedInstanceIds": [365],
                "annotations": [
                    {
                        "affectorId": 365,
                        "affectedIds": [365],
                        "type": ["AnnotationType_ResolutionStart"],
                        "details": [{"key": "grpid", "valueInt32": [176655]}],
                    },
                    {
                        "affectorId": 365,
                        "affectedIds": [2],
                        "type": ["AnnotationType_ModifiedLife"],
                        "details": [{"key": "life", "valueInt32": [-3]}],
                    },
                    {
                        "affectorId": 304,
                        "affectedIds": [365],
                        "type": ["AnnotationType_AbilityInstanceDeleted"],
                    },
                ],
            },
        }
    )
    out = capsys.readouterr().out

    assert "You: [Monument to Endurance] - Each opponent loses 3 life." in out
    assert "Opponent: lost 3 life [Monument to Endurance] (now 0)" in out
    assert tracker.game_state.opponent_life == 0
    # "Each opponent loses 3 life" is a drain, not damage: it shows in life lost only.
    assert tracker.game_state.match_stats[1]["total_damage"] == 0
    assert tracker.game_state.match_stats[2]["life_lost"] == 3
    assert tracker.game_state.match_stats[1]["life_paid"] == 0
    assert tracker.game_state.match_stats[2]["life_paid"] == 0
    assert tracker._resolve_game_outcome() == ("win", "Opponent reached 0 life")


def test_resolution_start_skips_duplicate_text_when_user_action_already_logged(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 10
    tracker.game_state.active_player = 1
    tracker.game_state.last_player_turn_number = 10
    tracker.card_db.names[100546] = "Cool but Rude"
    tracker.card_db.ability_texts[(100546, 143758)] = "{o1oR}: Level 2"

    game_objects = [
        {
            "instanceId": 328,
            "grpId": 100546,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Enchantment"],
        }
    ]
    tracker._process_annotation(
        {
            "affectorId": 328,
            "affectedIds": [337],
            "type": ["AnnotationType_AbilityInstanceCreated"],
        },
        game_objects,
    )
    tracker._process_annotation(
        {
            "affectorId": 1,
            "affectedIds": [337],
            "type": ["AnnotationType_UserActionTaken"],
            "details": [{"key": "abilityGrpId", "valueInt32": [143758]}],
        },
        game_objects,
    )
    tracker._process_annotation(
        {
            "affectorId": 337,
            "affectedIds": [337],
            "type": ["AnnotationType_ResolutionStart"],
            "details": [{"key": "grpid", "valueInt32": [143758]}],
        },
        game_objects,
    )
    out = capsys.readouterr().out

    assert "[Cool but Rude] - 1R: Level 2" in out
    assert "Stack: [Cool but Rude] - 1R: Level 2 [resolved]" not in out


def test_user_action_taken_skips_land_mana_ability_text(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 10
    tracker.game_state.active_player = 1
    tracker.game_state.last_player_turn_number = 10
    tracker.card_db.names[9001] = "Blood Crypt"
    tracker.card_db.ability_texts[(9001, 1001)] = "{oT}: Add {oB}."

    game_objects = [
        {
            "instanceId": 77,
            "grpId": 9001,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Land"],
        }
    ]
    tracker._process_annotation(
        {"affectorId": 77, "affectedIds": [88], "type": ["AnnotationType_AbilityInstanceCreated"]},
        game_objects,
    )
    tracker._process_annotation(
        {
            "affectorId": 1,
            "affectedIds": [88],
            "type": ["AnnotationType_UserActionTaken"],
            "details": [{"key": "abilityGrpId", "valueInt32": [1001]}],
        },
        game_objects,
    )
    out = capsys.readouterr().out

    assert "Blood Crypt" not in out


def test_session_stats_record_once_per_game():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.first_player_seat = 1

    tracker._record_session_outcome("win")
    tracker._record_session_outcome("win")
    assert tracker.session_games_played == 1
    assert tracker.session_wins == 1
    assert tracker.session_losses == 0
    assert tracker.session_player_went_first == 1
    assert tracker.session_opponent_went_first == 0

    tracker._session_stats_recorded_this_game = False
    tracker.game_state.first_player_seat = 2
    tracker._record_session_outcome("loss")
    assert tracker.session_games_played == 2
    assert tracker.session_wins == 1
    assert tracker.session_losses == 1
    assert tracker.session_player_went_first == 1
    assert tracker.session_opponent_went_first == 1


def test_session_first_split_formats_counts_and_percentages():
    tracker = make_tracker()
    tracker.session_player_went_first = 4
    tracker.session_opponent_went_first = 7

    assert (
        tracker._session_first_split_line() == "Went First: You 4/11 (36.4%), Opponent 7/11 (63.6%)"
    )
    assert "First: You 36.4% / Opp 63.6%" in tracker._session_stats_line()


def test_session_runtime_counts_completed_game_time_not_tracker_uptime():
    tracker = make_tracker()
    tracker.session_start_time = datetime(2026, 5, 7, 8, 0, 0)
    tracker.game_state.game_start_time = datetime(2026, 5, 7, 20, 0, 0)
    tracker.game_state.game_end_time = datetime(2026, 5, 7, 20, 7, 30)

    tracker._record_session_outcome("win")

    assert tracker._session_runtime_str() == "7:30"
    assert "Play Time:7:30" in tracker._session_stats_line()


def test_session_runtime_includes_active_game_time_only():
    tracker = make_tracker()
    tracker.session_game_runtime_seconds = 450
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = False
    tracker.game_state.game_start_time = datetime.now()
    tracker.game_state.game_end_time = None

    assert tracker._session_play_runtime_seconds() >= 450
    assert tracker._session_play_runtime_seconds() < 455


def test_turn_timing_tracks_each_turn_and_closes_final_turn():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._current_event_time = datetime(2026, 7, 19, 20, 0, 0)
    tracker._update_game_state({"turnInfo": {"turnNumber": 1, "activePlayer": 1}})
    tracker._current_event_time = datetime(2026, 7, 19, 20, 0, 42)
    tracker._update_game_state({"turnInfo": {"turnNumber": 2, "activePlayer": 2}})
    tracker._current_event_time = datetime(2026, 7, 19, 20, 1, 0)
    tracker._update_game_state({"turnInfo": {"turnNumber": 3, "activePlayer": 1}})
    tracker.game_state.game_end_time = datetime(2026, 7, 19, 20, 1, 15)
    tracker._finalize_turn_timing()

    assert tracker.game_state.turn_time_seconds_by_seat == {1: 57, 2: 18}
    assert [turn["duration_seconds"] for turn in tracker.game_state.completed_turns] == [42, 18, 15]
    assert [turn["seat_id"] for turn in tracker.game_state.completed_turns] == [1, 2, 1]


def test_repeated_turn_one_state_does_not_split_turn_timing():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._current_event_time = datetime(2026, 7, 23, 20, 0, 0)
    tracker._update_game_state({"turnInfo": {"turnNumber": 1, "activePlayer": 1}})
    tracker._current_event_time = datetime(2026, 7, 23, 20, 0, 10)
    tracker._update_game_state({"turnInfo": {"turnNumber": 1, "activePlayer": 1}})
    tracker._current_event_time = datetime(2026, 7, 23, 20, 0, 30)
    tracker._update_game_state({"turnInfo": {"turnNumber": 2, "activePlayer": 2}})

    assert len(tracker.game_state.completed_turns) == 1
    assert tracker.game_state.completed_turns[0]["turn_number"] == 1
    assert tracker.game_state.completed_turns[0]["duration_seconds"] == 30


def test_turn_timing_persistence_coalesces_duplicate_turn_segments(tmp_path):
    tracker = make_tracker()
    tracker.game_state.completed_turns = [
        {
            "turn_number": 1,
            "seat_id": 1,
            "started_at": datetime(2026, 7, 23, 20, 0, 0),
            "ended_at": datetime(2026, 7, 23, 20, 0, 10),
            "duration_seconds": 10,
        },
        {
            "turn_number": 1,
            "seat_id": 1,
            "started_at": datetime(2026, 7, 23, 20, 0, 10),
            "ended_at": datetime(2026, 7, 23, 20, 0, 30),
            "duration_seconds": 20,
        },
    ]
    db_path = tmp_path / "analytics.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        tracker._persist_turn_timings(conn, "game-1")
        rows = conn.execute(
            """
            SELECT turn_number, seat_id, started_at, ended_at, duration_seconds
            FROM game_turns
            """
        ).fetchall()

    assert rows == [
        (
            1,
            1,
            "2026-07-23T20:00:00",
            "2026-07-23T20:00:30",
            30,
        )
    ]


def test_incomplete_live_turn_write_recovers_from_console_headers(tmp_path):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turns_taken_by_seat = {1: {1}, 2: {2}}
    db_path = tmp_path / "analytics.sqlite3"
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('session-1', '2026-07-01T12:00:00')"
        )
        conn.execute("INSERT INTO matches (id, session_id) VALUES ('match-1', 'session-1')")
        conn.execute(
            """
            INSERT INTO games (
                id, session_id, match_id, started_at, ended_at, total_turns, outcome
            ) VALUES (
                'game-1', 'session-1', 'match-1',
                '2026-07-01T12:00:00', '2026-07-01T12:01:30', 2, 'win'
            )
            """
        )
        conn.executemany(
            """
            INSERT INTO participants (id, game_id, seat_id, role)
            VALUES (?, 'game-1', ?, ?)
            """,
            (("player-1", 1, "player"), ("opponent-1", 2, "opponent")),
        )
        conn.executemany(
            """
            INSERT INTO game_events (
                session_id, game_id, event_time, turn_number, event_type, text
            ) VALUES ('session-1', 'game-1', ?, ?, 'turn', ?)
            """,
            (
                ("2026-07-01T12:00:10", 1, "Turn 1 - YOUR TURN"),
                ("2026-07-01T12:00:40", 2, "Turn 2 - OPPONENT'S TURN"),
            ),
        )
        conn.execute(
            """
            INSERT INTO console_logs (
                session_id, created_at, match_started_at, turn_number, text
            ) VALUES (
                'session-1', '2026-07-01T12:00:40',
                '2026-07-01T12:00:00', 2, 'Previous Turn (You): 30s'
            )
            """
        )

        tracker._persist_turn_timings_with_recovery(conn, "game-1")
        rows = conn.execute(
            """
            SELECT turn_number, seat_id, duration_seconds, timing_source
            FROM game_turns
            ORDER BY turn_number
            """
        ).fetchall()

    assert rows == [
        (1, 1, 30, "recovered_previous_turn_logs"),
        (2, 2, 50, "recovered_previous_turn_logs"),
    ]


def test_turn_header_shows_the_previous_turn_duration(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._current_event_time = datetime(2026, 7, 19, 20, 0, 0)
    tracker._update_game_state({"turnInfo": {"turnNumber": 1, "activePlayer": 1}})
    tracker._current_event_time = datetime(2026, 7, 19, 20, 0, 42)
    tracker._update_game_state({"turnInfo": {"turnNumber": 2, "activePlayer": 2}})
    tracker._current_event_time = datetime(2026, 7, 19, 20, 1, 0)
    tracker._update_game_state({"turnInfo": {"turnNumber": 3, "activePlayer": 1}})
    capsys.readouterr()

    tracker._flush_pending_player_turn_header()
    out = capsys.readouterr().out

    assert "Turn 3 - YOUR TURN" in out
    assert "Previous Turn (Opponent): 18s" in out


def test_turn_header_duration_uses_compact_minutes_and_seconds():
    tracker = make_tracker()

    assert tracker._format_turn_header_duration(42) == "42s"
    assert tracker._format_turn_header_duration(209) == "3m 29s"


def test_session_deck_records_track_each_deck_and_render_at_game_end(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_deck_id = "deck-a"
    tracker.game_state.player_deck_name = "Azorius Control"

    tracker._record_session_outcome("win")
    tracker._session_stats_recorded_this_game = False
    tracker.game_state.player_deck_id = "deck-b"
    tracker.game_state.player_deck_name = "Mono-Red Aggro"
    tracker._record_session_outcome("loss")

    tracker._print_result_summary("loss", "Test result", "3:00")
    out = capsys.readouterr().out

    assert "Deck Session: Azorius Control: 1-0 (100.0%)" in out
    assert "Deck Session: Mono-Red Aggro: 0-1 (0.0%)" in out


def test_print_summary_uses_session_totals_not_last_game_state(capsys):
    tracker = make_tracker()
    tracker.session_games_played = 6
    tracker.session_wins = 3
    tracker.session_losses = 3
    tracker.session_player_went_first = 2
    tracker.session_opponent_went_first = 4
    tracker.session_player_cards_played = 42
    tracker.session_opponent_cards_played = 37
    tracker.session_total_mulligans = 5
    tracker.game_state.player_life = 25
    tracker.game_state.opponent_life = 25
    tracker.game_state.turn_number = 1
    tracker.game_state.first_player_seat = 2
    tracker.game_state.player_seat_id = 1

    tracker._print_summary()
    out = capsys.readouterr().out

    assert "Games Played: 6" in out
    assert "Wins: 3" in out
    assert "Losses: 3" in out
    assert "Win Rate: 50.0%" in out
    assert "Went First: You 2/6 (33.3%), Opponent 4/6 (66.7%)" in out
    assert "Total Mulligans: 5" in out
    assert "Total Cards Played: 42" in out
    assert "Total Opponent Cards Played: 37" in out
    assert "Final Life:" not in out
    assert "Turns Played:" not in out


def test_game_summary_prints_first_player_and_session_split(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.first_player_seat = 2
    tracker.game_state.player_life = 0
    tracker.game_state.opponent_life = 10
    tracker.game_state.game_start_time = datetime(2026, 6, 11, 20, 0, 0)
    tracker.game_state.game_end_time = datetime(2026, 6, 11, 20, 5, 0)
    tracker.game_state.winner_seat = 2
    tracker.game_state.completed_turns = [
        {"turn_number": 1, "seat_id": 1, "duration_seconds": 90},
        {"turn_number": 2, "seat_id": 2, "duration_seconds": 60},
    ]
    tracker.game_state.turn_time_seconds_by_seat = {1: 90, 2: 60}
    tracker.session_player_went_first = 4
    tracker.session_opponent_went_first = 6

    tracker._print_game_summary()
    out = capsys.readouterr().out

    assert "Went First This Game: Opponent" in out
    assert "Went First: You 4/11 (36.4%), Opponent 7/11 (63.6%)" in out
    assert (
        "Turn Time: You 1:30 across 1 turn(s) (1:30 avg), Opponent 1:00 across 1 turn(s) (1:00 avg)"
        in out
    )


def test_seatless_concede_req_does_not_override_structured_winner():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    game_over_line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_GameComplete",
                                "results": [
                                    {
                                        "scope": "MatchScope_Game",
                                        "result": "ResultType_WinLoss",
                                        "winningTeamId": 1,
                                        "reason": "ResultReason_Concede",
                                    }
                                ],
                            }
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_end(game_over_line)
    assert tracker.game_state.winner_seat == 1

    seatless_concede_line = json.dumps(
        {"clientToGreMessage": {"type": "ClientMessageType_ConcedeReq"}}
    )
    tracker._check_game_end(seatless_concede_line)

    assert tracker.game_state.winner_seat == 1


def test_seatless_concede_req_counts_as_local_player_loss():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    seatless_concede_line = json.dumps(
        {"clientToGreMessage": {"type": "ClientMessageType_ConcedeReq"}}
    )
    tracker._check_game_end(seatless_concede_line)

    assert tracker.game_state.winner_seat == 2
    assert tracker.game_state.winner_reason == "concede_req:local_player_conceded"
    assert tracker.game_state.match_complete is True


def test_opponent_disconnect_text_does_not_override_local_concede():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._check_game_end(
        json.dumps({"clientToGreMessage": {"type": "ClientMessageType_ConcedeReq"}})
    )
    tracker._check_game_end("Opponent disconnected from match service")

    assert tracker.game_state.winner_seat == 2
    assert tracker.game_state.winner_reason == "concede_req:local_player_conceded"


def test_format_actor_event_has_consistent_prefix():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.last_player_turn_number = 18
    tracker.game_state.last_turn_announced = 18

    line = tracker._format_actor_event("📥", 1, "drew a card")
    assert line == "[0:00] You: drew a card"


def test_return_then_put_attacking_reports_combat_swap(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.last_player_turn_number = 6
    tracker.game_state.last_turn_announced = 6
    tracker.game_state.combat_phase_active = True

    return_annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [101],
        "details": [{"key": "category", "valueString": ["Return"]}],
    }
    return_objects = [
        {"instanceId": 101, "grpId": 111, "ownerSeatId": 1, "controllerSeatId": 1, "zoneId": 31}
    ]
    tracker._process_annotation(return_annotation, return_objects)

    put_annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [202],
        "details": [{"key": "category", "valueString": ["Put"]}],
    }
    put_objects = [
        {
            "instanceId": 202,
            "grpId": 222,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "zoneId": 31,
            "attackState": "AttackState_Attacking",
            "attackInfo": {"targetId": 2},
        }
    ]
    tracker._process_annotation(put_annotation, put_objects)

    out = capsys.readouterr().out
    assert "[0:00] You: returned [Card111] to hand" in out
    assert "Combat swap: returned [Card111] and put [Card222] onto battlefield attacking" in out
    assert "possible Ninjutsu/Sneak" in out


def test_put_before_first_turn_is_suppressed(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True

    put_annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [303],
        "details": [{"key": "category", "valueString": ["Put"]}],
    }
    put_objects = [
        {
            "instanceId": 303,
            "grpId": 333,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
        }
    ]
    tracker._process_annotation(put_annotation, put_objects)
    out = capsys.readouterr().out

    assert out == ""


def test_london_mulligan_put_into_library_is_not_reported_as_battlefield(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 1
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 1
    tracker.card_db.names[95720] = "Jeskai Revelation"

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectorId": 1,
        "affectedIds": [339],
        "details": [
            {"key": "zone_src", "valueInt32": [31]},
            {"key": "zone_dest", "valueInt32": [32]},
            {"key": "category", "valueString": ["Put"]},
        ],
    }
    game_objects = [
        {
            "instanceId": 339,
            "grpId": 95720,
            "zoneId": 32,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Instant"],
        }
    ]
    zones_by_id = {
        31: {"zoneId": 31, "type": "ZoneType_Hand", "ownerSeatId": 1},
        32: {"zoneId": 32, "type": "ZoneType_Library", "ownerSeatId": 1},
    }

    tracker._process_annotation(annotation, game_objects, zones_by_id=zones_by_id)

    assert capsys.readouterr().out == ""


def test_put_into_hand_uses_destination_zone_and_source_spell(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 3
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 3
    tracker.game_state.last_player_turn_number = 3
    tracker.card_db.names[96625] = "Consult the Star Charts"
    tracker.card_db.names[98527] = "Ashling's Command"

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectorId": 292,
        "affectedIds": [295],
        "details": [
            {"key": "zone_src", "valueInt32": [36]},
            {"key": "zone_dest", "valueInt32": [35]},
            {"key": "category", "valueString": ["Put"]},
        ],
    }
    game_objects = [
        {
            "instanceId": 292,
            "grpId": 96625,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
        },
        {
            "instanceId": 295,
            "grpId": 98527,
            "zoneId": 35,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
        },
    ]
    zones_by_id = {
        35: {"zoneId": 35, "type": "ZoneType_Hand", "ownerSeatId": 2},
        36: {"zoneId": 36, "type": "ZoneType_Library", "ownerSeatId": 2},
    }

    tracker._process_annotation(annotation, game_objects, zones_by_id=zones_by_id)
    out = capsys.readouterr().out

    assert "You: [Consult the Star Charts] put [Ashling's Command] into your hand" in out
    assert "onto battlefield" not in out


def test_cast_spell_uses_snapshot_when_gameobjects_diff_omits_spell(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 5
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 5
    tracker.game_state.last_opponent_turn_number = 5
    tracker.game_state.object_snapshots[700] = {
        "instanceId": 700,
        "grpId": 1700,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
        "cardTypes": ["CardType_Instant"],
    }

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [700],
        "details": [{"key": "category", "valueString": ["CastSpell"]}],
    }
    resolve_annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [700],
        "details": [{"key": "category", "valueString": ["Resolve"]}],
    }

    tracker._process_annotation(annotation, [])
    first = capsys.readouterr().out
    assert "[0:00] Opponent: cast [Card1700 (Instant)]" in first

    tracker._process_annotation(resolve_annotation, [])
    out = capsys.readouterr().out
    assert "cast [Card1700 (Instant)]" not in out
    assert 700 in tracker.game_state.seen_instance_ids
    assert len(tracker.opponent_cards) == 1


def test_cast_spell_not_marked_seen_until_card_object_available(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 6
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 6
    tracker.game_state.last_opponent_turn_number = 6

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [701],
        "details": [{"key": "category", "valueString": ["CastSpell"]}],
    }
    resolve_annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [701],
        "details": [{"key": "category", "valueString": ["Resolve"]}],
    }

    tracker._process_annotation(annotation, [])
    first = capsys.readouterr().out
    assert first == ""
    assert 701 not in tracker.game_state.seen_instance_ids

    tracker._process_annotation(
        resolve_annotation,
        [
            {
                "instanceId": 701,
                "grpId": 1701,
                "ownerSeatId": 2,
                "controllerSeatId": 2,
                "cardTypes": ["CardType_Sorcery"],
            }
        ],
    )
    second = capsys.readouterr().out

    assert "[0:00] Opponent: cast [Card1701 (Sorcery)]" in second
    assert 701 in tracker.game_state.seen_instance_ids
    assert len(tracker.opponent_cards) == 1


def test_resolve_zone_transfer_falls_back_to_cast_logging(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 7
    tracker.game_state.last_opponent_turn_number = 7

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [702],
        "details": [{"key": "category", "valueString": ["Resolve"]}],
    }
    game_objects = [
        {
            "instanceId": 702,
            "grpId": 1702,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
            "cardTypes": ["CardType_Instant"],
        }
    ]

    tracker._process_annotation(annotation, game_objects)
    out = capsys.readouterr().out

    assert "[0:00] Opponent: cast [Card1702 (Instant)]" in out
    assert 702 in tracker.game_state.seen_instance_ids
    assert len(tracker.opponent_cards) == 1


def test_pending_instant_cast_flushes_before_noncombat_damage_during_combat(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 12
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 12
    tracker.game_state.last_player_turn_number = 11
    tracker.game_state.last_opponent_turn_number = 12
    tracker.game_state.combat_phase_active = True
    tracker.game_state.object_snapshots[9100] = {
        "instanceId": 9100,
        "grpId": 2000,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Instant"],
    }

    cast_annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [9100],
        "details": [{"key": "category", "valueString": ["CastSpell"]}],
    }
    damage_annotation = {
        "type": ["AnnotationType_Damage"],
        "affectedIds": [9200],
        "details": [
            {"key": "amount", "valueInt32": [2]},
            {"key": "source", "valueInt32": [9100]},
        ],
    }
    game_objects = [
        {
            "instanceId": 9100,
            "grpId": 2000,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Instant"],
        },
        {
            "instanceId": 9200,
            "grpId": 3000,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
            "cardTypes": ["CardType_Creature"],
        },
    ]

    tracker._process_annotation(cast_annotation, game_objects)
    cast_out = capsys.readouterr().out
    assert "[0:00] You: cast [Card2000 (Instant)]" in cast_out

    tracker._process_annotation(damage_annotation, game_objects)
    out = capsys.readouterr().out

    assert "cast [Card2000 (Instant)]" not in out
    assert "[0:00] [Card3000] (opponent's) took 2 damage" in out
    assert "Combat:" not in out


def test_destroy_from_spell_affector_flushes_pending_cast_first(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 5
    tracker.game_state.active_player = 1
    tracker.game_state.last_player_turn_number = 5
    tracker.game_state.last_turn_announced = 5

    game_objects = [
        {
            "instanceId": 9100,
            "grpId": 2000,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Instant"],
        },
        {
            "instanceId": 9200,
            "grpId": 3000,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
            "cardTypes": ["CardType_Creature"],
        },
    ]

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [9100],
            "details": [{"key": "category", "valueString": ["CastSpell"]}],
        },
        game_objects,
    )
    cast_out = capsys.readouterr().out
    assert "[0:00] You: cast [Card2000 (Instant)]" in cast_out

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectorId": 9100,
            "affectedIds": [9200],
            "details": [{"key": "category", "valueString": ["Destroy"]}],
        },
        game_objects,
    )
    out = capsys.readouterr().out

    assert "cast [Card2000 (Instant)]" not in out
    assert "[0:00] Opponent: [Card3000] was destroyed" in out


def test_cast_and_resolve_with_object_id_change_logs_once(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 7
    tracker.game_state.last_player_turn_number = 7

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ObjectIdChanged"],
            "affectedIds": [802],
            "details": [
                {"key": "orig_id", "valueInt32": [801]},
                {"key": "new_id", "valueInt32": [802]},
            ],
        },
        [],
    )
    assert capsys.readouterr().out == ""

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [802],
            "details": [{"key": "category", "valueString": ["CastSpell"]}],
        },
        [
            {
                "instanceId": 802,
                "grpId": 1802,
                "ownerSeatId": 1,
                "controllerSeatId": 1,
                "cardTypes": ["CardType_Sorcery"],
            }
        ],
    )
    cast_out = capsys.readouterr().out
    assert cast_out.count("cast [Card1802 (Sorcery)]") == 1

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ResolutionStart"],
            "affectedIds": [801],
            "details": [{"key": "grpid", "valueInt32": [1802]}],
        },
        [
            {
                "instanceId": 801,
                "grpId": 1802,
                "ownerSeatId": 1,
                "controllerSeatId": 1,
                "cardTypes": ["CardType_Sorcery"],
            }
        ],
    )
    out = capsys.readouterr().out

    assert "Stack: [Card1802 (Sorcery)] [resolved]" not in out
    assert 801 in tracker.game_state.seen_instance_ids


def test_countered_spell_marks_stack_item_countered(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 7
    tracker.game_state.last_player_turn_number = 7

    game_objects = [
        {
            "instanceId": 810,
            "grpId": 1810,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Instant"],
        }
    ]

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [810],
            "details": [{"key": "category", "valueString": ["CastSpell"]}],
        },
        game_objects,
    )
    capsys.readouterr()

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [810],
            "details": [{"key": "category", "valueString": ["Countered"]}],
        },
        game_objects,
    )
    out = capsys.readouterr().out

    assert "\t[0:00] Stack: [Card1810 (Instant)] [countered]" in out
    assert tracker.game_state.stack_stats[1]["put_on_stack"] == 1
    assert tracker.game_state.stack_stats[1]["countered"] == 1


def test_nested_stack_item_prints_bracketed_resolved_status(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 7
    tracker.game_state.last_player_turn_number = 7

    tracker._register_stack_item(
        811,
        seat_id=1,
        label="[Original Spell]",
        kind="spell",
        turn_override=7,
    )
    tracker._register_stack_item(
        812,
        seat_id=2,
        label="[Response Spell]",
        kind="spell",
        turn_override=7,
    )
    capsys.readouterr()

    tracker._emit_stack_item_status(812, "resolved")
    out = capsys.readouterr().out

    assert "\t[0:00] Stack: [Response Spell] [resolved]" in out
    assert tracker.game_state.stack_stats[2]["resolved"] == 1


def test_deleted_pending_stack_item_is_reported_as_unresolved(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 7
    tracker.game_state.last_player_turn_number = 7

    tracker._register_stack_item(
        811,
        seat_id=1,
        label="[Card1811 (Instant)]",
        kind="spell",
        turn_override=7,
    )

    tracker._reconcile_deleted_stack_items([811])
    out = capsys.readouterr().out

    assert "\t[0:00] Stack: [Card1811 (Instant)] [resolution unknown]" in out
    assert tracker.game_state.stack_stats[1]["unknown"] == 1
    assert tracker.game_state.stack_stats[1]["fizzled"] == 0


def test_deleted_mana_ability_stack_item_is_silently_cleared(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 7
    tracker.game_state.last_opponent_turn_number = 7

    tracker._register_stack_item(
        811,
        seat_id=2,
        label="[Hedron Archive] - {T}: Add {C}{C}.",
        kind="ability",
        turn_override=7,
    )

    tracker._reconcile_deleted_stack_items([811])
    out = capsys.readouterr().out

    assert "left stack without resolving" not in out
    assert "Hedron Archive" not in out
    assert tracker.game_state.stack_stats[2]["fizzled"] == 0


def test_artifact_mana_ability_text_is_not_logged_or_stacked(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 12
    tracker.game_state.last_turn_announced = 12
    tracker.game_state.last_opponent_turn_number = 12
    tracker.card_db.names[91783] = "Patchwork Banner"
    tracker.card_db.ability_texts[(91783, 1055)] = "{T}: Add one mana of any color."

    game_objects_by_id = {
        431: {
            "instanceId": 431,
            "grpId": 91783,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
            "cardTypes": ["CardType_Artifact"],
        },
        566: {
            "instanceId": 566,
            "grpId": 1055,
            "objectSourceGrpId": 91783,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
        },
    }

    tracker._handle_ability_instance_created([566], 431, game_objects_by_id, set())
    out = capsys.readouterr().out

    assert "Patchwork Banner" not in out
    assert 566 not in tracker.game_state.stack_items


def test_casting_time_modal_response_logs_selected_modes(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 13
    tracker.game_state.last_turn_announced = 13
    tracker.game_state.last_player_turn_number = 13
    tracker.card_db.names[86798] = "Rankle's Prank"
    tracker.card_db.ability_texts[143323] = "Each player discards two cards."
    tracker.card_db.ability_texts[168819] = "Each player loses 4 life."

    tracker._capture_casting_time_options_requests(
        {
            "type": "GREMessageType_CastingTimeOptionsReq",
            "gameStateId": 269,
            "castingTimeOptionsReq": {
                "castingTimeOptionReq": [
                    {
                        "ctoId": 4,
                        "castingTimeOptionType": "CastingTimeOptionType_Modal",
                        "affectedId": 572,
                        "grpId": 86798,
                        "playerIdToPrompt": 1,
                        "modalReq": {
                            "abilityGrpId": 168820,
                            "modalOptions": [
                                {"grpId": 143323},
                                {"grpId": 168819},
                                {"grpId": 2260},
                            ],
                        },
                    }
                ]
            },
        }
    )
    tracker._handle_client_gre_payload(
        {
            "data": {
                "type": "ClientMessageType_CastingTimeOptionsResp",
                "gameStateId": 269,
                "castingTimeOptionsResp": {
                    "castingTimeOptionResp": {
                        "ctoId": 4,
                        "castingTimeOptionType": "CastingTimeOptionType_Modal",
                        "chooseModalResp": {"grpIds": [168819, 143323]},
                    }
                },
            }
        }
    )
    out = capsys.readouterr().out

    assert (
        "You: chose modes for [Rankle's Prank]: Each player loses 4 life.; Each player discards two cards."
        in out
    )


def test_destroy_event_uses_current_turn_not_card_owner_last_turn(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 1
    tracker.game_state.last_player_turn_number = 7
    tracker.game_state.last_opponent_turn_number = 6
    tracker.game_state.last_turn_announced = 7

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [9001],
            "details": [{"key": "category", "valueString": ["Destroy"]}],
        },
        [{"instanceId": 9001, "grpId": 1901, "ownerSeatId": 2, "controllerSeatId": 2}],
    )
    out = capsys.readouterr().out

    assert "[0:00] Opponent: [Card1901] was destroyed" in out
    assert "[Turn " not in out


def test_state_based_zero_toughness_prints_zone_event(capsys, tmp_path):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 7
    tracker._diagnostic_text_path = tmp_path / "unhandled.log"

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ZoneTransfer"],
            "affectedIds": [9001],
            "details": [
                {"key": "zone_src", "valueInt32": [28]},
                {"key": "zone_dest", "valueInt32": [37]},
                {"key": "category", "valueString": ["SBA_ZeroToughness"]},
            ],
        },
        [
            {
                "instanceId": 9001,
                "grpId": 1901,
                "ownerSeatId": 2,
                "controllerSeatId": 2,
                "cardTypes": ["CardType_Creature"],
            }
        ],
    )
    out = capsys.readouterr().out

    assert "[0:00] Opponent: [Card1901] was put into graveyard (0 toughness)" in out
    assert not tracker._diagnostic_text_path.exists()


def test_does_not_warn_when_first_observed_turn_is_two(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True

    tracker._update_game_state(
        {"turnInfo": {"turnNumber": 2, "activePlayer": 1, "phase": "Phase_Main1"}}
    )
    out = capsys.readouterr().out

    assert "First observed turn is" not in out
    assert out == ""


def test_warns_when_first_observed_turn_is_three(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True

    tracker._update_game_state(
        {"turnInfo": {"turnNumber": 3, "activePlayer": 1, "phase": "Phase_Main1"}}
    )
    out = capsys.readouterr().out

    assert "First observed turn is 3" in out
    assert "earlier turn(s) (1, 2)" in out
    assert "Turn 3 - YOUR TURN" not in out


def test_player_turn_header_flushes_on_first_player_event(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True

    tracker._update_game_state(
        {"turnInfo": {"turnNumber": 2, "activePlayer": 1, "phase": "Phase_Main1"}}
    )
    assert capsys.readouterr().out == ""

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [101],
        "details": [{"key": "category", "valueString": ["Draw"]}],
    }
    game_objects = [{"instanceId": 101, "ownerSeatId": 1}]
    tracker._process_annotation(annotation, game_objects)
    out = capsys.readouterr().out

    assert "Turn 2 - YOUR TURN" in out
    assert "[0:00] You: drew a card" in out


def test_off_turn_land_is_assigned_to_previous_turn(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 2
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 2
    tracker.game_state.last_player_turn_number = 2

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [3001],
        "details": [{"key": "category", "valueString": ["PlayLand"]}],
    }
    game_objects = [
        {
            "instanceId": 3001,
            "grpId": 999,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
            "cardTypes": ["CardType_Land"],
        }
    ]

    tracker._process_annotation(annotation, game_objects)
    out = capsys.readouterr().out
    assert "[0:00] Opponent: played [Card999 (Land)]" in out


def test_life_loss_on_opponent_turn_uses_current_turn(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 5
    tracker.game_state.active_player = 2
    tracker.game_state.last_player_turn_number = 4
    tracker.game_state.player_life = 20

    tracker._update_game_state({"players": [{"systemSeatNumber": 1, "lifeTotal": 19}]})
    out = capsys.readouterr().out

    assert "[0:00] You: lost 1 life (now 19)" in out
    assert "[Turn " not in out


def test_late_combat_life_change_on_turn_increment_stays_on_previous_turn(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 5
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 5
    tracker.game_state.last_player_turn_number = 5
    tracker.game_state.pending_opponent_turn_header = (6, 2)
    tracker.game_state.opponent_life = 20

    tracker._update_game_state(
        {
            "turnInfo": {"turnNumber": 6, "activePlayer": 2, "phase": "Phase_Main1"},
            "annotations": [
                {"type": ["AnnotationType_Damage"], "affectedIds": [901], "details": []}
            ],
            "players": [{"systemSeatNumber": 2, "lifeTotal": 15}],
        }
    )
    out = capsys.readouterr().out

    assert "[0:00] Opponent: lost 5 life (now 15)" in out
    assert "Turn 6 - OPPONENT'S TURN" not in out


def test_life_loss_without_a_damage_annotation_is_never_damage(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 5
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 5
    tracker.game_state.last_player_turn_number = 5
    tracker.game_state.current_combat_attackers = {
        901: {
            "card_name": "Card901",
            "power": 4,
            "toughness": 4,
            "owner_seat": 1,
            "target": "opponent",
            "target_id": 2,
        }
    }
    tracker.game_state.opponent_life = 20

    tracker._update_game_state(
        {
            "turnInfo": {"turnNumber": 6, "activePlayer": 2, "phase": "Phase_Main1"},
            "players": [{"systemSeatNumber": 2, "lifeTotal": 16}],
        }
    )
    capsys.readouterr()

    # Damage comes only from DamageDealt; a life total alone moves life lost.
    assert tracker.game_state.match_stats[1]["total_damage"] == 0
    assert tracker.game_state.match_stats[2]["damage_taken"] == 0
    assert tracker.game_state.match_stats[2]["life_lost"] == 4


def test_opponent_life_trigger_flushes_pending_opponent_header(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 7
    tracker.game_state.pending_opponent_turn_header = (7, 2)
    tracker.game_state.opponent_life = 20

    tracker._update_game_state({"players": [{"systemSeatNumber": 2, "lifeTotal": 21}]})
    out = capsys.readouterr().out

    assert "Turn 7 - OPPONENT'S TURN" in out
    assert "[0:00] Opponent: gained 1 life (now 21)" in out


def test_turn_header_uses_life_totals_from_turn_start(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 13
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 13
    tracker.game_state.last_player_turn_number = 13
    tracker.game_state.player_life = 16
    tracker.game_state.opponent_life = 4

    tracker._update_game_state(
        {
            "turnInfo": {"turnNumber": 14, "activePlayer": 2, "phase": "Phase_Main1"},
            "players": [{"systemSeatNumber": 2, "lifeTotal": 2}],
        }
    )
    out = capsys.readouterr().out

    assert "Turn 14 - OPPONENT'S TURN" in out
    assert "Life: You 16 - 4 Opponent" in out
    assert "[0:00] Opponent: lost 2 life (now 2)" in out


def test_triggered_ability_on_new_active_turn_flushes_active_header(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 14
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 13
    tracker.game_state.last_player_turn_number = 13
    tracker.game_state.player_life = 16
    tracker.game_state.opponent_life = 4
    tracker.game_state.pending_opponent_turn_header = (14, 2, 16, 4)
    tracker.card_db.names[200] = "Bandit's Talent"
    tracker.card_db.ability_texts[(200, 900)] = (
        "At the beginning of each opponent's upkeep, if that player has one or fewer cards in hand, they lose 2 life."
    )
    game_objects_by_id = {
        100: {"instanceId": 100, "grpId": 200, "ownerSeatId": 1, "controllerSeatId": 1},
        500: {
            "instanceId": 500,
            "zoneId": 27,
            "grpId": 900,
            "objectSourceGrpId": 200,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
        },
    }

    tracker._handle_ability_instance_created([500], 100, game_objects_by_id, set())
    out = capsys.readouterr().out

    assert "Turn 14 - OPPONENT'S TURN" in out
    assert "Life: You 16 - 4 Opponent" in out
    assert "You: [Bandit's Talent] - At the beginning of each opponent's upkeep" in out
    assert out.index("Turn 14 - OPPONENT'S TURN") < out.index("You: [Bandit's Talent]")
    assert tracker.game_state.stack_items[500]["turn"] == 14


def test_resolution_annotations_print_before_same_payload_life_change(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 14
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 14
    tracker.game_state.last_opponent_turn_number = 14
    tracker.game_state.player_life = 16
    tracker.game_state.opponent_life = 4
    tracker.card_db.names[200] = "Bandit's Talent"
    tracker.card_db.ability_texts[(200, 900)] = (
        "At the beginning of each opponent's upkeep, if that player has one or fewer cards in hand, they lose 2 life."
    )
    tracker.game_state.ability_instance_sources[500] = 100
    tracker._register_stack_item(
        500,
        seat_id=1,
        label="[Bandit's Talent] - At the beginning of each opponent's upkeep, if that player has one or fewer cards in hand, they lose 2 life.",
        kind="ability",
        turn_override=14,
    )
    tracker.game_state.stack_items[500]["show_lifecycle"] = True

    data = {
        "players": [{"systemSeatNumber": 2, "lifeTotal": 2}],
        "gameObjects": [{"instanceId": 100, "grpId": 200, "ownerSeatId": 1, "controllerSeatId": 1}],
        "annotations": [
            {
                "type": ["AnnotationType_ResolutionStart"],
                "affectedIds": [500],
                "details": [{"key": "grpid", "valueInt32": [900]}],
            },
            {"type": ["AnnotationType_ResolutionComplete"], "affectedIds": [500]},
        ],
    }

    tracker._update_game_state(data)
    tracker._process_game_events(data)
    out = capsys.readouterr().out

    assert "Stack: [Bandit's Talent]" in out
    assert "Opponent: lost 2 life (now 2)" in out
    assert out.index("Stack: [Bandit's Talent]") < out.index("Opponent: lost 2 life (now 2)")


def test_turn_header_life_line_aligns_without_icon(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.pending_player_turn_header = (1, 1)

    tracker._flush_pending_player_turn_header()
    out = capsys.readouterr().out

    assert "Life: You 20 - 20 Opponent" in out


def test_first_event_can_emit_missing_turn_one_banner(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 2
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 0
    tracker.game_state.last_opponent_turn_number = 0

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [3001],
        "details": [{"key": "category", "valueString": ["PlayLand"]}],
    }
    game_objects = [
        {
            "instanceId": 3001,
            "grpId": 999,
            "ownerSeatId": 2,
            "controllerSeatId": 2,
            "cardTypes": ["CardType_Land"],
        }
    ]

    tracker._process_annotation(annotation, game_objects)
    out = capsys.readouterr().out

    assert "Turn 1 - OPPONENT'S TURN" in out
    assert "[0:00] Opponent: played [Card999 (Land)]" in out


def test_process_annotation_counts_hidden_discard_from_zone_owner(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [901],
        "details": [
            {"key": "category", "valueString": ["Discard"]},
            {"key": "zone_src", "valueInt32": [11]},
            {"key": "zone_dest", "valueInt32": [12]},
        ],
    }
    zones_by_id = {
        11: {"zoneId": 11, "type": "ZoneType_Hand", "ownerSeatId": 2},
        12: {"zoneId": 12, "type": "ZoneType_Graveyard", "ownerSeatId": 2},
    }

    tracker._process_annotation(annotation, [], zones_by_id=zones_by_id)
    capsys.readouterr()

    assert tracker.game_state.match_stats[2]["cards_discarded"] == 1


def test_process_annotation_counts_hidden_mill_from_zone_owner(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [902],
        "details": [
            {"key": "category", "valueString": ["Mill"]},
            {"key": "zone_src", "valueInt32": [21]},
            {"key": "zone_dest", "valueInt32": [22]},
        ],
    }
    zones_by_id = {
        21: {"zoneId": 21, "type": "ZoneType_Library", "ownerSeatId": 2},
        22: {"zoneId": 22, "type": "ZoneType_Graveyard", "ownerSeatId": 2},
    }

    tracker._process_annotation(annotation, [], zones_by_id=zones_by_id)
    capsys.readouterr()

    assert tracker.game_state.match_stats[2]["cards_milled"] == 1


def test_console_output_is_persisted_to_sqlite(capsys, tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "console.sqlite3"
    tracker.game_state.game_start_time = datetime.now()
    tracker.game_state.turn_number = 4
    tracker.game_state.active_player = 1
    tracker.game_state.player_life = 18
    tracker.game_state.opponent_life = 10

    tracker._print_event("[1:23] You: cast [Likeness Looter (Creature 1/1)]", "cast")
    out = capsys.readouterr().out

    assert "[1:23] You: cast [Likeness Looter (Creature 1/1)]" in out
    with sqlite3.connect(tracker._console_db_path) as conn:
        rows = conn.execute(
            """
            SELECT session_id, turn_number, active_player, style, text, player_life, opponent_life
            FROM console_logs
            """
        ).fetchall()

    assert rows == [
        (
            "test-session",
            4,
            1,
            "cast",
            "[1:23] You: cast [Likeness Looter (Creature 1/1)]",
            18,
            10,
        )
    ]


def test_unhandled_zone_transfer_category_logs_once_to_text(capsys, tmp_path):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker._diagnostic_text_path = tmp_path / "unhandled.log"

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [903],
        "details": [{"key": "category", "valueString": ["Prepare"]}],
    }
    game_objects = [{"instanceId": 903, "grpId": 7001, "ownerSeatId": 1, "controllerSeatId": 1}]

    tracker._process_annotation(annotation, game_objects)
    first = capsys.readouterr().out
    tracker._process_annotation(annotation, game_objects)
    second = capsys.readouterr().out

    assert first == ""
    assert second == ""

    text = tracker._diagnostic_text_path.read_text()
    assert text.count("Tracker: unhandled annotation") == 1
    assert (
        "AnnotationType_ZoneTransfer | category=Prepare | keys=category | affected=[Card7001]"
        in text
    )
    assert '"valueString": ["Prepare"]' in text


def test_routine_annotations_do_not_write_unhandled_diagnostics(capsys, tmp_path):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker._diagnostic_text_path = tmp_path / "unhandled.log"

    tracker._process_annotation(
        {
            "type": ["AnnotationType_ManaPaid"],
            "affectedIds": [1001],
            "details": [
                {"key": "id", "valueInt32": [1]},
                {"key": "color", "valueInt32": [3]},
            ],
        },
        [{"instanceId": 1001, "grpId": 1001, "ownerSeatId": 1, "controllerSeatId": 1}],
    )
    out = capsys.readouterr().out

    assert out == ""
    assert not tracker._diagnostic_text_path.exists()


def test_reconcile_hidden_turn_draw_from_hand_size_after_play():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.turn_number = 3
    tracker.game_state.opening_hand_capture_closed = True
    tracker.game_state.last_hand_size_by_seat = {2: 3}

    tracker._process_game_events(
        {
            "zones": [
                {
                    "zoneId": 21,
                    "type": "ZoneType_Hand",
                    "ownerSeatId": 2,
                    "objectInstanceIds": [201, 202, 203],
                },
            ],
            "gameObjects": [
                {
                    "instanceId": 777,
                    "grpId": 777,
                    "ownerSeatId": 2,
                    "controllerSeatId": 2,
                    "cardTypes": ["CardType_Land"],
                },
            ],
            "annotations": [
                {
                    "type": ["AnnotationType_ZoneTransfer"],
                    "affectedIds": [777],
                    "details": [{"key": "category", "valueString": ["PlayLand"]}],
                }
            ],
        }
    )

    assert tracker.game_state.match_stats[2]["cards_drawn"] == 1


def test_known_hand_delta_ignores_unresolved_seat_when_opponent_unknown():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = None

    deltas = tracker._known_hand_delta_by_seat(
        {
            "zones": [
                {"zoneId": 10, "type": "ZoneType_Hand", "objectInstanceIds": [101, 102]},
                {"zoneId": 11, "type": "ZoneType_Battlefield", "objectInstanceIds": [777]},
            ],
            "annotations": [
                {
                    "type": ["AnnotationType_ZoneTransfer"],
                    "affectedIds": [777],
                    "details": [
                        {"key": "category", "valueString": ["CastSpell"]},
                        {"key": "zone_src", "valueInt32": [10]},
                        {"key": "zone_dest", "valueInt32": [11]},
                    ],
                }
            ],
        },
        {777: {"instanceId": 777, "grpId": 777, "ownerSeatId": None, "controllerSeatId": None}},
        {
            10: {"zoneId": 10, "type": "ZoneType_Hand", "ownerSeatId": None},
            11: {"zoneId": 11, "type": "ZoneType_Battlefield", "ownerSeatId": None},
        },
    )

    assert deltas == {}


def test_first_event_without_turninfo_uses_turn_one_banner(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.last_turn_announced = 0
    tracker.game_state.last_player_turn_number = 0
    tracker.game_state.last_opponent_turn_number = 0

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [1001],
        "details": [{"key": "category", "valueString": ["PlayLand"]}],
    }
    game_objects = [
        {
            "instanceId": 1001,
            "grpId": 1010,
            "ownerSeatId": 1,
            "controllerSeatId": 1,
            "cardTypes": ["CardType_Land"],
        }
    ]

    tracker._process_annotation(annotation, game_objects)
    out = capsys.readouterr().out

    assert "Turn 1 - YOUR TURN" in out
    assert "[0:00] You: played [Card1010 (Land)]" in out


def test_turn_headers_wait_until_seats_known(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True

    # Turn info arrives before we know player/opponent seats.
    tracker._update_game_state(
        {"turnInfo": {"turnNumber": 1, "activePlayer": 2, "phase": "Phase_Main1"}}
    )
    early_out = capsys.readouterr().out
    assert early_out == ""
    assert tracker.game_state.last_turn_announced == 0

    # Seats become known, next turn is the first one we can safely label.
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker._update_game_state(
        {"turnInfo": {"turnNumber": 2, "activePlayer": 1, "phase": "Phase_Main1"}}
    )
    out = capsys.readouterr().out

    assert "First observed turn is" not in out
    assert out == ""


def test_block_is_not_reported_twice_across_block_sources(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 7

    game_objects_by_id = {
        30: {
            "instanceId": 30,
            "grpId": 303,
            "ownerSeatId": 1,
            "power": {"value": 1},
            "toughness": {"value": 3},
        },
        40: {"instanceId": 40, "grpId": 404, "ownerSeatId": 2},
    }

    tracker._record_block(30, [40], game_objects_by_id)
    first = capsys.readouterr().out
    assert "blocking [Card404] with [Card303 (1/3)]" in first

    annotation = {"details": [{"key": "attacker_id", "valueInt32": [40]}]}
    tracker._handle_blocker_declared([30], annotation, list(game_objects_by_id.values()))
    second = capsys.readouterr().out
    assert second == ""


def test_confirmed_block_uses_object_snapshot_fallback(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 8

    tracker.game_state.object_snapshots[30] = {
        "instanceId": 30,
        "grpId": 303,
        "ownerSeatId": 1,
        "power": {"value": 2},
        "toughness": {"value": 2},
    }
    tracker.game_state.object_snapshots[40] = {"instanceId": 40, "grpId": 404, "ownerSeatId": 2}

    tracker._record_block(30, [40], {})
    out = capsys.readouterr().out
    assert "blocking [Card404] with [Card303 (2/2)]" in out


def test_snapshot_logs_identity_change_for_copy_state(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.last_turn_announced = 5
    tracker.game_state.last_player_turn_number = 5
    tracker.card_db.names.update(
        {
            6001: "Likeness Looter",
            6002: "Abhorrent Oculus",
        }
    )
    tracker.game_state.object_snapshots[55] = {
        "instanceId": 55,
        "grpId": 6001,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Artifact", "CardType_Creature"],
        "power": {"value": 1},
        "toughness": {"value": 1},
    }

    tracker._snapshot_game_objects(
        [
            {
                "instanceId": 55,
                "grpId": 6002,
                "ownerSeatId": 1,
                "controllerSeatId": 1,
                "cardTypes": ["CardType_Creature"],
                "power": {"value": 5},
                "toughness": {"value": 5},
            }
        ]
    )
    out = capsys.readouterr().out

    assert "[0:00] You: [Likeness Looter] became [Abhorrent Oculus] (5/5)" in out


def test_highest_known_creature_snapshot_reads_large_stats():
    tracker = make_tracker()
    tracker.game_state.object_snapshots[382] = {
        "instanceId": 382,
        "grpId": 93820,
        "ownerSeatId": 2,
        "cardTypes": ["CardType_Creature"],
        "power": {"value": 56},
        "toughness": {"value": 56},
    }

    top = tracker._highest_known_creature_snapshot()
    assert top is not None
    assert top["name"] == "Card93820"
    assert top["power"] == 56
    assert top["toughness"] == 56


def test_highest_known_creature_snapshot_can_filter_by_seat():
    tracker = make_tracker()
    tracker.game_state.object_snapshots[100] = {
        "instanceId": 100,
        "grpId": 111,
        "ownerSeatId": 1,
        "cardTypes": ["CardType_Creature"],
        "power": {"value": 10},
        "toughness": {"value": 10},
    }
    tracker.game_state.object_snapshots[200] = {
        "instanceId": 200,
        "grpId": 222,
        "ownerSeatId": 2,
        "cardTypes": ["CardType_Creature"],
        "power": {"value": 56},
        "toughness": {"value": 56},
    }

    top_player = tracker._highest_known_creature_snapshot(1)
    top_opponent = tracker._highest_known_creature_snapshot(2)

    assert top_player is not None
    assert top_player["name"] == "Card111"
    assert top_player["power"] == 10
    assert top_opponent is not None
    assert top_opponent["name"] == "Card222"
    assert top_opponent["power"] == 56


def test_parse_match_metadata_does_not_pick_deck_without_format_hint():
    tracker = make_tracker()
    line = json.dumps(
        {
            "InventoryInfo": {
                "Courses": [
                    {
                        "InternalEventName": "Play",
                        "CurrentModule": "Complete",
                        "CourseDeckSummary": {
                            "DeckId": "old-deck",
                            "Name": "?=?Loc/Decks/Precon/CC_ANB_W",
                            "Attributes": [{"name": "Format", "value": "Standard"}],
                        },
                    },
                    {
                        "InternalEventName": "MWM_3Sets_20260310",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "mwm-deck",
                            "Name": "MWM Landfall",
                            "Attributes": [
                                {"name": "Format", "value": "3Sets"},
                                {
                                    "name": "LastPlayed",
                                    "value": '"2026-03-10T22:39:18.07558-04:00"',
                                },
                            ],
                        },
                    },
                ]
            }
        }
    )

    tracker._parse_match_metadata(line)

    assert tracker.game_state.player_deck_name is None
    assert tracker.game_state.player_deck_id is None


def test_parse_match_metadata_tolerates_mixed_last_played_timezone_offsets():
    tracker = make_tracker()
    line = json.dumps(
        {
            "InventoryInfo": {
                "Courses": [
                    {
                        "InternalEventName": "Play",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "deck-1",
                            "Name": "Current Deck",
                            "Attributes": [
                                {"name": "Format", "value": "Standard"},
                                {"name": "LastPlayed", "value": '"2026-03-10T22:39:18"'},
                            ],
                        },
                    },
                    {
                        "InternalEventName": "Play",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "deck-1",
                            "Name": "Current Deck",
                            "Attributes": [
                                {"name": "Format", "value": "Standard"},
                                {
                                    "name": "LastPlayed",
                                    "value": '"2026-03-10T22:40:18.07558-04:00"',
                                },
                            ],
                        },
                    },
                ]
            }
        }
    )

    tracker._parse_match_metadata(line)

    assert tracker._deck_candidates["deck-1"]["last_played"].tzinfo is None


def test_candidate_score_ignores_ancient_last_played_sentinel():
    tracker = make_tracker()
    candidate = {
        "deck_name": "Current Deck",
        "last_played": datetime.min,
        "last_seen": datetime.min,
    }

    assert tracker._candidate_score(candidate, "Standard") == (3, 0.0, 0.0)


def test_parse_attr_timestamp_ignores_ancient_last_played_sentinel():
    assert CardTracker._parse_attr_timestamp('"0001-01-01T00:00:00"') is None


def test_parse_match_metadata_uses_format_hint_to_pick_matching_deck():
    tracker = make_tracker()
    courses_line = json.dumps(
        {
            "InventoryInfo": {
                "Courses": [
                    {
                        "InternalEventName": "Play",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "play-deck",
                            "Name": "Mono-Black Demons",
                            "Attributes": [{"name": "Format", "value": "Standard"}],
                        },
                    },
                    {
                        "InternalEventName": "MWM_3Sets_20260310",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "mwm-deck",
                            "Name": "MWM Landfall",
                            "Attributes": [{"name": "Format", "value": "3Sets"}],
                        },
                    },
                ]
            }
        }
    )
    tracker._parse_match_metadata(courses_line)
    assert tracker.game_state.player_deck_name is None

    format_line = json.dumps(
        {
            "matchGameRoomStateChangedEvent": {
                "gameRoomInfo": {"gameRoomConfig": {"eventType": "MWM_3Sets_20260310"}}
            }
        }
    )
    tracker._parse_match_metadata(format_line)

    assert tracker.game_state.format_str == "MWM_3Sets_20260310"
    assert tracker.game_state.player_deck_name == "MWM Landfall"
    assert tracker.game_state.player_deck_id == "mwm-deck"


def test_match_room_reserved_player_event_id_replaces_stale_brawl_format():
    tracker = make_tracker()
    tracker.game_state.format_str = "HistoricBrawl"
    tracker.game_state.match_type = "best_of_1"
    tracker.game_state.player_seat_id = 1

    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "gameRoomConfig": {
                            "matchId": "active-match",
                            "reservedPlayers": [
                                {
                                    "systemSeatId": 1,
                                    "playerName": "Tapps",
                                    "eventId": "MWM_StarStandard_20260512",
                                },
                                {
                                    "systemSeatId": 2,
                                    "playerName": "Opponent",
                                    "eventId": "MWM_StarStandard_20260512",
                                },
                            ],
                        }
                    }
                }
            }
        )
    )

    assert tracker.game_state.format_str == "MWM_StarStandard_20260512"
    assert tracker._friendly_format_label() == "Midweek Magic - Star Standard"
    assert not tracker._is_brawl_format()


def test_match_room_reserved_players_resolve_seats_from_local_player_name_with_unicode_opponent():
    tracker = make_tracker()
    tracker.game_state.player_display_name = "Tapps"

    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "gameRoomConfig": {
                            "matchId": "active-match",
                            "reservedPlayers": [
                                {
                                    "systemSeatId": 1,
                                    "playerName": "みんと",
                                    "eventId": "Play",
                                },
                                {
                                    "systemSeatId": 2,
                                    "playerName": "Tapps",
                                    "eventId": "Play",
                                },
                            ],
                        }
                    }
                }
            }
        )
    )

    assert tracker.game_state.player_seat_id == 2
    assert tracker.game_state.opponent_seat_id == 1
    assert tracker.game_state.player_display_name == "Tapps"
    assert tracker.game_state.opponent_display_name == "みんと"


def test_match_room_reserved_players_correct_stale_seat_assignment():
    tracker = make_tracker()
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "PreviousOpponent"
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "gameRoomConfig": {
                            "matchId": "active-match",
                            "reservedPlayers": [
                                {
                                    "systemSeatId": 1,
                                    "playerName": "Raveneye4599",
                                    "eventId": "Play",
                                },
                                {
                                    "systemSeatId": 2,
                                    "playerName": "Tapps",
                                    "eventId": "Play",
                                },
                            ],
                        }
                    }
                }
            }
        )
    )

    assert tracker.game_state.player_seat_id == 2
    assert tracker.game_state.opponent_seat_id == 1
    assert tracker.game_state.player_display_name == "Tapps"
    assert tracker.game_state.opponent_display_name == "Raveneye4599"


def test_match_room_traditional_standard_sets_best_of_three_format():
    tracker = make_tracker()
    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {"gameRoomConfig": {"eventType": "TraditionalStandard"}}
                }
            }
        )
    )

    assert tracker.game_state.format_str == "TraditionalStandard"
    assert tracker.game_state.match_type == "best_of_3"
    assert tracker._friendly_format_label() == "Standard Best-of-3 (Unranked)"


def test_game_start_does_not_use_stale_backfilled_traditional_format(tmp_path, capsys):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    tracker.parser.log_path = str(log_path)
    log_path.write_text(
        "\n".join(
            [
                json.dumps({"gameInfo": {"matchState": "MatchState_GameComplete"}}),
                json.dumps(
                    {
                        "matchGameRoomStateChangedEvent": {
                            "gameRoomInfo": {
                                "gameRoomConfig": {
                                    "eventType": "TraditionalStandard",
                                    "reservedPlayers": [],
                                }
                            }
                        }
                    }
                ),
            ]
        ),
        encoding="utf-8",
    )

    tracker._backfill_recent_match_metadata()
    assert tracker.game_state.match_type == "best_of_3"

    tracker._check_game_start(json.dumps({"gameInfo": {"mulliganType": "MulliganType_London"}}))

    out = capsys.readouterr().out
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker.game_state.format_str == "Unknown"
    assert "Format: Unknown" in out
    assert "Format: Standard Best-of-3" not in out


def test_game_started_banner_uses_friendly_midweek_format(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 6, 16, 19, 31, 0)
    tracker.game_state.format_str = "MWM_SOS_Sealed_20260616"
    tracker.game_state.match_type = "best_of_1"

    tracker._print_game_started_banner(verbose=False)
    out = capsys.readouterr().out

    assert "GAME STARTED - Midweek Magic - SOS Sealed" in out
    assert "Format: Midweek Magic - SOS Sealed" in out
    assert "Standard Best-of-1" not in out


def test_premier_draft_format_gets_friendly_label():
    tracker = make_tracker()
    tracker.game_state.format_str = "PremierDraft_MSH_20260623"

    assert tracker._friendly_format_label() == "Premier Draft - MSH"


def test_result_summary_prints_format_above_duration(capsys):
    tracker = make_tracker()
    tracker.game_state.format_str = "PremierDraft_MSH_20260623"

    tracker._print_result_summary("win", "Opponent reached 0 life", "12m 13s")
    out = capsys.readouterr().out

    assert "Format: Premier Draft - MSH\nDuration: 12m 13s" in out


def test_deck_metadata_traditional_standard_does_not_set_match_best_of_three_without_live_format():
    tracker = make_tracker()
    tracker._parse_match_metadata(
        json.dumps(
            {
                "Courses": [
                    {
                        "InternalEventName": "Play",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "deck-1",
                            "Name": "Standard Deck",
                            "Attributes": [{"name": "Format", "value": "TraditionalStandard"}],
                        },
                        "CourseDeck": {
                            "MainDeck": [
                                {"cardId": 1001, "quantity": 4},
                                {"cardId": 1002, "quantity": 4},
                            ],
                            "CommandZone": [],
                        },
                    }
                ]
            }
        )
    )

    resolved = tracker._resolve_player_deck_from_hand_ids(
        [1001, 1002, 1003, 1004, 1005, 1006, 1007]
    )

    assert resolved is True
    assert tracker.game_state.player_deck_name == "Standard Deck"
    assert tracker.game_state.format_str == "Unknown"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Unknown"


def test_explicit_traditional_standard_deck_event_does_not_set_best_of_three_without_live_format():
    tracker = make_tracker()
    tracker._parse_match_metadata(
        "[UnityCrossThreadLogger]<== EventSetDeckV2 "
        '{"CourseId":"703c87ae","InternalEventName":"Play","CurrentModule":"CreateMatch",'
        '"CourseDeckSummary":{"DeckId":"deck-1","Name":"Standard Deck",'
        '"Attributes":[{"name":"Format","value":"TraditionalStandard"}]},'
        '"CourseDeck":{"MainDeck":[{"cardId":1001,"quantity":4}],"CommandZone":[]}}'
    )

    assert tracker.game_state.player_deck_name == "Standard Deck"
    assert tracker.game_state.format_str == "Unknown"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Unknown"


def test_parse_match_metadata_sets_player_commander_from_command_zone():
    tracker = make_tracker()
    line = json.dumps(
        {
            "InventoryInfo": {
                "Courses": [
                    {
                        "InternalEventName": "Historic_Brawl",
                        "CurrentModule": "CreateMatch",
                        "CourseDeckSummary": {
                            "DeckId": "brawl-deck",
                            "Name": "Brawl Deck",
                            "Attributes": [{"name": "Format", "value": "HistoricBrawl"}],
                        },
                        "CourseDeck": {
                            "MainDeck": [{"cardId": 2001, "quantity": 1}],
                            "CommandZone": [{"cardId": 7777, "quantity": 1}],
                        },
                    }
                ]
            }
        }
    )

    tracker._parse_match_metadata(line)
    tracker.game_state.format_str = "Historic_Brawl"
    tracker._resolve_player_deck_from_candidates()

    assert tracker.game_state.player_deck_name == "Brawl Deck"
    assert tracker.game_state.player_commanders == ["Card7777"]
    assert tracker.game_state.player_deck_total_cards == 2


def test_update_game_state_captures_observed_starting_deck_totals():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._update_game_state(
        {
            "zones": [
                {"type": "ZoneType_Hand", "ownerSeatId": 1, "objectInstanceIds": list(range(1, 8))},
                {
                    "type": "ZoneType_Library",
                    "ownerSeatId": 1,
                    "objectInstanceIds": list(range(100, 153)),
                },
                {
                    "type": "ZoneType_Hand",
                    "ownerSeatId": 2,
                    "objectInstanceIds": list(range(200, 207)),
                },
                {
                    "type": "ZoneType_Library",
                    "ownerSeatId": 2,
                    "objectInstanceIds": list(range(300, 353)),
                },
            ],
        }
    )

    assert tracker.game_state.observed_starting_deck_total_by_seat == {1: 60, 2: 60}


def test_match_started_block_hides_unknown_opponent_and_deck(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Standard Best-of-1"
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.player_deck_name = "MWM Landfall"

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Players:" not in out
    assert "Deck Name:" not in out


def test_match_started_block_omits_seat_line_when_unknown(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Standard Best-of-1"

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Seat:" not in out


def test_match_started_block_prints_players_when_opponent_known(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Standard Best-of-1"
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "Rival123"

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Players: Tapps vs Rival123" in out


def test_match_started_block_marks_sparky_games_not_saved(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 7, 4, 0, 28, 38)
    tracker.game_state.format_str = "AIBotMatch_Rebalanced"
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "Sparky"

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Players: Tapps vs Sparky (Log Not Saved to DB)" in out


def test_match_started_block_marks_momir_games_not_saved(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 7, 15, 22, 51, 32)
    tracker.game_state.format_str = "MWM_Momir"
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "Rival123"

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Format: Midweek Magic - Momir" in out
    assert "Players: Tapps vs Rival123 (Log Not Saved to DB)" in out


def test_london_mulligan_records_hand_history_for_persistence():
    tracker = make_tracker()
    g = tracker.game_state
    first = ["Swamp", "Swamp", "Duress", "Alpha", "Beta", "Gamma", "Delta"]
    g._hand_before_mulligan = list(first)
    g._hand_before_mulligan_ids = [1, 2, 3, 4, 5, 6, 7]
    g._hand_before_mulligan_instance_ids = [11, 12, 13, 14, 15, 16, 17]
    g._hand_before_mulligan_events = [CardEvent(card, "player") for card in first]

    second = ["Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa", "Lambda"]
    tracker._handle_opening_hand_snapshot(
        {
            "hand_cards": list(second),
            "hand_grp_ids": [8, 9, 10, 11, 12, 13, 14],
            "hand_instance_ids": [21, 22, 23, 24, 25, 26, 27],
            "hand_events": [CardEvent(card, "player") for card in second],
        },
        turn_num=0,
        mulligan_prompt_present=True,
    )

    assert g.mulligan_count == 1
    assert len(g.mulligan_hand_history) == 1
    assert [event.card_name for event in g.mulligan_hand_history[0]["events"]] == first
    assert g.mulligan_hand_history[0]["bottomed"] == []

    g.opening_select_n_ids = [21]
    tracker._finalize_opening_hand_after_bottom_selection()

    assert len(g.mulligan_hand_history) == 2
    assert [event.card_name for event in g.mulligan_hand_history[1]["events"]] == second
    assert g.mulligan_hand_history[1]["bottomed"] == [0]
    assert g.starting_hand == second[1:]


def test_short_hand_snapshot_finalize_records_bottomed_card():
    """Keeping via a 6-card hand snapshot still records the bottomed card."""
    tracker = make_tracker()
    g = tracker.game_state
    full = [
        "Fomori Vault",
        "Swamp",
        "Swamp",
        "Requiting Hex",
        "Firdoch Core",
        "Arc Reactor",
        "Ancient Vendetta",
    ]
    g._hand_before_mulligan = list(full)
    g._hand_before_mulligan_ids = [1, 2, 3, 4, 5, 6, 7]
    g._hand_before_mulligan_events = [CardEvent(card, "player") for card in full]
    g.mulligan_count = 1

    kept = full[:6]  # Ancient Vendetta went to the bottom
    tracker._handle_opening_hand_snapshot(
        {
            "hand_cards": list(kept),
            "hand_grp_ids": [1, 2, 3, 4, 5, 6],
            "hand_events": [CardEvent(card, "player") for card in kept],
        },
        turn_num=0,
        mulligan_prompt_present=True,
    )

    assert g.starting_hand == kept
    assert len(g.mulligan_hand_history) == 1
    entry = g.mulligan_hand_history[0]
    assert [event.card_name for event in entry["events"]] == full
    assert entry["bottomed"] == [6]


def test_library_to_hand_put_counts_as_draw(capsys):
    """Explore-style effects that move a card library -> hand are draws."""
    tracker = make_tracker()
    g = tracker.game_state
    g.player_seat_id = 1
    g.opponent_seat_id = 2
    g.last_player_turn_number = 8
    card_obj = {
        "instanceId": 500,
        "grpId": 90001,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Land"],
    }
    zones = {
        31: {"zoneId": 31, "type": "ZoneType_Hand", "ownerSeatId": 1},
        35: {"zoneId": 35, "type": "ZoneType_Library", "ownerSeatId": 1},
    }

    tracker._handle_return_or_put_zone_transfer(
        "Put", 500, card_obj, {}, {500: card_obj}, zones, 35, 31, None, None
    )

    out = capsys.readouterr().out
    assert "into your hand" in out
    drawn = g.drawn_card_events.get(1, [])
    assert len(drawn) == 1
    assert drawn[0].turn_number == 8
    assert tracker._seat_stats(1)["cards_drawn"] == 1


def test_graveyard_to_hand_put_is_not_a_draw(capsys):
    tracker = make_tracker()
    g = tracker.game_state
    g.player_seat_id = 1
    g.opponent_seat_id = 2
    g.last_player_turn_number = 8
    card_obj = {
        "instanceId": 501,
        "grpId": 90002,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Creature"],
    }
    zones = {
        31: {"zoneId": 31, "type": "ZoneType_Hand", "ownerSeatId": 1},
        37: {"zoneId": 37, "type": "ZoneType_Graveyard", "ownerSeatId": 1},
    }

    tracker._handle_return_or_put_zone_transfer(
        "Put", 501, card_obj, {}, {501: card_obj}, zones, 37, 31, None, None
    )

    capsys.readouterr()
    assert g.drawn_card_events.get(1, []) == []
    assert tracker._seat_stats(1)["cards_drawn"] == 0


def test_reused_instance_id_does_not_inherit_the_old_objects_seat(capsys):
    """Arena reused the id of an undone activation for the opponent's hidden draw.

    Giant's Boulder's ability (seat 2, the player) was 501 while it chose
    targets; the activation was undone, never deleted, and the opponent's draw
    was renumbered 404 -> 501. The draw is the opponent's, not "You: drew".
    """
    tracker = make_tracker()
    g = tracker.game_state
    g.player_seat_id = 2
    g.opponent_seat_id = 1
    g.turn_number = 10
    g.active_player = 1
    g.last_opponent_turn_number = 10
    ability = {
        "instanceId": 501,
        "grpId": 76738,
        "type": "GameObjectType_Ability",
        "zoneId": 27,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
        "parentId": 351,
        "objectSourceGrpId": 103555,
    }
    tracker._snapshot_game_objects([ability])
    data = {
        "zones": [
            {"zoneId": 31, "type": "ZoneType_Hand", "ownerSeatId": 1},
            {"zoneId": 32, "type": "ZoneType_Library", "ownerSeatId": 1},
        ],
        "annotations": [
            {
                "id": 1,
                "affectedIds": [404],
                "type": ["AnnotationType_ObjectIdChanged"],
                "details": [
                    {"key": "orig_id", "valueInt32": [404]},
                    {"key": "new_id", "valueInt32": [501]},
                ],
            },
            {
                "id": 2,
                "affectedIds": [501],
                "type": ["AnnotationType_ZoneTransfer"],
                "details": [
                    {"key": "zone_src", "valueInt32": [32]},
                    {"key": "zone_dest", "valueInt32": [31]},
                    {"key": "category", "valueString": ["Draw"]},
                ],
            },
        ],
    }

    tracker._process_game_events(data)

    out = capsys.readouterr().out
    assert "Opponent: drew a card" in out
    assert "You: drew" not in out
    assert tracker._seat_stats(1)["cards_drawn"] == 1
    assert tracker._seat_stats(2)["cards_drawn"] == 0
    assert 501 not in g.object_snapshots


def test_mid_game_attach_shows_live_but_is_not_saved(capsys):
    """Joining a game past turn 1 tracks nothing to the DB."""
    tracker = make_tracker()
    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "type": "GameStateType_Full",
                            "turnInfo": {"turnNumber": 7, "activePlayer": 1},
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_start(line)
    out = capsys.readouterr().out

    assert tracker.game_state.in_match
    assert tracker.game_state.mid_game_attach
    assert tracker._is_untracked_match()
    assert "Joined mid-game at turn 7" in out
    assert "won't be saved" in out


def test_turn_one_start_is_not_mid_game_attach(capsys):
    tracker = make_tracker()
    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "type": "GameStateType_Full",
                            "turnInfo": {"turnNumber": 1, "activePlayer": 1},
                        },
                    }
                ]
            }
        }
    )

    tracker._check_game_start(line)
    capsys.readouterr()

    assert tracker.game_state.in_match
    assert not tracker.game_state.mid_game_attach
    assert not tracker._is_untracked_match()


def test_next_game_after_mid_game_attach_is_tracked_again(capsys):
    tracker = make_tracker()
    tracker.game_state.mid_game_attach = True

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=True)
    capsys.readouterr()

    assert not tracker.game_state.mid_game_attach
    assert not tracker._is_untracked_match()


def test_all_midweek_magic_matches_are_untracked(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 7, 15, 22, 51, 32)
    tracker.game_state.format_str = "MWM_SlowStart_20260602"
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "Rival123"

    assert tracker._is_untracked_match()

    tracker._print_match_started_block()
    out = capsys.readouterr().out
    assert "Format: Midweek Magic - Slow Start" in out
    assert "Players: Tapps vs Rival123 (Log Not Saved to DB)" in out


def test_active_momir_match_room_survives_game_start_reset(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    tracker.parser.log_path = str(log_path)
    room_line = json.dumps(
        {
            "matchGameRoomStateChangedEvent": {
                "gameRoomInfo": {
                    "stateType": "MatchGameRoomStateType_Playing",
                    "gameRoomConfig": {
                        "matchId": "momir-match",
                        "reservedPlayers": [
                            {"systemSeatId": 1, "eventId": "MWM_Momir"},
                            {"systemSeatId": 2, "eventId": "MWM_Momir"},
                        ],
                    },
                }
            }
        }
    )
    log_path.write_text(room_line, encoding="utf-8")

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.game_state.format_str == "MWM_Momir"
    assert tracker._is_untracked_match()


def test_live_queue_format_wins_over_stale_backfilled_momir_context(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    tracker.parser.log_path = str(log_path)
    log_path.write_text(
        "\n".join(
            [
                json.dumps(
                    {
                        "fromSceneName": "Home",
                        "toSceneName": "EventLanding",
                        "context": "MWM_Momir",
                    }
                ),
                json.dumps(
                    {
                        "matchGameRoomStateChangedEvent": {
                            "gameRoomInfo": {
                                "stateType": "MatchGameRoomStateType_Playing",
                                "gameRoomConfig": {
                                    "matchId": "play-match",
                                    "reservedPlayers": [
                                        {"systemSeatId": 1, "eventId": "Play"},
                                        {"systemSeatId": 2, "eventId": "Play"},
                                    ],
                                },
                            }
                        }
                    }
                ),
            ]
        ),
        encoding="utf-8",
    )
    tracker._pending_event_format = "MWM_Momir"

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.game_state.format_str == "Play"
    assert not tracker._is_untracked_match()


def test_each_game_rechecks_latest_active_match_room(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    tracker.parser.log_path = str(log_path)

    def room_line(state_type, match_id, event_id):
        return json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "stateType": state_type,
                        "gameRoomConfig": {
                            "matchId": match_id,
                            "reservedPlayers": [
                                {"systemSeatId": 1, "eventId": event_id},
                                {"systemSeatId": 2, "eventId": event_id},
                            ],
                        },
                    }
                }
            }
        )

    log_path.write_text(
        room_line("MatchGameRoomStateType_Playing", "first-match", "MWM_Momir"),
        encoding="utf-8",
    )
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)
    assert tracker.game_state.format_str == "MWM_Momir"

    with log_path.open("a", encoding="utf-8") as f:
        f.write(
            "\n" + room_line("MatchGameRoomStateType_MatchCompleted", "first-match", "MWM_Momir")
        )
        f.write("\n" + room_line("MatchGameRoomStateType_Playing", "second-match", "Play"))

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)
    assert tracker.game_state.format_str == "Play"


def test_returning_home_clears_stale_midweek_event_format(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    tracker.parser.log_path = str(log_path)
    scene_lines = [
        json.dumps(
            {
                "fromSceneName": "Home",
                "toSceneName": "EventLanding",
                "context": "MWM_BrawlBuilder",
            }
        ),
        json.dumps(
            {
                "fromSceneName": "EventLanding",
                "toSceneName": "Home",
                "context": "Landing Page 'Home'",
            }
        ),
    ]
    log_path.write_text("\n".join(scene_lines), encoding="utf-8")

    for scene_line in scene_lines:
        tracker._parse_match_metadata(scene_line)
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.game_state.format_str == "Unknown"
    assert tracker._friendly_format_label() == "Unknown"
    assert tracker._pending_event_format is None


def test_momir_game_summary_is_not_persisted_or_counted(capsys, tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.session_start_time = datetime(2026, 7, 15, 22, 43, 18)
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 7, 15, 22, 51, 32)
    tracker.game_state.game_end_time = datetime(2026, 7, 15, 23, 0, 24)
    tracker.game_state.winner_seat = 2
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "Rival123"
    tracker.game_state.format_str = "MWM_Momir"

    tracker._print_game_summary()
    capsys.readouterr()

    assert tracker.session_games_played == 0
    assert tracker.session_losses == 0
    # Nothing of the game is history — only the live row (what the overlay
    # and the Live Scoreboard show right now) may have been written.
    if tracker._console_db_path.exists():
        conn = sqlite3.connect(tracker._console_db_path)
        assert conn.execute("SELECT COUNT(*) FROM games").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM console_logs").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM game_events").fetchone()[0] == 0
        conn.close()


def test_match_started_block_prints_commanders_when_known(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Historic Brawl"
    tracker.game_state.player_commanders = ["Card100471"]
    tracker.game_state.opponent_commanders = ["Card100610"]

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Your Commander: Card100471" in out
    assert "Opponent Commander: Card100610" in out


def test_match_started_block_formats_historic_brawl_label(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "HistoricBrawl"

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Format: Brawl\n" in out


def test_game_state_reset_clears_previous_deck_name():
    state = GameState()
    state.player_deck_name = "MWM Landfall"
    state.player_deck_id = "old-id"
    state.format_str = "Historic Brawl"
    state.reset()

    assert state.player_deck_name is None
    assert state.player_deck_id is None
    assert state.format_str == "Unknown"


def test_resolve_player_deck_fallback_uses_best_available_candidate():
    tracker = make_tracker()
    tracker._deck_candidates = {
        "candidate-a": {
            "deck_id": "old",
            "deck_name": "Old Deck",
            "current_module": "Collection",
            "internal_event_name": "Play",
        },
        "candidate-b": {
            "deck_id": "mwm",
            "deck_name": "MWM Landfall",
            "current_module": "CreateMatch",
            "internal_event_name": "Play",
        },
    }

    changed = tracker._resolve_player_deck_fallback()

    assert changed is True
    assert tracker.game_state.player_deck_name == "MWM Landfall"
    assert tracker.game_state.player_deck_id == "mwm"


def test_exile_counter_tracks_player_cards_exiled_by_opponent(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.in_match = True
    tracker.game_state.active_player = 2

    annotation = {
        "type": ["AnnotationType_ZoneTransfer"],
        "affectedIds": [901],
        "details": [{"key": "category", "valueString": ["Exile"]}],
    }
    game_objects = [{"instanceId": 901, "grpId": 500, "ownerSeatId": 1}]

    tracker._process_annotation(annotation, game_objects)
    out = capsys.readouterr().out

    assert "[Card500] was exiled" in out
    assert tracker.game_state.player_cards_exiled == 1
    assert tracker.game_state.player_cards_exiled_by_opponent == 1


def test_summary_includes_mulligan_and_exile_totals(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.format_str = "Standard Best-of-1"
    tracker.game_state.player_deck_name = "Izzet Artifacts (Carlo TMNT)"
    tracker.game_state.mulligan_count = 2
    tracker.game_state.starting_hand = [
        "Island",
        "Mountain",
        "Lightning Strike",
        "Steam Vents",
        "Opt",
    ]
    tracker.game_state.starting_hand_events = [
        CardEvent("Island", "player", card_type_category="Land"),
        CardEvent("Mountain", "player", card_type_category="Land"),
        CardEvent("Lightning Strike", "player", card_type_category="Instant"),
        CardEvent("Steam Vents", "player", card_type_category="Land"),
        CardEvent("Opt", "player", card_type_category="Instant"),
    ]
    tracker.game_state.player_cards_exiled = 3
    tracker.game_state.player_cards_exiled_by_opponent = 2
    tracker.game_state.opponent_cards_exiled_by_player = 4

    tracker._print_game_summary()
    out = capsys.readouterr().out

    assert "STARTING HAND (5 CARDS - AFTER 2 MULLIGAN(S))" in out
    assert "• [Lightning Strike]" in out
    assert "Your Deck: Izzet Artifacts (Carlo TMNT)" in out
    assert "Mulligans: 2" in out
    assert "CARDS EXILED" in out
    assert "By Me: 4" in out
    assert "By Opponent: 2" in out


def test_summary_includes_commanders(capsys):
    tracker = make_tracker()
    tracker.game_state.format_str = "Historic Brawl"
    tracker.game_state.player_commanders = ["Card100471"]
    tracker.game_state.opponent_commanders = ["Card100610"]

    tracker._print_game_summary()
    out = capsys.readouterr().out

    assert "Your Commander: Card100471" in out
    assert "Opponent Commander: Card100610" in out


def test_summary_refreshes_fallback_card_ids_from_local_db(capsys):
    tracker = make_tracker()
    tracker.game_state.format_str = "Historic Brawl"
    tracker.game_state.player_deck_name = "Tifa - MWM"
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker.game_state.player_commanders = ["Card #96074"]
    tracker.game_state.opponent_commanders = ["Card #93935"]
    tracker.card_db.names.update(
        {
            82394: "Forest",
            54163: "Elvish Mystic",
            93935: "Ghalta, Primal Hunger",
            96074: "Tifa Lockhart",
        }
    )
    tracker.player_cards = [
        CardEvent("Card #82394 (Land)", "you", card_type_category="lands"),
        CardEvent("Card #54163 (Creature 1/1)", "you", card_type_category="creatures"),
    ]
    tracker.opponent_cards = [
        CardEvent("Card #93935 (Creature 12/12)", "opponent", card_type_category="creatures"),
    ]
    tracker.game_state.object_snapshots = {
        9001: {
            "instanceId": 9001,
            "grpId": 93935,
            "cardTypes": ["CardType_Creature"],
            "power": {"value": 12},
            "toughness": {"value": 12},
            "ownerSeatId": 1,
        }
    }

    tracker._print_game_summary()
    out = capsys.readouterr().out

    assert "Your Commander: Tifa Lockhart" in out
    assert "Opponent Commander: Ghalta, Primal Hunger" in out
    assert "• [Forest (Land)]" in out
    assert "• [Elvish Mystic (Creature 1/1)]" in out
    assert "Biggest Creature: [Ghalta, Primal Hunger] reached 12/12" in out


def test_match_started_block_hides_commanders_for_standard_even_if_stale(capsys):
    tracker = make_tracker()
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Standard Best-of-1"
    tracker.game_state.player_commanders = ["Card2"]
    tracker.game_state.opponent_commanders = ["Card2"]

    tracker._print_match_started_block()
    out = capsys.readouterr().out

    assert "Your Commander:" not in out
    assert "Opponent Commander:" not in out


def test_highest_observed_creature_uses_battlefield_stats_not_library_printed_stats():
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1

    tracker._update_game_state(
        {
            "zones": [
                {
                    "zoneId": 28,
                    "type": "ZoneType_Battlefield",
                    "objectInstanceIds": [373],
                },
                {
                    "zoneId": 32,
                    "type": "ZoneType_Library",
                    "ownerSeatId": 1,
                    "objectInstanceIds": [240],
                },
            ],
            "gameObjects": [
                {
                    "instanceId": 240,
                    "grpId": 98430,
                    "zoneId": 32,
                    "ownerSeatId": 1,
                    "cardTypes": ["CardType_Creature"],
                    "power": {"value": 7},
                    "toughness": {"value": 7},
                },
                {
                    "instanceId": 373,
                    "grpId": 98430,
                    "zoneId": 28,
                    "ownerSeatId": 1,
                    "cardTypes": ["CardType_Creature"],
                    "power": {"value": 3},
                    "toughness": {"value": 3},
                },
            ],
        }
    )

    best = tracker._highest_known_creature_snapshot(1)

    assert best is not None
    assert best["name"] == "Card98430"
    assert best["power"] == 3
    assert best["toughness"] == 3


def test_biggest_creature_summary_uses_large_attack_state_stats(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.active_player = 1
    tracker.game_state.turn_number = 4
    tracker.card_db.names[1001] = "Mossborn Hydra"
    tracker.player_cards = [CardEvent("Mossborn Hydra", "you", card_type_category="creatures")]
    tracker.game_state.highest_creature_by_seat[1] = {
        "instance_id": 700,
        "name": "Mossborn Hydra",
        "power": 10,
        "toughness": 10,
        "owner_seat": 1,
        "score": 10,
    }

    tracker._handle_attack_state_objects(
        [
            {
                "instanceId": 700,
                "grpId": 1001,
                "ownerSeatId": 1,
                "cardTypes": ["CardType_Creature"],
                "attackState": "AttackState_Attacking",
                "power": {"value": 46},
                "toughness": {"value": 46},
                "attackInfo": {"targetId": 2},
            }
        ]
    )
    tracker._print_card_collection_summary(
        tracker.player_cards, heading="Your Cards", seat_id=tracker.game_state.player_seat_id
    )
    out = capsys.readouterr().out

    assert "You attacking [opponent] with [Mossborn Hydra (46/46)]" in out
    assert "Biggest Creature: [Mossborn Hydra] reached 46/46" in out
    assert "Highest observed creature:" not in out


def test_summary_hides_commanders_for_standard_even_if_stale(capsys):
    tracker = make_tracker()
    tracker.game_state.format_str = "Standard Best-of-1"
    tracker.game_state.player_commanders = ["Nahiri, Storm of Stone"]
    tracker.game_state.opponent_commanders = ["Card2"]

    tracker._print_game_summary()
    out = capsys.readouterr().out

    assert "Your Commander:" not in out
    assert "Opponent Commander:" not in out


def test_emit_life_change_suppresses_consecutive_duplicates(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 4

    tracker._emit_life_change(2, -2, 18)
    tracker._emit_life_change(2, -2, 18)
    tracker._emit_life_change(1, 4, 22)

    out = capsys.readouterr().out

    assert out.count("[0:00] Opponent: lost 2 life (now 18)") == 1
    assert out.count("[0:00] You: gained 4 life (now 22)") == 1


def test_capture_opening_hand_detects_mulligan_when_seat_unknown():
    tracker = make_tracker()
    tracker.game_state.in_match = True

    data = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 2},
        "players": [{"systemSeatNumber": 1}, {"systemSeatNumber": 2}],
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [11, 12, 13, 14, 15, 16],
            },
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 2,
                "objectInstanceIds": [21, 22, 23, 24, 25, 26, 27],
            },
        ],
        "gameObjects": [
            {"instanceId": 11, "grpId": 1001},
            {"instanceId": 12, "grpId": 1002},
            {"instanceId": 13, "grpId": 1003},
            {"instanceId": 14, "grpId": 1004},
            {"instanceId": 15, "grpId": 1005},
            {"instanceId": 16, "grpId": 1006},
        ],
    }

    tracker._capture_opening_hand(data)

    assert tracker.game_state.player_seat_id == 1
    assert tracker.game_state.opponent_seat_id == 2
    assert tracker.game_state.mulligan_count == 1
    assert len(tracker.game_state.starting_hand) == 6


def test_capture_opening_hand_prints_seat_line_when_detected(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)

    data = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 2},
        "players": [{"systemSeatNumber": 1}, {"systemSeatNumber": 2}],
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [11, 12, 13, 14, 15, 16],
            },
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 2,
                "objectInstanceIds": [21, 22, 23, 24, 25, 26, 27],
            },
        ],
        "gameObjects": [
            {"instanceId": 11, "grpId": 1001},
            {"instanceId": 12, "grpId": 1002},
            {"instanceId": 13, "grpId": 1003},
            {"instanceId": 14, "grpId": 1004},
            {"instanceId": 15, "grpId": 1005},
            {"instanceId": 16, "grpId": 1006},
        ],
    }

    tracker._capture_opening_hand(data)
    first = capsys.readouterr().out
    tracker._capture_opening_hand(data)
    second = capsys.readouterr().out

    assert "Seat: 1" in first
    assert "Seat: 1" not in second


def test_check_game_start_requires_fresh_turn_one_after_previous_summary():
    tracker = make_tracker()
    tracker._require_explicit_game_start = True

    tracker._check_game_start(
        json.dumps({"gameStateMessage": {"turnInfo": {"turnNumber": 2, "activePlayer": 1}}})
    )

    assert tracker.game_state.in_match is False


def test_backfill_recent_match_metadata_ignores_lines_before_last_match_end(tmp_path):
    tracker = make_tracker()
    tracker.parser.log_path = str(tmp_path / "Player.log")
    tracker.game_state.player_display_name = "Tapps"
    tracker._metadata_backfilled = False

    tracker.parser.log_path and (tmp_path / "Player.log").write_text(
        "\n".join(
            [
                json.dumps(
                    {
                        "matchGameRoomStateChangedEvent": {
                            "gameRoomInfo": {
                                "gameRoomConfig": {
                                    "eventType": "HistoricBrawl",
                                    "reservedPlayers": [],
                                }
                            }
                        }
                    }
                ),
                json.dumps(
                    {
                        "Courses": [
                            {
                                "InternalEventName": "HistoricBrawl",
                                "CurrentModule": "CreateMatch",
                                "CourseDeckSummary": {
                                    "DeckId": "old-brawl",
                                    "Name": "achievement deck",
                                    "Attributes": [{"name": "Format", "value": "HistoricBrawl"}],
                                },
                                "CourseDeck": {"CommandZone": [{"cardId": 7777}]},
                            }
                        ]
                    }
                ),
                json.dumps({"gameInfo": {"matchState": "MatchState_GameComplete"}}),
                json.dumps(
                    {
                        "matchGameRoomStateChangedEvent": {
                            "gameRoomInfo": {
                                "gameRoomConfig": {
                                    "eventType": "Standard",
                                    "reservedPlayers": [],
                                }
                            }
                        }
                    }
                ),
                json.dumps(
                    {
                        "Courses": [
                            {
                                "InternalEventName": "Play",
                                "CurrentModule": "CreateMatch",
                                "CourseDeckSummary": {
                                    "DeckId": "std-1",
                                    "Name": "Niv-Mizzet (Malone)",
                                    "Attributes": [{"name": "Format", "value": "Standard"}],
                                },
                            }
                        ]
                    }
                ),
            ]
        ),
        encoding="utf-8",
    )

    tracker._backfill_recent_match_metadata(force=True)
    tracker._resolve_player_deck_from_candidates()

    assert tracker.game_state.format_str == "Standard"
    assert tracker.game_state.player_deck_name == "Niv-Mizzet (Malone)"


def test_parse_match_metadata_prefers_explicit_set_deck_event():
    tracker = make_tracker()
    tracker.game_state.player_commanders = ["Nahiri, Storm of Stone"]
    tracker._parse_match_metadata(
        '[UnityCrossThreadLogger]<== EventSetDeckV2 {"CourseId":"703c87ae","InternalEventName":"Play","CurrentModule":"CreateMatch","CourseDeckSummary":{"DeckId":"16225358-69d8-45c8-875a-726e19b02004","Name":"Niv-Mizzet (Malone)","Attributes":[{"name":"Format","value":"Standard"}]},"CourseDeck":{"MainDeck":[{"cardId":87237,"quantity":4},{"cardId":100546,"quantity":4}],"CommandZone":[]}}'
    )

    assert tracker.game_state.player_deck_name == "Niv-Mizzet (Malone)"
    assert tracker.game_state.player_deck_id == "16225358-69d8-45c8-875a-726e19b02004"
    assert tracker.game_state.player_commanders == []


def test_parse_match_metadata_prefers_explicit_set_deck_v3_event():
    tracker = make_tracker()
    tracker.game_state.format_str = "MWM_SlowStart_20260602"
    request = {
        "EventName": "Play",
        "Summary": {
            "DeckId": "3c24e959-f8ef-405a-9a27-21b7ff080540",
            "Name": "Izzet Affinity (Temur Arne)",
            "Attributes": [{"name": "Format", "value": "Standard"}],
        },
        "Deck": {
            "MainDeck": [
                {"cardId": 100500, "quantity": 4},
                {"cardId": 100629, "quantity": 3},
            ],
            "CommandZone": [],
        },
    }
    line = "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parse_match_metadata(line)

    assert tracker.game_state.player_deck_name == "Izzet Affinity (Temur Arne)"
    assert tracker.game_state.player_deck_id == "3c24e959-f8ef-405a-9a27-21b7ff080540"
    assert tracker.game_state.player_deck_total_cards == 7
    assert tracker._active_deck_candidate_key == "3c24e959-f8ef-405a-9a27-21b7ff080540"
    assert tracker.game_state.format_str == "Play"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Standard Best-of-1 (Unranked)"


def test_new_game_tracking_clears_stale_midweek_format():
    tracker = make_tracker()
    tracker.game_state.format_str = "MWM_SlowStart_20260602"
    tracker.game_state.match_type = "best_of_1"
    tracker.game_state.player_deck_event_name = "MWM_SlowStart_20260602"

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.game_state.format_str == "Unknown"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker.game_state.player_deck_event_name is None


def test_new_game_tracking_clears_stale_opponent_identity(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "PreviousOpponent"
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.game_state.player_display_name == "Tapps"
    assert tracker.game_state.opponent_display_name is None
    assert tracker.game_state.player_seat_id is None
    assert tracker.game_state.opponent_seat_id is None


def test_parse_match_metadata_event_set_deck_v3_midweek_sets_event_format():
    tracker = make_tracker()
    request = {
        "EventName": "MWM_SlowStart_20260602",
        "Summary": {
            "DeckId": "129f5a6c-a2c3-4a50-b14e-59b5afc6c06f",
            "Name": "Golgari Annex (magic.gg)",
            "Attributes": [{"name": "Format", "value": "TraditionalStandard"}],
        },
        "Deck": {
            "MainDeck": [
                {"cardId": 95070, "quantity": 4},
                {"cardId": 90613, "quantity": 4},
            ],
            "CommandZone": [],
        },
    }
    line = "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parse_match_metadata(line)

    assert tracker.game_state.format_str == "MWM_SlowStart_20260602"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Midweek Magic - Slow Start"


def test_parse_match_metadata_event_set_deck_v3_premier_draft_sets_event_format():
    tracker = make_tracker()
    request = {
        "EventName": "PremierDraft_MSH_20260623",
        "Summary": {
            "DeckId": "draft-deck",
            "Name": "Draft Deck",
            "Attributes": [{"name": "Format", "value": "Draft"}],
        },
        "Deck": {
            "MainDeck": [{"cardId": 105071, "quantity": 1}],
            "Sideboard": [{"cardId": 105057, "quantity": 2}],
            "CommandZone": [],
        },
    }
    line = "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parsing_backfilled_metadata = True
    try:
        tracker._parse_match_metadata(line, from_backfill=True)
    finally:
        tracker._parsing_backfilled_metadata = False

    assert tracker.game_state.format_str == "PremierDraft_MSH_20260623"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Premier Draft - MSH"


def test_powered_cube_event_outranks_draft_attribute_and_command_zone():
    tracker = make_tracker()
    request = {
        "EventName": "CubeDraft_Powered_20260908",
        "Summary": {
            "DeckId": "powered-cube-deck",
            "Name": "Draft Deck",
            "Attributes": [{"name": "Format", "value": "Draft"}],
        },
        "Deck": {
            "MainDeck": [{"cardId": 105071, "quantity": 40}],
            "CommandZone": [],
        },
    }
    line = "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parse_match_metadata(line)
    tracker._format_from_backfill = True
    tracker._set_active_deck_from_candidate(
        {
            "deck_id": "later-edited-deck",
            "deck_name": "Later Edited Deck",
            "trusted_active": True,
            "format_attr": "Draft",
        }
    )
    tracker._update_format_from_game_state(
        {"zones": [{"type": "ZoneType_Command", "objectInstanceIds": [801]}]}
    )

    assert tracker.game_state.format_str == "CubeDraft_Powered_20260908"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Powered Cube"


def test_unknown_event_set_deck_id_outranks_hints_and_is_humanized():
    tracker = make_tracker()
    request = {
        "EventName": "FutureChaos_Event_20270101",
        "Summary": {
            "DeckId": "future-event-deck",
            "Name": "Event Deck",
            "Attributes": [{"name": "Format", "value": "Draft"}],
        },
        "Deck": {
            "MainDeck": [{"cardId": 105071, "quantity": 40}],
            "CommandZone": [],
        },
    }
    line = "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parse_match_metadata(line)
    tracker._update_format_from_game_state(
        {"zones": [{"type": "ZoneType_Command", "objectInstanceIds": [801]}]}
    )

    assert tracker.game_state.format_str == "FutureChaos_Event_20270101"
    assert tracker.game_state.authoritative_event_id == "FutureChaos_Event_20270101"
    assert tracker._friendly_format_label() == "Future Chaos Event"
    assert not tracker._is_brawl_format()


def test_unknown_match_room_event_id_is_authoritative_without_reserved_players():
    tracker = make_tracker()
    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "gameRoomConfig": {
                            "matchId": "future-match",
                            "eventId": "NewShowcase_20270214",
                            "eventType": "GenericEvent",
                            "reservedPlayers": [],
                        }
                    }
                }
            }
        )
    )

    assert tracker.game_state.format_str == "NewShowcase_20270214"
    assert tracker.game_state.authoritative_event_id == "NewShowcase_20270214"
    assert tracker._friendly_format_label() == "New Showcase"


def test_unknown_deck_upsert_event_remains_a_hint():
    tracker = make_tracker()
    request = {
        "EventName": "FutureChaos_Event_20270101",
        "Summary": {
            "DeckId": "edited-deck",
            "Name": "Edited Deck",
            "Attributes": [{"name": "Format", "value": "Standard"}],
        },
        "Deck": {"MainDeck": [{"cardId": 105071, "quantity": 60}]},
    }
    line = "[UnityCrossThreadLogger]==> DeckUpsertDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parse_match_metadata(line)

    assert tracker.game_state.format_str == "Standard"
    assert tracker.game_state.authoritative_event_id is None


def test_incoming_unknown_event_set_v3_response_remains_a_hint():
    tracker = make_tracker()
    payload = {
        "InternalEventName": "FutureChaos_Event_20270101",
        "CourseDeckSummary": {
            "DeckId": "listed-deck",
            "Name": "Listed Deck",
            "Attributes": [{"name": "Format", "value": "Standard"}],
        },
        "CourseDeck": {"MainDeck": [{"cardId": 105071, "quantity": 60}]},
    }

    tracker._parse_match_metadata(
        "[UnityCrossThreadLogger]<== EventSetDeckV3 " + json.dumps(payload)
    )

    assert tracker.game_state.format_str == "Standard"
    assert tracker.game_state.authoritative_event_id is None


def test_match_persists_only_the_authoritative_event_as_queue_metadata():
    tracker = make_tracker()
    tracker.game_state.format_str = "FutureChaos_Event_20270101"
    tracker.game_state.authoritative_event_id = "FutureChaos_Event_20270101"
    tracker.game_state.player_deck_event_name = "StaleEditedDeckEvent_20261201"
    conn = sqlite3.connect(":memory:")
    AnalyticsStore.ensure_schema(conn)

    tracker._upsert_match_analytics(
        conn,
        "future-match",
        "2027-01-01T12:00:00",
        "2027-01-01T12:05:00",
        None,
    )

    row = conn.execute(
        "select format, queue, event_name from matches where id = 'future-match'"
    ).fetchone()
    conn.close()
    assert row == (
        "FutureChaos_Event_20270101",
        "FutureChaos_Event_20270101",
        "FutureChaos_Event_20270101",
    )


def test_midweek_brawl_event_set_deck_v3_keeps_midweek_brawl_format():
    tracker = make_tracker()
    request = {
        "EventName": "MWM_Brawl_20260623",
        "Summary": {
            "DeckId": "eb229407-184c-443e-9ec8-572e8ad7296d",
            "Name": "Tifa - MWM",
            "Attributes": [{"name": "Format", "value": "HistoricBrawl"}],
        },
        "Deck": {
            "MainDeck": [{"cardId": 82394, "quantity": 36}],
            "CommandZone": [{"cardId": 96074, "quantity": 1}],
        },
    }
    line = "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps(
        {"id": "abc", "request": json.dumps(request)}
    )

    tracker._parsing_backfilled_metadata = True
    try:
        tracker._parse_match_metadata(line, from_backfill=True)
    finally:
        tracker._parsing_backfilled_metadata = False

    assert tracker.game_state.format_str == "MWM_Brawl_20260623"
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker._friendly_format_label() == "Midweek Magic - Brawl"


def test_midweek_command_zone_payload_does_not_infer_historic_brawl():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.format_str = "MWM_SlowStart_20260602"
    tracker.game_state.player_deck_event_name = "MWM_SlowStart_20260602"

    tracker._update_format_from_game_state(
        {
            "zones": [
                {"type": "ZoneType_Command", "objectInstanceIds": [801]},
            ],
            "gameObjects": [
                {
                    "instanceId": 801,
                    "grpId": 100610,
                    "type": "GameObjectType_Card",
                    "ownerSeatId": 1,
                },
            ],
        }
    )

    assert tracker.game_state.format_str == "MWM_SlowStart_20260602"
    assert not tracker._is_brawl_format()
    assert tracker._friendly_format_label() == "Midweek Magic - Slow Start"


def test_explicit_active_standard_deck_is_not_overridden_by_stale_brawl_courses():
    tracker = make_tracker()
    tracker.game_state.player_commanders = ["Nahiri, Storm of Stone"]
    tracker._parse_match_metadata(
        '[UnityCrossThreadLogger]<== EventSetDeckV2 {"CourseId":"703c87ae","InternalEventName":"Play","CurrentModule":"CreateMatch","CourseDeckSummary":{"DeckId":"16225358-69d8-45c8-875a-726e19b02004","Name":"Niv-Mizzet (Malone)","Attributes":[{"name":"Format","value":"Standard"}]},"CourseDeck":{"MainDeck":[{"cardId":87237,"quantity":4},{"cardId":100546,"quantity":4}],"CommandZone":[]}}'
    )
    tracker._parse_match_metadata(
        json.dumps(
            {
                "Courses": [
                    {
                        "InternalEventName": "Play_Brawl_Historic",
                        "CurrentModule": "Complete",
                        "CourseDeckSummary": {
                            "DeckId": "156c02e3-3968-4d79-9fc7-a3ac28954542",
                            "Name": "achievement deck",
                            "Attributes": [{"name": "Format", "value": "HistoricBrawl"}],
                        },
                        "CourseDeck": {
                            "MainDeck": [{"cardId": 82393, "quantity": 40}],
                            "CommandZone": [{"cardId": 69684, "quantity": 1}],
                        },
                    }
                ]
            }
        )
    )

    assert tracker.game_state.player_deck_name == "Niv-Mizzet (Malone)"
    assert tracker.game_state.player_deck_id == "16225358-69d8-45c8-875a-726e19b02004"
    assert tracker.game_state.format_str == "Standard"
    assert tracker.game_state.player_commanders == []


def test_game_start_clears_stale_locked_brawl_candidate():
    tracker = make_tracker()
    tracker._active_deck_candidate_key = "156c02e3-3968-4d79-9fc7-a3ac28954542"
    tracker._process_line(json.dumps({"gameInfo": {"mulliganType": "MulliganType_London"}}))

    tracker._process_line(
        json.dumps(
            {
                "Courses": [
                    {
                        "InternalEventName": "Play_Brawl_Historic",
                        "CurrentModule": "Complete",
                        "CourseDeckSummary": {
                            "DeckId": "156c02e3-3968-4d79-9fc7-a3ac28954542",
                            "Name": "achievement deck",
                            "Attributes": [{"name": "Format", "value": "HistoricBrawl"}],
                        },
                        "CourseDeck": {"CommandZone": [{"cardId": 69684, "quantity": 1}]},
                    },
                    {
                        "InternalEventName": "Play",
                        "CurrentModule": "Complete",
                        "CourseDeckSummary": {
                            "DeckId": "2750dcd2-4ca1-4731-ae79-3b394befe7f4",
                            "Name": "Mono-Black Demons (TMNT Ash)",
                            "Attributes": [
                                {"name": "Format", "value": "TraditionalStandard"},
                                {
                                    "name": "LastPlayed",
                                    "value": '"2026-03-23T23:28:24.034312-04:00"',
                                },
                            ],
                        },
                        "CourseDeck": {"CommandZone": []},
                    },
                ]
            }
        )
    )

    assert tracker._active_deck_candidate_key is None
    assert tracker.game_state.player_deck_name is None
    assert tracker.game_state.player_commanders == []


def test_game_summary_prints_match_stats_section(capsys):
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 9
    tracker.game_state.turns_taken_by_seat = {1: {1, 3, 5, 7, 9}, 2: {2, 4, 6, 8}}
    tracker.game_state.player_deck_total_cards = 60
    tracker.game_state.observed_starting_deck_total_by_seat = {1: 60, 2: 60}
    tracker.game_state.match_stats[1].update(
        {
            "attacks": 3,
            "attacking_creatures": 5,
            "attackers_lost": 1,
            "blocking_creatures": 2,
            "blockers_lost": 1,
            "total_damage": 14,
            "damage_to_permanents": 5,
            "life_lost": 9,
            "life_gain": 4,
            "self_damage": 2,
            "life_paid": 3,
            "cards_drawn": 3,
            "cards_discarded": 1,
            "cards_milled": 4,
            "cards_exiled": 2,
        }
    )
    tracker.game_state.match_stats[2].update(
        {
            "attacks": 2,
            "attacking_creatures": 3,
            "attackers_lost": 2,
            "blocking_creatures": 1,
            "blockers_lost": 1,
            "total_damage": 9,
            "life_lost": 14,
            "life_gain": 1,
            "self_damage": 0,
            "cards_drawn": 2,
            "cards_discarded": 2,
            "cards_milled": 6,
            "cards_exiled": 1,
        }
    )

    tracker._print_game_summary()
    out = capsys.readouterr().out

    assert "MATCH STATS" in out
    assert "Total Turns: 9" in out
    assert "Turns: You 5, Opponent 4" in out
    assert "Your deck total: 60" in out
    assert "Opponent deck total (estimated): 60" in out
    assert "Combat: 3 attack step(s), 5 attacking creature(s), 1 attacker(s) lost" in out
    assert "Defense: 2 blocker(s), 1 blocker(s) lost" in out
    assert (
        "Damage/Life: 14 damage dealt, 5 to creatures/planeswalkers, 9 life lost, "
        "2 self-damage, 3 life paid, 4 life gained"
    ) in out
    assert "Cards: 0 played, 3 drawn, 1 discarded, 4 milled, 2 exiled" in out


def test_game_summary_persists_normalized_sqlite_analytics(capsys, tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.session_start_time = datetime(2026, 4, 20, 12, 0, 0)
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.first_player_seat = 1
    tracker.game_state.turn_number = 8
    tracker.game_state.turns_taken_by_seat = {1: {1, 3, 5, 7}, 2: {2, 4, 6, 8}}
    tracker.game_state.player_life = 12
    tracker.game_state.opponent_life = 0
    tracker.game_state.game_start_time = datetime(2026, 4, 22, 12, 0, 0)
    tracker.game_state.game_end_time = datetime(2026, 4, 22, 12, 7, 30)
    tracker.game_state.winner_seat = 1
    tracker.game_state.completed_turns = [
        {
            "turn_number": 1,
            "seat_id": 1,
            "started_at": datetime(2026, 4, 22, 12, 0, 0),
            "ended_at": datetime(2026, 4, 22, 12, 0, 45),
            "duration_seconds": 45,
        },
        {
            "turn_number": 2,
            "seat_id": 2,
            "started_at": datetime(2026, 4, 22, 12, 0, 45),
            "ended_at": datetime(2026, 4, 22, 12, 1, 15),
            "duration_seconds": 30,
        },
    ]
    tracker.game_state.turn_time_seconds_by_seat = {1: 45, 2: 30}
    tracker.game_state.player_display_name = "Tester"
    tracker.game_state.opponent_display_name = "Arena Opponent"
    tracker.game_state.player_deck_name = "Dimir Tests"
    tracker.game_state.player_deck_id = "deck-123"
    tracker.game_state.player_deck_total_cards = 60
    tracker.game_state.starting_hand = [
        "Restless Reef",
        "Likeness Looter",
        "Darkslick Shores",
        "Swamp",
        "Torch the Tower",
        "Island",
        "Island",
    ]
    tracker.game_state.starting_hand_events = [
        CardEvent("Restless Reef", "player", card_type_category="Land"),
        CardEvent("Likeness Looter", "player", card_type_category="Creature"),
        CardEvent("Darkslick Shores", "player", card_type_category="Land"),
        CardEvent("Swamp", "player", card_type_category="Land"),
        CardEvent("Torch the Tower", "player", card_type_category="Instant"),
        CardEvent("Island", "player", card_type_category="Land"),
        CardEvent("Island", "player", card_type_category="Land"),
    ]
    tracker.game_state.observed_starting_deck_total_by_seat = {1: 60, 2: 60}
    tracker.game_state.match_stats[1].update(
        {
            "attacks": 2,
            "attacking_creatures": 5,
            "total_damage": 20,
            "cards_drawn": 4,
            "cards_discarded": 1,
            "cards_milled": 0,
        }
    )
    tracker.game_state.match_stats[2].update(
        {
            "damage_taken": 20,
            "life_lost": 20,
            "life_gain": 6,
            "cards_drawn": 8,
            "cards_discarded": 2,
            "cards_milled": 8,
        }
    )
    tracker.player_cards = [
        CardEvent("Restless Reef (Land)", "player", card_type_category="Land"),
        CardEvent("Restless Reef (Land)", "player", card_type_category="Land"),
        CardEvent("Likeness Looter (Creature 1/1)", "player", card_type_category="Creature"),
    ]
    tracker.opponent_cards = [
        CardEvent("Dreadwing Scavenger (Creature 2/2)", "opponent", card_type_category="Creature")
    ]

    tracker._print_game_summary()
    capsys.readouterr()

    with sqlite3.connect(tracker._console_db_path) as conn:
        game = conn.execute(
            "SELECT outcome, outcome_reason, duration_seconds, total_turns, player_turns, opponent_turns FROM games"
        ).fetchone()
        participants = {
            row[0]: row[1:]
            for row in conn.execute(
                """
                SELECT role, display_name, deck_name, deck_size, deck_size_source, ending_life, went_first
                FROM participants
                """
            ).fetchall()
        }
        stats = {
            row[0]: row[1:]
            for row in conn.execute(
                """
                SELECT p.role, s.damage_dealt, s.damage_taken, s.life_gained, s.cards_played,
                       s.cards_drawn, s.cards_discarded, s.cards_milled
                FROM game_participant_stats s
                JOIN participants p ON p.id = s.participant_id
                """
            ).fetchall()
        }
        cards = {
            row[0]: row[1]
            for row in conn.execute(
                "SELECT display_name, played_count FROM game_card_summary"
            ).fetchall()
        }
        opening_hand = conn.execute(
            """
            SELECT display_name, hand_position, copy_number
            FROM game_opening_hand_cards
            ORDER BY hand_position
            """
        ).fetchall()
        opening_meta = conn.execute(
            """
            SELECT opening_hand_size, mulligans
            FROM participants
            WHERE role = 'player'
            """
        ).fetchone()
        session = conn.execute(
            "SELECT games_played, wins, losses, runtime_seconds FROM tracker_sessions WHERE id = ?",
            ("test-session",),
        ).fetchone()
        console_rows = conn.execute("SELECT COUNT(*) FROM console_logs").fetchone()[0]
        turn_timings = conn.execute(
            "SELECT turn_number, seat_id, duration_seconds FROM game_turns ORDER BY turn_number"
        ).fetchall()

    assert game == ("win", "Opponent reached 0 life", 450, 8, 4, 4)
    assert participants["player"] == ("Tester", "Dimir Tests", 60, "metadata", 12, 1)
    assert participants["opponent"] == ("Arena Opponent", None, 60, "observed", 0, 0)
    assert stats["player"] == (20, 0, 0, 3, 4, 1, 0)
    assert stats["opponent"] == (0, 20, 6, 1, 8, 2, 8)
    assert cards["Restless Reef (Land)"] == 2
    assert cards["Likeness Looter (Creature 1/1)"] == 1
    assert cards["Dreadwing Scavenger (Creature 2/2)"] == 1
    assert opening_meta == (7, 0)
    assert opening_hand[0] == ("Restless Reef", 1, 1)
    assert opening_hand[-1] == ("Island", 7, 2)
    assert session == (1, 1, 0, 450)
    assert console_rows > 0
    assert turn_timings == [(1, 1, 45), (2, 2, 30)]


def test_game_core_persists_when_optional_detail_write_fails(capsys, tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 7, 22, 12, 0, 0)
    tracker.game_state.game_end_time = datetime(2026, 7, 22, 12, 3, 0)
    tracker.game_state.turns_taken_by_seat[1].add(1)

    def fail_detail(*_args):
        raise sqlite3.IntegrityError("invalid optional detail")

    tracker._persist_game_detail_analytics = fail_detail
    tracker._persist_game_analytics("win", "Opponent conceded")

    with sqlite3.connect(tracker._console_db_path) as conn:
        game = conn.execute("SELECT outcome, outcome_reason FROM games").fetchone()
        participants = conn.execute("SELECT COUNT(*) FROM participants").fetchone()[0]

    assert game == ("win", "Opponent conceded")
    assert participants == 2
    assert "could not save game details" in capsys.readouterr().out


def test_sparky_game_summary_is_not_persisted_to_sqlite(capsys, tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.session_start_time = datetime(2026, 7, 4, 0, 0, 0)
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 7, 4, 0, 28, 38)
    tracker.game_state.game_end_time = datetime(2026, 7, 4, 0, 31, 16)
    tracker.game_state.winner_seat = 1
    tracker.game_state.player_display_name = "Tapps"
    tracker.game_state.opponent_display_name = "Sparky"
    tracker.game_state.format_str = "AIBotMatch_Rebalanced"

    tracker._print_game_summary()
    capsys.readouterr()

    with sqlite3.connect(tracker._console_db_path) as conn:

        def table_count(table_name):
            exists = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                (table_name,),
            ).fetchone()
            if not exists:
                return 0
            return conn.execute(f"SELECT COUNT(*) FROM {table_name}").fetchone()[0]

        game_count = table_count("games")
        match_count = table_count("matches")
        participant_count = table_count("participants")
        console_count = table_count("console_logs")

    assert game_count == 0
    assert match_count == 0
    assert participant_count == 0
    assert console_count == 0


def test_game_summary_persists_brawl_starting_life(capsys, tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.session_start_time = datetime(2026, 6, 23, 20, 0, 0)
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker.game_state.format_str = "Brawl"
    tracker.game_state.turns_taken_by_seat[1].add(1)
    tracker.game_state.player_life = 15
    tracker.game_state.opponent_life = 20
    tracker.game_state.game_start_time = datetime(2026, 6, 23, 20, 40, 0)
    tracker.game_state.game_end_time = datetime(2026, 6, 23, 20, 45, 0)
    tracker.game_state.winner_seat = 1

    tracker._print_game_summary()
    capsys.readouterr()

    with sqlite3.connect(tracker._console_db_path) as conn:
        rows = conn.execute("SELECT role, starting_life FROM participants ORDER BY role").fetchall()

    assert rows == [("opponent", 25), ("player", 25)]


def test_combat_damage_labels_include_power_toughness_without_a_summary(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 6
    tracker.game_state.active_player = 2
    tracker.game_state.last_turn_announced = 6
    tracker.game_state.last_opponent_turn_number = 6
    tracker.game_state.combat_phase_active = True
    tracker.card_db.names[1001] = "Devoted Duelist"
    tracker.card_db.names[1002] = "Keen-Eyed Curator"
    attacker = {
        "instanceId": 501,
        "grpId": 1001,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
        "cardTypes": ["CardType_Creature"],
        "power": {"value": 2},
        "toughness": {"value": 1},
        "attackState": "AttackState_Attacking",
        "attackInfo": {"targetId": 1},
    }
    blocker = {
        "instanceId": 601,
        "grpId": 1002,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Creature"],
        "power": {"value": 3},
        "toughness": {"value": 3},
    }
    tracker.game_state.current_combat_attackers[501] = {
        "card_name": "Devoted Duelist",
        "power": 2,
        "toughness": 1,
        "owner_seat": 2,
        "target_id": 1,
    }

    tracker._handle_damage(
        [601],
        {
            "type": ["AnnotationType_Damage"],
            "affectorId": 501,
            "details": [{"key": "damage", "valueInt32": [4]}],
        },
        [attacker, blocker],
    )
    out = capsys.readouterr().out

    assert (
        "Combat: [Devoted Duelist (2/1)] dealt 4 damage to [Keen-Eyed Curator (3/3)] (your)" in out
    )
    # The combat line names both sides, so no summary repeats it afterwards.
    tracker.game_state.combat_phase_active = True
    tracker._update_combat_phase("Phase_Main2")
    assert "Combat Summary" not in capsys.readouterr().out


def test_life_change_from_previous_attack_stays_on_previous_turn(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 5
    tracker.game_state.active_player = 1
    tracker.game_state.last_turn_announced = 5
    tracker.game_state.last_player_turn_number = 5
    tracker.game_state.player_life = 20
    tracker.game_state.opponent_life = 20
    tracker.game_state.current_combat_attackers = {
        901: {
            "card_name": "Fear of Missing Out",
            "power": 2,
            "toughness": 3,
            "owner_seat": 1,
            "target": "opponent",
            "target_id": 2,
        }
    }

    tracker._update_game_state(
        {
            "turnInfo": {"turnNumber": 6, "activePlayer": 2},
            "players": [
                {"systemSeatNumber": 1, "lifeTotal": 20},
                {"systemSeatNumber": 2, "lifeTotal": 18},
            ],
        }
    )
    out = capsys.readouterr().out

    assert "[0:00] Opponent: lost 2 life (now 18)" in out
    assert "Turn 6 - OPPONENT'S TURN" not in out


def test_update_game_state_detects_brawl_commanders_and_infers_seat(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_commanders = ["Card100471"]
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)

    tracker._update_game_state(
        {
            "gameInfo": {"variant": "GameVariant_Brawl"},
            "deckConstraintInfo": {"minCommanderSize": 1},
            "zones": [
                {"type": "ZoneType_Command", "objectInstanceIds": [801, 802]},
            ],
            "gameObjects": [
                {
                    "instanceId": 801,
                    "grpId": 100610,
                    "type": "GameObjectType_Card",
                    "ownerSeatId": 1,
                },
                {
                    "instanceId": 802,
                    "grpId": 100471,
                    "type": "GameObjectType_Card",
                    "ownerSeatId": 2,
                },
            ],
        }
    )
    out = capsys.readouterr().out

    assert tracker.game_state.format_str == "Brawl"
    assert tracker.game_state.player_seat_id == 2
    assert tracker.game_state.opponent_seat_id == 1
    assert tracker.game_state.player_commanders == ["Card100471"]
    assert tracker.game_state.opponent_commanders == ["Card100610"]
    assert "Your Commander: Card100471" in out
    assert "Opponent Commander: Card100610" in out


def test_brawl_initial_life_totals_seed_without_life_gain(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.game_start_time = datetime(2026, 6, 23, 20, 40, 39)
    tracker.game_state.format_str = "MWM_Brawl_20260623"
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1

    tracker._update_game_state(
        {
            "turnInfo": {"turnNumber": 1, "activePlayer": 1},
            "players": [
                {"systemSeatNumber": 1, "lifeTotal": 25},
                {"systemSeatNumber": 2, "lifeTotal": 25},
            ],
        }
    )
    tracker._flush_pending_opponent_turn_header()
    out = capsys.readouterr().out

    assert "Life: You 25 - 25 Opponent" in out
    assert "gained 5 life" not in out
    assert tracker.game_state.player_life == 25
    assert tracker.game_state.opponent_life == 25


def test_update_game_state_removes_deleted_instances_from_snapshots():
    tracker = make_tracker()
    tracker.game_state.object_snapshots = {
        100: {"instanceId": 100, "grpId": 500},
        101: {"instanceId": 101, "grpId": 501},
    }
    tracker.game_state.current_combat_attackers = {100: {"card_name": "Old"}}
    tracker.game_state.attackers = [100, 101]

    tracker._update_game_state(
        {
            "diffDeletedInstanceIds": [100],
            "gameObjects": [],
        }
    )

    assert 100 not in tracker.game_state.object_snapshots
    assert 100 not in tracker.game_state.current_combat_attackers
    assert 100 not in tracker.game_state.attackers


def test_process_line_handles_later_gre_turn_message_in_same_line(capsys):
    tracker = make_tracker()

    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameStateId": 7,
                            "gameInfo": {
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_MatchComplete",
                            },
                        },
                    },
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameStateId": 8,
                            "turnInfo": {"turnNumber": 1, "activePlayer": 1},
                        },
                    },
                ]
            }
        }
    )

    tracker._check_game_start(line)

    assert tracker.game_state.in_match is True
    assert tracker.game_state.game_start_time is not None


def test_check_game_start_after_completed_match_resets_for_next_opening_hand(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.starting_hand = ["Old Card"]
    tracker.game_state.opening_hand_capture_closed = True

    line = json.dumps(
        {
            "gameStateMessage": {
                "zones": [
                    {
                        "type": "ZoneType_Hand",
                        "ownerSeatId": 1,
                        "objectInstanceIds": [31, 32, 33, 34, 35, 36, 37],
                    }
                ],
                "gameObjects": [
                    {"instanceId": 31, "grpId": 2001},
                    {"instanceId": 32, "grpId": 2002},
                    {"instanceId": 33, "grpId": 2003},
                    {"instanceId": 34, "grpId": 2004},
                    {"instanceId": 35, "grpId": 2005},
                    {"instanceId": 36, "grpId": 2006},
                    {"instanceId": 37, "grpId": 2007},
                ],
            }
        }
    )

    tracker._check_game_start(line)

    assert tracker.game_state.in_match is True
    assert tracker.game_state.match_complete is False
    assert tracker.game_state.match_type == "best_of_1"
    assert tracker.game_state.game_number == 1
    assert tracker.game_state.starting_hand == []
    assert len(tracker.game_state._hand_before_mulligan_ids) == 7


def test_update_game_state_ignores_command_zone_emblems(capsys):
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Historic Brawl"
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker.card_db.names.update(
        {
            95526: "Elspeth, Sun's Champion",
            96074: "Tifa Lockhart",
        }
    )

    tracker._update_game_state(
        {
            "gameInfo": {"variant": "GameVariant_Brawl"},
            "deckConstraintInfo": {"minCommanderSize": 1},
            "zones": [
                {"type": "ZoneType_Command", "objectInstanceIds": [237, 238, 239, 240]},
            ],
            "gameObjects": [
                {
                    "instanceId": 237,
                    "grpId": 2,
                    "type": "GameObjectType_Emblem",
                    "ownerSeatId": 1,
                    "controllerSeatId": 1,
                    "objectSourceGrpId": 106961,
                    "overlayGrpId": 2,
                },
                {
                    "instanceId": 238,
                    "grpId": 95526,
                    "type": "GameObjectType_Card",
                    "ownerSeatId": 1,
                    "controllerSeatId": 1,
                },
                {
                    "instanceId": 239,
                    "grpId": 2,
                    "type": "GameObjectType_Emblem",
                    "ownerSeatId": 2,
                    "controllerSeatId": 2,
                    "objectSourceGrpId": 106961,
                    "overlayGrpId": 2,
                },
                {
                    "instanceId": 240,
                    "grpId": 96074,
                    "type": "GameObjectType_Card",
                    "ownerSeatId": 2,
                    "controllerSeatId": 2,
                },
            ],
        }
    )
    out = capsys.readouterr().out

    assert tracker.game_state.player_commanders == ["Tifa Lockhart"]
    assert tracker.game_state.opponent_commanders == ["Elspeth, Sun's Champion"]
    assert "Card #2" not in out
    assert "Your Commander: Tifa Lockhart" in out
    assert "Opponent Commander: Elspeth, Sun's Champion" in out


def test_update_game_state_does_not_infer_brawl_from_empty_command_zone():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.game_start_time = datetime(2026, 3, 10, 21, 15, 0)
    tracker.game_state.format_str = "Standard Best-of-1"
    tracker.game_state.player_commanders = ["Card2"]
    tracker.game_state.opponent_commanders = ["Card2"]

    tracker._update_game_state(
        {
            "gameInfo": {
                "variant": "GameVariant_Normal",
                "deckConstraintInfo": {
                    "minDeckSize": 60,
                    "maxDeckSize": 250,
                    "maxSideboardSize": 15,
                },
            },
            "zones": [
                {"type": "ZoneType_Command", "objectInstanceIds": []},
            ],
            "gameObjects": [],
        }
    )

    assert tracker.game_state.format_str == "Standard Best-of-1"
    assert tracker.game_state.player_commanders == []
    assert tracker.game_state.opponent_commanders == []


def test_capture_opening_hand_finalizes_keep_seven_on_turn_start():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    pre_turn = {
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [31, 32, 33, 34, 35, 36, 37],
            }
        ],
        "gameObjects": [
            {"instanceId": 31, "grpId": 2001},
            {"instanceId": 32, "grpId": 2002},
            {"instanceId": 33, "grpId": 2003},
            {"instanceId": 34, "grpId": 2004},
            {"instanceId": 35, "grpId": 2005},
            {"instanceId": 36, "grpId": 2006},
            {"instanceId": 37, "grpId": 2007},
        ],
    }
    tracker._capture_opening_hand(pre_turn)
    assert tracker.game_state.starting_hand == []

    turn_one = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 1},
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [31, 32, 33, 34, 35, 36, 37],
            }
        ],
        "gameObjects": pre_turn["gameObjects"],
    }
    tracker._capture_opening_hand(turn_one)

    assert len(tracker.game_state.starting_hand) == 7
    assert tracker.game_state.mulligan_count == 0


def test_accept_hand_finalizes_cached_seven_card_mulligan_prompt_hand():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.opening_mulligan_prompt_seen = True

    prompt_data = {
        "turnInfo": {"activePlayer": 1, "decisionPlayer": 1},
        "players": [
            {"systemSeatNumber": 1, "pendingMessageType": "ClientMessageType_MulliganResp"},
            {"systemSeatNumber": 2, "pendingMessageType": "ClientMessageType_MulliganResp"},
        ],
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [31, 32, 33, 34, 35, 36, 37],
            },
        ],
        "gameObjects": [
            {"instanceId": 31, "grpId": 2001},
            {"instanceId": 32, "grpId": 2002},
            {"instanceId": 33, "grpId": 2003},
            {"instanceId": 34, "grpId": 2004},
            {"instanceId": 35, "grpId": 2005},
            {"instanceId": 36, "grpId": 2006},
            {"instanceId": 37, "grpId": 2007},
        ],
        "annotations": [{"type": ["AnnotationType_NewTurnStarted"], "affectedIds": [1]}],
    }

    tracker._capture_opening_hand(prompt_data)
    assert tracker.game_state.starting_hand == []
    assert len(tracker.game_state._hand_before_mulligan_ids) == 7

    tracker._handle_client_gre_payload(
        {
            "data": {
                "type": "ClientMessageType_MulliganResp",
                "mulliganResp": {"decision": "MulliganOption_AcceptHand"},
            }
        }
    )

    assert len(tracker.game_state.starting_hand) == 7
    assert tracker.game_state.initial_hand_size == 7
    assert tracker.game_state.mulligan_count == 0
    assert tracker.game_state.opening_hand_capture_closed is True


def test_capture_opening_hand_finalizes_cached_seven_when_gameplay_starts_without_keep_response():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.opening_mulligan_prompt_seen = True

    prompt_data = {
        "turnInfo": {"activePlayer": 1, "decisionPlayer": 1},
        "players": [
            {"systemSeatNumber": 1, "pendingMessageType": "ClientMessageType_MulliganResp"},
            {"systemSeatNumber": 2, "pendingMessageType": "ClientMessageType_MulliganResp"},
        ],
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [31, 32, 33, 34, 35, 36, 37],
            },
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 2,
                "objectInstanceIds": [41, 42, 43, 44, 45, 46, 47],
            },
        ],
        "gameObjects": [
            {"instanceId": 31, "grpId": 2001},
            {"instanceId": 32, "grpId": 2002},
            {"instanceId": 33, "grpId": 2003},
            {"instanceId": 34, "grpId": 2004},
            {"instanceId": 35, "grpId": 2005},
            {"instanceId": 36, "grpId": 2006},
            {"instanceId": 37, "grpId": 2007},
        ],
    }
    tracker._capture_opening_hand(prompt_data)

    assert tracker.game_state.starting_hand == []
    assert len(tracker.game_state._hand_before_mulligan_ids) == 7

    gameplay_data = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 1},
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [31, 32, 33, 34, 35, 36],
            },
        ],
        "gameObjects": [
            {"instanceId": 31, "grpId": 2001},
            {"instanceId": 32, "grpId": 2002},
            {"instanceId": 33, "grpId": 2003},
            {"instanceId": 34, "grpId": 2004},
            {"instanceId": 35, "grpId": 2005},
            {"instanceId": 36, "grpId": 2006},
            {"instanceId": 999, "grpId": 2010},
        ],
        "annotations": [
            {
                "type": ["AnnotationType_ZoneTransfer"],
                "affectedIds": [999],
                "details": [{"key": "category", "valueString": ["PlayLand"]}],
            }
        ],
    }
    tracker._capture_opening_hand(gameplay_data)

    assert len(tracker.game_state.starting_hand) == 7
    assert tracker.game_state.initial_hand_size == 7
    assert tracker.game_state.mulligan_count == 0
    assert tracker.game_state.opening_hand_capture_closed is True


def test_reset_new_game_tracking_clears_previous_opening_hand_state():
    tracker = make_tracker()
    tracker.game_state.starting_hand = ["Old Card"]
    tracker.game_state.starting_hand_events = [CardEvent("Old Card", "player")]
    tracker.game_state.initial_hand_size = 7
    tracker.game_state.mulligan_count = 1
    tracker.game_state._hand_before_mulligan = ["Cached Old Card"]
    tracker.game_state._hand_before_mulligan_ids = [123]
    tracker.game_state._hand_before_mulligan_instance_ids = [456]
    tracker.game_state._hand_before_mulligan_events = [CardEvent("Cached Old Card", "player")]
    tracker.game_state.opening_hand_capture_closed = True
    tracker.game_state.opening_keep_confirmed = True
    tracker.game_state.opening_select_n_ids = [456]
    tracker.game_state.explicit_mulligan_count = 1

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=True)

    assert tracker.game_state.starting_hand == []
    assert tracker.game_state.starting_hand_events == []
    assert tracker.game_state.initial_hand_size == 7
    assert tracker.game_state.mulligan_count == 0
    assert tracker.game_state._hand_before_mulligan == []
    assert tracker.game_state._hand_before_mulligan_ids == []
    assert tracker.game_state._hand_before_mulligan_instance_ids == []
    assert tracker.game_state._hand_before_mulligan_events == []
    assert tracker.game_state.opening_hand_capture_closed is False
    assert tracker.game_state.opening_keep_confirmed is False
    assert tracker.game_state.opening_select_n_ids == []
    assert tracker.game_state.explicit_mulligan_count == 0


def test_capture_opening_hand_corrects_stale_seat_from_visible_hand():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 1

    data = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 1},
        "players": [{"systemSeatNumber": 1}, {"systemSeatNumber": 2}],
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [101, 102, 103, 104, 105, 106, 107],
            },
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 2,
                "objectInstanceIds": [201, 202, 203, 204, 205, 206, 207],
            },
        ],
        "gameObjects": [
            {"instanceId": 201, "grpId": 2201},
            {"instanceId": 202, "grpId": 2202},
            {"instanceId": 203, "grpId": 2203},
            {"instanceId": 204, "grpId": 2204},
            {"instanceId": 205, "grpId": 2205},
            {"instanceId": 206, "grpId": 2206},
            {"instanceId": 207, "grpId": 2207},
        ],
    }

    tracker._capture_opening_hand(data)

    assert tracker.game_state.player_seat_id == 2
    assert tracker.game_state.opponent_seat_id == 1
    assert len(tracker.game_state.starting_hand) == 7


def test_capture_opening_hand_uses_snapshot_fallback_for_partial_diff():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 1
    tracker.game_state.object_snapshots = {
        101: {"instanceId": 101, "grpId": 3001},
        102: {"instanceId": 102, "grpId": 3002},
        103: {"instanceId": 103, "grpId": 3003},
        104: {"instanceId": 104, "grpId": 3004},
        105: {"instanceId": 105, "grpId": 3005},
        106: {"instanceId": 106, "grpId": 3006},
    }

    # gameObjects diff only includes one hand object, but zone has all 6.
    data = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 2},
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [101, 102, 103, 104, 105, 106],
            }
        ],
        "gameObjects": [{"instanceId": 101, "grpId": 3001}],
    }
    tracker._capture_opening_hand(data)

    assert len(tracker.game_state.starting_hand) == 6
    assert tracker.game_state.mulligan_count == 1


def test_capture_opening_hand_counts_one_london_mulligan_with_two_sevens_then_six():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    first_seven = {
        "zones": [
            {"type": "ZoneType_Hand", "ownerSeatId": 1, "objectInstanceIds": [1, 2, 3, 4, 5, 6, 7]}
        ],
        "gameObjects": [
            {"instanceId": 1, "grpId": 4001},
            {"instanceId": 2, "grpId": 4002},
            {"instanceId": 3, "grpId": 4003},
            {"instanceId": 4, "grpId": 4004},
            {"instanceId": 5, "grpId": 4005},
            {"instanceId": 6, "grpId": 4006},
            {"instanceId": 7, "grpId": 4007},
        ],
    }
    tracker._capture_opening_hand(first_seven)
    assert tracker.game_state.mulligan_count == 0
    assert tracker.game_state.starting_hand == []

    second_seven = {
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [11, 12, 13, 14, 15, 16, 17],
            }
        ],
        "gameObjects": [
            {"instanceId": 11, "grpId": 4101},
            {"instanceId": 12, "grpId": 4102},
            {"instanceId": 13, "grpId": 4103},
            {"instanceId": 14, "grpId": 4104},
            {"instanceId": 15, "grpId": 4105},
            {"instanceId": 16, "grpId": 4106},
            {"instanceId": 17, "grpId": 4107},
        ],
    }
    tracker._capture_opening_hand(second_seven)
    assert tracker.game_state.mulligan_count == 1
    assert tracker.game_state.starting_hand == []

    keep_six = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 2},
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [11, 12, 13, 14, 15, 16],
            }
        ],
        "gameObjects": [
            {"instanceId": 11, "grpId": 4101},
            {"instanceId": 12, "grpId": 4102},
            {"instanceId": 13, "grpId": 4103},
            {"instanceId": 14, "grpId": 4104},
            {"instanceId": 15, "grpId": 4105},
            {"instanceId": 16, "grpId": 4106},
        ],
    }
    tracker._capture_opening_hand(keep_six)

    assert len(tracker.game_state.starting_hand) == 6
    assert tracker.game_state.mulligan_count == 1
    assert tracker.session_total_mulligans == 1


def test_london_mulligan_bottom_selection_finalizes_six_card_starting_hand():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.card_db.names.update(
        {
            6001: "Gloomlake Verge",
            6002: "Tinybones Joins Up",
            6003: "Kaito, Bane of Nightmares",
            6004: "Fear of Isolation",
            6005: "Stormchaser's Talent",
            6006: "Stormchaser's Talent",
            6007: "Gloomlake Verge",
        }
    )

    tracker._handle_client_gre_payload(
        {
            "data": {
                "type": "ClientMessageType_MulliganResp",
                "mulliganResp": {"decision": "MulliganOption_Mulligan"},
            }
        }
    )
    second_seven = {
        "players": [
            {"systemSeatNumber": 1, "pendingMessageType": "ClientMessageType_MulliganResp"}
        ],
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [101, 102, 103, 104, 105, 106, 107],
            }
        ],
        "gameObjects": [
            {"instanceId": 101, "grpId": 6001},
            {"instanceId": 102, "grpId": 6002},
            {"instanceId": 103, "grpId": 6003},
            {"instanceId": 104, "grpId": 6004},
            {"instanceId": 105, "grpId": 6005},
            {"instanceId": 106, "grpId": 6006},
            {"instanceId": 107, "grpId": 6007},
        ],
    }
    tracker._capture_opening_hand(second_seven)
    tracker._handle_client_gre_payload(
        {
            "data": {
                "type": "ClientMessageType_MulliganResp",
                "mulliganResp": {"decision": "MulliganOption_AcceptHand"},
            }
        }
    )

    assert tracker.game_state.starting_hand == []
    assert tracker.game_state.opening_hand_capture_closed is False

    tracker._handle_client_gre_payload(
        {
            "data": {
                "type": "ClientMessageType_SelectNResp",
                "selectNResp": {"selectedObjectIds": [103]},
            }
        }
    )

    assert tracker.game_state.starting_hand == [
        "Gloomlake Verge",
        "Tinybones Joins Up",
        "Fear of Isolation",
        "Stormchaser's Talent",
        "Stormchaser's Talent",
        "Gloomlake Verge",
    ]
    assert "Kaito, Bane of Nightmares" not in tracker.game_state.starting_hand
    assert tracker.game_state.initial_hand_size == 6
    assert tracker.game_state.mulligan_count == 1
    assert tracker.game_state.opening_hand_capture_closed is True


def test_capture_opening_hand_ignores_post_action_hand_six_without_mulligan_prompt():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2

    post_land_data = {
        "turnInfo": {"turnNumber": 1, "activePlayer": 1, "phase": "Phase_Main1"},
        "zones": [
            {
                "type": "ZoneType_Hand",
                "ownerSeatId": 1,
                "objectInstanceIds": [71, 72, 73, 74, 75, 76],
            }
        ],
        "gameObjects": [
            {"instanceId": 71, "grpId": 5001},
            {"instanceId": 72, "grpId": 5002},
            {"instanceId": 73, "grpId": 5003},
            {"instanceId": 74, "grpId": 5004},
            {"instanceId": 75, "grpId": 5005},
            {"instanceId": 76, "grpId": 5006},
        ],
        "annotations": [
            {
                "type": ["AnnotationType_ZoneTransfer"],
                "affectedIds": [999],
                "details": [{"key": "category", "valueString": ["PlayLand"]}],
            }
        ],
    }

    tracker._capture_opening_hand(post_land_data)

    assert tracker.game_state.starting_hand == []
    assert tracker.game_state.mulligan_count == 0
    assert tracker.game_state.opening_hand_capture_closed is True


def _bo3_game_state_line(match_id: str, game_number: int, turn_number: int = 1) -> str:
    """Build a GRE line whose gameStateMessage carries Arena gameInfo + turn 1."""
    return json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "matchID": match_id,
                                "gameNumber": game_number,
                                "matchWinCondition": "MatchWinCondition_Best2of3",
                            },
                            "turnInfo": {"turnNumber": turn_number},
                        },
                    }
                ]
            }
        }
    )


def test_capture_arena_game_info_sets_match_identity():
    tracker = make_tracker()
    tracker.game_state.in_match = True

    tracker._capture_arena_game_info(
        {
            "gameInfo": {
                "matchID": "arena-uuid-1",
                "gameNumber": 2,
                "matchWinCondition": "MatchWinCondition_Best2of3",
            }
        }
    )

    assert tracker.game_state.arena_match_id == "arena-uuid-1"
    assert tracker.game_state.match_type == "best_of_3"
    assert tracker.game_state.game_number == 2


def test_capture_arena_game_info_frozen_after_match_complete():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.game_number = 1

    tracker._capture_arena_game_info({"gameInfo": {"matchID": "arena-uuid-2", "gameNumber": 2}})

    assert tracker.game_state.arena_match_id == "arena-uuid-1"
    assert tracker.game_state.game_number == 1


def test_same_arena_match_id_continues_bo3_despite_heuristic(tmp_path, capsys):
    """Same Arena match UUID at a new game start means Bo3 game 2 — even when
    the event-name heuristic wrongly concluded the match was best-of-1."""
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.match_type = "best_of_1"  # flaky heuristic got it wrong
    tracker.game_state.game_number = 1
    tracker.game_state.format_str = "Traditional_Historic_Play"
    tracker.game_state.opponent_display_name = "BgameNWO21"
    tracker.game_state.arena_match_id = "arena-uuid-1"

    tracker._check_game_start(_bo3_game_state_line("arena-uuid-1", game_number=2))

    assert tracker.game_state.in_match
    assert tracker.game_state.match_type == "best_of_3"
    assert tracker.game_state.game_number == 2
    assert tracker.game_state.arena_match_id == "arena-uuid-1"
    # Match-scoped identity survives the per-game reset.
    assert tracker.game_state.format_str == "Traditional_Historic_Play"
    assert tracker.game_state.opponent_display_name == "BgameNWO21"
    assert len(tracker.match_games) == 1
    assert "GAME 2 STARTING" in capsys.readouterr().out


def test_different_arena_match_id_starts_new_match_despite_bo3_heuristic(tmp_path):
    """A different Arena match UUID is a brand-new match, never Bo3 game 2 —
    even when the heuristic still thinks the old Bo3 match is continuing."""
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.match_type = "best_of_3"
    tracker.game_state.game_number = 2
    tracker.game_state.opponent_display_name = "BgameNWO21"
    tracker.game_state.arena_match_id = "arena-uuid-1"

    tracker._check_game_start(_bo3_game_state_line("arena-uuid-2", game_number=1))

    assert tracker.game_state.in_match
    assert tracker.game_state.game_number == 1
    assert tracker.match_games == []
    assert tracker.game_state.opponent_display_name is None


def test_room_event_for_next_match_does_not_stomp_completed_game():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_display_name = "MaxKirgan"
    tracker.game_state.opponent_display_name = "BgameNWO21"

    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "gameRoomConfig": {
                            "matchId": "arena-uuid-2",
                            "reservedPlayers": [
                                {"systemSeatId": 1, "playerName": "MaxKirgan"},
                                {"systemSeatId": 2, "playerName": "Yamato10"},
                            ],
                        }
                    }
                }
            }
        )
    )

    assert tracker.game_state.opponent_display_name == "BgameNWO21"


def test_room_event_for_same_match_still_applies_when_complete():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_display_name = "MaxKirgan"

    tracker._parse_match_metadata(
        json.dumps(
            {
                "matchGameRoomStateChangedEvent": {
                    "gameRoomInfo": {
                        "gameRoomConfig": {
                            "matchId": "arena-uuid-1",
                            "reservedPlayers": [
                                {"systemSeatId": 1, "playerName": "MaxKirgan"},
                                {"systemSeatId": 2, "playerName": "BgameNWO21"},
                            ],
                        }
                    }
                }
            }
        )
    )

    assert tracker.game_state.opponent_display_name == "BgameNWO21"


def test_current_match_ordinal_pinned_by_arena_match_id():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.match_type = "best_of_3"
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.game_number = 1
    tracker.session_games_played = 0

    assert tracker._current_match_ordinal() == 1

    # Later game of the same match: even if the heuristic inputs drift (game
    # number lost in a reset), the pinned ordinal keeps the match id stable.
    tracker.session_games_played = 1
    tracker.game_state.game_number = 1
    assert tracker._current_match_ordinal() == 1

    # A different Arena match gets its own ordinal.
    tracker.game_state.arena_match_id = "arena-uuid-2"
    tracker.game_state.match_type = "best_of_1"
    tracker.session_games_played = 2
    assert tracker._current_match_ordinal() == 3


def test_bo3_match_continues_only_while_undecided():
    tracker = make_tracker()
    tracker.game_state.match_type = "best_of_3"
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.player_seat_id = 1
    tracker.game_state.winner_seat = 1

    # 1-0: undecided.
    assert tracker._bo3_match_continues() is True

    # 2-0: decided.
    tracker.match_games = [{"game_number": 1, "winner": 1}]
    assert tracker._bo3_match_continues() is False

    # 1-1: undecided.
    tracker.match_games = [{"game_number": 1, "winner": 2}]
    assert tracker._bo3_match_continues() is True

    # Arena declared the match over (e.g. opponent conceded the match).
    tracker.game_state.arena_match_over = True
    assert tracker._bo3_match_continues() is False
    tracker.game_state.arena_match_over = False

    # Without Arena's match UUID legacy behavior applies (no freeze).
    tracker.game_state.arena_match_id = None
    assert tracker._bo3_match_continues() is False

    # Bo1 never freezes.
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.match_type = "best_of_1"
    assert tracker._bo3_match_continues() is False


def test_game_summary_freezes_state_while_bo3_match_undecided(tmp_path):
    """A mid-Bo3 game summary must NOT reset state: the next game may arrive
    in a later read batch and needs the match identity intact."""
    tracker = make_tracker()
    tracker._console_db_path = None
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.match_type = "best_of_3"
    tracker.game_state.game_number = 1
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.format_str = "Traditional_Historic_Play"
    tracker.game_state.opponent_display_name = "BgameNWO21"
    tracker.game_state.player_seat_id = 1
    tracker.game_state.winner_seat = 1
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)

    tracker._print_game_summary()

    assert tracker.game_state.in_match
    assert tracker.game_state.match_complete
    assert tracker.game_state.arena_match_id == "arena-uuid-1"
    assert tracker.game_state.opponent_display_name == "BgameNWO21"

    # Deciding game of the match: normal reset happens.
    tracker.match_games = [{"game_number": 1, "winner": 1}]
    tracker.game_state.game_number = 2
    tracker._print_game_summary()
    assert not tracker.game_state.in_match
    assert tracker.game_state.arena_match_id is None


def test_new_match_clears_previous_match_games(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker.match_games = [{"game_number": 1, "winner": 1}, {"game_number": 2, "winner": 1}]

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.match_games == []


def test_completed_game_tail_packet_does_not_start_next_bo3_game(tmp_path):
    """A completed game's final full snapshot carries hand zones (reads as an
    opening hand) and its own gameInfo. It must NOT be treated as the next
    game starting — that builds a ghost game 2 from game 1's dying state."""
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker.game_state.in_match = True
    tracker.game_state.match_complete = True
    tracker.game_state.match_type = "best_of_3"
    tracker.game_state.game_number = 1
    tracker.game_state.arena_match_id = "arena-uuid-1"
    tracker.game_state.opponent_display_name = "MrTTE1"

    tail_line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "gameInfo": {
                                "matchID": "arena-uuid-1",
                                "gameNumber": 1,
                                "stage": "GameStage_GameOver",
                                "matchState": "MatchState_GameComplete",
                            },
                            "turnInfo": {"turnNumber": 9},
                            "zones": [{"type": "ZoneType_Hand", "objectInstanceIds": [1, 2, 3]}],
                        },
                    }
                ]
            }
        }
    )
    tracker._check_game_start(tail_line)

    # Still the completed game 1, frozen and waiting for the real game 2.
    assert tracker.game_state.match_complete
    assert tracker.game_state.game_number == 1
    assert tracker.match_games == []
    assert tracker.game_state.opponent_display_name == "MrTTE1"

    # The real game 2 (gameNumber 2, turn 1) still starts normally.
    tracker._check_game_start(_bo3_game_state_line("arena-uuid-1", game_number=2))
    assert tracker.game_state.game_number == 2
    assert not tracker.game_state.match_complete
    assert len(tracker.match_games) == 1


def test_game_start_banner_reflects_arena_win_condition(tmp_path, capsys):
    """A Bo3 game whose format resolved to a Bo1-flavored queue string must
    still print (and store) Best-of-3 once Arena's win condition is seen."""
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker._pending_event_format = "Historic_Play"

    tracker._check_game_start(_bo3_game_state_line("arena-uuid-9", game_number=1))

    assert tracker.game_state.match_type == "best_of_3"
    assert tracker.game_state.arena_match_id == "arena-uuid-9"
    label = tracker._friendly_format_label("Historic_Play")
    assert label == "Historic Best-of-3 (Unranked)"


def test_sideboard_submit_line_is_not_a_mulligan_start():
    """The Bo3 sideboard SubmitDeckReq batch carries players[].mulliganCount
    and the PREVIOUS game's turnInfo. It must not read as a game start."""
    tracker = make_tracker()
    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "type": "GameStateType_Diff",
                            "players": [{"mulliganCount": 2, "systemSeatNumber": 1}],
                            "turnInfo": {"turnNumber": 19},
                        },
                    },
                    {"type": "GREMessageType_SubmitDeckReq", "submitDeckReq": {"deck": {}}},
                ]
            }
        }
    )
    assert tracker._line_indicates_live_mulligan_start(line) is False

    real_prompt = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "players": [{"pendingMessageType": "ClientMessageType_MulliganResp"}],
                            "mulliganType": "MulliganType_London",
                        },
                    }
                ]
            }
        }
    )
    assert tracker._line_indicates_live_mulligan_start(real_prompt) is True


def test_submit_deck_req_updates_pending_submitted_deck():
    """The Bo3 intermission SubmitDeckReq carries the sideboarded deck for the
    NEXT game; without capturing it, games 2+ persist the original 60."""
    tracker = make_tracker()
    tracker._pending_submitted_deck_cards = [1] * 60
    tracker._pending_submitted_sideboard_cards = [2] * 15

    tracker._capture_submitted_deck_message(
        {
            "type": "GREMessageType_SubmitDeckReq",
            "submitDeckReq": {
                "deck": {
                    "deckCards": [10] * 61,
                    "sideboardCards": [20] * 14,
                }
            },
        }
    )

    assert len(tracker._pending_submitted_deck_cards) == 61
    assert len(tracker._pending_submitted_sideboard_cards) == 14


def test_untracked_mode_reason_covers_event_name_and_sparky():
    tracker = make_tracker()

    # Jump In with an unresolved format but a telltale event name.
    tracker.game_state.format_str = "Unknown"
    tracker.game_state.player_deck_event_name = "Jump_In_MSH"
    assert tracker._untracked_mode_reason() == "Jump In"
    assert tracker._is_untracked_match()

    tracker.game_state.player_deck_event_name = "MWM_Pauper"
    assert tracker._untracked_mode_reason() == "Midweek Magic"

    tracker.game_state.player_deck_event_name = None
    tracker.game_state.format_str = "Play"
    assert tracker._untracked_mode_reason() is None
    assert not tracker._is_untracked_match()

    # Starter deck duels count — unless the opponent is Sparky.
    tracker.game_state.format_str = "Starter_Deck_Duels"
    assert tracker._untracked_mode_reason() is None
    tracker.game_state.opponent_display_name = "Sparky"
    assert tracker._untracked_mode_reason() == "practice game vs Sparky"


def test_detailed_logs_detection_and_live_warning(tmp_path, capsys):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    tracker.parser.log_path = str(log_path)

    log_path.write_text("boot\nDETAILED LOGS: DISABLED\nmore\n", encoding="utf-8")
    assert tracker._detailed_logs_enabled() is False

    log_path.write_text("boot\nDETAILED LOGS: ENABLED\nmore\n", encoding="utf-8")
    assert tracker._detailed_logs_enabled() is True

    log_path.write_text("no marker here\n", encoding="utf-8")
    assert tracker._detailed_logs_enabled() is None

    # Live watch: Arena relaunching with the setting off prints the warning.
    tracker._process_line("DETAILED LOGS: DISABLED")
    out = capsys.readouterr().out
    assert "DETAILED LOGS ARE DISABLED IN ARENA" in out
    assert "Detailed Logs (Plugin Support)" in out

    tracker._process_line("DETAILED LOGS: ENABLED")
    out = capsys.readouterr().out
    assert "ready to track" in out


def test_deck_downloader_command_resolves_from_source():
    from mtga_tracker.deck_downloader_launcher import deck_downloader_command

    command = deck_downloader_command()
    assert command is not None
    assert command[1:] == ["-m", "mtga_deck_downloader"]


def test_deck_downloader_missing_dependencies_empty_when_installed():
    from mtga_tracker.deck_downloader_launcher import missing_dependencies

    # This environment installs the tracker's full dependency set, so the
    # launcher must consider the downloader runnable.
    assert missing_dependencies() == []


def test_windows_console_command_line_survives_spaced_paths():
    """cmd.exe can't parse Popen's backslash-escaped quotes — the frozen
    'MTGA Deck Downloader.exe' path was split at its spaces and Windows said
    'deck downloader.exe is not recognized as an internal or external
    command'. The launch line must use plain quotes and the /S /C wrapper."""
    from mtga_tracker.deck_downloader_launcher import _windows_console_command_line

    line = _windows_console_command_line(
        [r"C:\Program Files\MTGA Tracker\MTGA Deck Downloader.exe"]
    )
    assert line == (
        'cmd /S /C "mode con: cols=140 lines=42 & '
        '"C:\\Program Files\\MTGA Tracker\\MTGA Deck Downloader.exe""'
    )
    assert '\\"' not in line  # no backslash-escaped quotes for cmd to choke on

    # Source runs: only the interpreter path needs quoting.
    line = _windows_console_command_line([r"C:\Python 3\python.exe", "-m", "mtga_deck_downloader"])
    assert '"C:\\Python 3\\python.exe" -m mtga_deck_downloader"' in line


def test_frozen_deck_downloader_is_the_tracker_binary_in_deck_finder_mode(monkeypatch):
    """Packaged builds ship one executable: the launcher runs the tracker
    binary itself with --deck-finder instead of looking for a second exe."""
    from mtga_tracker import deck_downloader_launcher as launcher

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", r"C:\Program Files\MTGA Tracker\MTGA Tracker.exe")
    assert launcher.deck_downloader_command() == [
        r"C:\Program Files\MTGA Tracker\MTGA Tracker.exe",
        "--deck-finder",
    ]
    line = launcher._windows_console_command_line(launcher.deck_downloader_command())
    assert line.endswith('"C:\\Program Files\\MTGA Tracker\\MTGA Tracker.exe" --deck-finder"')


def test_deck_finder_flag_runs_the_terminal_tool_instead_of_the_tracker(monkeypatch):
    from mtga_tracker import app, deck_downloader_launcher as launcher

    seen = {}

    def fake_main(argv):
        seen["argv"] = argv
        return 7

    monkeypatch.setattr("mtga_deck_downloader.__main__.main", fake_main)
    attached = []
    monkeypatch.setattr(launcher, "_attach_windows_console", lambda: attached.append(True))

    assert app.main(["--deck-finder", "--diagnose"]) == 7
    assert seen["argv"] == ["--diagnose"]
    # The console dance is Windows-only; here it must not even be attempted.
    assert attached == ([True] if sys.platform == "win32" else [])


def test_attach_windows_console_falls_back_to_a_fresh_console():
    """The launcher's cmd.exe console may already be gone by the time the
    (slow-starting) frozen binary attaches; then a new one is allocated."""
    from mtga_tracker.deck_downloader_launcher import _attach_windows_console

    class Kernel32:
        def __init__(self, attach_ok, alloc_ok):
            self.calls = []
            self.attach_ok, self.alloc_ok = attach_ok, alloc_ok

        def AttachConsole(self, pid):
            self.calls.append(("attach", pid))
            return 1 if self.attach_ok else 0

        def AllocConsole(self):
            self.calls.append(("alloc",))
            return 1 if self.alloc_ok else 0

    wired = []
    k = Kernel32(attach_ok=True, alloc_ok=True)
    assert _attach_windows_console(k, open_streams=wired.append) is True
    assert k.calls == [("attach", 0xFFFFFFFF)] and wired == [k]

    k = Kernel32(attach_ok=False, alloc_ok=True)
    wired.clear()
    assert _attach_windows_console(k, open_streams=wired.append) is True
    assert k.calls == [("attach", 0xFFFFFFFF), ("alloc",)] and wired == [k]

    k = Kernel32(attach_ok=False, alloc_ok=False)
    wired.clear()
    assert _attach_windows_console(k, open_streams=wired.append) is False
    assert wired == []


def test_stale_game_over_packet_cannot_poison_next_game_identity():
    """Arena re-sends a match's final GameOver state after the summary reset.
    Adopting its UUID outside a match made the NEXT game persist under the
    previous match's pinned ordinal — overwriting the finished game's row."""
    tracker = make_tracker()

    # Post-summary state: not in a match. A dying packet must be ignored.
    tracker.game_state.in_match = False
    tracker._capture_arena_game_info(
        {
            "gameInfo": {
                "matchID": "old-match-uuid",
                "gameNumber": 1,
                "stage": "GameStage_GameOver",
                "matchState": "MatchState_GameComplete",
            }
        }
    )
    assert tracker.game_state.arena_match_id is None

    # A live game-start packet is still captured normally.
    tracker.game_state.in_match = True
    tracker._capture_arena_game_info(
        {"gameInfo": {"matchID": "new-match-uuid", "gameNumber": 1, "stage": "GameStage_Start"}}
    )
    assert tracker.game_state.arena_match_id == "new-match-uuid"


def test_new_game_reset_clears_stale_arena_identity(tmp_path):
    tracker = make_tracker()
    log_path = tmp_path / "Player.log"
    log_path.write_text("", encoding="utf-8")
    tracker.parser.log_path = str(log_path)
    tracker.game_state.arena_match_id = "stale-uuid"
    tracker.game_state.arena_match_over = True

    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.game_state.arena_match_id is None
    assert tracker.game_state.arena_match_over is False


class _InlineThread:
    """threading.Thread stand-in that runs the target synchronously."""

    def __init__(self, target=None, name=None, daemon=None):
        self._target = target

    def start(self):
        if self._target is not None:
            self._target()


def test_opponent_archetype_lookup_fires_once_and_caches(monkeypatch, tmp_path):
    """The background AI lookup runs at most one API call per game."""
    from mtga_tracker import tracker_analytics as ta

    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "tracker.sqlite3"
    tracker._analytics_store().connect().close()
    tracker.game_state.in_match = True
    tracker.session_games_played = 0
    tracker.opponent_cards = [
        CardEvent("Lightning Bolt", "opponent"),
        CardEvent("Monastery Swiftspear", "opponent"),
        CardEvent("Play with Fire", "opponent"),
    ]

    calls = []
    monkeypatch.setattr(ta, "is_deck_llm_enabled", lambda: True)
    monkeypatch.setattr(
        ta,
        "identify_deck",
        lambda names, colors=None, types=None, on_usage=None: calls.append(list(names))
        or "Mono Red Aggro",
    )
    monkeypatch.setattr(ta.threading, "Thread", _InlineThread)
    monkeypatch.setattr(ta.time, "sleep", lambda seconds: None)

    game_id = tracker._current_game_id()
    assert tracker._opponent_archetype(game_id) is None  # nothing cached yet
    tracker._start_opponent_archetype_lookup(game_id)  # summary print path
    tracker._start_opponent_archetype_lookup(game_id)  # persist path
    assert tracker._opponent_archetype(game_id) == "Mono Red Aggro"
    assert len(calls) == 1


def test_opponent_archetype_lookup_never_blocks_or_calls_when_disabled(monkeypatch):
    from mtga_tracker import tracker_analytics as ta

    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.opponent_cards = [
        CardEvent("Lightning Bolt", "opponent"),
        CardEvent("Monastery Swiftspear", "opponent"),
        CardEvent("Play with Fire", "opponent"),
    ]
    monkeypatch.setattr(ta, "is_deck_llm_enabled", lambda: False)
    monkeypatch.setattr(
        ta,
        "identify_deck",
        lambda names, colors=None, types=None, on_usage=None: (_ for _ in ()).throw(
            AssertionError("called")
        ),
    )
    monkeypatch.setattr(ta.threading, "Thread", _InlineThread)
    tracker._start_opponent_archetype_lookup(tracker._current_game_id())


def test_opponent_archetype_lookup_sends_each_cards_colors(monkeypatch, tmp_path):
    """The AI call gets every seen card's color identity, so it can't name a
    color the opponent never showed (a W/U/R game came back "Selesnya")."""
    from mtga_tracker import tracker_analytics as ta

    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "tracker.sqlite3"
    tracker._analytics_store().connect().close()
    tracker.game_state.in_match = True
    tracker.opponent_cards = [
        CardEvent("Dedicated Commons (Land)", "opponent"),
        CardEvent("Island (Land)", "opponent"),
        CardEvent("Gleaming Splendor (Enchantment)", "opponent"),
        CardEvent("Mystery Card (Creature 2/2)", "opponent"),
    ]
    tracker._live_color_index_cache = {"Dedicated Commons": "WR", "Gleaming Splendor": "W"}
    tracker._live_color_index_complete = True
    tracker._live_color_lookup = lambda name: None
    seen = []
    monkeypatch.setattr(ta, "is_deck_llm_enabled", lambda: True)
    monkeypatch.setattr(
        ta,
        "identify_deck",
        lambda names, colors=None, types=None, on_usage=None: seen.append(colors)
        or "Boros Enchantments",
    )
    monkeypatch.setattr(ta.threading, "Thread", _InlineThread)
    monkeypatch.setattr(ta.time, "sleep", lambda seconds: None)

    tracker._start_opponent_archetype_lookup(tracker._current_game_id())
    assert seen == [
        {
            "Dedicated Commons (Land)": "WR",
            "Island (Land)": "U",
            "Gleaming Splendor (Enchantment)": "W",
            "Mystery Card (Creature 2/2)": None,
        }
    ]


def test_opponent_archetype_lookup_offers_the_formats_deck_types(monkeypatch, tmp_path):
    """One call per game, with the game's format's deck types (most played
    first) so the AI answers from the same vocabulary as the deck-names file."""
    from mtga_tracker import deck_names, deck_names_file
    from mtga_tracker import tracker_analytics as ta
    from tests.deck_names_fixtures import SAMPLE_FILE

    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "tracker.sqlite3"
    tracker._analytics_store().connect().close()
    tracker.game_state.in_match = True
    tracker.game_state.format_str = "Ladder"
    tracker.opponent_cards = [
        CardEvent("Lightning Bolt", "opponent"),
        CardEvent("Monastery Swiftspear", "opponent"),
        CardEvent("Play with Fire", "opponent"),
    ]
    monkeypatch.setattr(deck_names_file, "current", lambda: deck_names.parse_file(SAMPLE_FILE))
    offered = []
    monkeypatch.setattr(ta, "is_deck_llm_enabled", lambda: True)
    monkeypatch.setattr(
        ta,
        "identify_deck",
        lambda names, colors=None, types=None, on_usage=None: offered.append(types)
        or "Mono-Red Prowess",
    )
    monkeypatch.setattr(ta.threading, "Thread", _InlineThread)
    monkeypatch.setattr(ta.time, "sleep", lambda seconds: None)

    game_id = tracker._current_game_id()
    tracker._start_opponent_archetype_lookup(game_id)
    tracker._start_opponent_archetype_lookup(game_id)

    assert offered == [deck_names.deck_types(deck_names.parse_file(SAMPLE_FILE), "standard")]

    # A format with no deck pool: the six roles only.
    other = make_tracker()
    other._console_db_path = tracker._console_db_path
    other.game_state.in_match = True
    other.game_state.format_str = "QuickDraft_FDN_20260101"
    other.opponent_cards = list(tracker.opponent_cards)
    other._start_opponent_archetype_lookup(other._current_game_id())
    assert offered[-1] == list(deck_names.ROLE_TYPES)


def test_parse_reply_handles_prose_and_junk():
    from mtga_tracker.deck_llm import _parse_reply

    assert _parse_reply("Jeskai Control") == "Jeskai Control"
    assert _parse_reply('"Mono-Red Aggro"\nExtra prose here') == "Mono-Red Aggro"
    assert _parse_reply("Unknown") is None
    assert _parse_reply("") is None
    assert _parse_reply(None) is None


def test_deck_ai_settings_json_section(monkeypatch, tmp_path):
    """settings.json's deck_ai section wins, and saving preserves other sections."""
    from mtga_tracker import deck_llm

    settings_file = tmp_path / "settings.json"
    settings_file.write_text(
        json.dumps(
            {
                "dashboard": {"port": 9999},
                "deck_ai": {
                    "DECK_LLM_ENABLED": True,
                    "DECK_LLM_PROVIDER": "openai",
                    "CHATGPT_API_KEY": "sk-test",
                    "DECK_LLM_OPENAI_MODEL": "gpt-test",
                },
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(deck_llm, "settings_path", lambda: settings_file)
    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None

    assert deck_llm.is_deck_llm_enabled() is True
    assert deck_llm._get_provider() == "openai"
    assert deck_llm._get_api_key("openai") == "sk-test"
    assert deck_llm._get_model("openai") == "gpt-test"

    deck_llm.save_settings({"DECK_LLM_ENABLED": False})
    document = json.loads(settings_file.read_text(encoding="utf-8"))
    assert document["dashboard"] == {"port": 9999}  # untouched
    assert document["deck_ai"]["CHATGPT_API_KEY"] == "sk-test"  # merged, not replaced
    assert deck_llm.is_deck_llm_enabled() is False

    deck_llm._settings_cache = None
    deck_llm._settings_mtime = None


def test_backfill_resolves_card_labels_recorded_without_card_db(tmp_path):
    """A database recorded while Arena's card DB was unfindable heals at the
    first startup that can see it — including labels with no cards row and
    mulligan-hand rows, which the original backfill missed."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"

    store = AnalyticsStore(tracker._console_db_path)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO cards (name, arena_id, first_seen_at) "
            "VALUES ('Card #72301', NULL, '2026-08-01T00:00:00')"
        )
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, display_name) "
            "VALUES ('g1', 'p1', 'Card #72301')"
        )
        # Placeholder with NO matching cards row — must still be rewritten.
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, display_name) "
            "VALUES ('g1', 'p1', 'Card #98430')"
        )
        conn.execute(
            "INSERT INTO game_mulligan_hands "
            "(game_id, participant_id, hand_number, hand_position, display_name) "
            "VALUES ('g1', 'p1', 1, 1, 'Card #72301')"
        )
    store.close()
    tracker.analytics = None  # force _analytics_store to re-open at the tmp path

    names = {72301: "Llanowar Elves", 98430: "Shivan Dragon"}
    tracker.card_db.get_card_name = lambda grp_id: names.get(grp_id)

    tracker._backfill_unresolved_card_labels()

    conn = sqlite3.connect(tracker._console_db_path)
    summary = sorted(row[0] for row in conn.execute("SELECT display_name FROM game_card_summary"))
    mulligan = [row[0] for row in conn.execute("SELECT display_name FROM game_mulligan_hands")]
    card_row = conn.execute(
        "SELECT name, arena_id FROM cards WHERE name = 'Llanowar Elves'"
    ).fetchone()
    conn.close()
    assert summary == ["Llanowar Elves", "Shivan Dragon"]
    assert mulligan == ["Llanowar Elves"]
    assert card_row == ("Llanowar Elves", 72301)


def test_backfill_converges_and_stops_reporting_duplicates(tmp_path):
    """A 'Card #N' cards row whose real name already has its own row must be
    folded into it ONCE — not counted and re-reported as 'Resolved N' on
    every single launch (the resolved-32-every-startup bug)."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    store = AnalyticsStore(tracker._console_db_path)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO cards (name, arena_id, first_seen_at) "
            "VALUES ('Llanowar Elves', 72301, '2026-08-01T00:00:00')"
        )
        conn.execute(
            "INSERT INTO cards (name, arena_id, first_seen_at) "
            "VALUES ('Card #72301', NULL, '2026-08-02T00:00:00')"
        )
        stale_id = conn.execute("SELECT id FROM cards WHERE name = 'Card #72301'").fetchone()[0]
        conn.execute(
            "INSERT INTO game_card_summary (game_id, participant_id, card_id, display_name) "
            "VALUES ('g1', 'p1', ?, 'Card #72301')",
            (stale_id,),
        )
    store.close()
    tracker.analytics = None
    tracker.card_db.get_card_name = lambda grp_id: "Llanowar Elves"

    printed = []
    tracker._print_line = lambda text="", style=None: printed.append(text)

    tracker._backfill_unresolved_card_labels()
    assert any("Resolved 1" in line for line in printed)

    printed.clear()
    tracker._backfill_unresolved_card_labels()
    assert printed == []  # converged: nothing left to fix, nothing reported

    conn = sqlite3.connect(tracker._console_db_path)
    card_names = [row[0] for row in conn.execute("SELECT name FROM cards ORDER BY name")]
    display, card_id = conn.execute(
        "SELECT display_name, card_id FROM game_card_summary"
    ).fetchone()
    real_id = conn.execute("SELECT id FROM cards WHERE name = 'Llanowar Elves'").fetchone()[0]
    conn.close()
    assert card_names == ["Llanowar Elves"]  # placeholder row folded and removed
    assert display == "Llanowar Elves"
    assert card_id == real_id


def test_target_specs_merge_across_annotations_for_multi_target_spells():
    """Ram Through sends one TargetSpec per chosen target; the second must
    not overwrite the first or the cast line loses a target."""
    tracker = make_tracker()

    def spec(affected, source):
        return {
            "type": ["AnnotationType_TargetSpec"],
            "affectedIds": [affected],
            "affectorId": source,
        }

    tracker._capture_target_specs([spec(301, 294)])  # own Steel Leaf Champion
    tracker._capture_target_specs([spec(578, 294)])  # opposing Sarkhan
    assert tracker._target_ids_for_instance(294) == [301, 578]

    # Re-processing the same annotation (poll overlap) must not duplicate.
    tracker._capture_target_specs([spec(578, 294)])
    assert tracker._target_ids_for_instance(294) == [301, 578]


def test_double_block_reports_both_blockers(capsys):
    """Two creatures blocking one attacker must both appear — whether Arena
    sends one BlockerDeclared annotation per blocker (the normal shape) or
    batches both blockers into one annotation's affectedIds."""
    tracker = make_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 5

    game_objects = [
        {
            "instanceId": 30,
            "grpId": 303,
            "ownerSeatId": 1,
            "power": {"value": 2},
            "toughness": {"value": 2},
        },
        {
            "instanceId": 31,
            "grpId": 305,
            "ownerSeatId": 1,
            "power": {"value": 1},
            "toughness": {"value": 1},
        },
        {"instanceId": 40, "grpId": 404, "ownerSeatId": 2},
    ]
    annotation = {"details": [{"key": "attacker_id", "valueInt32": [40]}]}

    # Normal shape: one annotation per blocker.
    tracker._handle_blocker_declared([30], annotation, game_objects)
    tracker._handle_blocker_declared([31], annotation, game_objects)
    out = capsys.readouterr().out
    assert "blocking [Card404] with [Card303 (2/2)]" in out
    assert "blocking [Card404] with [Card305 (1/1)]" in out

    # Batched shape: both blockers in one annotation must also both report.
    tracker2 = make_tracker()
    tracker2.game_state.player_seat_id = 1
    tracker2.game_state.opponent_seat_id = 2
    tracker2.game_state.turn_number = 5
    tracker2._handle_blocker_declared([30, 31], annotation, game_objects)
    out = capsys.readouterr().out
    assert "blocking [Card404] with [Card303 (2/2)]" in out
    assert "blocking [Card404] with [Card305 (1/1)]" in out
    assert tracker2.game_state.blockers[30] == [40]
    assert tracker2.game_state.blockers[31] == [40]


def test_startup_reassigns_cross_game_events_automatically(tmp_path, capsys):
    """The GAME_EVENT_ASSIGNMENT_MISMATCH repair runs at startup so users
    never need to run db_audit --repair by hand."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"

    store = AnalyticsStore(tracker._console_db_path)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('s1', '2026-07-01T12:00:00')"
        )
        conn.executemany(
            "INSERT INTO matches (id, session_id) VALUES (?, 's1')",
            (("m1",), ("m2",)),
        )
        conn.executemany(
            "INSERT INTO games (id, session_id, match_id, started_at, ended_at, outcome) "
            "VALUES (?, 's1', ?, ?, ?, 'win')",
            (
                ("g1", "m1", "2026-07-01T12:00:00", "2026-07-01T12:05:00"),
                ("g2", "m2", "2026-07-01T12:10:00", "2026-07-01T12:15:00"),
            ),
        )
        # Attached to g1 but timestamped inside g2's window: truly misassigned.
        conn.execute(
            "INSERT INTO game_events (session_id, match_id, game_id, event_time, text) "
            "VALUES ('s1', 'm1', 'g1', '2026-07-01T12:11:00', 'You: cast [Opt]')"
        )
    store.close()
    tracker.analytics = None

    tracker._reassign_misattributed_game_events()

    conn = sqlite3.connect(tracker._console_db_path)
    row = conn.execute("SELECT match_id, game_id FROM game_events").fetchone()
    conn.close()
    assert row == ("m2", "g2")
    assert "Reassigned 1 game event(s)" in capsys.readouterr().out


def test_cbrawl_match_is_not_downgraded_by_ranked_deck_attribute():
    """A Brawl_Ladder (cBrawl) match kept its queue until the command zone
    appeared — then _best_brawl_format_label scanned deck candidates and the
    'HistoricBrawlRanked' format attribute substring-matched 'historicbrawl',
    rewriting the match to 'Historic Brawl'. Reported from a real 17-match
    cBrawl session where one match flipped."""
    tracker = make_tracker()
    tracker.game_state.format_str = "Brawl_Ladder"
    tracker._deck_candidates = {
        "Brawl_Ladder::Demonic Tutelage": {
            "deck_name": "Demonic Tutelage",
            "format_attr": "HistoricBrawlRanked",
            "internal_event_name": "Brawl_Ladder",
        }
    }
    assert tracker._best_brawl_format_label() == "Brawl_Ladder"

    # With NO queue known, the ranked deck attribute should guess ranked —
    # not fall through the historicbrawl substring to "Historic Brawl".
    tracker.game_state.format_str = ""
    assert tracker._best_brawl_format_label() == "Brawl (Ranked)"

    # And a plain unranked attribute still guesses Historic Brawl.
    tracker._deck_candidates = {
        "Play_Brawl_Historic::Emperor Unrank": {
            "deck_name": "Emperor Unrank",
            "format_attr": "HistoricBrawl",
            "internal_event_name": "Play_Brawl_Historic",
        }
    }
    assert tracker._best_brawl_format_label() == "Historic Brawl"


def test_pregame_concede_is_a_real_game_not_a_ghost(tmp_path, capsys):
    """Opponent concedes while you're looking at your opening 7: no turns, no
    kept hand, no draws — but a mulligan prompt was seen and Arena scored a
    winner. That's a real win, not a ghost, and the visible hand becomes the
    opening hand."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 8, 13, 12, 0, 0)
    tracker.game_state.opening_mulligan_prompt_seen = True
    tracker.game_state._hand_before_mulligan = [
        "Mountain",
        "Mountain",
        "Mountain",
        "Lightning Bolt",
        "Monastery Swiftspear",
        "Play with Fire",
        "Kumano Faces Kakkazan",
    ]
    tracker.game_state._hand_before_mulligan_ids = [1, 1, 1, 2, 3, 4, 5]
    tracker.game_state._hand_before_mulligan_events = []

    tracker._persist_game_analytics("win", "opponent_conceded")
    out = capsys.readouterr().out
    assert "ghost game" not in out

    conn = sqlite3.connect(tracker._console_db_path)
    outcome = conn.execute("SELECT outcome FROM games").fetchone()
    hand = conn.execute("SELECT COUNT(*) FROM game_opening_hand_cards").fetchone()[0]
    conn.close()
    assert outcome == ("win",)
    assert hand == 7  # the visible 7 persisted as the opening hand


def test_true_ghost_tail_is_still_skipped(tmp_path, capsys):
    """A post-concede tail (no mulligan prompt, no hand, no turns) must keep
    being skipped even when it carries a winner hint."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.game_start_time = datetime(2026, 8, 13, 12, 0, 0)
    tracker.game_state.opening_mulligan_prompt_seen = False

    tracker._persist_game_analytics("win", "summary_tail")
    assert "ghost game" in capsys.readouterr().out

    conn = sqlite3.connect(tracker._console_db_path)
    games = conn.execute("SELECT COUNT(*) FROM games").fetchone()[0]
    conn.close()
    assert games == 0


def _game_over_line(results, persistent_annotations=None):
    message = {
        "gameInfo": {
            "stage": "GameStage_GameOver",
            "matchState": "MatchState_GameComplete",
            "results": results,
        }
    }
    if persistent_annotations is not None:
        message["persistentAnnotations"] = persistent_annotations
    return json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {"type": "GREMessageType_GameStateMessage", "gameStateMessage": message}
                ]
            }
        }
    )


def _loss_annotation(seat, reason):
    return {
        "id": 999,
        "affectedIds": [seat],
        "type": ["AnnotationType_LossOfGame"],
        "details": [
            {"key": "reason", "type": "KeyValuePairValueType_string", "valueString": [reason]}
        ],
    }


def test_in_game_status_diff_cannot_supply_a_winner():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = 6
    tracker.game_state.opponent_life = 49
    tracker._check_game_end(
        json.dumps(
            {
                "gameStateMessage": {
                    "players": [{"systemSeatNumber": 2, "status": "PlayerStatus_InGame"}],
                }
            }
        )
    )
    tracker._check_game_end('{"old":"Playing","new":"MatchCompleted"}')
    assert tracker.game_state.winner_seat is None
    assert tracker._resolve_game_outcome()[0] == "unknown"


def test_final_result_overrides_weak_hint_and_ends_game():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker._set_winner_seat(1, reason="json_winner_hint", priority=2)
    tracker._check_game_end(
        json.dumps(
            {
                "finalMatchResult": {
                    "resultList": [
                        {
                            "scope": "MatchScope_Game",
                            "result": "ResultType_WinLoss",
                            "winningTeamId": 2,
                            "reason": "ResultReason_Game",
                        }
                    ]
                }
            }
        )
    )
    assert tracker.game_state.winner_seat == 2
    assert tracker.game_state.match_complete and tracker._pending_game_summary
    assert tracker._resolve_game_outcome() == ("win", "Arena reported a win")


def test_deckout_in_later_gre_message_ends_and_persists_win(tmp_path):
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "tracker.sqlite3"
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker.game_state.player_life = 6
    tracker.game_state.opponent_life = 49
    tracker.game_state.turn_number = 19
    tracker.game_state.turns_taken_by_seat[2] = set(range(1, 20, 2))
    tracker.game_state.player_deck_name = "Tith"
    tracker.game_state.game_start_time = datetime(2026, 10, 5, 12, 0, 0)
    line = json.dumps(
        {
            "greToClientEvent": {
                "greToClientMessages": [
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "players": [{"systemSeatNumber": 1, "status": "PlayerStatus_InGame"}],
                        },
                    },
                    {
                        "type": "GREMessageType_GameStateMessage",
                        "gameStateMessage": {
                            "persistentAnnotations": [_loss_annotation(1, "SBA_DrawEmptyLibrary")],
                        },
                    },
                ]
            }
        }
    )
    tracker._check_game_end(line)
    assert tracker.game_state.match_complete and tracker._pending_game_summary
    assert tracker.game_state.winner_seat == 2
    outcome, reason = tracker._resolve_game_outcome()
    assert (outcome, reason) == ("win", "Opponent got decked (drew from an empty library)")
    tracker._persist_game_analytics(outcome, reason)
    with sqlite3.connect(tracker._console_db_path) as conn:
        assert conn.execute("SELECT outcome, outcome_reason FROM games").fetchone() == (
            outcome,
            reason,
        )
        assert conn.execute(
            "SELECT p.role FROM games g JOIN participants p ON p.id = g.winner_participant_id"
        ).fetchone() == ("player",)


def test_final_winner_in_later_gre_message_beats_first_status_diff():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    final = json.loads(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 1,
                    "reason": "ResultReason_Game",
                }
            ]
        )
    )
    final["greToClientEvent"]["greToClientMessages"].insert(
        0,
        {
            "type": "GREMessageType_GameStateMessage",
            "gameStateMessage": {
                "players": [{"systemSeatNumber": 2, "status": "PlayerStatus_InGame"}],
            },
        },
    )
    tracker._check_game_end(json.dumps(final))
    assert tracker.game_state.winner_seat == 1
    assert tracker.game_state.match_complete


def test_authoritative_win_survives_nonpositive_player_life():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = -1
    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 1,
                    "reason": "ResultReason_Game",
                }
            ]
        )
    )
    assert tracker._resolve_game_outcome() == ("win", "Arena reported a win")


def test_loss_annotation_overrides_terminal_status_hint():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    terminal = json.loads(_game_over_line([]))
    message = terminal["greToClientEvent"]["greToClientMessages"][0]["gameStateMessage"]
    message["players"] = [{"systemSeatNumber": 1, "status": "PlayerStatus_PendingLoss"}]
    tracker._check_game_end(json.dumps(terminal))
    assert tracker.game_state.winner_seat == 2
    tracker._check_game_end(
        json.dumps(
            {"gameStateMessage": {"annotations": [_loss_annotation(2, "SBA_DrawEmptyLibrary")]}}
        )
    )
    assert tracker.game_state.winner_seat == 1
    assert tracker._resolve_game_outcome() == (
        "win",
        "Opponent got decked (drew from an empty library)",
    )


def test_explicit_result_overrides_conflicting_loss_annotation():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 1,
                    "reason": "ResultReason_Game",
                }
            ],
            persistent_annotations=[_loss_annotation(1, "SBA_DrawEmptyLibrary")],
        )
    )
    assert tracker._resolve_game_outcome() == ("win", "Arena reported a win")


def test_card_name_in_json_is_not_a_defeat_notification():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker._check_game_end('{"gameStateMessage":{"gameObjects":[{"name":"Jace\'s Defeat"}]}}')
    assert tracker.game_state.winner_seat is None
    assert not tracker.game_state.match_complete


def test_outcome_decked_opponent_from_loss_annotation():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = 12
    tracker.game_state.opponent_life = 25

    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 1,
                    "reason": "ResultReason_Game",
                }
            ],
            persistent_annotations=[_loss_annotation(2, "SBA_DrawEmptyLibrary")],
        )
    )

    assert tracker.game_state.winner_seat == 1
    assert tracker.game_state.loss_reason_code == "SBA_DrawEmptyLibrary"
    assert tracker._resolve_game_outcome() == (
        "win",
        "Opponent got decked (drew from an empty library)",
    )


def test_outcome_poisoned_player_from_loss_annotation():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = 15
    tracker.game_state.opponent_life = 3

    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 2,
                    "reason": "ResultReason_Game",
                }
            ],
            persistent_annotations=[_loss_annotation(1, "SBA_Poisoned")],
        )
    )

    assert tracker._resolve_game_outcome() == ("loss", "You got poisoned (10 counters)")


def test_outcome_life_total_annotation_matches_legacy_wording():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 2
    tracker.game_state.opponent_seat_id = 1
    tracker.game_state.player_life = 8
    tracker.game_state.opponent_life = -3

    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 2,
                    "reason": "ResultReason_Game",
                }
            ],
            persistent_annotations=[_loss_annotation(1, "SBA_LifeTotal")],
        )
    )

    assert tracker._resolve_game_outcome() == ("win", "Opponent reached 0 life")


def test_outcome_timeout_reason():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = 14
    tracker.game_state.opponent_life = 9

    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 1,
                    "reason": "ResultReason_Timeout",
                }
            ]
        )
    )

    assert tracker._resolve_game_outcome() == ("win", "Opponent timed out")


def test_outcome_concede_still_default_without_annotation():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.player_life = 20
    tracker.game_state.opponent_life = 4

    tracker._check_game_end(
        _game_over_line(
            [
                {
                    "scope": "MatchScope_Game",
                    "result": "ResultType_WinLoss",
                    "winningTeamId": 1,
                    "reason": "ResultReason_Concede",
                }
            ]
        )
    )

    assert tracker._resolve_game_outcome() == ("win", "Opponent conceded")


def _removal_tracker():
    """Tracker with seats set and a card DB that classifies grp 900 as removal,
    901 as a board wipe, and 902 as mass bounce."""
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 5

    class RoleCardDb:
        @staticmethod
        def get_card_name(grp_id):
            return f"Card #{grp_id}"

        @staticmethod
        def get_card_type_category(grp_id):
            return "Instant"

        @staticmethod
        def get_card_ability_texts(grp_id):
            return {
                900: ["Destroy target creature."],
                901: ["Destroy all creatures."],
                902: ["Return all creatures to their owners' hands."],
            }.get(grp_id, [])

    tracker.card_db = RoleCardDb()
    tracker._removal_classifier = None  # force rebuild against the fake DB
    return tracker


def test_cast_counts_removal_roles_once():
    tracker = _removal_tracker()
    for instance_id, grp in ((501, 900), (502, 901), (503, 902)):
        tracker._record_played_card_once(
            instance_id=instance_id,
            canonical_instance_id=instance_id,
            seat_id=1,
            track_name=f"Card #{grp} (Instant)",
            card_types=["CardType_Instant"],
            grp_id=grp,
        )
    # Replaying the same instance must not double count.
    tracker._record_played_card_once(
        instance_id=501,
        canonical_instance_id=501,
        seat_id=1,
        track_name="Card #900 (Instant)",
        card_types=["CardType_Instant"],
        grp_id=900,
    )

    stats = tracker.game_state.match_stats[1]
    assert stats["removal_played"] == 1
    assert stats["wipes_played"] == 1
    assert stats["bounces_played"] == 1


def test_land_destruction_and_replacement_tracking():
    tracker = _removal_tracker()
    objects = {
        601: {"instanceId": 601, "controllerSeatId": 1},  # player's LD spell
    }
    # Player destroys an opponent land on turn 5.
    tracker._count_enemy_land_destruction(2, 601, None, objects)
    assert tracker.game_state.match_stats[2]["lands_lost"] == 1

    # Opponent drops a land on their next turn -> replaced.
    tracker.game_state.turn_number = 6
    tracker._check_land_replacement(2)
    assert tracker.game_state.match_stats[2]["lands_replaced"] == 1

    # A second destruction that is never answered stays unreplaced.
    tracker.game_state.turn_number = 7
    tracker._count_enemy_land_destruction(2, 601, None, objects)
    tracker.game_state.turn_number = 12  # window long gone
    tracker._check_land_replacement(2)
    assert tracker.game_state.match_stats[2]["lands_replaced"] == 1

    # Sacrificing your own land (same controller) never counts.
    tracker._count_enemy_land_destruction(1, 601, None, objects)
    assert tracker.game_state.match_stats[1]["lands_lost"] == 0


def test_token_lifecycle_counting():
    tracker = _removal_tracker()
    token = {"instanceId": 700, "type": "GameObjectType_Token", "controllerSeatId": 1}
    objects = {700: token}

    tracker._count_token_creations([700], objects)
    tracker._count_token_creations([700], objects)  # dedupe
    assert tracker.game_state.match_stats[1]["tokens_created"] == 1

    tracker._count_token_loss(token, 700, "Sacrifice", 1)
    tracker._count_token_loss(token, 700, "Sacrifice", 1)  # dedupe
    assert tracker.game_state.match_stats[1]["tokens_sacrificed"] == 1

    other = {"instanceId": 701, "type": "GameObjectType_Token", "controllerSeatId": 2}
    tracker._count_token_loss(other, 701, "SBA_Damage", 2)
    tracker._count_token_loss(other, 701, "Exile", 2)
    assert tracker.game_state.match_stats[2]["tokens_destroyed"] == 1
    assert tracker.game_state.match_stats[2]["tokens_exiled"] == 1

    # Non-token objects never touch token stats.
    tracker._count_token_loss({"instanceId": 702, "type": "GameObjectType_Card"}, 702, "Destroy", 1)
    assert tracker.game_state.match_stats[1]["tokens_destroyed"] == 0


def test_permanent_removed_counting_and_dedupe():
    tracker = _removal_tracker()

    tracker._count_permanent_removed(801, ["CardType_Creature"], 1)
    tracker._count_permanent_removed(801, ["CardType_Creature"], 1)  # dedupe
    tracker._count_permanent_removed(802, ["CardType_Enchantment"], 1)
    tracker._count_permanent_removed(803, ["CardType_Land"], 1)  # lands excluded

    stats = tracker.game_state.match_stats[1]
    assert stats["creatures_removed"] == 1
    assert stats["noncreatures_removed"] == 1


def test_sba_deaths_count_zero_toughness_but_never_lethal_damage(capsys):
    tracker = _removal_tracker()
    creature = {
        "instanceId": 810,
        "grpId": 900,
        "cardTypes": ["CardType_Creature"],
        "ownerSeatId": 1,
        "controllerSeatId": 1,
    }
    # Lethal-damage deaths are unattributable (combat vs burn) -> never counted.
    tracker._emit_state_based_zone_transfer(
        category="SBA_Damage",
        instance_id=810,
        card_obj=creature,
        annotation={},
        game_objects_by_id={810: creature},
        zones_by_id=None,
        zone_src=None,
        zone_dest=None,
    )
    assert tracker.game_state.match_stats[1]["creatures_removed"] == 0

    # Zero toughness (-X/-X removal or wipe) counts.
    shrunk = dict(creature, instanceId=811)
    tracker._emit_state_based_zone_transfer(
        category="SBA_ZeroToughness",
        instance_id=811,
        card_obj=shrunk,
        annotation={},
        game_objects_by_id={811: shrunk},
        zones_by_id=None,
        zone_src=None,
        zone_dest=None,
    )
    assert tracker.game_state.match_stats[1]["creatures_removed"] == 1


def test_permanent_bounced_counting_and_dedupe():
    tracker = _removal_tracker()

    tracker._count_permanent_bounced(820, ["CardType_Creature"], 2)
    tracker._count_permanent_bounced(820, ["CardType_Creature"], 2)  # dedupe
    tracker._count_permanent_bounced(821, ["CardType_Artifact"], 2)

    stats = tracker.game_state.match_stats[2]
    assert stats["creatures_bounced"] == 1
    assert stats["noncreatures_bounced"] == 1


def test_forced_sacrifice_counts_as_removal_but_own_sacrifice_does_not(capsys):
    tracker = _removal_tracker()
    edict = {"instanceId": 830, "controllerSeatId": 2}
    victim = {
        "instanceId": 831,
        "grpId": 900,
        "cardTypes": ["CardType_Creature"],
        "ownerSeatId": 1,
        "controllerSeatId": 1,
    }
    objects = {830: edict, 831: victim}
    tracker._handle_removal_zone_transfer(
        "Sacrifice", 831, 831, victim, {}, objects, None, None, None, None, 830
    )
    assert tracker.game_state.match_stats[1]["creatures_removed"] == 1

    # Same shape but the sacrifice effect belongs to the owner (sac outlet).
    own_outlet = {"instanceId": 832, "controllerSeatId": 1}
    fodder = dict(victim, instanceId=833)
    objects = {832: own_outlet, 833: fodder}
    tracker._handle_removal_zone_transfer(
        "Sacrifice", 833, 833, fodder, {}, objects, None, None, None, None, 832
    )
    assert tracker.game_state.match_stats[1]["creatures_removed"] == 1


def test_poison_counters_tracked_from_player_state():
    tracker = _removal_tracker()
    tracker._observe_player_poison(
        [
            {"systemSeatNumber": 1, "lifeTotal": 18, "poisonCounters": 2},
            {"systemSeatNumber": 2, "lifeTotal": 20},
        ]
    )
    assert tracker.game_state.match_stats[1]["poison_added"] == 2
    assert tracker.game_state.match_stats[2]["poison_added"] == 0

    # Poison only ratchets up: a repeated lower/equal snapshot never rewinds.
    tracker._observe_player_poison([{"systemSeatNumber": 1, "poisonCounters": 5}])
    tracker._observe_player_poison([{"systemSeatNumber": 1, "poisonCounters": 5}])
    tracker._observe_player_poison([{"systemSeatNumber": 1, "poisonCounters": 3}])
    assert tracker.game_state.match_stats[1]["poison_added"] == 5

    # Alternate field spellings and junk entries are tolerated.
    tracker._observe_player_poison([{"systemSeatNumber": 2, "poisonCount": 4}, "junk", None])
    assert tracker.game_state.match_stats[2]["poison_added"] == 4


def test_submitted_decklist_arbitrates_deck_identity():
    """A stale course candidate must lose to the deck actually submitted.

    Regression: tracker launched mid-queue after a deck switch stamped the
    game with the previously-played deck's name while recording the new
    deck's decklist (Mono Black Skellies vs Orzhov Lifegain, 2026-08-04).
    """
    tracker = make_tracker()
    tracker.game_state.format_str = "Ladder"
    skellies_ids = set(range(100, 160))
    orzhov_ids = set(range(500, 560))
    tracker._deck_candidates = {
        "event::Skellies": {
            "deck_name": "Mono Black Skellies (Reddit)",
            "deck_id": "skellies-id",
            "internal_event_name": "Ladder",
            "current_module": "CreateMatch",
            "main_deck_ids": skellies_ids,
        },
        "event::Orzhov": {
            "deck_name": "Orzhov Lifegain",
            "deck_id": "orzhov-id",
            "internal_event_name": "Ladder",
            "current_module": "CreateMatch",
            "main_deck_ids": orzhov_ids,
        },
    }
    # The game's submitted 60 is the Orzhov list.
    tracker.game_state.submitted_deck_cards = list(orzhov_ids)

    # Even with the stale deck locked in, resolution must switch.
    tracker._active_deck_candidate_key = "event::Skellies"
    tracker._resolve_player_deck_from_candidates()
    assert tracker.game_state.player_deck_name == "Orzhov Lifegain"
    assert tracker.game_state.player_deck_id == "orzhov-id"


def test_contradicted_identity_stays_unresolved_without_matching_candidate():
    tracker = make_tracker()
    tracker.game_state.format_str = "Ladder"
    tracker._deck_candidates = {
        "event::Skellies": {
            "deck_name": "Mono Black Skellies (Reddit)",
            "deck_id": "skellies-id",
            "internal_event_name": "Ladder",
            "current_module": "CreateMatch",
            "main_deck_ids": set(range(100, 160)),
        },
    }
    # Submitted deck shares nothing with the only candidate: better to leave
    # the deck unknown than to misattribute the game.
    tracker.game_state.submitted_deck_cards = list(range(500, 560))
    tracker._resolve_player_deck_from_candidates()
    assert tracker.game_state.player_deck_name is None


def test_land_searched_from_library_to_battlefield_counts_as_seen():
    """A land ramped/searched straight onto the battlefield (e.g. Lumbering
    Worldwagon fetching a basic) is accessed from the library just like a
    draw, so it must feed the drawn-cards table and land counts — not vanish
    the way it did before."""
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.last_player_turn_number = 3  # mid-game, not pre-turn noise
    tracker.card_db.names[555] = "Forest"
    tracker._print_event = lambda *args, **kwargs: None  # silence output/persistence

    card_obj = {
        "grpId": 555,
        "instanceId": 700,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Land"],
    }
    zones = {10: {"type": "ZoneType_Library"}, 20: {"type": "ZoneType_Battlefield"}}

    tracker._handle_return_or_put_zone_transfer(
        "Put",
        700,
        card_obj,
        {},  # annotation
        {700: card_obj},  # game_objects_by_id
        zones,
        10,  # zone_src -> Library
        20,  # zone_dest -> Battlefield
        None,
        None,
    )

    drawn = tracker.game_state.drawn_card_events.get(1, [])
    assert [event.card_name for event in drawn] == ["Forest"]
    assert drawn[0].card_type_category == "Land"


def test_permanent_reanimated_from_graveyard_does_not_count_as_seen():
    """Only LIBRARY access counts — a creature returning from the graveyard to
    the battlefield (reanimation) was never in the deck to be 'seen'."""
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.last_player_turn_number = 5
    tracker.card_db.names[888] = "Some Creature"
    tracker._print_event = lambda *args, **kwargs: None

    card_obj = {
        "grpId": 888,
        "instanceId": 900,
        "ownerSeatId": 1,
        "controllerSeatId": 1,
        "cardTypes": ["CardType_Creature"],
    }
    zones = {30: {"type": "ZoneType_Graveyard"}, 20: {"type": "ZoneType_Battlefield"}}

    tracker._handle_return_or_put_zone_transfer(
        "Put", 900, card_obj, {}, {900: card_obj}, zones, 30, 20, None, None
    )

    assert tracker.game_state.drawn_card_events.get(1, []) == []


def _threshold_setup():
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 5
    tracker.game_state.battlefield_zone_id = 28
    tracker.game_state.object_snapshots = {
        101: {"zoneId": 28, "cardTypes": ["CardType_Creature"]},
        102: {"zoneId": 28, "cardTypes": ["CardType_Creature"]},
        103: {"zoneId": 28, "cardTypes": ["CardType_Land"]},  # not a creature
    }
    tracker._card_roles = lambda grp_id: frozenset({"threshold_wipe"})
    return tracker


def test_threshold_sweeper_that_clears_the_board_counts_as_wipe():
    tracker = _threshold_setup()
    tracker._count_played_card_roles(1, 999, 700)
    tracker.game_state.pending_threshold_wipes[0]["departures"].update({101, 102})
    stats = tracker._seat_stats(1)
    assert stats["wipes_played"] == 0 and stats["removal_played"] == 0  # deferred
    # Both creatures die before the next turn header.
    tracker.game_state.object_snapshots.pop(101)
    tracker.game_state.object_snapshots.pop(102)
    tracker.game_state.turn_number = 6
    tracker._settle_threshold_wipes()
    assert stats["wipes_played"] == 1
    assert stats["removal_played"] == 0


def test_threshold_sweeper_with_a_survivor_counts_as_removal():
    tracker = _threshold_setup()
    tracker._count_played_card_roles(1, 999, 700)
    tracker.game_state.pending_threshold_wipes[0]["departures"].update({101, 102})
    # One creature survives the sweep.
    tracker.game_state.object_snapshots.pop(101)
    tracker.game_state.turn_number = 6
    tracker._settle_threshold_wipes()
    stats = tracker._seat_stats(1)
    assert stats["removal_played"] == 1
    assert stats["wipes_played"] == 0


def test_threshold_sweeper_settles_at_game_end_not_same_turn():
    tracker = _threshold_setup()
    tracker._count_played_card_roles(1, 999, 700)
    tracker.game_state.pending_threshold_wipes[0]["departures"].update({101, 102})
    # Same turn: no verdict yet, deaths may still be streaming in.
    tracker._settle_threshold_wipes()
    stats = tracker._seat_stats(1)
    assert stats["wipes_played"] == 0 and stats["removal_played"] == 0
    # Game ends on the cast turn: force the verdict.
    tracker.game_state.object_snapshots.pop(101)
    tracker.game_state.object_snapshots.pop(102)
    tracker._settle_threshold_wipes(force=True)
    assert stats["wipes_played"] == 1


def test_live_snapshot_freezes_last_game_between_games():
    """The final in-game snapshot is frozen into last_game_json when the game
    ends, so /api/live can keep the previous scoreboard up across page loads."""
    tracker = make_tracker()
    tracker._live_card_db_path = lambda: None
    tracker._live_tracker_version = lambda: "test"
    tracker._live_draw_stats = lambda: None
    tracker._live_deck_land_stats = lambda: None
    tracker._live_opponent_card_names = lambda: None
    tracker._live_colors_for = lambda cards: "WB"
    tracker._live_lands_played = lambda cards: 3
    g = tracker.game_state
    g.in_match = True
    g.game_start_time = datetime.now()
    g.match_complete = False
    g.player_deck_name = "Skellies"
    g.opponent_display_name = "Villain"

    in_game_row = tracker._live_status_snapshot()
    assert in_game_row["in_game"] == 1
    assert in_game_row["last_game_json"] is None

    g.match_complete = True
    idle_row = tracker._live_status_snapshot()
    assert idle_row["in_game"] == 0
    frozen = json.loads(idle_row["last_game_json"])
    assert frozen["in_game"] == 1
    assert frozen["deck_name"] == "Skellies"
    assert frozen["opponent_name"] == "Villain"
    assert frozen["player_colors"] == "WB"
    assert frozen["player_lands"] == 3


def test_live_color_index_retries_after_empty_build():
    """An empty color-index build (analytics DB locked at startup, Arena
    mid-update) must not blank the scoreboard pips for the whole session —
    it retries after the cooldown."""
    from mtga_tracker.colors import BASIC_LAND_COLORS

    tracker = make_tracker()
    # Every Arena layer fails: DummyCardDB has no index methods and there is
    # no analytics store wired up. Basic lands are always known, but the
    # build is marked incomplete so it keeps retrying.
    assert tracker._live_color_index() == dict(BASIC_LAND_COLORS)
    assert tracker._live_color_index_complete is False

    # A source comes back — but inside the cooldown the cached build holds.
    tracker.card_db.color_identity_index_by_name = lambda: {"Dusk Rat": "B"}
    assert tracker._live_color_index() == dict(BASIC_LAND_COLORS)

    # Past the cooldown the rebuild sees Arena's layer and is cached for good.
    tracker._live_color_index_attempt = 0.0
    assert tracker._live_color_index() == {**BASIC_LAND_COLORS, "Dusk Rat": "B"}
    assert tracker._live_color_index_complete is True
    tracker.card_db.color_identity_index_by_name = lambda: {"Other": "U"}
    tracker._live_color_index_attempt = 0.0
    assert "Other" not in tracker._live_color_index()


def test_live_color_index_partial_build_keeps_retrying_arena_layers():
    """The real-world failure: Arena's DB was not readable when the index was
    first built, so only cards from earlier games (the analytics table) had
    colors — and that partial index used to be cached for the whole session."""
    tracker = make_tracker()
    tracker.card_db.color_identity_index_by_name = lambda: {}
    tracker._live_color_index_cache = {
        "Llanowar Elves": "G",
        **__import__("mtga_tracker.colors", fromlist=["x"]).BASIC_LAND_COLORS,
    }
    tracker._live_color_index_complete = False
    tracker._live_color_index_attempt = 0.0
    # Arena comes back with the new set's card -> the rebuild picks it up.
    tracker.card_db.color_identity_index_by_name = lambda: {
        "Edge Rover": "G",
        "Glimpse the Core": "R",
    }
    index = tracker._live_color_index()
    assert index["Edge Rover"] == "G" and index["Mountain"] == "R"
    assert tracker._live_color_index_complete is True


def test_live_colors_basic_lands_and_on_demand_lookup():
    """Pips light from basic lands on turn one; a card missing from the
    session index is looked up in Arena's DB on demand; a nonbasic land with
    no identity never asserts colorless."""
    tracker = make_tracker()
    tracker._live_color_index_cache = {"Restless Fortress": "C"}
    tracker._live_color_index_complete = True
    tracker.card_db.color_identity_for_name = lambda name: {"Edge Rover": "G"}.get(name)

    assert tracker._live_colors_for([CardEvent("Forest", "opp", card_type_category="Land")]) == "G"
    assert (
        tracker._live_colors_for(
            [
                CardEvent("Forest", "opp", card_type_category="Land"),
                CardEvent("Mountain", "opp", card_type_category="Land"),
            ]
        )
        == "RG"
    )
    # Not in the index -> Arena DB answers, and the answer is remembered.
    assert tracker._live_colors_for([CardEvent("Edge Rover", "opp")]) == "G"
    assert tracker._live_color_lookup_cache == {"Edge Rover": "G"}
    # A land with no identity contributes nothing (not "C").
    assert (
        tracker._live_colors_for([CardEvent("Restless Fortress", "opp", card_type_category="Land")])
        == ""
    )
    # Unknown card, Arena has no answer: nothing, and nothing cached.
    assert tracker._live_colors_for([CardEvent("Mystery", "opp")]) == ""
    assert "Mystery" not in tracker._live_color_lookup_cache


def test_live_colors_see_through_the_display_name_suffix():
    """The play events the tracker keeps carry the display name the timeline
    prints — "Mountain (Land)", "Smaug the Magnificent (Creature 6/6)" — and
    that is what the scoreboard's colors are computed from. Looked up
    verbatim nothing ever matched, so both players' pips stayed blank for
    the whole game."""
    tracker = make_tracker()
    tracker._live_color_index_cache = {"Smaug the Magnificent": "R", "Restless Fortress": "C"}
    tracker._live_color_index_complete = True
    tracker.card_db.color_identity_for_name = lambda name: {"Edge Rover": "G"}.get(name)

    assert (
        tracker._live_colors_for(
            [CardEvent("Mountain (Land)", "player", card_type_category="Land")]
        )
        == "R"
    )
    assert (
        tracker._live_colors_for(
            [
                CardEvent("Plains (Land)", "opp", card_type_category="Land"),
                CardEvent(
                    "Smaug the Magnificent (Creature 6/6)", "opp", card_type_category="Creature"
                ),
                CardEvent("Edge Rover (Creature 2/2)", "opp", card_type_category="Creature"),
            ]
        )
        == "WRG"
    )
    # The on-demand Arena lookup is asked for the bare name too.
    assert tracker._live_color_lookup_cache == {"Edge Rover": "G"}
    assert (
        tracker._live_colors_for(
            [CardEvent("Restless Fortress (Land)", "opp", card_type_category="Land")]
        )
        == ""
    )
    # Commander seeds go through the same cleaning.
    assert (
        tracker._live_colors_with_commanders([], ["Smaug the Magnificent (Legendary Creature 6/6)"])
        == "R"
    )


def test_live_colors_seed_from_commander_identity():
    """Brawl: the pips show the commander's full identity immediately, then
    union in colors from cards actually played."""
    tracker = make_tracker()
    tracker._live_color_index_cache = {"Belladonna Took": "WB", "Llanowar Elves": "G"}
    tracker._live_color_index_complete = True

    assert tracker._live_colors_with_commanders([], ["Belladonna Took"]) == "WB"
    assert (
        tracker._live_colors_with_commanders(
            [CardEvent("Llanowar Elves", "you")], ["Belladonna Took"]
        )
        == "WBG"
    )
    # No commander (non-Brawl): played cards alone, unchanged behavior.
    assert tracker._live_colors_with_commanders([CardEvent("Llanowar Elves", "you")], []) == "G"


def test_opponent_mulligans_tracked_from_player_state():
    """Arena's players[].mulliganCount covers both seats, so the opponent's
    mulligans are known and land on their participant row."""
    tracker = _removal_tracker()
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    # The field is omitted while it is 0: seat 1 reads as observed-zero.
    tracker._observe_player_mulligans(
        [
            {"systemSeatNumber": 1, "lifeTotal": 20},
            {"systemSeatNumber": 2, "lifeTotal": 20, "mulliganCount": 1},
        ]
    )
    assert tracker.game_state.mulligan_count_by_seat == {1: 0, 2: 1}
    assert tracker._opponent_mulligan_count() == 1

    # Only ever ratchets up within a game; junk entries are tolerated.
    tracker._observe_player_mulligans([{"systemSeatNumber": 2, "mulliganCount": 2}, "junk", None])
    tracker._observe_player_mulligans([{"systemSeatNumber": 2}])
    assert tracker._opponent_mulligan_count() == 2

    snapshot = tracker._participant_snapshot("game-x", "opponent", 2)
    assert snapshot["mulligans"] == 2

    # Never observed -> unknown, not zero.
    tracker.game_state.reset()
    tracker.game_state.opponent_seat_id = 2
    assert tracker._opponent_mulligan_count() is None


def test_draw_of_a_non_card_object_is_counted_but_not_recorded_as_a_card():
    """A draw annotation can arrive with an ability object standing in for the
    drawn card (its grpId an ability id, not a card). The card DB cannot name
    it now or ever, so recording it as 'Card #N' leaves a permanent
    UNKNOWN_CARD_LABEL in the deck stats. The draw still counts; the row is
    skipped and a diagnostic line says what was seen. A real card the DB has
    not learned yet keeps its placeholder, which the startup backfill heals."""
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.last_player_turn_number = 4
    tracker.card_db.get_card_name = lambda grp_id: f"Card #{grp_id}"
    tracker._print_event = lambda *args, **kwargs: None
    logged = []
    tracker._append_diagnostic_log = lambda message, annotation: logged.append(message)
    zones = {10: {"type": "ZoneType_Library"}, 11: {"type": "ZoneType_Hand"}}

    ability_obj = {
        "grpId": 188982,
        "instanceId": 1156,
        "ownerSeatId": 1,
        "type": "GameObjectType_Ability",
        "objectSourceGrpId": 96000,
    }
    tracker._handle_draw_zone_transfer(ability_obj, {}, {1156: ability_obj}, zones, 10, 11)
    assert tracker.game_state.drawn_card_events.get(1, []) == []
    assert tracker._seat_stats(1)["cards_drawn"] == 1
    assert logged and "non-card object" in logged[0] and "grpId=188982" in logged[0]

    unknown_card = {
        "grpId": 120001,
        "instanceId": 701,
        "ownerSeatId": 1,
        "type": "GameObjectType_Card",
        "cardTypes": ["CardType_Creature"],
    }
    tracker._handle_draw_zone_transfer(unknown_card, {}, {701: unknown_card}, zones, 10, 11)
    assert [event.card_name for event in tracker.game_state.drawn_card_events.get(1, [])] == [
        "Card #120001"
    ]


def test_zero_power_creature_labels_as_zero_not_unknown():
    """Arena omits zero-valued stat fields: ``"power": {}`` is 0, so a 0/2 prints
    as "(0/2)" instead of dropping its stats (which also kept the cards table
    from ever learning them)."""
    tracker = make_tracker()
    assert tracker._extract_stat_value({}) == 0
    assert tracker._extract_stat_value({"value": 3}) == 3
    assert tracker._extract_stat_value({"value": "x"}) is None
    assert tracker._extract_stat_value(None) is None
    creature = {
        "instanceId": 7,
        "grpId": 120002,
        "cardTypes": ["CardType_Creature"],
        "power": {},
        "toughness": {"value": 2},
    }
    assert tracker._object_display_label(creature, 7).endswith(" (0/2)")


def test_return_to_the_battlefield_is_not_logged_as_a_return_to_hand(capsys):
    """Arena files graveyard recursion (Yuna, Hope of Spira) under Return too."""
    tracker = make_tracker()
    tracker.game_state.in_match = True
    tracker.game_state.player_seat_id = 1
    tracker.game_state.opponent_seat_id = 2
    tracker.game_state.turn_number = 9
    tracker.game_state.last_player_turn_number = 8
    tracker.game_state.last_opponent_turn_number = 9
    tracker.card_db.names[95100] = "Yuna, Hope of Spira"
    tracker.card_db.names[95200] = "Summon: Knights of Round"
    tracker.game_state.object_snapshots[500] = {
        "instanceId": 500,
        "grpId": 95100,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
    }
    tracker.game_state.object_snapshots[510] = {
        "instanceId": 510,
        "grpId": 95200,
        "ownerSeatId": 2,
        "controllerSeatId": 2,
    }

    tracker._handle_event(
        {
            "type": "game_state",
            "data": {
                "zones": [
                    {"zoneId": 37, "type": "ZoneType_Graveyard", "ownerSeatId": 2},
                    {"zoneId": 28, "type": "ZoneType_Battlefield"},
                ],
                "annotations": [
                    {
                        "affectorId": 500,
                        "affectedIds": [510],
                        "type": ["AnnotationType_ZoneTransfer"],
                        "details": [
                            {"key": "zone_src", "valueInt32": [37]},
                            {"key": "zone_dest", "valueInt32": [28]},
                            {"key": "category", "valueString": ["Return"]},
                        ],
                    }
                ],
            },
        }
    )
    out = capsys.readouterr().out

    assert (
        "Opponent: [Yuna, Hope of Spira] returned [Summon: Knights of Round] to battlefield" in out
    )
    assert "to hand" not in out


def _session_break(monkeypatch, hours):
    from mtga_tracker import tracker_lifecycle

    monkeypatch.setattr(tracker_lifecycle, "SESSION_BREAK_HOURS", hours)


def _finish_game_at(tracker, ended_at, outcome="win"):
    tracker.game_state.game_start_time = ended_at - timedelta(minutes=5)
    tracker.game_state.game_end_time = ended_at
    tracker._session_stats_recorded_this_game = False
    tracker._record_session_outcome(outcome)


def test_new_match_after_a_long_break_starts_a_new_session(monkeypatch):
    """An app left running for days must not pile every night's games into
    one session: a match that starts 4+ hours after the last game opens a
    fresh session with its own id, totals and match ordinals."""
    _session_break(monkeypatch, 4)
    tracker = make_tracker()
    _finish_game_at(tracker, datetime(2026, 10, 20, 23, 50))
    tracker._arena_match_ordinal_by_id = {"old-match": 1}

    tracker._current_event_time = datetime(2026, 10, 26, 0, 20)
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.session_id != "test-session"
    assert tracker.session_start_time == datetime(2026, 10, 26, 0, 20)
    assert (tracker.session_games_played, tracker.session_wins) == (0, 0)
    assert tracker._arena_match_ordinal_by_id == {}


def test_new_match_soon_after_the_last_game_keeps_the_session(monkeypatch):
    _session_break(monkeypatch, 4)
    tracker = make_tracker()
    _finish_game_at(tracker, datetime(2026, 10, 26, 0, 24))

    tracker._current_event_time = datetime(2026, 10, 26, 3, 0)
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.session_id == "test-session"
    assert tracker.session_games_played == 1


def test_a_bo3_match_never_splits_across_sessions(monkeypatch):
    _session_break(monkeypatch, 4)
    tracker = make_tracker()
    _finish_game_at(tracker, datetime(2026, 10, 26, 0, 24))
    tracker._pending_bo3_continuation = {"game_number": 2}

    tracker._current_event_time = datetime(2026, 10, 26, 6, 0)
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)

    assert tracker.session_id == "test-session"
    assert tracker.game_state.game_number == 2


def test_a_database_reset_under_a_running_tracker_starts_a_new_session(tmp_path):
    """The tracker rewrites its session row from memory on every connect. After
    a dashboard reset deleted it, writing the old totals back would bring the
    pre-reset record back to the overlay and Stream Kit, so it starts over."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    assert tracker._analytics_connect() is not None
    tracker.session_games_played, tracker.session_wins, tracker.session_losses = 8, 5, 3
    assert tracker._analytics_connect() is not None
    tracker._last_in_game_live_row = {"game_id": "test-session-g8"}

    with sqlite3.connect(tracker._console_db_path) as conn:
        conn.execute("DELETE FROM tracker_sessions")
    assert tracker._analytics_connect() is not None

    assert tracker.session_id != "test-session"
    assert (tracker.session_games_played, tracker.session_wins) == (0, 0)
    assert tracker._last_in_game_live_row is None
    with sqlite3.connect(tracker._console_db_path) as conn:
        rows = conn.execute("SELECT id, games_played, wins FROM tracker_sessions").fetchall()
    assert rows == [(tracker.session_id, 0, 0)]


def test_a_new_session_writes_its_first_row_without_a_restart(tmp_path):
    """No row yet is the normal start of a session, not a reset."""
    tracker = make_tracker()
    tracker._console_db_path = tmp_path / "analytics.sqlite3"
    tracker.session_games_played = 1

    assert tracker._analytics_connect() is not None

    assert tracker.session_id == "test-session"
    assert tracker.session_games_played == 1


def test_an_ability_object_is_named_after_its_source_card():
    """A cost paid for Kaito's ninjutsu named the ability object, whose grpId
    is the ability itself: the line read "as cost for [Card #168506]"."""
    tracker = make_tracker()
    tracker.card_db.names = {92314: "Kaito, Bane of Nightmares"}
    ability = {"type": "GameObjectType_Ability", "grpId": 168506, "objectSourceGrpId": 92314}
    assert tracker._object_display_name(ability, 495) == "Kaito, Bane of Nightmares"
    card = {"type": "GameObjectType_Card", "grpId": 92314}
    assert tracker._object_display_name(card, 317) == "Kaito, Bane of Nightmares"


def _watermark_fixture(tmp_path):
    """Two finished games in one session and one event that belongs to g2 by
    its timestamp but sits on g1."""
    db_path = tmp_path / "analytics.sqlite3"
    store = AnalyticsStore(db_path)
    conn = store.connect()
    with conn:
        conn.execute(
            "INSERT INTO tracker_sessions (id, started_at) VALUES ('s1', '2026-07-01T12:00:00')"
        )
        conn.executemany(
            "INSERT INTO matches (id, session_id) VALUES (?, 's1')", (("m1",), ("m2",))
        )
        conn.executemany(
            "INSERT INTO games (id, session_id, match_id, started_at, ended_at, outcome, total_turns) "
            "VALUES (?, 's1', ?, ?, ?, 'win', 4)",
            (
                ("g1", "m1", "2026-07-01T12:00:00", "2026-07-01T12:05:00"),
                ("g2", "m2", "2026-07-01T12:10:00", "2026-07-01T12:15:00"),
            ),
        )
        conn.execute(
            "INSERT INTO game_events (session_id, match_id, game_id, event_time, text) "
            "VALUES ('s1', 'm1', 'g1', '2026-07-01T12:11:00', 'You: cast [Opt]')"
        )
    store.close()
    return db_path


def test_startup_event_reassignment_resumes_from_its_watermark(tmp_path, capsys):
    """Each launch checks only the events written since the last launch; a
    bumped pass version, or db_audit's own repair, checks every event again."""
    from mtga_tracker.db_audit import _repair_game_event_assignments

    tracker = make_tracker()
    tracker._console_db_path = _watermark_fixture(tmp_path)
    tracker.analytics = None

    tracker._reassign_misattributed_game_events()  # first launch: everything
    conn = sqlite3.connect(tracker._console_db_path)
    assert conn.execute("SELECT game_id FROM game_events").fetchone() == ("g2",)
    assert conn.execute(
        "SELECT value FROM maintenance_state WHERE name = 'event_reassignment'"
    ).fetchone() == ("1:1",)

    # A new event lands after the watermark, misattributed: still repaired.
    with conn:
        conn.execute(
            "INSERT INTO game_events (session_id, match_id, game_id, event_time, text) "
            "VALUES ('s1', 'm1', 'g1', '2026-07-01T12:12:00', 'You: cast [Consider]')"
        )
    conn.close()
    tracker._reassign_misattributed_game_events()
    conn = sqlite3.connect(tracker._console_db_path)
    assert conn.execute("SELECT game_id FROM game_events WHERE id = 2").fetchone() == ("g2",)
    assert conn.execute(
        "SELECT value FROM maintenance_state WHERE name = 'event_reassignment'"
    ).fetchone() == ("1:2",)

    # An already-checked event changed behind the watermark is not re-checked
    # by a launch (the passes only ever see new rows)...
    with conn:
        conn.execute("UPDATE game_events SET game_id = 'g1', match_id = 'm1' WHERE id = 1")
    conn.close()
    tracker._reassign_misattributed_game_events()
    conn = sqlite3.connect(tracker._console_db_path)
    assert conn.execute("SELECT game_id FROM game_events WHERE id = 1").fetchone() == ("g1",)
    # ...until the pass version is bumped, which is how a future fix asks for
    # a full re-check...
    tracker.EVENT_REASSIGNMENT_PASS_VERSION = 2
    conn.close()
    tracker._reassign_misattributed_game_events()
    conn = sqlite3.connect(tracker._console_db_path)
    assert conn.execute("SELECT game_id FROM game_events WHERE id = 1").fetchone() == ("g2",)
    assert conn.execute(
        "SELECT value FROM maintenance_state WHERE name = 'event_reassignment'"
    ).fetchone() == ("2:2",)
    # ...and db_audit --repair never uses the watermark at all.
    with conn:
        conn.execute("UPDATE game_events SET game_id = 'g1', match_id = 'm1' WHERE id = 1")
        assert _repair_game_event_assignments(conn) == 1
    conn.close()
    assert "Reassigned 1 game event(s)" in capsys.readouterr().out


def test_startup_turn_recovery_resumes_from_its_watermark(tmp_path, monkeypatch):
    tracker = make_tracker()
    tracker._console_db_path = _watermark_fixture(tmp_path)
    tracker.analytics = None
    seen = []
    real = AnalyticsStore.backfill_recovered_game_turn_times

    def recording(conn, game_id=None, *, min_game_rowid=None):
        seen.append(min_game_rowid)
        return real(conn, game_id, min_game_rowid=min_game_rowid)

    monkeypatch.setattr(
        AnalyticsStore, "backfill_recovered_game_turn_times", staticmethod(recording)
    )

    tracker._recover_missing_turn_timings()
    tracker._recover_missing_turn_timings()
    assert seen == [None, 2]  # first launch: every game; next launch: games after rowid 2

    # A third game recorded later is the only one the next launch looks at.
    conn = sqlite3.connect(tracker._console_db_path)
    with conn:
        conn.execute("INSERT INTO matches (id, session_id) VALUES ('m3', 's1')")
        conn.execute(
            "INSERT INTO games (id, session_id, match_id, started_at, ended_at, outcome, total_turns) "
            "VALUES ('g3', 's1', 'm3', '2026-07-01T12:20:00', '2026-07-01T12:25:00', 'win', 4)"
        )
    conn.close()
    tracker._recover_missing_turn_timings()
    assert seen[-1] == 2
    conn = sqlite3.connect(tracker._console_db_path)
    assert conn.execute(
        "SELECT value FROM maintenance_state WHERE name = 'turn_time_recovery'"
    ).fetchone() == ("1:3",)
    conn.close()
    tracker.TURN_RECOVERY_PASS_VERSION = 2
    tracker._recover_missing_turn_timings()
    assert seen[-1] is None


def test_maintenance_watermark_is_per_version(tmp_path):
    store = AnalyticsStore(tmp_path / "analytics.sqlite3")
    conn = store.connect()
    assert AnalyticsStore.maintenance_watermark(conn, "pass", 1) is None
    with conn:
        AnalyticsStore.set_maintenance_watermark(conn, "pass", 1, 42)
    assert AnalyticsStore.maintenance_watermark(conn, "pass", 1) == "42"
    assert AnalyticsStore.maintenance_watermark(conn, "pass", 2) is None
    with conn:
        AnalyticsStore.set_maintenance_watermark(conn, "pass", 2, 7)
    assert AnalyticsStore.maintenance_watermark(conn, "pass", 2) == "7"
    assert AnalyticsStore.maintenance_watermark(conn, "pass", 1) is None
    store.close()


def test_direct_challenge_follows_the_setting_once_per_game(monkeypatch):
    """Settings → Saved game modes: friend games are saved by default, kept
    out when the box is cleared, and a mid-game flip waits for the next game."""
    from mtga_tracker import tracker_analytics
    from mtga_tracker.settings import TRACKED_MODE_DEFAULTS

    saved = dict(TRACKED_MODE_DEFAULTS)
    reads = []

    def fake_modes():
        reads.append(1)
        return dict(saved)

    monkeypatch.setattr(tracker_analytics, "tracked_modes", fake_modes)
    tracker = make_tracker()
    tracker.game_state.format_str = "Traditional_DirectGame"
    assert tracker._untracked_mode_reason() is None
    saved["direct_challenge"] = False
    assert not tracker._is_untracked_match()

    tracker.game_state = type(tracker.game_state)()
    tracker.game_state.format_str = "Unknown"
    tracker.game_state.player_deck_event_name = "DirectGameBrawl"
    assert tracker._untracked_mode_reason() == "Direct Challenge"
    saved["direct_challenge"] = True
    assert tracker._is_untracked_match()

    # Other queues never read the setting.
    reads.clear()
    tracker.game_state = type(tracker.game_state)()
    tracker.game_state.format_str = "Play"
    saved["direct_challenge"] = False
    assert tracker._untracked_mode_reason() is None
    assert reads == []


def test_unsaved_modes_are_saved_once_their_box_is_ticked(monkeypatch):
    """Jump In, Midweek Magic, Momir, Welcome Deck Duels and practice vs
    Sparky stay out by default and are saved when ticked; a match of two
    modes needs both. Mid-game attaches are never saved."""
    from mtga_tracker import tracker_analytics
    from mtga_tracker.settings import TRACKED_MODE_DEFAULTS

    saved = dict(TRACKED_MODE_DEFAULTS)
    monkeypatch.setattr(tracker_analytics, "tracked_modes", lambda: dict(saved))

    def reason(format_str=None, event=None, opponent=None):
        tracker = make_tracker()
        tracker.game_state.format_str = format_str
        tracker.game_state.player_deck_event_name = event
        tracker.game_state.opponent_display_name = opponent
        return tracker._untracked_mode_reason()

    cases = {
        "jump_in": dict(format_str="Unknown", event="Jump_In_MSH"),
        "midweek_magic": dict(event="MWM_Pauper"),
        "momir": dict(format_str="Momir_Event"),
        "welcome_deck": dict(format_str="Welcome_Deck_Duels_HOB"),
        "practice": dict(format_str="Starter_Deck_Duels", opponent="Sparky"),
    }
    for mode, game in cases.items():
        assert reason(**game) == tracker_analytics.UNTRACKED_MODE_LABELS[mode]
        saved[mode] = True
        assert reason(**game) is None, mode
        saved[mode] = False

    # Momir run as a Midweek Magic event is saved only with both ticked.
    saved["momir"] = True
    assert reason(event="MWM_Momir") == "Midweek Magic"
    saved["midweek_magic"] = True
    assert reason(event="MWM_Momir") is None

    tracker = make_tracker()
    tracker.game_state.format_str = "Jump_In_MSH"
    saved["jump_in"] = True
    tracker.game_state.mid_game_attach = True
    assert tracker._untracked_mode_reason() is None
    assert tracker._is_untracked_match()


def test_full_state_does_not_replay_annotations_a_diff_delivered(monkeypatch):
    """Arena's GameStateType_Full can repeat annotations an earlier diff carried
    (a Mountain and The Naked Time printed "was sacrificed" twice, 2026-11-14).
    Repeats are skipped; a full state's new annotations and every diff still run,
    and a new game starts with no ids seen."""
    tracker = make_tracker()
    handled = []
    monkeypatch.setattr(
        tracker, "_process_annotation", lambda annotation, *a, **k: handled.append(annotation["id"])
    )
    info = {"matchID": "m1", "gameNumber": 1}
    sacrifice = {"id": 848, "type": ["AnnotationType_ZoneTransfer"], "affectedIds": [475]}
    tracker._process_game_events(
        {"type": "GameStateType_Diff", "gameInfo": info, "annotations": [sacrifice]}
    )
    tracker._process_game_events(
        {
            "type": "GameStateType_Full",
            "gameInfo": info,
            "annotations": [sacrifice, {"id": 860, "type": ["AnnotationType_ObjectIdChanged"]}],
        }
    )
    tracker._process_game_events(
        {"type": "GameStateType_Diff", "gameInfo": info, "annotations": [sacrifice]}
    )
    assert handled == [848, 860, 848]

    game_two = {"matchID": "m1", "gameNumber": 2}
    tracker._process_game_events(
        {"type": "GameStateType_Full", "gameInfo": game_two, "annotations": [sacrifice]}
    )
    assert handled == [848, 860, 848, 848]


def test_new_queue_join_does_not_relabel_a_game_awaiting_summary():
    tracker = make_tracker()
    tracker.game_state.in_match = tracker.game_state.match_complete = True
    tracker.game_state.format_str = "Play"
    tracker.game_state.player_deck_name = "First deck"
    request = {
        "EventName": "Play_Brawl_Historic",
        "Summary": {"Name": "New deck", "DeckId": "other"},
        "Deck": {"MainDeck": [{"cardId": 100501, "quantity": 1}]},
    }
    tracker._parse_match_metadata(
        "[UnityCrossThreadLogger]==> EventSetDeckV3 " + json.dumps({"request": json.dumps(request)})
    )
    assert tracker.game_state.player_deck_name == "First deck"
    assert tracker._starting_life_total_for_current_format() == 20


def test_submission_only_belongs_to_one_game(tmp_path):
    tracker = make_tracker()
    tracker.parser.log_path = str(tmp_path / "Player.log")
    tracker._store_submitted_deck([101], [102])
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)
    assert tracker.game_state.submitted_deck_cards == [101]
    tracker.game_state.reset()
    tracker._reset_new_game_tracking(opening_mulligan_prompt_seen=False)
    assert tracker.game_state.submitted_deck_cards == []
    assert tracker.game_state.submitted_sideboard_cards == []


def test_result_tail_does_not_borrow_winner_from_other_game(tmp_path):
    tracker = make_tracker()
    path = tmp_path / "Player.log"
    tracker.parser.log_path = str(path)
    tracker.game_state.arena_match_id = "current"
    tracker.game_state.game_number = 2

    def final(match, teams):
        return json.dumps(
            {
                "finalMatchResult": {
                    "matchId": match,
                    "resultList": [
                        {"scope": "MatchScope_Game", "winningTeamId": team} for team in teams
                    ],
                }
            }
        )

    path.write_text(final("previous", [1, 1]) + "\n" + final("current", [1]))
    tracker._try_resolve_winner_from_log_tail()
    assert tracker.game_state.winner_seat is None
    path.write_text(final("current", [1, 2, 1]))
    tracker._try_resolve_winner_from_log_tail()
    assert tracker.game_state.winner_seat == 2


def test_unrelated_departures_do_not_make_a_wipe():
    tracker = _threshold_setup()
    tracker._count_played_card_roles(1, 999, 700)
    tracker.game_state.object_snapshots.clear()
    tracker._settle_threshold_wipes(force=True)
    assert tracker._seat_stats(1)["wipes_played"] == 0
