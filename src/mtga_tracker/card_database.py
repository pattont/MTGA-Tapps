"""Card database for resolving MTGA card IDs to names.

Uses Scryfall API with MTGJSON as backup, with local caching to avoid excessive API calls.
Supports 17Lands CSV (17LandsCards.csv), Scryfall bulk file, and MTGJSON for offline lookups.
"""

import csv
import json
import time
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Dict, Any, Iterable, List, Tuple
import urllib.request
import urllib.error
from .paths import DATA_DIR, get_mtga_raw_card_db_folders

try:
    import ijson
except ImportError:
    ijson = None  # type: ignore

#: Arena ability families (Abilities.BaseId) with card-specific variants.
REPLAY_KEYWORD_BASE_IDS = {
    35: "flashback",
    199: "escape",
    215: "disturb",
    362: "harmonize",
    328: "plot",
    211: "ward",  # Each cost has its own ability id.
}
#: Standalone battlefield keywords by Abilities.Id. In particular, matching
#: BaseId 10 would also give full hexproof to cards with hexproof from one color.
REPLAY_KEYWORD_ABILITY_IDS = {
    1: "deathtouch",
    2: "defender",
    3: "double strike",
    6: "first strike",
    8: "flying",
    9: "haste",
    10: "hexproof",
    12: "lifelink",
    13: "reach",
    14: "trample",
    15: "vigilance",
    104: "indestructible",
    142: "menace",
    211: "ward",
}
#: Rules text that lets a card be cast while it is exiled, read from Arena's
#: English ability text, by replay keyword: ``cast_from_exile`` wherever the
#: card was exiled from ("You may cast this card from exile.": Eternal Scourge,
#: Squee), ``cast_while_exiled`` only after the card's own ability exiled it
#: from the hand (Emrakul, the Exigent Doom's cycle: "Exile this card from your
#: hand: ... You may cast this card for as long as it remains exiled.").
#: Conditional permissions ("as long as you control a Lukka planeswalker") are
#: left out.
CAST_FROM_EXILE_TEXT = {
    "cast_from_exile": re.compile(
        r"\byou may cast this card from (?:your graveyard or from )?exile\s*\.", re.IGNORECASE
    ),
    "cast_while_exiled": re.compile(
        r"\bexile this card from your hand\b.*\byou may cast this card for as long as it "
        r"remains exiled\s*\.",
        re.IGNORECASE | re.DOTALL,
    ),
}


@dataclass(frozen=True)
class CardText:
    """A card as printed, from Arena's local card database (AI Coach
    sends it so a model reads the card, not its memory of it)."""

    name: str  # Arena's title
    cost: Optional[str]  # "{2}{W}", or None (lands)
    power: Optional[str]
    toughness: Optional[str]
    texts: Tuple[str, ...]  # each ability's rules text, symbols as printed
    land: bool = False


#: Cards.LinkedFaceType of a back face: a transforming card's back, a modal
#: double-faced card's back.
TRANSFORM_BACK_FACE_TYPE = 1
BACK_FACE_TYPES = (TRANSFORM_BACK_FACE_TYPE, 9)
#: Arena's CardType enum (Enums table, Type = 'CardType'), in printed order.
ARENA_CARD_TYPES = {
    11: "Kindred",
    1: "Artifact",
    3: "Enchantment",
    5: "Land",
    8: "Planeswalker",
    14: "Battle",
    2: "Creature",
    4: "Instant",
    10: "Sorcery",
}


class CardDatabase:
    """Resolves MTGA card IDs (grpId) to card names using Scryfall API with fallback.

    Tries multiple methods in order:
    1. Scryfall direct lookup: /cards/arena/{grpId}
    2. Scryfall search: /cards/search?q=arena:{grpId}

    Uses local caching to avoid excessive API calls.
    """

    _RAW_TYPE_CATEGORY_BY_CODE = {
        "1": "Artifact",
        "2": "Creature",
        "3": "Enchantment",
        "4": "Instant",
        "5": "Land",
        "8": "Planeswalker",
        "10": "Sorcery",
    }

    def __init__(
        self,
        cache_path: Optional[str] = None,
        log_path: Optional[str] = None,
        mtga_data_dir: Optional[str] = None,
    ):
        """Initialize the card database.

        Args:
            cache_path: Path to cache file. Defaults to data/card_cache.json
            log_path: Optional path to MTGA Player.log for extracting card names
            mtga_data_dir: Optional path to MTGA data root (for Raw_CardDatabase_*.mtga / data_cards_*.mtga)
        """
        if cache_path is None:
            cache_path = DATA_DIR / "card_cache.json"
        else:
            cache_path = Path(cache_path)

        self.cache_path = cache_path
        # Session-only in-memory cache: avoid re-querying the same card in one run (e.g. same deck)
        self.cache: Dict[int, str] = {}
        self.log_path = log_path
        self._mtga_data_dir = mtga_data_dir
        # Unused now (card names from local SQLite only); kept so other methods don't break if called
        self.lands17_cache: Dict[int, str] = {}
        self.mtgjson_cache: Dict[int, str] = {}
        self.scryfall_arena_index: Dict[int, str] = {}
        self.log_cache: Dict[int, str] = {}
        self.type_category_cache: Dict[int, Optional[str]] = {}
        self.last_api_call = 0
        self.api_delay = 0.1
        # Local MTGA SQLite DB: path resolved on first lookup (no preload)
        self._mtga_db_path: Optional[Path] = None
        self._mtga_db_resolved: bool = False
        # One newer-DB re-scan allowed initially; re-armed at each game end.
        self._db_recheck_armed: bool = True
        self._ability_text_cache: Dict[int, Dict[int, str]] = {}
        self._activated_ability_ids: Optional[frozenset] = None

    _17LANDS_CSV_URL = "https://17lands-public.s3.amazonaws.com/analysis_data/cards/cards.csv"

    def _ensure_17lands_csv(self) -> None:
        """Download 17Lands cards CSV on startup if missing or to refresh (~1.5MB).

        Writes to data/17LandsCards.csv. On download failure, any existing file is left
        unchanged. Uses urllib; no extra dependencies.
        """
        csv_path = self.cache_path.parent / "17LandsCards.csv"
        try:
            req = urllib.request.Request(self._17LANDS_CSV_URL)
            req.add_header("User-Agent", "MTGA-Tracker/1.0")
            with urllib.request.urlopen(req, timeout=60) as response:
                data = response.read()
            # Write atomically via temp file
            self.cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = csv_path.with_suffix(".csv.tmp")
            with open(tmp, "wb") as f:
                f.write(data)
            tmp.replace(csv_path)
        except Exception as e:
            if not csv_path.exists():
                print(f"⚠ Could not download 17Lands cards list: {e}")

    def _load_17lands_cards(self) -> None:
        """Load id -> name from 17LandsCards.csv in the data folder.

        CSV format: id,expansion,name,rarity,... — id is MTGA grpId, name is card name.
        Used right after card_cache for Arena coverage (17Lands often has arena_id where
        MTGJSON/Scryfall are missing).
        """
        csv_path = self.cache_path.parent / "17LandsCards.csv"
        if not csv_path.exists():
            return
        try:
            with open(csv_path, "r", encoding="utf-8", newline="") as f:
                reader = csv.DictReader(f)
                if "id" not in (reader.fieldnames or []) or "name" not in (reader.fieldnames or []):
                    return
                for row in reader:
                    id_str = row.get("id", "").strip()
                    name = (row.get("name") or "").strip()
                    if id_str and name:
                        try:
                            self.lands17_cache[int(id_str)] = name
                        except (ValueError, TypeError):
                            continue
            if self.lands17_cache:
                print(f"✓ Loaded {len(self.lands17_cache)} cards from 17LandsCards.csv")
        except Exception as e:
            print(f"Warning: Could not load 17LandsCards.csv: {e}")

    def _find_mtga_card_database_paths(self) -> List[tuple]:
        """Find Raw_CardDatabase_*.mtga via override, Player.log header, or default installs."""
        out = []
        for folder in get_mtga_raw_card_db_folders(self._mtga_data_dir, log_path=self.log_path):
            for p in folder.glob("Raw_CardDatabase_*.mtga"):
                if p.is_file() and not p.name.endswith(".mtga.dat"):
                    out.append((p, None))
        out.sort(key=lambda x: x[0].stat().st_mtime, reverse=True)
        return out

    def _resolve_mtga_db_path(self) -> Optional[Path]:
        """Resolve path to Raw_CardDatabase_*.mtga once; cache in self._mtga_db_path."""
        if self._mtga_db_resolved:
            if self._mtga_db_path and self._mtga_db_path.exists():
                return self._mtga_db_path
            # Arena can download/update Raw_CardDatabase after the tracker process starts.
            # A previous miss must not poison card-name resolution for the whole session.
        self._mtga_db_resolved = True
        paths = self._find_mtga_card_database_paths()
        if paths:
            self._mtga_db_path = paths[0][0]
            return self._mtga_db_path
        self._mtga_db_path = None
        return None

    @staticmethod
    def _connect_mtga_db(db_path: Path):
        """Open Arena's card DB strictly read-only.

        A plain sqlite3.connect() CREATES an empty file when the path does
        not exist — inside Arena's own folder, which we must never write to
        (e.g. if Arena removes the DB between our exists() check and the
        connect). mode=ro makes that a clean exception instead.
        """
        import sqlite3

        return sqlite3.connect(f"file:{Path(db_path).as_posix()}?mode=ro", uri=True)

    def allow_db_recheck(self) -> None:
        """Arm ONE re-scan for a newer Arena card DB.

        Called by the tracker at each game end (and once at construction).
        The next lookup MISS consumes it — so on set-release day the first
        unknown new-set card after a game boundary switches the session to
        the new database, while ordinary play never rescans the folder.
        """
        self._db_recheck_armed = True

    def _recheck_for_newer_db(self) -> bool:
        """After a lookup miss, see if Arena has downloaded a newer card DB.

        On set-release day Arena drops a NEW Raw_CardDatabase while the
        tracker is running — sometimes alongside the old one, which still
        exists and so never fails the cached-path check. A miss on an
        unknown id is the tell. Runs at most once per arming (one per game),
        so genuinely unknown ids (art variants, tokens) cost nothing extra.
        Returns True when the resolved DB actually changed.
        """
        if not getattr(self, "_db_recheck_armed", False):
            return False
        self._db_recheck_armed = False
        try:
            paths = self._find_mtga_card_database_paths()
        except OSError:
            return False
        if not paths:
            return False
        newest = paths[0][0]
        if self._mtga_db_path is not None and newest == self._mtga_db_path:
            return False
        self._mtga_db_path = newest
        self._mtga_db_resolved = True
        return True

    def _query_mtga_local_db(self, grp_id: int) -> Optional[str]:
        """Look up card name for grp_id from local MTGA SQLite (Cards ⋈ Localizations_enUS). On-demand only."""
        db_path = self._resolve_mtga_db_path()
        if not db_path:
            return None
        name = self._query_name_from_db(db_path, grp_id)
        if name:
            return name
        # Miss: a brand-new set's card may live in a NEWER card DB that
        # Arena downloaded mid-session. Switch and retry once.
        if self._recheck_for_newer_db() and self._mtga_db_path is not None:
            return self._query_name_from_db(self._mtga_db_path, grp_id)
        return None

    def _query_name_from_db(self, db_path: Path, grp_id: int) -> Optional[str]:
        try:
            conn = self._connect_mtga_db(db_path)
            cur = conn.cursor()
            # Cards.TitleId = Localizations_enUS.LocId; get name for this GrpId
            cur.execute(
                'SELECT l."loc" FROM "Cards" c '
                'JOIN "Localizations_enUS" l ON c."TitleId" = l."LocId" '
                'WHERE c."GrpId" = ?',
                (grp_id,),
            )
            row = cur.fetchone()
            conn.close()
            if row and row[0]:
                return (row[0] or "").strip()
        except Exception:
            pass
        return None

    def knows_grp_id(self, grp_id: int) -> Optional[bool]:
        """Whether Arena's card database has a Cards row for this grpId.

        None when the database cannot be reached — callers must treat that
        as "don't know", never as "not a card".
        """
        db_path = self._resolve_mtga_db_path()
        if not db_path:
            return None
        try:
            conn = self._connect_mtga_db(db_path)
            try:
                row = conn.execute('SELECT 1 FROM "Cards" WHERE "GrpId" = ? LIMIT 1', (int(grp_id),)).fetchone()
            finally:
                conn.close()
        except Exception:
            return None
        return row is not None

    @staticmethod
    def _parse_ability_mapping(raw: Optional[str]) -> Dict[int, int]:
        """Parse MTGA AbilityIds/HiddenAbilityIds text into {abilityGrpId: localizationId}."""
        out: Dict[int, int] = {}
        if not isinstance(raw, str) or not raw.strip():
            return out
        for part in raw.split(","):
            if ":" not in part:
                continue
            left, right = part.split(":", 1)
            try:
                out[int(left.strip())] = int(right.strip())
            except (TypeError, ValueError):
                continue
        return out

    def _query_mtga_local_ability_texts(self, grp_id: int) -> Dict[int, str]:
        """Look up ability text mappings for one card grpId from local MTGA SQLite."""
        import sqlite3

        if grp_id in self._ability_text_cache:
            return self._ability_text_cache[grp_id]

        db_path = self._resolve_mtga_db_path()
        if not db_path:
            self._ability_text_cache[grp_id] = {}
            return {}

        resolved: Dict[int, str] = {}
        try:
            conn = self._connect_mtga_db(db_path)
            cur = conn.cursor()
            cur.execute(
                'SELECT "AbilityIds", "HiddenAbilityIds" FROM "Cards" WHERE "GrpId" = ?',
                (grp_id,),
            )
            row = cur.fetchone()
            if row:
                ability_map = self._parse_ability_mapping(row[0])
                hidden_map = self._parse_ability_mapping(row[1])
                all_loc_ids = {**ability_map, **hidden_map}
                for ability_grp_id, loc_id in all_loc_ids.items():
                    cur.execute(
                        'SELECT "Loc" FROM "Localizations_enUS" WHERE "LocId" = ?',
                        (loc_id,),
                    )
                    loc_row = cur.fetchone()
                    if loc_row and loc_row[0]:
                        resolved[int(ability_grp_id)] = str(loc_row[0]).strip()
            conn.close()
        except Exception:
            resolved = {}

        self._ability_text_cache[grp_id] = resolved
        return resolved

    #: Cost-column candidates across Arena client versions, most likely first.
    _MANA_COST_COLUMN_CANDIDATES = (
        "OldSchoolManaText",
        "CastingCost",
        "ManaCost",
        "ManaCostText",
        "Cost",
    )

    _MANA_PIP_LETTERS = frozenset("WUBRGCSXP")

    @staticmethod
    def parse_arena_mana_cost(raw: object) -> Optional[Tuple[str, float]]:
        """Parse an Arena cost string into (Scryfall-style cost, mana value).

        Handles every format seen across client versions:
        - GRE pip text: ``o2oBoB``, ``oXo(G/W)`` (lowercase ``o`` separates pips)
        - old-school text: ``2BB``, ``X(W/U)(W/U)``
        - already-braced: ``{2}{B}{B}``
        Hybrids keep their slash (``{G/W}``), twobrids count as 2 (``{2/W}``),
        X counts as 0. Returns ``("", 0.0)`` for empty costs (lands) and None
        when any token can't be understood — callers should then leave the
        cost unset so the UI's Scryfall fallback can try instead.
        """
        if raw is None:
            return ("", 0.0)
        text = str(raw).strip()
        if not text:
            return ("", 0.0)
        tokens: List[str] = []
        i = 0
        while i < len(text):
            ch = text[i]
            if ch == "o" or ch.isspace():  # GRE pip separator / stray spacing
                i += 1
                continue
            if ch in "{(":
                closer = "}" if ch == "{" else ")"
                end = text.find(closer, i)
                if end < 0:
                    return None
                tokens.append(text[i + 1 : end])
                i = end + 1
            elif ch.isdigit():
                end = i
                while end < len(text) and text[end].isdigit():
                    end += 1
                tokens.append(text[i:end])
                i = end
            elif ch.isalpha():
                tokens.append(ch)
                i += 1
            else:
                return None
        cost_parts: List[str] = []
        mana_value = 0.0
        for token in tokens:
            parts = [part.strip().upper() for part in token.split("/")]
            for part in parts:
                if not part or not (
                    part.isdigit() or (len(part) == 1 and part in CardDatabase._MANA_PIP_LETTERS)
                ):
                    return None
            canonical = "/".join(parts)
            first = parts[0]
            if first.isdigit():
                mana_value += int(first)
            elif first != "X":  # X contributes 0
                mana_value += 1
            cost_parts.append("{%s}" % canonical)
        return ("".join(cost_parts), mana_value)

    def mana_cost_index_by_name(self) -> Dict[str, Tuple[str, float]]:
        """Build a card-name -> (mana cost, mana value) index from Arena's card DB.

        Probes the Cards table for a casting-cost column (schema varies by
        client version), joins titles through Localizations_enUS, and parses
        costs into Scryfall notation via parse_arena_mana_cost. Returns an
        empty dict when the Arena database or a usable column is unavailable;
        unparsable values are skipped rather than guessed.
        """
        if getattr(self, "_mana_index_by_name", None) is not None:
            return self._mana_index_by_name

        index: Dict[str, Tuple[str, float]] = {}
        import sqlite3

        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                columns = {str(row[1]) for row in cur.fetchall()}
                cost_column = next(
                    (
                        name
                        for name in self._MANA_COST_COLUMN_CANDIDATES
                        if name in columns
                    ),
                    None,
                )
                if cost_column is None:
                    # Schema drift: accept any column that smells like a cost.
                    cost_column = next(
                        (
                            name
                            for name in sorted(columns)
                            if "manatext" in name.lower() or "castingcost" in name.lower()
                        ),
                        None,
                    )
                if cost_column:
                    rows = self._title_join_rows(
                        cur,
                        f'l."Loc", c."{cost_column}"',
                        f'c."{cost_column}" IS NOT NULL',
                    )
                    for name, raw_cost in rows:
                        clean_name = str(name or "").strip()
                        if not clean_name or clean_name in index:
                            continue
                        parsed = self.parse_arena_mana_cost(raw_cost)
                        if parsed is not None:
                            index[clean_name] = parsed
                conn.close()
            except Exception:
                index = {}
        # Cache only a populated index: an empty result can be a transient
        # failure (Arena mid-update, DB briefly unreadable) and caching it
        # would blank downstream consumers for the whole session.
        if index:
            self._mana_index_by_name = index
        return index

    def stats_index_by_name(self) -> Dict[str, Tuple[str, str]]:
        """Build a card-name -> (printed power, printed toughness) index from
        Arena's card DB.

        Reads the Cards table's ``Power``/``Toughness`` text columns (empty
        for anything without printed stats) joined to English titles. Only
        rows with both values are indexed; the first printing of a name wins.
        Returns an empty dict when the database or the columns are unavailable.
        """
        if getattr(self, "_stats_index_by_name", None) is not None:
            return self._stats_index_by_name

        index: Dict[str, Tuple[str, str]] = {}
        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                columns = {str(row[1]) for row in cur.fetchall()}
                power_column = next((n for n in ("Power", "power") if n in columns), None)
                toughness_column = next(
                    (n for n in ("Toughness", "toughness") if n in columns), None
                )
                if power_column and toughness_column:
                    rows = self._title_join_rows(
                        cur,
                        f'l."Loc", c."{power_column}", c."{toughness_column}"',
                        f'c."{power_column}" IS NOT NULL AND c."{toughness_column}" IS NOT NULL',
                    )
                    for name, power, toughness in rows:
                        clean_name = str(name or "").strip()
                        clean_power = str(power if power is not None else "").strip()
                        clean_toughness = str(toughness if toughness is not None else "").strip()
                        if not clean_name or clean_name in index:
                            continue
                        if not clean_power or not clean_toughness:
                            continue
                        index[clean_name] = (clean_power, clean_toughness)
                conn.close()
            except Exception:
                index = {}
        # Only a populated index is cached — see mana_cost_index_by_name.
        if index:
            self._stats_index_by_name = index
        return index

    @staticmethod
    def _title_join_rows(cur, select_cols: str, where: str) -> list:
        """Rows from Cards joined to its English titles table, trying each
        schema shape the client has shipped: newer DBs split per-locale
        (Localizations_enUS), older ones keep a single Localizations table
        with a Format/locale column. First shape that yields rows wins."""
        cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = {str(row[0]) for row in cur.fetchall()}
        queries = []
        if "Localizations_enUS" in tables:
            queries.append(
                f'SELECT {select_cols} FROM "Cards" c '
                'JOIN "Localizations_enUS" l ON c."TitleId" = l."LocId" '
                f"WHERE {where}"
            )
        if "Localizations" in tables:
            queries.append(
                f'SELECT {select_cols} FROM "Cards" c '
                'JOIN "Localizations" l ON c."TitleId" = l."LocId" '
                f"WHERE {where} AND l.\"Format\" LIKE '%en-US%'"
            )
            queries.append(
                f'SELECT {select_cols} FROM "Cards" c '
                'JOIN "Localizations" l ON c."TitleId" = l."LocId" '
                f"WHERE {where}"
            )
        for query in queries:
            try:
                rows = cur.execute(query).fetchall()
            except Exception:
                continue
            if rows:
                return rows
        return []

    def color_identity_index_by_name(self) -> Dict[str, str]:
        """Build a card-name -> WUBRG color-identity index from Arena's card DB.

        Probes the Cards table for a color column (schema varies by client
        version) and joins titles through Localizations_enUS. Returns an empty
        dict when the Arena database or a usable color column is unavailable.
        """
        if getattr(self, "_color_index_by_name", None) is not None:
            return self._color_index_by_name
        from .colors import arena_color_codes_to_letters

        index: Dict[str, str] = {}
        import sqlite3

        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                columns = {str(row[1]) for row in cur.fetchall()}
                color_column = next(
                    (
                        name
                        for name in ("ColorIdentity", "colorIdentity", "Colors", "colors")
                        if name in columns
                    ),
                    None,
                )
                if color_column:
                    rows = self._title_join_rows(
                        cur,
                        f'l."Loc", c."{color_column}"',
                        f'c."{color_column}" IS NOT NULL',
                    )
                    for name, raw_colors in rows:
                        clean_name = str(name or "").strip()
                        if not clean_name:
                            continue
                        letters = arena_color_codes_to_letters(raw_colors)
                        existing = index.get(clean_name)
                        # Keep the widest identity seen across printings.
                        if existing is None or len(letters) > len(existing):
                            index[clean_name] = letters
                conn.close()
            except Exception:
                index = {}
        # Only a populated index is cached — see mana_cost_index_by_name.
        if index:
            self._color_index_by_name = index
        return index

    def interchangeable_name_index(self) -> Dict[str, str]:
        """Map each casefolded card name to one shared key for every name Arena
        treats as the same card (Cards.InterchangeableTitleId), e.g. Universes
        Beyond "Superior Spider-Man" and its Omenpath "Kavaero, Mind-Bitten".
        Arena's importer accepts either name and returns whichever printing the
        player has. Names without a partner are absent. Empty when unavailable.
        """
        if getattr(self, "_interchangeable_index", None) is not None:
            return self._interchangeable_index
        index: Dict[str, str] = {}
        # Some title rows wrap hyphenated words in "<nobr>" markup.
        tag_pattern = re.compile(r"<[^>]+>")

        def clean(value) -> str:
            return tag_pattern.sub("", str(value or "")).strip()

        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                if "InterchangeableTitleId" in {str(row[1]) for row in cur.fetchall()}:
                    titles = {
                        int(title_id): clean(name)
                        for title_id, name in self._title_join_rows(
                            cur, 'c."TitleId", l."Loc"', 'c."TitleId" IS NOT NULL'
                        )
                        if clean(name)
                    }
                    groups: Dict[str, set] = {}
                    for name, other_id in self._title_join_rows(
                        cur,
                        'l."Loc", c."InterchangeableTitleId"',
                        'c."InterchangeableTitleId" IS NOT NULL AND c."InterchangeableTitleId" <> 0',
                    ):
                        other = titles.get(int(other_id))
                        if not clean(name) or not other:
                            continue
                        group = {clean(name).casefold(), other.casefold()}
                        for member in list(group):
                            group |= groups.get(member, set())
                        for member in group:
                            groups[member] = group
                    index = {name: min(group) for name, group in groups.items()}
                conn.close()
            except Exception:
                index = {}
        if index:
            self._interchangeable_index = index
        return index

    def replay_card_facts(self) -> Dict[str, Dict[str, Any]]:
        """Facts the replay needs per casefolded card name, from Arena's card DB.

        ``keywords``: the replay-relevant keywords the card has (see
        ``REPLAY_KEYWORD_BASE_IDS``: casting from the graveyard, plot, ward; and
        ``REPLAY_KEYWORD_ABILITY_IDS``: battlefield abilities; and ``cast_from_exile`` /
        ``cast_while_exiled``, from ``CAST_FROM_EXILE_TEXT``).
        ``attachment_keywords``: unconditional keywords given to the creature
        wearing an Aura or Equipment, for games without ability snapshots.
        ``back_face``: the name is the back face of a double-faced card (its
        Scryfall image is the back image). ``front``: for a transforming
        card's back face, the front face's name, so "put [back] onto
        battlefield" can be told apart from a new token. Keywords come from
        Arena's language-independent ability base ids. ``type_line`` ("Enchantment
        Creature", supertypes and subtypes left out), ``power`` and ``toughness``
        (printed, as text) fill in cards the game's rows never described, such
        as an opponent's card the tracker only saw by name. ``grp_ids``: the
        card's Arena ids, so a token copy of it (Arena gives it the card's
        own id) can be told apart from a real token. Tokens are keyed
        ``#<grpId>`` and carry only ``keywords`` (when they have any): a token's
        name says little ("Bird" and "Spirit" tokens come with and without
        flying). Empty when the DB is unavailable.
        """
        if getattr(self, "_replay_card_facts", None) is not None:
            return self._replay_card_facts
        facts: Dict[str, Dict[str, Any]] = {}
        tag_pattern = re.compile(r"<[^>]+>")

        def clean(value) -> str:
            return tag_pattern.sub("", str(value or "")).strip()

        def ids(raw) -> List[int]:
            out = []
            for part in str(raw or "").split(","):
                head = part.split(":", 1)[0].strip()
                if head.isdigit():
                    out.append(int(head))
            return out

        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                marks = ",".join("?" for _ in REPLAY_KEYWORD_BASE_IDS)
                keyword_of = {
                    int(ability_id): REPLAY_KEYWORD_BASE_IDS[int(base_id)]
                    for ability_id, base_id in cur.execute(
                        f'SELECT "Id", "BaseId" FROM "Abilities" WHERE "BaseId" IN ({marks})',
                        tuple(REPLAY_KEYWORD_BASE_IDS),
                    ).fetchall()
                }
                keyword_of.update(REPLAY_KEYWORD_ABILITY_IDS)
                for ability_id, keyword in keyword_of.items():
                    if keyword == "ward":
                        facts[f"#ability:{ability_id}"] = {"keyword": keyword}
                exile_until = self._exile_until_leaves_ability_ids(cur, clean)
                grants = self._attachment_keywords(cur, clean)
                exile_casts = {
                    keyword: self._ability_ids_matching(cur, clean, pattern)
                    for keyword, pattern in CAST_FROM_EXILE_TEXT.items()
                }
                rows = self._title_join_rows(
                    cur,
                    'c."GrpId", l."Loc", c."LinkedFaceType", c."LinkedFaceGrpIds", c."AbilityIds",'
                    ' c."Types", c."Power", c."Toughness"',
                    'c."IsToken" = 0',
                )
                names = {int(row[0]): clean(row[1]) for row in rows if clean(row[1])}
                for grp_id, title, face_type, linked, abilities, types, power, tough in rows:
                    name = clean(title)
                    if not name or " // " in name:
                        continue
                    entry = facts.setdefault(
                        name.casefold(),
                        {
                            "keywords": [],
                            "back_face": False,
                            "front": None,
                            "type_line": None,
                            "power": None,
                            "toughness": None,
                        },
                    )
                    entry.setdefault("grp_ids", []).append(int(grp_id))
                    if entry["type_line"] is None:
                        type_ids = set(ids(types))
                        words = [w for i, w in ARENA_CARD_TYPES.items() if i in type_ids]
                        entry["type_line"] = " ".join(words) or None
                        if "Creature" in words:
                            entry["power"] = str(power) if power not in (None, "") else None
                            entry["toughness"] = str(tough) if tough not in (None, "") else None
                    for ability_id in ids(abilities):
                        keyword = keyword_of.get(ability_id)
                        if keyword and keyword not in entry["keywords"]:
                            entry["keywords"].append(keyword)
                        if ability_id in exile_until:
                            entry["exiles_until_leaves"] = True
                        if ability_id in grants:
                            granted = entry.setdefault("attachment_keywords", [])
                            for name_given in grants[ability_id]:
                                if name_given not in granted:
                                    granted.append(name_given)
                        for keyword, matching in exile_casts.items():
                            if ability_id in matching and keyword not in entry["keywords"]:
                                entry["keywords"].append(keyword)
                    if face_type in BACK_FACE_TYPES:
                        entry["back_face"] = True
                    if face_type == TRANSFORM_BACK_FACE_TYPE and entry["front"] is None:
                        front = next((names.get(i) for i in ids(linked) if names.get(i)), None)
                        entry["front"] = front
                token_rows = self._title_join_rows(
                    cur, 'c."GrpId", c."AbilityIds"', 'c."IsToken" = 1'
                )
                for grp_id, abilities in token_rows:
                    keywords = []
                    for ability_id in ids(abilities):
                        keyword = keyword_of.get(ability_id)
                        if keyword and keyword not in keywords:
                            keywords.append(keyword)
                    if keywords:
                        facts[f"#{int(grp_id)}"] = {"keywords": keywords}
                facts.update(self._counter_type_facts(cur, clean))
                conn.close()
            except Exception:
                facts = {}
        if facts:
            self._replay_card_facts = facts
        return facts

    @staticmethod
    def _attachment_keywords(cur, clean) -> Dict[int, List[str]]:
        """Static effects on the wearer only. A reference alone could mean
        a condition, a restriction, a triggered ability or even a removal."""
        import sqlite3

        try:
            rows = cur.execute(
                """SELECT a.Id, a.ReferencedAbilityIds, l.Loc
                   FROM Abilities a JOIN Localizations_enUS l ON l.LocId = a.TextId
                   WHERE a.Category = 3 AND a.ReferencedAbilityIds IS NOT NULL
                     AND (l.Loc LIKE 'Enchanted creature %' OR l.Loc LIKE 'Equipped creature %')"""
            ).fetchall()
        except sqlite3.Error:
            # Older Arena databases lack the references or the English table.
            return {}
        pattern = re.compile(
            r"(?:Enchanted|Equipped) creature (?:gets [+-]\d+/[+-]\d+ and )?has (.+)\."
        )
        grants = {}
        for ability_id, refs, text in rows:
            match = pattern.fullmatch(clean(text))
            if not match:
                continue
            names = re.split(r", (?:and )?| and ", match[1])
            names = [re.sub(r"^ward \{o\d+\}$", "ward", name) for name in names]
            ids = str(refs).split(",")
            if not all(i.isdecimal() for i in ids):
                continue
            if set(names) == {REPLAY_KEYWORD_ABILITY_IDS.get(int(i)) for i in ids}:
                grants[int(ability_id)] = names
        return grants

    @staticmethod
    def _exile_until_leaves_ability_ids(cur, clean) -> set:
        """Ability ids that exile something "until ... leaves the battlefield".

        Banishing Light, Deep-Cavern Bat, Sheltered by Ghosts, Perilous Snare:
        the replay tucks what they exile under them. Read from the abilities'
        English text, so any card worded that way counts.
        """
        pattern = re.compile(r"\bexile\b.*\buntil\b.*\bleaves the battlefield\b", re.I | re.S)
        return CardDatabase._ability_ids_matching(cur, clean, pattern)

    @staticmethod
    def _ability_ids_matching(cur, clean, pattern) -> set:
        """Ability ids whose English text matches ``pattern`` (empty when unreadable)."""
        import sqlite3

        tables = {
            row[0] for row in cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        loc = next((t for t in ("Localizations_enUS", "Localizations") if t in tables), None)
        if "Abilities" not in tables or loc is None:
            return set()
        columns = {row[1] for row in cur.execute('PRAGMA table_info("Abilities")')}
        if "TextId" not in columns:
            return set()
        try:
            rows = cur.execute(
                f'SELECT a."Id", l."Loc" FROM "Abilities" a JOIN "{loc}" l ON l."LocId" = a."TextId"'
            ).fetchall()
        except sqlite3.Error:
            # Only refines the replay: a schema we cannot read must not cost the other facts.
            return set()
        return {int(ability_id) for ability_id, text in rows if pattern.search(clean(text))}

    @staticmethod
    def _counter_type_facts(cur, clean) -> Dict[str, Dict[str, Any]]:
        """``#counter:<n>`` -> ``{"counter": "plan"}`` for every Arena CounterType.

        The tracker names only the counters it handles (+1/+1, -1/-1, loyalty)
        and records the rest as ``counter_<n>``; the replay names them from here.
        """
        tables = {
            row[0] for row in cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        loc = next((t for t in ("Localizations_enUS", "Localizations") if t in tables), None)
        if "Enums" not in tables or loc is None:
            return {}
        out: Dict[str, Dict[str, Any]] = {}
        for value, text in cur.execute(
            f'SELECT e."Value", l."Loc" FROM "Enums" e JOIN "{loc}" l ON l."LocId" = e."LocId" '
            "WHERE e.\"Type\" = 'CounterType'"
        ).fetchall():
            name = clean(text)
            if name and f"#counter:{int(value)}" not in out:
                out[f"#counter:{int(value)}"] = {"counter": name.lower()}
        return out

    def color_identity_for_name(self, name: str) -> Optional[str]:
        """WUBRG identity for ONE card name straight from Arena's DB — the
        on-demand path for a card the session index has never seen (a new
        set Arena downloaded mid-session, or an index built before Arena's
        DB was readable). Falls back to the casting cost's pips when the
        color column is empty. None when the card is unknown; "" when known
        but colorless."""
        clean = str(name or "").strip()
        if not clean:
            return None
        cache = getattr(self, "_color_by_name_cache", None)
        if cache is None:
            cache = {}
            self._color_by_name_cache = cache
        if clean in cache:
            return cache[clean]
        result: Optional[str] = None
        db_path = self._resolve_mtga_db_path()
        if db_path:
            from .colors import arena_color_codes_to_letters

            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                columns = {str(row[1]) for row in cur.fetchall()}
                color_column = next(
                    (c for c in ("ColorIdentity", "colorIdentity", "Colors", "colors") if c in columns),
                    None,
                )
                cost_column = next(
                    (c for c in self._MANA_COST_COLUMN_CANDIDATES if c in columns), None
                )
                select = ", ".join(
                    f'c."{column}"' for column in (color_column, cost_column) if column
                )
                if select:
                    cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
                    tables = {str(row[0]) for row in cur.fetchall()}
                    title_table = (
                        "Localizations_enUS" if "Localizations_enUS" in tables else "Localizations"
                    )
                    rows = cur.execute(
                        f'SELECT {select} FROM "Cards" c '
                        f'JOIN "{title_table}" l ON c."TitleId" = l."LocId" '
                        'WHERE l."Loc" = ? LIMIT 8',
                        (clean,),
                    ).fetchall()
                    for row in rows:
                        values = list(row)
                        letters = ""
                        if color_column:
                            letters = arena_color_codes_to_letters(values.pop(0))
                        if not letters and cost_column and values:
                            parsed = self.parse_arena_mana_cost(values[0])
                            cost = str(parsed[0] if isinstance(parsed, tuple) else parsed or "")
                            letters = "".join(ch for ch in "WUBRG" if ch in cost)
                        if result is None or len(letters) > len(result):
                            result = letters
                conn.close()
            except Exception:
                result = None
        # Only cache answers: a miss may be a card Arena downloads later.
        if result is not None:
            cache[clean] = result
        return result

    def deck_color_index(self) -> Tuple[Dict[int, tuple], Dict[str, tuple], Dict[int, str]]:
        """Color facts by Arena id and name, plus English names by title id.

        Built from one query over Arena's card DB (about 10 ms for every card),
        shaped as score_deck_colors rows without the copy count. Only
        "Land" matters as a type here, so a multi-type land (Dryad Arbor)
        still counts as one. All maps are empty when the DB is unavailable.
        """
        by_id: Dict[int, tuple] = {}
        by_name: Dict[str, tuple] = {}
        title_names: Dict[int, str] = {}
        db_path = self._resolve_mtga_db_path()
        if not db_path:
            return by_id, by_name, title_names
        from .colors import arena_color_codes_to_letters

        tag_pattern = re.compile(r"<[^>]+>")
        try:
            conn = self._connect_mtga_db(db_path)
            try:
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                columns = {str(row[1]) for row in cur.fetchall()}
                color_column = next(
                    (
                        c
                        for c in ("ColorIdentity", "colorIdentity", "Colors", "colors")
                        if c in columns
                    ),
                    None,
                )
                cost_column = next(
                    (c for c in self._MANA_COST_COLUMN_CANDIDATES if c in columns), None
                )
                rows = self._title_join_rows(
                    cur,
                    'c."GrpId", c."TitleId", l."Loc", c."Types", '
                    + (f'c."{color_column}"' if color_column else "NULL")
                    + ", "
                    + (f'c."{cost_column}"' if cost_column else "NULL"),
                    'c."GrpId" IS NOT NULL',
                )
            finally:
                conn.close()
        except Exception:
            return {}, {}, {}
        for grp_id, title_id, name, types, colors, cost in rows:
            parsed = self.parse_arena_mana_cost(cost) if cost else None
            land = "5" in str(types or "").replace(" ", "").split(",")
            row = (
                "Land" if land else None,
                parsed[0] if parsed else "",
                arena_color_codes_to_letters(colors),
            )
            try:
                by_id.setdefault(int(grp_id), row)
            except (TypeError, ValueError):
                pass
            clean = tag_pattern.sub("", str(name or "")).strip()
            if clean:
                by_name.setdefault(clean, row)
                if isinstance(title_id, int):
                    title_names.setdefault(title_id, clean)
        return by_id, by_name, title_names

    #: Cards-table column names for set code / collector number, newest
    #: client naming first. Schema drifts across Arena versions, so we probe.
    _SET_CODE_COLUMN_CANDIDATES = ("ExpansionCode", "Set", "SetCode", "SetId")
    _COLLECTOR_COLUMN_CANDIDATES = (
        "CollectorNumber",
        "CollectorNum",
        "CollectorNumberPrefix",
        "Number",
    )

    # A card list's type heading for each of Arena's type codes, best first:
    # an artifact creature lists with creatures, a land creature with lands.
    _LIST_TYPE_PRIORITY = (
        ("5", "Land"),
        ("2", "Creature"),
        ("8", "Planeswalker"),
        ("14", "Battle"),
        ("4", "Instant"),
        ("10", "Sorcery"),
        ("1", "Artifact"),
        ("3", "Enchantment"),
    )

    @classmethod
    def list_type_category(cls, raw_types) -> Optional[str]:
        """One type heading for Arena's ``Types`` value ("2", or "1,2" for an
        artifact creature). Kindred alone and unknown codes give None."""
        codes = {code.strip() for code in str(raw_types or "").split(",")}
        return next((label for code, label in cls._LIST_TYPE_PRIORITY if code in codes), None)

    def list_type_indexes(self) -> Tuple[Dict[int, str], Dict[str, str]]:
        """``(arena id -> type, card name -> type)`` for deck-list headings.

        Unlike ``get_card_type_category`` (one code only, which tracker
        analytics store), this places multi-type cards, and the name index
        covers pasted lists without Arena ids. Both are empty without Arena's DB.
        """
        if getattr(self, "_list_type_indexes", None) is not None:
            return self._list_type_indexes
        by_id: Dict[int, str] = {}
        by_name: Dict[str, str] = {}
        db_path = self._resolve_mtga_db_path()
        if db_path:
            tag_pattern = re.compile(r"<[^>]+>")
            try:
                conn = self._connect_mtga_db(db_path)
                rows = self._title_join_rows(
                    conn.cursor(), 'c."GrpId", l."Loc", c."Types"', 'c."Types" IS NOT NULL'
                )
                conn.close()
            except Exception:
                rows = []
            for grp_id, name, raw_types in rows:
                category = self.list_type_category(raw_types)
                if not category:
                    continue
                try:
                    by_id[int(grp_id)] = category
                except (TypeError, ValueError):
                    pass
                clean = tag_pattern.sub("", str(name or "")).strip()
                if clean:
                    by_name.setdefault(clean, category)
        if by_id:
            self._list_type_indexes = (by_id, by_name)
        return by_id, by_name

    def _rules_title_index(self) -> Dict[str, Tuple[Any, ...]]:
        """casefolded title -> (title, cost, power, toughness, ability ids,
        types) of the card's first printing: not a token, the primary
        printing first. Built once per database (the AI Coach's card text)."""
        if getattr(self, "_rules_index", None) is not None:
            return self._rules_index
        index: Dict[str, Tuple[Any, ...]] = {}
        db_path = self._resolve_mtga_db_path()
        if db_path:
            tag_pattern = re.compile(r"<[^>]+>")
            try:
                conn = self._connect_mtga_db(db_path)
                try:
                    cur = conn.cursor()
                    cur.execute('PRAGMA table_info("Cards")')
                    columns = {str(row[1]) for row in cur.fetchall()}

                    def column(name: str) -> str:
                        return f'c."{name}"' if name in columns else "NULL"

                    rows = self._title_join_rows(
                        cur,
                        'l."Loc", '
                        + ", ".join(
                            column(name)
                            for name in (
                                "OldSchoolManaText",
                                "Power",
                                "Toughness",
                                "AbilityIds",
                                "Types",
                                "IsToken",
                                "IsPrimaryCard",
                            )
                        ),
                        "1 = 1",
                    )
                finally:
                    conn.close()
            except Exception:
                rows = []
            ranked = sorted(
                rows,
                key=lambda row: (
                    1 if str(row[6] or "0") not in ("", "0") else 0,  # tokens last
                    0 if str(row[7] or "0") not in ("", "0") else 1,  # primary first
                ),
            )
            for name, cost, power, toughness, abilities, types, _token, _primary in ranked:
                title = tag_pattern.sub("", str(name or "")).strip()
                if title:
                    index.setdefault(
                        title.casefold(), (title, cost, power, toughness, abilities, types)
                    )
        if index:
            self._rules_index = index
        return index

    @staticmethod
    def _rules_symbols(text: str) -> str:
        """Arena's symbols as printed: ``{oT}`` -> ``{T}``, ``{o2oW}`` -> ``{2}{W}``."""

        def replace(match: "re.Match[str]") -> str:
            body = match.group(1)
            parsed = CardDatabase.parse_arena_mana_cost(body)
            if parsed is not None and parsed[0]:
                return parsed[0]
            parts = [part for part in re.split(r"o(?=[A-Z0-9(])", body) if part]
            return "".join("{%s}" % part.strip("()") for part in parts) or match.group(0)

        return re.sub(r"\{(o[^{}]*)\}", replace, text)

    def rules_text_by_name(self, names: Iterable[str]) -> Dict[str, "CardText"]:
        """Printed cost, power/toughness and rules text from Arena's local card
        database, by the names given (a tracker name, a " (Type)" suffix and a
        back face allowed: the whole name is tried, then its front face).
        Symbols are rewritten as printed and CARDNAME becomes the card's name.
        Read-only, local only: never the 17lands, Scryfall or MTGJSON paths.
        Names Arena's database does not know are left out."""
        wanted: Dict[str, List[str]] = {}
        for raw in names:
            name = str(raw or "").strip()
            if not name or name in wanted:
                continue
            base = re.sub(r"\s+\([^()]*\)$", "", name).strip() or name
            front = base.split(" // ", 1)[0].strip()
            wanted[name] = [base] if front == base else [base, front]
        if not wanted:
            return {}
        index = self._rules_title_index()
        found: Dict[str, Tuple[Any, ...]] = {}
        for name, candidates in wanted.items():
            row = next(
                (index[key.casefold()] for key in candidates if key.casefold() in index), None
            )
            if row is not None:
                found[name] = row
        if not found:
            return {}
        loc_ids: Dict[str, List[int]] = {}
        for name, row in found.items():
            loc_ids[name] = list(self._parse_ability_mapping(row[4]).values())
        texts: Dict[int, str] = {}
        every = sorted({loc for locs in loc_ids.values() for loc in locs})
        db_path = self._resolve_mtga_db_path()
        if every and db_path:
            tag_pattern = re.compile(r"<[^>]+>")
            try:
                conn = self._connect_mtga_db(db_path)
                try:
                    cur = conn.cursor()
                    cur.execute('PRAGMA table_info("Localizations_enUS")')
                    has_format = "Formatted" in {str(row[1]) for row in cur.fetchall()}
                    order = ' ORDER BY "Formatted"' if has_format else ""
                    for start in range(0, len(every), 500):
                        chunk = every[start : start + 500]
                        marks = ",".join("?" * len(chunk))
                        for loc_id, text in cur.execute(
                            f'SELECT "LocId", "Loc" FROM "Localizations_enUS" '
                            f'WHERE "LocId" IN ({marks}){order}',
                            chunk,
                        ):
                            # The plain form (Formatted 0) first; tags stripped anyway.
                            if text and int(loc_id) not in texts:
                                texts[int(loc_id)] = tag_pattern.sub("", str(text)).strip()
                finally:
                    conn.close()
            except Exception:
                texts = {}
        result: Dict[str, CardText] = {}
        for name, (title, cost, power, toughness, _abilities, types) in found.items():
            parsed = self.parse_arena_mana_cost(cost) if cost else None
            lines = []
            for loc in loc_ids[name]:
                text = texts.get(loc)
                if text:
                    lines.append(self._rules_symbols(text.replace("CARDNAME", title)))
            result[name] = CardText(
                name=title,
                cost=parsed[0] if parsed else None,
                power=str(power).strip() if power not in (None, "") else None,
                toughness=str(toughness).strip() if toughness not in (None, "") else None,
                texts=tuple(lines),
                land="5" in {code.strip() for code in str(types or "").split(",")},
            )
        return result

    def export_index_by_arena_id(self) -> Dict[int, Tuple[str, str, str]]:
        """Build ``arena_id -> (name, set_code, collector_number)`` from
        Arena's local card DB, for the collection exporter's output lines.

        Names come from Localizations_enUS (same join the rest of the class
        uses); set and collector columns are probed because their names vary
        by client version, and are left blank when the DB doesn't expose them
        (Moxfield and Arena import by name regardless). Returns an empty dict
        when the Arena database is unavailable.
        """
        if getattr(self, "_export_index_by_arena_id", None) is not None:
            return self._export_index_by_arena_id

        # Arena wraps hyphenated names in markup ("<nobr>All-Out</nobr>
        # Assault") that import sites don't recognize — strip any tags.
        tag_pattern = re.compile(r"<[^>]+>")

        index: Dict[int, Tuple[str, str, str]] = {}
        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                cur = conn.cursor()
                cur.execute('PRAGMA table_info("Cards")')
                columns = {str(row[1]) for row in cur.fetchall()}
                set_col = next(
                    (c for c in self._SET_CODE_COLUMN_CANDIDATES if c in columns), None
                )
                num_col = next(
                    (c for c in self._COLLECTOR_COLUMN_CANDIDATES if c in columns), None
                )
                set_expr = f'c."{set_col}"' if set_col else "''"
                num_expr = f'c."{num_col}"' if num_col else "''"
                # The English titles table has changed name across client
                # versions: newer DBs split per-locale (Localizations_enUS),
                # older ones keep one Localizations table with a Format/locale
                # column. Try each shape until one yields rows.
                cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
                tables = {str(row[0]) for row in cur.fetchall()}
                queries = []
                if "Localizations_enUS" in tables:
                    queries.append(
                        f'SELECT c."GrpId", l."loc", {set_expr}, {num_expr} FROM "Cards" c '
                        'JOIN "Localizations_enUS" l ON c."TitleId" = l."LocId" '
                        'WHERE c."GrpId" IS NOT NULL'
                    )
                if "Localizations" in tables:
                    # Single-table shape: rows carry a locale/Format column
                    # (the original exporter filters it with LIKE '%en-US%').
                    queries.append(
                        f'SELECT c."GrpId", l."Loc", {set_expr}, {num_expr} FROM "Cards" c '
                        'JOIN "Localizations" l ON c."TitleId" = l."LocId" '
                        "WHERE c.\"GrpId\" IS NOT NULL AND l.\"Format\" LIKE '%en-US%'"
                    )
                    queries.append(
                        f'SELECT c."GrpId", l."Loc", {set_expr}, {num_expr} FROM "Cards" c '
                        'JOIN "Localizations" l ON c."TitleId" = l."LocId" '
                        'WHERE c."GrpId" IS NOT NULL'
                    )
                rows = []
                for query in queries:
                    try:
                        rows = cur.execute(query).fetchall()
                    except Exception:
                        continue
                    if rows:
                        break
                for grp_id, name, set_code, collector in rows:
                    try:
                        arena_id = int(grp_id)
                    except (TypeError, ValueError):
                        continue
                    clean_name = tag_pattern.sub("", str(name or "")).strip()
                    if not clean_name or arena_id in index:
                        continue
                    index[arena_id] = (
                        clean_name,
                        str(set_code or "").strip().upper(),
                        str(collector or "").strip(),
                    )
                conn.close()
            except Exception:
                index = {}
        self._export_index_by_arena_id = index
        return index

    def rebalance_links_by_arena_id(self) -> Dict[int, int]:
        """Map each Alchemy rebalanced (``A-``) GrpId to its original card's GrpId.

        Owning a card on Arena also gives you its rebalanced version, so the
        collection lists both ids with the same count. Arena links them through
        ``RebalancedCardGrpId`` while a rebalance is live, and through
        ``DefunctRebalancedCardGrpId`` after it is reverted (the 22 September
        2026 revert). Returns an empty dict when the database or columns are
        missing.
        """
        if getattr(self, "_rebalance_links", None) is not None:
            return self._rebalance_links

        links: Dict[int, int] = {}
        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                try:
                    cur = conn.cursor()
                    cur.execute('PRAGMA table_info("Cards")')
                    columns = {str(row[1]) for row in cur.fetchall()}
                    link_cols = [
                        c
                        for c in ("RebalancedCardGrpId", "DefunctRebalancedCardGrpId")
                        if c in columns
                    ]
                    if "IsRebalanced" in columns and link_cols:
                        select = ", ".join(f'c."{c}"' for c in link_cols)
                        rows = cur.execute(
                            f'SELECT c."GrpId", c."IsRebalanced", {select} FROM "Cards" c '
                            'WHERE c."GrpId" IS NOT NULL'
                        ).fetchall()
                        for grp_id, is_rebalanced, *partners in rows:
                            partner = next((int(p) for p in partners if p and int(p) > 0), 0)
                            if not partner:
                                continue
                            if is_rebalanced:
                                links.setdefault(int(grp_id), partner)
                            else:
                                links.setdefault(partner, int(grp_id))
                finally:
                    conn.close()
            except Exception:
                links = {}
        self._rebalance_links = links
        return links

    def get_card_ability_texts(self, grp_id: int) -> List[str]:
        """Return every localized ability text for a card (for role classification)."""
        if grp_id is None:
            return []
        ability_texts = self._query_mtga_local_ability_texts(int(grp_id))
        return [
            text.strip()
            for text in ability_texts.values()
            if isinstance(text, str) and text.strip()
        ]

    def get_card_ability_text(self, grp_id: int, ability_grp_id: int) -> Optional[str]:
        """Return localized ability text for one card's abilityGrpId when available."""
        if grp_id is None or ability_grp_id is None:
            return None
        ability_texts = self._query_mtga_local_ability_texts(int(grp_id))
        text = ability_texts.get(int(ability_grp_id))
        return text.strip() if isinstance(text, str) and text.strip() else None

    #: Arena's ``Abilities.Category`` for activated abilities (2 is triggered,
    #: 3 static); the Enums table carries no names for it.
    _ACTIVATED_ABILITY_CATEGORY = 1

    def is_activated_ability(self, ability_grp_id: Optional[int]) -> Optional[bool]:
        """Return whether an abilityGrpId is an activated ability, or None when unknown.

        Arena can put an activated ability on the stack one message before it
        reports the activation, so the tracker uses this to tell it from a trigger.
        """
        if ability_grp_id is None:
            return None
        if self._activated_ability_ids is None:
            ids: frozenset = frozenset()
            db_path = self._resolve_mtga_db_path()
            if db_path:
                try:
                    conn = self._connect_mtga_db(db_path)
                    try:
                        cur = conn.cursor()
                        cur.execute('PRAGMA table_info("Abilities")')
                        if "Category" in {str(row[1]) for row in cur.fetchall()}:
                            ids = frozenset(
                                int(row[0])
                                for row in cur.execute(
                                    'SELECT "Id" FROM "Abilities" WHERE "Category" = ?',
                                    (self._ACTIVATED_ABILITY_CATEGORY,),
                                )
                            )
                    finally:
                        conn.close()
                except Exception:
                    ids = frozenset()
            self._activated_ability_ids = ids
        if not self._activated_ability_ids:
            return None
        try:
            return int(ability_grp_id) in self._activated_ability_ids
        except (TypeError, ValueError):
            return None

    def get_ability_text(self, ability_grp_id: int) -> Optional[str]:
        """Return localized ability text by abilityGrpId, independent of source card."""
        import sqlite3

        if ability_grp_id is None:
            return None
        db_path = self._resolve_mtga_db_path()
        if not db_path:
            return None
        try:
            conn = self._connect_mtga_db(db_path)
            cur = conn.cursor()
            cur.execute(
                """
                SELECT l."Loc"
                FROM "Abilities" a
                JOIN "Localizations_enUS" l ON a."TextId" = l."LocId"
                WHERE a."Id" = ?
                ORDER BY l."Formatted" DESC
                LIMIT 1
                """,
                (int(ability_grp_id),),
            )
            row = cur.fetchone()
            conn.close()
            if row and row[0]:
                return str(row[0]).strip()
        except Exception:
            return None
        return None

    def get_card_name(self, grp_id: int) -> str:
        """Get the card name for a given MTGA grpId.

        Args:
            grp_id: The MTGA card group ID.

        Returns:
            Card name, or "Unknown Card (ID: grp_id)" if not found.
        """

        # Session cache: same deck/cards looked up many times in one run
        if grp_id in self.cache:
            return self.cache[grp_id]

        # On-demand lookup from local MTGA SQLite (Cards ⋈ Localizations_enUS)
        card_name = self._query_mtga_local_db(grp_id)
        if card_name:
            self.cache[grp_id] = card_name
            return card_name

        fallback = f"Card #{grp_id}"
        return fallback

    def grp_ids_by_art_id(self) -> Dict[int, List[int]]:
        """Map Arena ArtIds to the GrpIds that use that art, primary non-token cards first.

        A saved Arena deck can name its tile by ArtId (``DeckArtId``) instead of
        by card; this turns it back into a card. Empty when Arena's DB is missing.
        """
        cached = getattr(self, "_grp_ids_by_art", None)
        if cached:
            return cached
        index: Dict[int, List[int]] = {}
        db_path = self._resolve_mtga_db_path()
        if db_path:
            try:
                conn = self._connect_mtga_db(db_path)
                try:
                    columns = {str(row[1]) for row in conn.execute('PRAGMA table_info("Cards")')}
                    if {"GrpId", "ArtId"} <= columns:
                        order = [f'"{c}" DESC' for c in ("IsPrimaryCard",) if c in columns]
                        order += [f'"{c}" ASC' for c in ("IsToken", "IsRebalanced") if c in columns]
                        order.append('"GrpId" ASC')
                        for grp_id, art_id in conn.execute(
                            'SELECT "GrpId", "ArtId" FROM "Cards" WHERE "ArtId" > 0 ORDER BY '
                            + ", ".join(order)
                        ):
                            index.setdefault(int(art_id), []).append(int(grp_id))
                finally:
                    conn.close()
            except Exception:
                index = {}
        if index:
            self._grp_ids_by_art = index
        return index

    def get_card_type_category(self, grp_id: int) -> Optional[str]:
        """Return a primary card type category for a grpId using the local MTGA card DB."""
        try:
            grp_id_int = int(grp_id)
        except (TypeError, ValueError):
            return None
        if grp_id_int in self.type_category_cache:
            return self.type_category_cache[grp_id_int]
        db_path = self._resolve_mtga_db_path()
        if not db_path:
            self.type_category_cache[grp_id_int] = None
            return None
        import sqlite3

        category = None
        try:
            conn = self._connect_mtga_db(db_path)
            cur = conn.cursor()
            cur.execute('SELECT "Types" FROM "Cards" WHERE "GrpId" = ?', (grp_id_int,))
            row = cur.fetchone()
            conn.close()
            if row and row[0] is not None:
                category = self._RAW_TYPE_CATEGORY_BY_CODE.get(str(row[0]).strip())
        except Exception:
            category = None
        self.type_category_cache[grp_id_int] = category
        return category

    def _fetch_from_scryfall(self, grp_id: int) -> Optional[str]:
        """Fetch card name from Scryfall API.

        Args:
            grp_id: The MTGA card group ID.

        Returns:
            Card name if found, None otherwise.
        """
        # Rate limiting
        current_time = time.time()
        time_since_last_call = current_time - self.last_api_call
        if time_since_last_call < self.api_delay:
            time.sleep(self.api_delay - time_since_last_call)

        url = f"https://api.scryfall.com/cards/arena/{grp_id}"

        try:
            # Create request with User-Agent header (Scryfall requests this)
            req = urllib.request.Request(url)
            req.add_header("User-Agent", "MTGA-Tracker/1.0")
            req.add_header("Accept", "application/json")

            with urllib.request.urlopen(req, timeout=10) as response:
                self.last_api_call = time.time()
                data = json.loads(response.read())
                card_name = data.get("name", None)
                return card_name
        except urllib.error.HTTPError as e:
            if e.code == 404:
                # Card not found in Scryfall - might be a new or special card
                return None
            else:
                # Don't print errors to avoid cluttering output
                return None
        except Exception as e:
            # Network errors, timeouts, etc - fail silently
            return None

    def _fetch_from_mtgjson(self, grp_id: int) -> Optional[str]:
        """Fetch card name from MTGJSON API (backup to Scryfall).

        Args:
            grp_id: The MTGA card group ID.

        Returns:
            Card name if found, None otherwise.
        """
        # Rate limiting - use same delay as Scryfall
        current_time = time.time()
        time_since_last_call = current_time - self.last_api_call
        if time_since_last_call < self.api_delay:
            time.sleep(self.api_delay - time_since_last_call)

        # MTGJSON doesn't have a direct grpId REST API
        # Try Scryfall's search endpoint as an alternative fallback
        # Search for cards with this arena ID
        url = f"https://api.scryfall.com/cards/search?q=arena%3A{grp_id}"

        try:
            req = urllib.request.Request(url)
            req.add_header("User-Agent", "MTGA-Tracker/1.0")
            req.add_header("Accept", "application/json")

            with urllib.request.urlopen(req, timeout=10) as response:
                self.last_api_call = time.time()
                data = json.loads(response.read())

                # Scryfall search returns a list of cards in 'data' field
                if data.get("data") and len(data["data"]) > 0:
                    card_name = data["data"][0].get("name")
                    return card_name
                return None
        except urllib.error.HTTPError as e:
            return None
        except Exception as e:
            return None

    def preload_cards(self, grp_ids: list[int]):
        """Preload multiple cards to minimize API calls during gameplay.

        Args:
            grp_ids: List of MTGA card group IDs to preload.
        """
        missing_ids = [gid for gid in grp_ids if gid not in self.cache]

        if not missing_ids:
            return

        print(f"Preloading {len(missing_ids)} cards...")
        for grp_id in missing_ids:
            self.get_card_name(grp_id)
        print("Preload complete!")

    def clear_cache(self):
        """Clear the card cache."""
        self.cache = {}
        if self.cache_path.exists():
            self.cache_path.unlink()

    def download_mtgjson_database(self, force: bool = False) -> bool:
        """Download MTGJSON AllPrintings database for better MTGA card coverage.

        This downloads the full MTGJSON database which includes MTGA card IDs.
        The file is large (~100MB+) but provides comprehensive card coverage.

        Args:
            force: If True, re-download even if file exists.

        Returns:
            True if download successful, False otherwise.
        """
        mtgjson_path = self.cache_path.parent / "mtgjson_allprintings.json"

        if mtgjson_path.exists() and not force:
            print(f"MTGJSON database already exists at {mtgjson_path}")
            return True

        print("Downloading MTGJSON AllPrintings database...")
        print("This may take a few minutes (file is ~100MB+)...")

        url = "https://mtgjson.com/api/v5/AllPrintings.json"

        try:
            req = urllib.request.Request(url)
            req.add_header("User-Agent", "MTGA-Tracker/1.0")

            with urllib.request.urlopen(req, timeout=300) as response:
                total_size = int(response.headers.get("Content-Length", 0))
                downloaded = 0

                with open(mtgjson_path, "wb") as f:
                    while True:
                        chunk = response.read(8192)
                        if not chunk:
                            break
                        f.write(chunk)
                        downloaded += len(chunk)
                        if total_size > 0:
                            percent = (downloaded / total_size) * 100
                            print(f"\rDownloaded: {percent:.1f}%", end="", flush=True)

                print(f"\n✓ MTGJSON database downloaded to {mtgjson_path}")
                return True
        except Exception as e:
            print(f"\n✗ Failed to download MTGJSON database: {e}")
            return False

    def _load_mtgjson_database(self) -> Dict[int, str]:
        """Load MTGJSON database and extract MTGA card mappings.

        Uses a pre-processed cache file for fast loading. If cache doesn't exist
        or is older than the MTGJSON file, rebuilds it.

        Returns:
            Dictionary mapping grpId to card name.
        """
        mtgjson_path = self.cache_path.parent / "mtgjson_allprintings.json"
        cache_path = self.cache_path.parent / "mtgjson_cache.json"

        if not mtgjson_path.exists():
            return {}

        # Check if we have a cached version that's up to date
        if cache_path.exists():
            mtgjson_mtime = mtgjson_path.stat().st_mtime
            cache_mtime = cache_path.stat().st_mtime

            # If cache is newer than MTGJSON file, use the cache
            if cache_mtime >= mtgjson_mtime:
                try:
                    with open(cache_path, "r", encoding="utf-8") as f:
                        card_map = {int(k): v for k, v in json.load(f).items()}
                    print(f"✓ Loaded {len(card_map)} MTGA cards from cache")
                    return card_map
                except Exception as e:
                    print(f"⚠ Cache load failed, rebuilding: {e}")

        # Need to rebuild cache from full MTGJSON file
        print("Loading MTGJSON database (this may take a few seconds)...")
        card_map = {}

        try:
            with open(mtgjson_path, "r", encoding="utf-8") as f:
                data = json.load(f)

            # MTGJSON structure: data -> set_code -> cards -> [card objects]
            # Each card has "identifiers" -> "mtgArenaId" (grpId)
            count = 0
            for set_code, set_data in data.get("data", {}).items():
                cards = set_data.get("cards", [])
                for card in cards:
                    identifiers = card.get("identifiers", {})
                    arena_id = identifiers.get("mtgArenaId")
                    card_name = card.get("name")

                    if arena_id and card_name:
                        try:
                            grp_id = int(arena_id)
                            card_map[grp_id] = card_name
                            count += 1
                        except (ValueError, TypeError):
                            continue

            # Save the processed cache for next time
            try:
                with open(cache_path, "w", encoding="utf-8") as f:
                    json.dump(card_map, f, indent=2)
                print(f"✓ Processed and cached {count} MTGA cards")
            except Exception as e:
                print(f"⚠ Failed to save cache: {e}")

            print(f"✓ Loaded {count} MTGA cards from MTGJSON database")
            return card_map
        except Exception as e:
            print(f"✗ Failed to load MTGJSON database: {e}")
            return {}

    def _find_scryfall_bulk_file(self) -> Optional[Path]:
        """Find Scryfall bulk file in data dir. Prefers all-cards*.json, then default-cards*.json."""
        data_dir = self.cache_path.parent
        for pattern in ("all-cards*.json", "default-cards*.json"):
            matches: List[Path] = list(data_dir.glob(pattern))
            if matches:
                return max(matches, key=lambda p: p.stat().st_mtime)
        return None

    def _build_scryfall_arena_index(self, bulk_path: Path) -> Dict[int, str]:
        """Stream-parse Scryfall bulk JSON and build arena_id -> name index. Requires ijson.

        Only cards with a non-null arena_id (on MTG Arena) go into the arena index.
        Cards like "Quantum Riddler" are in the bulk file but have arena_id: null,
        so they are omitted from scryfall_arena_index.json. A separate name-index
        file (scryfall_name_to_arena_id.json) is written with every card name ->
        arena_id so you can search any card; null means not on Arena.
        """
        if ijson is None:
            print("⚠ Scryfall bulk index requires 'ijson'; pip install ijson")
            return {}
        data_dir = self.cache_path.parent
        index_path = data_dir / "scryfall_arena_index.json"
        name_index_path = data_dir / "scryfall_name_to_arena_id.json"
        card_map: Dict[int, str] = {}
        name_to_arena: Dict[str, Optional[int]] = {}
        count = 0
        report_interval = 50_000
        print(f"Building Scryfall arena index from {bulk_path.name} (streaming, one-time)...")
        try:
            with open(bulk_path, "rb") as f:
                for card in ijson.items(f, "item"):
                    arena_id = card.get("arena_id")
                    name = card.get("name")
                    if name:
                        aid_int: Optional[int] = int(arena_id) if arena_id is not None else None
                        # Prefer keeping an arena_id when we've seen multiple printings
                        if name not in name_to_arena or aid_int is not None:
                            name_to_arena[name] = aid_int
                    if arena_id is not None and name:
                        try:
                            card_map[int(arena_id)] = name
                            count += 1
                        except (ValueError, TypeError):
                            pass
                    if count > 0 and count % report_interval == 0:
                        print(f"   ... {count} Arena cards indexed")
            with open(index_path, "w", encoding="utf-8") as out:
                json.dump(
                    {str(k): v for k, v in card_map.items()}, out, indent=0, separators=(",", ":")
                )
            with open(name_index_path, "w", encoding="utf-8") as out:
                json.dump(name_to_arena, out, indent=0, separators=(",", ":"))
            print(f"✓ Scryfall index built: {len(card_map)} Arena cards → {index_path.name}")
            print(
                f"✓ Full name index: {len(name_to_arena)} cards (all names) → {name_index_path.name}"
            )
            return card_map
        except Exception as e:
            print(f"✗ Failed to build Scryfall index: {e}")
            return {}

    def _load_or_build_scryfall_arena_index(self) -> None:
        """Load Scryfall arena index from data/scryfall_arena_index.json, or build it from all-cards*.json."""
        data_dir = self.cache_path.parent
        index_path = data_dir / "scryfall_arena_index.json"
        bulk_path = self._find_scryfall_bulk_file()
        if index_path.exists():
            if bulk_path is None or index_path.stat().st_mtime >= bulk_path.stat().st_mtime:
                try:
                    with open(index_path, "r", encoding="utf-8") as f:
                        self.scryfall_arena_index = {int(k): v for k, v in json.load(f).items()}
                    if self.scryfall_arena_index:
                        print(
                            f"✓ Loaded {len(self.scryfall_arena_index)} cards from Scryfall index"
                        )
                    return
                except Exception as e:
                    print(f"⚠ Scryfall index load failed: {e}")
        if bulk_path is not None:
            self.scryfall_arena_index = self._build_scryfall_arena_index(bulk_path)

    def _extract_cards_from_log(self) -> None:
        """Extract card name mappings from Player.log file.

        Scans the log file for card objects that contain both grpId and name fields,
        building a local database of card IDs to names. This helps identify cards
        that aren't in MTGJSON or Scryfall yet.
        """
        if not self.log_path or not Path(self.log_path).exists():
            return

        log_cache_path = self.cache_path.parent / "log_card_cache.json"

        # Try to load cached log extractions first
        if log_cache_path.exists():
            try:
                log_mtime = Path(self.log_path).stat().st_mtime
                cache_mtime = log_cache_path.stat().st_mtime

                # If cache is newer than log file, use cache
                if cache_mtime >= log_mtime:
                    with open(log_cache_path, "r", encoding="utf-8") as f:
                        self.log_cache = {int(k): v for k, v in json.load(f).items()}
                    if self.log_cache:
                        print(f"✓ Loaded {len(self.log_cache)} card names from log cache")
                    return
            except Exception as e:
                # If cache load fails, continue to scan log
                pass

        # Scan the log file for card objects
        print("Scanning Player.log for card names...")
        card_map = {}
        scanned_lines = 0
        max_scan_lines = 200000  # Increased to scan more lines for better coverage

        try:
            with open(self.log_path, "r", encoding="utf-8", errors="ignore") as f:
                # Read last N lines (most recent cards)
                lines = f.readlines()
                lines_to_scan = lines[-max_scan_lines:] if len(lines) > max_scan_lines else lines

                for line in lines_to_scan:
                    scanned_lines += 1
                    if scanned_lines % 10000 == 0:
                        print(f"  Scanned {scanned_lines} lines, found {len(card_map)} cards...")

                    # Look for JSON objects that might contain card data
                    # Check for grpId, cardId (deck data), or gameObjects (game state)
                    if "{" not in line or (
                        "grpId" not in line and "cardId" not in line and "gameObjects" not in line
                    ):
                        continue

                    # Try to parse JSON from the line
                    try:
                        # Extract JSON object
                        json_match = re.search(r"\{.*\}", line)
                        if not json_match:
                            continue

                        data = json.loads(json_match.group(0))

                        # Recursively search for card objects with grpId and name
                        self._extract_cards_from_json(data, card_map)
                    except (json.JSONDecodeError, ValueError):
                        continue

            self.log_cache = card_map

            # Save the extracted mappings
            if card_map:
                try:
                    with open(log_cache_path, "w", encoding="utf-8") as f:
                        json.dump(card_map, f, indent=2)
                    print(f"✓ Extracted {len(card_map)} card names from Player.log")
                except Exception as e:
                    print(f"⚠ Failed to save log cache: {e}")
            else:
                print("  No card names found in recent log entries")
        except Exception as e:
            print(f"⚠ Failed to scan Player.log: {e}")

    def _extract_cards_from_json(self, obj: Any, card_map: Dict[int, str]) -> None:
        """Recursively extract card objects from JSON structure.

        Args:
            obj: JSON object to search (dict, list, or primitive)
            card_map: Dictionary to store grpId -> card name mappings
        """
        if isinstance(obj, dict):
            # Check if this dict has both grpId and name/cardName (or overlayGrpId for alt-set IDs)
            grp_id = obj.get("grpId") or obj.get("cardId")  # Also check cardId (used in deck data)
            overlay_grp_id = obj.get("overlayGrpId")

            # Try multiple name fields - skip "name" if it's numeric (localization ID)
            potential_name = None
            for name_field in ["cardName", "displayName", "title", "cardTitle", "name"]:
                if name_field in obj:
                    val = obj.get(name_field)
                    # Skip if it's numeric (likely a localization ID)
                    if isinstance(val, str) and not val.isdigit() and len(val) > 1:
                        potential_name = val
                        break
                    # Also check if it's a number but we can use it as a last resort
                    # (some cards might have numeric names, but very rare)

            if (
                potential_name
                and isinstance(potential_name, str)
                and not potential_name.isdigit()
                and len(potential_name) > 1
            ):
                try:
                    if grp_id:
                        grp_id_int = int(grp_id)
                        if grp_id_int not in card_map or len(potential_name) > len(
                            card_map.get(grp_id_int, "")
                        ):
                            card_map[grp_id_int] = potential_name
                    if overlay_grp_id is not None:
                        overlay_id_int = int(overlay_grp_id)
                        if overlay_id_int not in card_map or len(potential_name) > len(
                            card_map.get(overlay_id_int, "")
                        ):
                            card_map[overlay_id_int] = potential_name
                except (ValueError, TypeError):
                    pass

            # Recursively search nested structures
            for value in obj.values():
                self._extract_cards_from_json(value, card_map)
        elif isinstance(obj, list):
            for item in obj:
                self._extract_cards_from_json(item, card_map)
