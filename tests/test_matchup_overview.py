import json
import sqlite3

from mtga_tracker import dashboard, matchup_overview, matchup_sideboard, sideboard_plans
from tests.test_matchup_sideboard import BO3, BOARDED, _build, _game

DECK = "Golgari Midrange"


def history(tmp_path):
    return _build(
        tmp_path,
        [
            ("a", BO3, 3, "2026-06-01", [_game(1, "win"), _game(2, "loss", main=BOARDED)]),
            ("b", "Play", 1, "2026-06-02", [_game(1, "draw", opp="Orzhov Lifegain")]),
            ("c", "Play_Brawl_Historic", 1, "2026-06-03", [_game(1, "loss")]),
        ],
    )


def test_grid_rows_follow_filters_names_and_public_plays(tmp_path, monkeypatch):
    db = history(tmp_path)
    with sqlite3.connect(db) as conn:
        for n, (gid, name, plays) in enumerate(
            [
                ("a-1", "Shock", 4),
                ("a-1", "Shock (Instant)", 1),
                ("a-2", "Zap", 1),
                ("b-1", "Zap", 1),
                ("b-1", "Hidden", 0),
                ("a-1", "Plains (Land)", 3),
                ("b-1", "Plains (Land)", 4),
            ]
        ):
            conn.execute(
                "INSERT INTO game_card_summary(game_id, participant_id, card_id, display_name, played_count) "
                "VALUES (?, ?, ?, ?, ?)",
                (gid, f"o-{gid}", n + 1, name, plays),
            )
    monkeypatch.setattr(dashboard, "_SQL_IN_CHUNK", 1)
    (row,) = matchup_overview.overview(db)["rows"]
    assert row == {
        "names": ["Azorius Lifegain", "Orzhov Lifegain"],
        "card": "Zap",
        "recent": ["draw", "loss", "win"],
        "plans": {DECK: "missing"},
    }
    rows = matchup_overview.overview(db, grouped=False)["rows"]
    assert [r["card"] for r in rows] == ["Zap", "Shock"]
    assert rows[0]["plans"] == {}
    assert matchup_overview.overview(db, deck="Another deck")["rows"] == []
    assert matchup_overview.overview(db, until="2026-06-01")["rows"] == [rows[1]]


def test_status_uses_registered_list_and_plan_updates_without_notes(tmp_path):
    db = history(tmp_path)

    def read():
        status, body = matchup_overview.handle_get("/api/matchup/overview", {}, db)
        assert status == 200 and b"private" not in body
        return json.loads(body)["rows"][0]["plans"][DECK]

    with sqlite3.connect(db) as conn:
        digest = matchup_sideboard._newest_decklist(conn, DECK, True)["digest"]
    assert read() == "missing"
    plan = dict(
        deck="Previous",
        deck_id="arena-1",
        opponent="lifegain",
        decklist_digest=digest,
        note="private",
        cards_in=[],
        cards_out=[],
    )
    sideboard_plans.save_plan(db, plan)
    assert read() == "saved"
    sideboard_plans.save_plan(db, dict(plan, decklist_digest="old"))
    assert read() == "changed"
    sideboard_plans.remove_plan(db, plan)
    assert read() == "missing"


def test_people_unlimited_filtered_match_records_and_last_known_deck(tmp_path):
    db = history(tmp_path)
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE matches SET match_result='win' WHERE id='a'")
    status, body = matchup_overview.handle_get("/api/matchup/overview", {"view": ["people"]}, db)
    assert status == 200
    (person,) = json.loads(body)["people"]
    assert person["games"] == 3
    assert person["recent"] == ["loss", "draw", "win"]
    assert person["last_deck"] == "Orzhov Lifegain"
    assert person["colors"] == "WB"
    assert person["wins"] == person["losses"] == 1
    from mtga_tracker.matchup_tabs import read

    (filtered,) = read(db, "people", fmt=BO3, deck=DECK, until="2026-06-01")["people"]
    assert filtered["games"] == 1 and filtered["recent"] == ["win"]
    assert filtered["last_deck"] == "Azorius Lifegain"


def test_color_detail_groups_by_seen_letters_not_names(tmp_path, monkeypatch):
    db = history(tmp_path)
    monkeypatch.setattr(
        dashboard,
        "_opponent_letters",
        lambda conn, ids: {
            "a-1": ("U", ""),
            "a-2": ("BU", ""),
            "b-1": ("U", ""),
            "c-1": ("U", "U"),
        },
    )
    _, body = matchup_overview.handle_get("/api/matchup/overview", {"view": ["colors"]}, db)
    colors = json.loads(body)["colors"]
    assert colors["U"] == [
        dict(
            group="Lifegain",
            names=["Azorius Lifegain", "Orzhov Lifegain"],
            games=2,
            wins=1,
            losses=0,
        )
    ]
    assert colors["UB"][0]["losses"] == 1


def test_personal_meta_insights_include_current_bo3_only_and_refresh_saved_plans(tmp_path):
    from mtga_tracker import personal_meta

    db = history(tmp_path)
    query = {"insights": ["1"], "since": ["2026-05-26"], "until": ["2026-06-02"]}

    def read():
        status, body = personal_meta.handle_get("/api/personal-meta", query, db)
        assert status == 200 and b"private" not in body
        return json.loads(body)

    data = read()
    row = data["rows"][0]
    assert len(data["weeks"]) == 4
    assert row["trend"] == [0, 0, 0, 3]
    assert row["colors"] == "W"
    assert row["plans"] == {DECK: "missing"}
    sideboard_plans.save_plan(
        db, dict(deck=DECK, opponent="Lifegain", note="private", cards_in=[], cards_out=[])
    )
    assert read()["rows"][0]["plans"] == {DECK: "saved"}
    query["best_of"] = ["1"]
    assert read()["rows"][0]["plans"] == {}
    assert read()["rows"][0]["trend"] == [0, 0, 0, 1]
    query.update(since=["2026-06-03"], until=["2026-06-09"])
    assert read()["rows"][0]["trend"] == [1, 0]
