"""Sideboard plans (sideboard_plans.py, migration 43): storage, the reset and
merge lists, and the read and write endpoints."""

import http.client
import json
import sqlite3
import threading
from http.server import ThreadingHTTPServer
from urllib.parse import quote

import pytest

from mtga_tracker import backup, dashboard, sideboard_plans
from mtga_tracker.analytics import AnalyticsStore
from tests.test_dashboard import _dashboard_handler_for


def _db(tmp_path, name="plans.sqlite3"):
    db_path = tmp_path / name
    with sqlite3.connect(db_path) as conn:
        AnalyticsStore.ensure_schema(conn)
    return db_path


def _plan(**overrides):
    body = {
        "deck": "Golgari Midrange",
        "deck_id": "deck-1",
        "opponent": "Control",
        "kind": "group",
        "side": "any",
        "note": "Discard first.",
        "base_main_count": 60,
        "decklist_digest": "abc",
        "cards_in": [{"name": "Duress", "quantity": 2}, {"name": "Cut Down", "quantity": 1}],
        "cards_out": [{"name": "Requiting Hex", "quantity": 2}],
    }
    body.update(overrides)
    return body


def _request(db_path, method, path, body=None, headers=None, raw=None):
    server = ThreadingHTTPServer(("127.0.0.1", 0), _dashboard_handler_for(db_path))
    thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    try:
        conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
        try:
            sent = {"Content-Type": "application/json"}
            sent.update(headers or {})
            data = (
                raw
                if raw is not None
                else (json.dumps(body).encode("utf-8") if body is not None else None)
            )
            conn.request(method, path, body=data, headers=sent if data is not None else {})
            response = conn.getresponse()
            text = response.read()
            try:
                payload = json.loads(text)
            except ValueError:
                payload = text.decode("utf-8", "replace")
            return response.status, payload
        finally:
            conn.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


# --- migration 43 --------------------------------------------------------------


def test_migration_43_adds_the_tables_and_runs_twice_safely(tmp_path):
    db_path = _db(tmp_path)
    conn = sqlite3.connect(db_path)
    assert sideboard_plans.table_ready(conn)
    conn.execute("DROP TABLE sideboard_plan_cards")
    conn.execute("DROP TABLE sideboard_plans")
    conn.execute("DELETE FROM schema_migrations WHERE version = 43")
    conn.commit()
    assert not sideboard_plans.table_ready(conn)

    AnalyticsStore.apply_pending_migrations(conn)

    assert sideboard_plans.table_ready(conn)
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 43").fetchone()
    AnalyticsStore._migrate_v43_sideboard_plans(conn)
    AnalyticsStore.ensure_schema(conn)
    # The key folds the opponent's case, not the deck's.
    conn.execute("INSERT INTO sideboard_plans (own_deck, opponent) VALUES ('Golgari', 'Control')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO sideboard_plans (own_deck, opponent) VALUES ('Golgari', 'control')"
        )
    conn.execute("INSERT INTO sideboard_plans (own_deck, opponent) VALUES ('golgari', 'Control')")
    conn.close()


def test_migration_43_rolls_back_alone_on_failure(tmp_path, monkeypatch):
    db_path = _db(tmp_path)
    conn = sqlite3.connect(db_path)
    conn.execute("DROP TABLE sideboard_plan_cards")
    conn.execute("DROP TABLE sideboard_plans")
    conn.execute("DELETE FROM schema_migrations WHERE version = 43")
    conn.commit()

    def broken(conn):
        sideboard_plans.create_tables(conn)
        raise RuntimeError("boom")

    steps = [
        (version, broken if version == 43 else step)
        for version, step in AnalyticsStore.migration_steps()
    ]
    monkeypatch.setattr(AnalyticsStore, "migration_steps", staticmethod(lambda: tuple(steps)))
    with pytest.raises(RuntimeError):
        AnalyticsStore.apply_pending_migrations(conn)
    assert not sideboard_plans.table_ready(conn)
    assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version = 43").fetchone()
    assert conn.execute("SELECT 1 FROM schema_migrations WHERE version = 42").fetchone()
    conn.close()


# --- reset and merge -------------------------------------------------------------


def test_reset_keeps_the_plans():
    for table in ("sideboard_plans", "sideboard_plan_cards"):
        assert table in dashboard.RESET_KEPT_TABLES
        assert table not in dashboard.RESET_TABLES
        assert table in backup.MERGE_SKIP_TABLES


def test_merge_adds_the_backups_plans_and_keeps_the_local_one(tmp_path):
    local = _db(tmp_path, "local.sqlite3")
    other = _db(tmp_path, "other.sqlite3")
    sideboard_plans.save_plan(local, _plan(note="Local note"))
    sideboard_plans.save_plan(other, _plan(note="Backup note"))
    sideboard_plans.save_plan(
        other, _plan(opponent="Aggro", note="Only in the backup", cards_out=[])
    )
    with sqlite3.connect(local) as conn:
        conn.execute("ATTACH DATABASE ? AS src", (str(other),))
        assert sideboard_plans.merge_plans(conn, "src") == 1
        conn.commit()
        conn.execute("DETACH DATABASE src")
        kept = sideboard_plans.read_plan(conn, "Golgari Midrange", "control")
        added = sideboard_plans.read_plan(conn, "Golgari Midrange", "Aggro")
    assert kept["note"] == "Local note"
    assert added["note"] == "Only in the backup"
    assert [line["name"] for line in added["cards_in"]] == ["Duress", "Cut Down"]
    assert added["cards_out"] == []


def test_merge_skips_a_backup_without_the_tables(tmp_path):
    local = _db(tmp_path, "local.sqlite3")
    other = _db(tmp_path, "other.sqlite3")
    with sqlite3.connect(other) as conn:
        conn.execute("DROP TABLE sideboard_plan_cards")
        conn.execute("DROP TABLE sideboard_plans")
    with sqlite3.connect(local) as conn:
        conn.execute("ATTACH DATABASE ? AS src", (str(other),))
        assert sideboard_plans.merge_plans(conn, "src") == 0


# --- storage -----------------------------------------------------------------------


def test_save_replace_and_remove(tmp_path):
    db_path = _db(tmp_path)
    first = sideboard_plans.save_plan(db_path, _plan())
    assert first["own_deck"] == "Golgari Midrange"
    assert [(c["name"], c["quantity"]) for c in first["cards_in"]] == [
        ("Duress", 2),
        ("Cut Down", 1),
    ]
    second = sideboard_plans.save_plan(
        db_path,
        _plan(
            opponent="CONTROL",
            note="",
            cards_in=[{"name": "Duress (Sorcery)", "quantity": 3}],
            cards_out=[{"name": "Cut Down", "quantity": 1}],
        ),
    )
    assert second["created_at"] == first["created_at"]
    assert second["note"] is None
    # The display name is cleaned as decklists are.
    assert second["cards_in"] == [{"name": "Duress", "quantity": 3, "arena_id": None}]
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM sideboard_plans").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM sideboard_plan_cards").fetchone()[0] == 2
    assert sideboard_plans.remove_plan(db_path, _plan())["removed"] is True
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM sideboard_plan_cards").fetchone()[0] == 0
    with pytest.raises(sideboard_plans.PlanRefused) as refused:
        sideboard_plans.remove_plan(db_path, _plan())
    assert refused.value.status == 404


def test_the_arena_deck_id_finds_a_renamed_deck(tmp_path):
    db_path = _db(tmp_path)
    sideboard_plans.save_plan(db_path, _plan())
    with sqlite3.connect(db_path) as conn:
        found = sideboard_plans.read_plan(conn, "Golgari Rot", "Control", deck_id="deck-1")
        assert sideboard_plans.read_plan(conn, "Golgari Rot", "Control") is None
    assert found["own_deck"] == "Golgari Midrange"
    saved = sideboard_plans.save_plan(db_path, _plan(deck="Golgari Rot"))
    assert saved["own_deck"] == "Golgari Rot"
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM sideboard_plans").fetchone()[0] == 1


@pytest.mark.parametrize(
    "overrides",
    [
        {"deck": ""},
        {"deck": "x" * 201},
        {"opponent": None},
        {"kind": "set"},
        {"side": "both"},
        {"note": "n" * 2001},
        {"note": 5},
        {"cards_in": [{"name": "Duress", "quantity": 0}]},
        {"cards_in": [{"name": "Duress", "quantity": 61}]},
        {"cards_in": [{"name": "Duress", "quantity": True}]},
        {"cards_in": [{"name": "", "quantity": 1}]},
        {"cards_in": [{"name": f"Card {n}", "quantity": 1} for n in range(41)]},
        {"cards_in": [{"name": "Duress", "quantity": 1}, {"name": "duress", "quantity": 1}]},
        {"cards_out": [{"name": "Duress", "quantity": 1}]},
        {"cards_in": "Duress"},
        {"base_main_count": -1},
    ],
)
def test_every_bound_is_refused(tmp_path, overrides):
    db_path = _db(tmp_path)
    with pytest.raises(sideboard_plans.PlanRefused) as refused:
        sideboard_plans.save_plan(db_path, _plan(**overrides))
    assert refused.value.status == 400


def test_without_the_tables_reads_are_not_ready_and_writes_409(tmp_path):
    db_path = _db(tmp_path)
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE sideboard_plan_cards")
        conn.execute("DROP TABLE sideboard_plans")
    with pytest.raises(sideboard_plans.PlanRefused) as refused:
        sideboard_plans.save_plan(db_path, _plan())
    assert refused.value.status == 409
    status, body = sideboard_plans.handle_get(
        "/api/sideboard-plans", {"group": ["Control"], "deck": ["Golgari Midrange"]}, db_path
    )
    assert (status, body) == (200, {"ready": False, "plan": None})


# --- HTTP --------------------------------------------------------------------------


def test_http_save_read_list_and_remove(tmp_path):
    db_path = _db(tmp_path)
    status, body = _request(db_path, "POST", "/api/sideboard-plans", _plan())
    assert status == 200 and body["plan"]["note"] == "Discard first."
    status, body = _request(
        db_path,
        "GET",
        f"/api/sideboard-plans?group=control&deck={quote('Golgari Midrange')}",
    )
    assert status == 200 and body["ready"] is True
    assert body["plan"]["cards_out"] == [{"name": "Requiting Hex", "quantity": 2, "arena_id": None}]
    status, body = _request(db_path, "GET", "/api/sideboard-plans?group=Control")
    assert status == 200 and [plan["own_deck"] for plan in body["plans"]] == ["Golgari Midrange"]
    status, body = _request(
        db_path,
        "POST",
        "/api/sideboard-plans/remove",
        {"deck": "Golgari Midrange", "opponent": "Control"},
    )
    assert (status, body) == (200, {"removed": True})
    assert _request(db_path, "GET", "/api/sideboard-plans")[0] == 400


def test_http_guards(tmp_path):
    db_path = _db(tmp_path)
    assert (
        _request(db_path, "POST", "/api/sideboard-plans", _plan(), {"Origin": "http://evil.test"})[
            0
        ]
        == 403
    )
    assert (
        _request(db_path, "POST", "/api/sideboard-plans", _plan(), {"Content-Type": "text/plain"})[
            0
        ]
        == 403
    )
    assert (
        _request(
            db_path, "POST", "/api/sideboard-plans", _plan(), {"Origin": "http://localhost:5173"}
        )[0]
        == 200
    )
    assert _request(db_path, "POST", "/api/sideboard-plans", raw=b"{nope")[0] == 400
    assert _request(db_path, "POST", "/api/sideboard-plans", raw=b"x" * 70_000)[0] == 400
    status, body = _request(db_path, "POST", "/api/sideboard-plans", _plan(kind="exact"))
    assert status == 400 and "kind" in body["error"]
    with sqlite3.connect(db_path) as conn:
        conn.execute("DROP TABLE sideboard_plan_cards")
        conn.execute("DROP TABLE sideboard_plans")
    status, body = _request(db_path, "POST", "/api/sideboard-plans", _plan())
    assert status == 409 and "Open the tracker once" in body["error"]


def test_a_deck_name_is_stored_and_found_exactly_as_the_games_carry_it(tmp_path):
    db_path = _db(tmp_path)
    name = " Golgari  Midrange  "
    saved = sideboard_plans.save_plan(db_path, _plan(deck=name, deck_id=None))
    assert saved["own_deck"] == name
    with sqlite3.connect(db_path) as conn:
        assert sideboard_plans.read_plan(conn, name, "Control")["own_deck"] == name
        assert sideboard_plans.read_plan(conn, "Golgari Midrange", "Control") is None
    status, body = _request(
        db_path, "GET", f"/api/sideboard-plans?group=Control&deck={quote(name)}"
    )
    assert status == 200 and body["plan"]["own_deck"] == name
    with pytest.raises(sideboard_plans.PlanRefused):
        sideboard_plans.save_plan(db_path, _plan(deck="   "))
    assert sideboard_plans.remove_plan(db_path, {"deck": name, "opponent": "Control"}) == {
        "removed": True
    }


def test_one_click_plan_checks_digest_copies_and_balance_in_write(tmp_path, monkeypatch):
    from mtga_tracker import matchup_sideboard

    db = _db(tmp_path)
    deck = dict(
        digest="abc",
        main=[dict(name="Requiting Hex", quantity=3)],
        sideboard=[dict(name="Duress", quantity=2)],
    )
    monkeypatch.setattr(matchup_sideboard, "_newest_decklist", lambda *args: deck)
    body = _plan(check_suggestion=True, cards_in=[dict(name="Duress", quantity=2)])
    for change in (
        dict(decklist_digest="old"),
        dict(cards_in=[dict(name="Duress", quantity=3)]),
        dict(cards_out=[dict(name="Requiting Hex", quantity=1)]),
    ):
        with pytest.raises(sideboard_plans.PlanRefused):
            sideboard_plans.save_plan(db, dict(body, **change))
    assert sideboard_plans.save_plan(db, body)["cards_in"][0]["quantity"] == 2
