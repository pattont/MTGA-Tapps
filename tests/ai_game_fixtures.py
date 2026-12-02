"""Second Opinion test games: the anonymized replay fixtures loaded into a
fresh database, and a made-up Arena card database for their card text.

Display names are replaced by unique strings and deck names by made-up ones,
so a test can look for them in everything a prompt holds."""

import json
import sqlite3
from pathlib import Path

from mtga_tracker import card_database
from mtga_tracker.analytics import AnalyticsStore
from mtga_tracker.card_database import CardDatabase

REPLAY_FIXTURES = Path(__file__).parent / "fixtures" / "replay"
PLAYER_NAME = "Quorvalith"
OPPONENT_NAME = "Brindlewex"
PLAYER_DECK = "Test Deck Alpha"


def load_replay_fixture(
    db_path: Path,
    name: str,
    *,
    player_name: str = PLAYER_NAME,
    opponent_name: str = OPPONENT_NAME,
    recorded: bool = True,
) -> str:
    """Load ``tests/fixtures/replay/<name>.json`` into ``db_path``; the game id."""
    data = json.loads((REPLAY_FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
    conn = sqlite3.connect(db_path)
    try:
        AnalyticsStore.ensure_schema(conn)
        game = data["games"][0]
        conn.execute(
            "INSERT OR IGNORE INTO tracker_sessions (id, started_at) VALUES (?, ?)",
            (game["session_id"], game["started_at"]),
        )
        for table, rows in data.items():
            if not rows:
                continue
            columns = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
            for row in rows:
                keys = [key for key in row if key in columns]
                conn.execute(
                    f"INSERT OR IGNORE INTO {table} ({', '.join(keys)}) "
                    f"VALUES ({', '.join('?' * len(keys))})",
                    [row[key] for key in keys],
                )
        conn.execute(
            "UPDATE participants SET display_name = CASE role WHEN 'player' THEN ? ELSE ? END, "
            "deck_name = CASE role WHEN 'player' THEN ? ELSE deck_name END WHERE game_id = ?",
            (player_name, opponent_name, PLAYER_DECK, game["id"]),
        )
        conn.execute(
            "UPDATE games SET replay_version = ? WHERE id = ?",
            (1 if recorded else None, game["id"]),
        )
        conn.commit()
        return str(game["id"])
    finally:
        conn.close()


def fixture_cards(name: str):
    """[(card name, is a land)] of a replay fixture."""
    data = json.loads((REPLAY_FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
    return sorted(
        {
            (str(card["name"]), card.get("primary_type") == "Land")
            for card in data["cards"]
            if card.get("name")
        }
    )


def write_card_db(folder: Path, cards, *, extra=None):
    """A made-up Raw_CardDatabase: lands tap for mana, every other card
    "you gain N life" (lower case: a test names an opponent "Gain")."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "Raw_CardDatabase_test.mtga"
    conn = sqlite3.connect(path)
    conn.execute(
        'CREATE TABLE "Cards" ("GrpId" INTEGER, "TitleId" INTEGER, "OldSchoolManaText" TEXT, '
        '"Power" TEXT, "Toughness" TEXT, "AbilityIds" TEXT, "Types" TEXT, "IsToken" INTEGER, '
        '"IsPrimaryCard" INTEGER)'
    )
    conn.execute(
        'CREATE TABLE "Localizations_enUS" ("LocId" INTEGER, "Formatted" INTEGER, "Loc" TEXT)'
    )
    texts = dict(extra or {})
    for index, (name, land) in enumerate(cards, start=1):
        title, ability = 10_000 + index, 20_000 + index
        if name in texts:
            body = texts[name]
        elif land:
            body = "{oT}: Add {oG}."
        else:
            body = f"When CARDNAME enters, you gain {index % 4 + 1} life."
        conn.execute(
            'INSERT INTO "Cards" VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)',
            (
                index,
                title,
                None if land else f"o{index % 3 + 1}oG",
                None if land else "2",
                None if land else "2",
                f"{index}:{ability}",
                "5" if land else "2",
            ),
        )
        conn.execute('INSERT INTO "Localizations_enUS" VALUES (?, 0, ?)', (title, name))
        conn.execute('INSERT INTO "Localizations_enUS" VALUES (?, 0, ?)', (ability, body))
        conn.execute(
            'INSERT INTO "Localizations_enUS" VALUES (?, 1, ?)', (ability, f"<i>{body}</i>")
        )
    conn.commit()
    conn.close()
    return path


def use_card_db(monkeypatch, folder: Path):
    """Point Arena's card database (and the prompts) at a made-up one."""
    from mtga_tracker import ai_prompts

    monkeypatch.setattr(
        card_database,
        "get_mtga_raw_card_db_folders",
        lambda mtga_data_dir=None, log_path=None: [folder],
    )
    cards = CardDatabase()
    monkeypatch.setattr(ai_prompts, "_card_db", lambda: cards)
    return cards
