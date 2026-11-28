# Opponent Deck Names and Matchups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Name the opponent's deck from one fixed list of names for every player, store that name per game, and show a Matchups table.

**Architecture:** A weekly builder script on the maintainer's machine turns untapped.gg ladder lists and MTGOFormatData rules into one JSON file served from an R2 bucket. The tracker downloads it daily (a copy ships in the app), a pure matcher names the opponent from the cards seen, the name is stored on `participants`, and the dashboard groups games by it.

**Tech Stack:** Python 3.9+ (stdlib, `requests`), SQLite, React/TypeScript (Vite, vitest), Preact overlay. The builder alone uses `boto3`, from a new optional extra.

**Spec:** `docs/plans/opponent_deck_research.md` (the design). Read it first; section numbers below refer to it.

## Global Constraints

- Nothing may block live tracking, game end or launch. Downloads and the history pass run on daemon threads; every game-end call is wrapped so a failure is reported and never costs the game.
- Under three nonland cards seen, no name. The makeup step needs five.
- A stored name is kept. Only the re-match in Task 6 revisits a game.
- The tracker fetches exactly one URL for this feature: `https://decks.tappstracker.com/deck_names.json`. Only `scripts/` code contacts untapped.gg or GitHub.
- Tests never use the network and commit no payload or list from the ladder source. All fixtures are made up.
- The dashboard never migrates: a reader uses `participants.deck_match*` only when `_table_columns(conn, "participants")` has them, and answers as it does today otherwise.
- No SQL statement binds one parameter per game: id lists go through `dashboard._in_chunks` / `game_derived._chunks`.
- The AI call is unchanged: at most one per finished game, opt-in.
- Python: black, line length 100, no syntax newer than 3.9. TypeScript passes `tsc -b` and eslint.
- Never bump a version. Commit per task on branch `opponent-deck-names`; never push or open a PR unless asked.
- Never start, stop or restart the tracker or the desktop app. No app launches on the dev Mac.
- Suite: `venv/bin/python -m pytest tests -q --ignore=tests/test_menu_app.py --deselect "tests/test_log_parser.py::test_find_log_path_error_handling"`. UI: `(cd ui && npx vitest run && npx tsc -b && npm run lint && npm run build)`. Overlay: `(cd overlay && npm test && npm run build)`.

## Review Focus

1. **A bad file arrives** (truncated, wrong shape, a higher `schema`, 50 MB): the last good file stays in use, nothing raises at launch or game end. Tests in Tasks 1 and 4.
2. **Card names in their stored forms** ("Opt (Instant)", "Fire // Ice", "Card #123", mixed case): compared as the file stores them or dropped. Tests in Tasks 2 and 5.
3. **A game outside every period** (older than the file's oldest, or the file has no lists for the format): the list step is skipped and rules still name it. Test in Task 2.
4. **A database the tracker has not migrated** (dashboard-only process): every page and `/api/live` answer as today. Tests in Tasks 7 and 8.
5. **Cards the `cards` table does not know** (no type, no mana value, no colour): left out of the shares; no division by zero when all are unknown. Test in Task 3.

---

## File map

| File | Responsibility |
| --- | --- |
| `src/mtga_tracker/deck_names.py` (new) | Pure: file types, strict reader, card-name normalizing, the matcher. No I/O. |
| `src/mtga_tracker/deck_names_file.py` (new) | Which file is in use (downloaded or bundled), the daily download thread, the Settings switch. |
| `src/mtga_tracker/deck_names_games.py` (new) | Database side: evidence, the game-end write, Bo3 sharing, the history pass, the re-match, the shown-name rule. |
| `src/mtga_tracker/assets/deck_names.json` (new) | The bundled copy (`assets/*` is already packaged). |
| `src/mtga_tracker/format_normalizer.py` | `deck_pool(raw_format)`. |
| `src/mtga_tracker/analytics.py` | Migration 40. |
| `src/mtga_tracker/tracker_analytics.py`, `tracker_runtime.py` | Game-end call; start the history pass and the download thread. |
| `src/mtga_tracker/live_api.py` | Live name for `/api/live` and `/api/overlay`. |
| `src/mtga_tracker/dashboard.py`, `replay_stream.py` | Shown name on Game Detail and replays, `_matchup_rows`, deck page matchups, cache fingerprint. |
| `src/mtga_tracker/settings_api.py` | `deck_names` in the settings payload, `POST /api/settings/deck-names`, Restore defaults. |
| `scripts/deck_names_builder.py`, `scripts/build_deck_names.py` (new) | The builder's logic and its command line. Not shipped in the app. |
| `scripts/deck_names_report.py` (new) | Read-only report of what the matcher names in a database. |
| `deck_rules/aliases.json`, `deck_rules/README.md` (new) | Hand-kept aliases and the place for rules of our own. |
| `ui/src/matchups.ts`, `ui/src/components/MatchupsTable.tsx` (new) | Table grouping and rendering. |
| `ui/src/components/GameDetailPage.tsx`, `DeckDetailPage.tsx`, `SettingsPage.tsx`, `RestoreDefaults.tsx`, `LiveLogPage.tsx`, `ui/src/stream/liveView.ts`, `ui/src/api.ts`, `ui/src/nav.ts`, `overlay/src/opponentModel.ts`, `overlay/src/types.ts` | Show the name, the table and the switch. |
| `docs/DECK_NAMES.md` (new), `README.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/RELEASING.md`, `docs/plans/INDEX.md` | Reference guide (takes design section 2a), connections list, credits. |

## The file format (schema 1)

Every task reads or writes this. Card names are lower case, front face only.

```json
{
  "schema": 1,
  "built": "2026-11-27",
  "sources": ["untapped.gg ladder data", "MTGOFormatData (MIT)"],
  "formats": {
    "standard": {
      "rules": [
        {"name": "Auras", "color": true, "own": true,
         "all": ["ethereal armor"], "any": [["a", "b"]], "two": [["a", "b", "c"]], "none": ["x"]}
      ],
      "roles": {"Aggro": ["monastery swiftspear"]},
      "makeup": {"aggro_creatures": 0.5, "aggro_mana": 2.3, "control_creatures": 0.2,
                 "control_creatures_with_spells": 0.25, "control_spells": 0.4, "provisional": false},
      "periods": [
        {"id": 775, "start": "2026-11-10T16:00:00+00:00", "end": null,
         "decks": [{"name": "Mono-White Auras", "played": 12345, "colors": "W", "plain": false,
                    "cards": {"ethereal armor": 0.97}}]}
      ]
    }
  }
}
```

- Format keys: `standard`, `alchemy`, `explorer`, `historic`, `timeless`, `brawl`. Every part of a format is optional.
- `rules[].own` is true for the format's own rules and ours, false for borrowed ones. A rule's weight is `len(all) + len(any) + len(two)` and must be above 0.
- `decks[].plain` is true when the name is colours only ("Mardu"). `colors` is letters in WUBRG order, or null.
- Reader limits: file 8 MB; 6 periods a format; 1,000 decks a period; 400 cards a deck; 2,000 rules and 50 roles a format; names 80 characters, card names 150; shares above 0 and at most 1. `schema` above 1 is refused. Unknown keys are ignored.

---

### Task 1: File types and the strict reader

**Files:**
- Create: `src/mtga_tracker/deck_names.py`
- Test: `tests/test_deck_names.py`, `tests/deck_names_fixtures.py` (a made-up file as a Python dict, `SAMPLE_FILE`, reused by later tasks)

**Interfaces:**
- Produces:
  - `class DeckFileError(ValueError)`
  - frozen dataclasses `Rule(name: str, color: bool, own: bool, all: FrozenSet[str], any: Tuple[FrozenSet[str], ...], two: Tuple[FrozenSet[str], ...], none: FrozenSet[str])` with property `weight: int`; `LadderDeck(name: str, played: int, colours: Optional[FrozenSet[str]], plain: bool, cards: Mapping[str, float])`; `Period(id: int, start: str, end: Optional[str], decks: Tuple[LadderDeck, ...], holders: Mapping[str, int])`; `Makeup(aggro_creatures: float, aggro_mana: float, control_creatures: float, control_creatures_with_spells: float, control_spells: float, provisional: bool)`; `FormatData(rules: Tuple[Rule, ...], roles: Mapping[str, FrozenSet[str]], makeup: Optional[Makeup], periods: Tuple[Period, ...])`; `DeckFile(schema: int, built: str, sources: Tuple[str, ...], formats: Mapping[str, FormatData])`
  - `FORMAT_KEYS: Tuple[str, ...]`, `MAX_FILE_BYTES = 8 * 1024 * 1024`
  - `parse_file(data: Any) -> DeckFile` (raises `DeckFileError`), `parse_bytes(raw: bytes) -> DeckFile` (size cap, JSON errors become `DeckFileError`)
  - `normalize_card(name: Optional[str]) -> str`: strips a trailing " (Type)", keeps the part before " // ", trims, lower-cases
- `Period.holders[card]` is the number of that period's decks holding the card at a share of 0.10 or more, computed in `parse_file`.

- [ ] **Step 1: Write the fixture and failing tests**

`SAMPLE_FILE` holds: `standard` with two rules (one `own`, one borrowed), two roles, a `makeup` block with the values above, two periods (ids 1 and 2, the second open-ended) of three decks each, one of them `plain`; and `brawl` with roles and `makeup` only.

```python
def test_parse_file_reads_the_sample():
    f = deck_names.parse_file(SAMPLE_FILE)
    std = f.formats["standard"]
    assert [p.id for p in std.periods] == [1, 2]
    assert std.rules[0].weight == 3
    assert std.periods[1].holders["shared card"] == 2
    assert f.formats["brawl"].periods == ()

@pytest.mark.parametrize("damage", [
    lambda d: d.update(schema=2),
    lambda d: d["formats"]["standard"]["periods"][0]["decks"][0]["cards"].update({"x": 1.5}),
    lambda d: d["formats"]["standard"]["rules"].append({"name": "Empty", "color": False}),
    lambda d: d["formats"].update(standard="nope"),
    lambda d: d["formats"]["standard"]["periods"][0]["decks"][0].update(name="n" * 81),
])
def test_parse_file_refuses_a_damaged_file(damage): ...   # each raises DeckFileError

def test_parse_bytes_refuses_oversized_and_non_json():
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_bytes(b" " * (deck_names.MAX_FILE_BYTES + 1))
    with pytest.raises(deck_names.DeckFileError):
        deck_names.parse_bytes(b"{not json")

def test_unknown_keys_and_formats_are_ignored(): ...   # "pauper" format and an extra key parse, "pauper" is absent

@pytest.mark.parametrize("raw, expected", [
    ("Opt (Instant)", "opt"), ("Fire // Ice", "fire"), ("  Llanowar Elves ", "llanowar elves"), (None, ""),
])
def test_normalize_card(raw, expected): ...
```

- [ ] **Step 2: Run** `venv/bin/python -m pytest tests/test_deck_names.py -q` — fails on the missing module.
- [ ] **Step 3: Implement the types, `parse_file`, `parse_bytes`, `normalize_card`** with the limits in "The file format".
- [ ] **Step 4: Run the tests** — pass.
- [ ] **Step 5: Commit** `deck names: file types and strict reader`.

### Task 2: Matcher steps 1 to 3 (lists and rules)

**Files:**
- Modify: `src/mtga_tracker/deck_names.py`, `src/mtga_tracker/format_normalizer.py`
- Test: `tests/test_deck_names.py`, and the existing format-normalizer test file for `deck_pool` (a new `tests/test_deck_pool.py` if there is none)

**Interfaces:**
- Consumes: Task 1's types.
- Produces:
  - `Match(name: str, source: str, period: Optional[int])`, a NamedTuple; `source` is one of `"list"`, `"rule"`, `"role"`, `"makeup"`
  - `CardInfo(primary_type: str, mana_value: Optional[float])`, a NamedTuple (used from Task 3)
  - `match(deck_file: DeckFile, pool: str, seen: Collection[str], colours: str, started_at: Optional[str], card_info: Optional[Mapping[str, CardInfo]] = None) -> Optional[Match]`. `seen` is normalized nonland names; `colours` is letters.
  - `period_for(fmt: FormatData, started_at: Optional[str]) -> Optional[Period]`: the period with `start <= started_at` and (`end` is null or `started_at < end`), compared as timezone-aware datetimes; none when `started_at` is missing or outside all.
  - `format_normalizer.deck_pool(raw_format: Optional[str]) -> Optional[str]`: `brawl` for the families `brawl`, `standard_brawl`, `historic_brawl`; `standard` for family `standard`; otherwise the first of `explorer` (raw id contains "explorer" or "pioneer"), `historic`, `timeless`, `alchemy` found in the raw id without case; `None` for the families `draft`, `sealed`, `cube`, `midweek_magic`, `jump_in`, `color_challenge` and anything else.
- Constants in `deck_names.py`: `MIN_CARDS = 3`, `LIST_FLOOR = 0.5`, `LIST_MIN_HITS = 3`, `LIST_MARGIN = 0.08`, `LIST_CARD_SHARE = 0.05`.

- [ ] **Step 1: Write failing tests** on `SAMPLE_FILE` (design section 4 gives the list step's code; port it as written):

```python
def test_list_match_names_the_deck():        # 4 of deck A's cards, started inside period 2
    assert match(F, "standard", A_CARDS, "W", IN_P2) == Match("Mono-White Auras", "list", 2)
def test_off_colour_card_rules_a_deck_out(): # A's cards, colours "WU": A is skipped
def test_close_call_prefers_fewer_unseen_colours_then_more_played(): ...
def test_two_cards_name_nothing():
    assert match(F, "standard", A_CARDS[:2], "W", IN_P2) is None
def test_a_card_no_deck_holds_counts_against_all():  # 3 of A's cards + 4 unknown cards: below the floor
def test_game_outside_every_period_skips_lists_and_uses_rules():
    assert match(F, "standard", RULE_CARDS, "R", "2020-01-01T00:00:00+00:00").source == "rule"
def test_format_without_lists_uses_rules(): ...
def test_plain_list_gives_colours_not_a_name():
    # the plain "Mardu" deck matches; the rule name takes its colours, not the one colour seen
    assert match(F, "standard", MARDU_CARDS_WITH_RULE, "R", IN_P2) == Match("Mardu Energy", "rule", 2)
def test_rule_kinds():   # all / any / two / none, each failing and passing; a required card not seen fails
def test_rule_tie_goes_to_the_own_rule(): ...
def test_rule_without_colour_flag_keeps_its_name(): ...   # color false: name unchanged
def test_unknown_pool_names_nothing():
    assert match(F, "pauper", A_CARDS, "W", IN_P2) is None
```

And for `deck_pool`: `"Ladder"` and `"Traditional_Ladder"` give `standard`; `"Explorer_Ladder"` gives `explorer`; `"Traditional_Historic_Ladder"` gives `historic`; `"Timeless_Ladder"`, `"Alchemy_Ladder"`; `"Play_Brawl_Historic"` and `"Brawl_Ladder"` give `brawl`; `"PremierDraft_FDN_20261101"`, `"MWM_Brawl_20261101"` and `None` give `None`.

- [ ] **Step 2: Run** — fail.
- [ ] **Step 3: Implement.** A rule or role name with colours is `f"{color_combo_label(letters)} {name}"` (`colors.color_combo_label`), and the bare name when no colour is known. The letters are the matched plain list's colours when step 2 found one, else `colours`. A rule's `period` is the plain list's period, else `None`.
- [ ] **Step 4: Run** — pass.
- [ ] **Step 5: Commit** `deck names: list and rule matching`.

### Task 3: Matcher steps 4 and 5 (role and makeup), and Brawl

**Files:**
- Modify: `src/mtga_tracker/deck_names.py`
- Test: `tests/test_deck_names.py`

**Interfaces:**
- Consumes: Task 2's `match`, `Match`, `CardInfo`.
- Produces: the same `match` now returns `role` and `makeup` names. Constants `ROLE_SHARE = 0.3`, `ROLE_MIN_HITS = 2`, `MAKEUP_MIN_CARDS = 5`. For pool `"brawl"` only steps 4 and 5 run.

Makeup, over the seen cards that have a `CardInfo`: `creatures` = share with `primary_type == "creature"`, `spells` = share with type `instant` or `sorcery` (both over cards with a known type), `mana` = mean `mana_value` over cards that have one. Aggro when `creatures >= aggro_creatures and mana <= aggro_mana`; Control when `creatures <= control_creatures`, or `creatures <= control_creatures_with_spells and spells >= control_spells`; otherwise Midrange. Fewer than five cards with a known type, or no `makeup` block: nothing.

- [ ] **Step 1: Write failing tests**

```python
def test_role_needs_two_cards_and_thirty_percent(): ...      # 1 of 3 role cards: None; 2 of 5: "Azorius Control", source "role"
def test_makeup_aggro_control_midrange():                    # three card sets with CardInfo, 5 cards each
def test_makeup_needs_five_known_cards(): ...
def test_makeup_with_no_known_types_is_none_not_an_error():  # card_info={} and card_info=None
def test_makeup_ignores_cards_without_a_mana_value(): ...
def test_brawl_uses_roles_and_makeup_only():                 # cards that satisfy a standard rule still give "Mono-Red Aggro"
def test_order_is_list_rule_role_makeup(): ...
```

- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** `deck names: role and makeup names, Brawl`.

### Task 4: The file in use, the daily download and the switch

**Files:**
- Create: `src/mtga_tracker/deck_names_file.py`, `src/mtga_tracker/assets/deck_names.json` (for now `{"schema": 1, "built": "2026-11-27", "sources": [], "formats": {}}`; Task 13 replaces it)
- Modify: `tests/conftest.py`
- Test: `tests/test_deck_names_file.py`

**Interfaces:**
- Consumes: `deck_names.parse_bytes`, `settings.read_settings_section` / `merge_settings_section`, `paths.DATA_DIR`.
- Produces:
  - `DECK_NAMES_URL = "https://decks.tappstracker.com/deck_names.json"`; `MTGA_TRACKER_DECK_NAMES_URL` overrides it
  - `SETTINGS_SECTION = "deck_names"`, key `update`, `ENABLED_DEFAULT = True`
  - `current() -> Optional[DeckFile]`: the valid file with the newer `built` of the downloaded copy (`DATA_DIR / "deck_names" / "deck_names.json"`) and the bundled one; parsed once and again only when the downloaded file's mtime changes; never raises
  - `version() -> str`: `current().built` or `""` (memo keys use it)
  - `load_enabled(path: Optional[Path] = None) -> bool`, `set_enabled(enabled: bool, path: Optional[Path] = None) -> Dict[str, Any]`
  - `status(path: Optional[Path] = None) -> Dict[str, Any]`: `{"enabled": bool, "built": Optional[str], "source": "downloaded" | "bundled" | None, "checked_at": Optional[str]}`
  - `FetchResult(status: int, body: bytes, etag: Optional[str])`; `check_now(fetch: Optional[Callable[[str, Optional[str]], FetchResult]] = None) -> str` returning `"updated"`, `"unchanged"`, `"failed"` or `"off"`
  - `start_updates(on_new_file: Optional[Callable[[], None]] = None) -> bool`: one daemon thread; checks at start and hourly whether 24 hours have passed since `checked_at`; calls `on_new_file` after an `"updated"`. Returns False when already running or `MTGA_TRACKER_DISABLE_UPDATES=1`.
- The default fetch uses `requests` with timeout `(10, 60)`, header `User-Agent: TappsTracker (deck names)`, `If-None-Match` when an ETag is stored, and stops reading past `MAX_FILE_BYTES`. State (`etag`, `checked_at`) lives in `DATA_DIR / "deck_names" / "state.json"`. A new file is parsed before it replaces the old one, through a temp file and `os.replace`.
- `tests/conftest.py`: an autouse fixture points the module's cache folder at `tmp_path` and makes `start_updates` a no-op.

- [ ] **Step 1: Write failing tests**

```python
def test_current_falls_back_to_the_bundled_copy(): ...
def test_current_prefers_the_newer_built_date(): ...
def test_check_now_writes_a_new_file_and_remembers_the_etag():
    assert f.check_now(lambda url, etag: FetchResult(200, GOOD_BYTES, '"v2"')) == "updated"
    assert f.current().built == "2026-12-04"
def test_check_now_304_keeps_the_file_and_records_the_check(): ...   # "unchanged", fetch got the stored etag
@pytest.mark.parametrize("body", [b"{broken", OVERSIZED, HIGHER_SCHEMA])
def test_check_now_keeps_the_last_good_file_on_a_bad_one(body): ...  # "failed"; current() unchanged
def test_check_now_survives_a_fetch_that_raises(): ...               # "failed"
def test_switch_off_makes_no_request():
    f.set_enabled(False); assert f.check_now(must_not_be_called) == "off"
def test_naming_goes_on_with_the_switch_off(): ...                   # current() still returns the file
def test_env_var_overrides_the_url(monkeypatch): ...
```

- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** `deck names: file in use, daily download, switch`.

### Task 5: Migration 40 and the game-end write

**Files:**
- Create: `src/mtga_tracker/deck_names_games.py`
- Modify: `src/mtga_tracker/analytics.py` (after `(39, AnalyticsStore._migrate_v39_library_remaining)` near line 784, and the `participants` baseline `CREATE TABLE` near line 148), `src/mtga_tracker/tracker_analytics.py` (`_persist_game_analytics_locked`, after the `game_derived.store` block near line 2372)
- Test: `tests/test_deck_names_games.py`, and the existing migration tests' expected version

**Interfaces:**
- Consumes: `deck_names.match`, `deck_names.normalize_card`, `CardInfo`, `format_normalizer.deck_pool`, `deck_names_file.current`.
- Produces:
  - Columns `participants.deck_match TEXT`, `deck_match_source TEXT`, `deck_match_period INTEGER`. `deck_match_source` is `list` / `rule` / `role` / `makeup`, `none` when tried and nothing was found, NULL when never tried.
  - `columns_ready(conn) -> bool`
  - `evidence(conn, opponent_participant_ids: Sequence[Any]) -> Tuple[Set[str], str, Dict[str, CardInfo]]`: nonland normalized names from `game_card_summary` (rows named "Card #N" dropped; a land is `type_category == "Land"`, a " (Land)" suffix, or `cards.primary_type` Land), the colour letters of those cards from `cards.color_identity` in WUBRG order, and their `CardInfo` from `cards`.
  - `name_match(conn, match_id: Any, deck_file: Optional[DeckFile]) -> Optional[Match]`: evidence over every game of the match; pool from `matches.format`; `started_at` of the match's first game; for pool `brawl` the colours are the opponent commanders' colour identity (`participant_commanders` joined to `cards`), not the cards seen. Writes the three columns on the opponent row of every game of the match (`none` and NULLs when nothing is found). Does nothing and returns None when the file is None, the pool is None or the columns are missing.
  - `name_game(conn, game_id: Any, deck_file: Optional[DeckFile]) -> Optional[Match]`: looks up the match id and calls `name_match`.
- Game end: `self._run_analytics_write(conn, lambda: deck_names_games.name_game(conn, game_id, deck_names_file.current()))` inside its own `try`, failure reported with `_report_analytics_persistence_error("deck name", game_id, exc)`.

- [ ] **Step 1: Write failing tests** against a database built by `AnalyticsStore` in `tmp_path`:

```python
def test_migration_40_adds_the_columns_and_runs_twice_safely(): ...
def test_evidence_drops_lands_unknown_cards_and_type_suffixes():
    # rows: "Opt (Instant)", "Island", "Card #77", "Fire // Ice", "Sacred Foundry (Land)"
    assert names == {"opt", "fire"}
def test_name_game_writes_the_opponent_row():
    assert row == ("Mono-White Auras", "list", 2)
def test_nothing_found_is_recorded_as_none(): ...          # (None, "none", None)
def test_bo3_shares_one_name_across_its_games():
    # game 1 shows 2 cards, game 2 shows 3 more: after game 2 both rows carry the name
def test_brawl_takes_colours_from_the_commander(): ...
def test_limited_and_unknown_formats_are_left_untried(): ...   # source stays NULL
def test_missing_columns_or_file_do_nothing(): ...
def test_game_end_failure_never_costs_the_game(monkeypatch): ...   # name_game raises; the game row is saved
def test_backup_merge_and_restore_carry_the_columns(): ...          # add them to the merge's column list if it names columns
```

- [ ] **Step 2: Run** — fail. **Step 3: Implement** (migration in the style of `_migrate_v39_library_remaining`). **Step 4: Run these and the full suite** — pass.
- [ ] **Step 5: Commit** `deck names: stored per game at game end (migration 40)`.

### Task 6: The history pass and the re-match on a new file

**Files:**
- Modify: `src/mtga_tracker/deck_names_games.py`, `src/mtga_tracker/tracker_runtime.py` (beside `self._start_game_derived_backfill(at_launch=True)`, line 121), `src/mtga_tracker/tracker_analytics.py` (a small `_start_deck_name_work` helper beside `_start_game_derived_backfill`)
- Test: `tests/test_deck_names_games.py`

**Interfaces:**
- Consumes: Task 5's `name_match`; `game_derived.WRITE_LOCK`; `deck_names_file.start_updates`, `current`.
- Produces:
  - `pending(conn, limit: int) -> List[Any]`: match ids with an opponent row whose `deck_match_source IS NULL`, newest game first
  - `fill_history(conn, deck_file, stop: Optional[threading.Event] = None, batch: int = 200) -> int`: names pending matches, one transaction a batch, each batch under `WRITE_LOCK`; returns matches named or marked
  - `rematch_current(conn, deck_file) -> int`: for each format with an open period, matches whose first game started at or after that period's start and whose source is not `list` are named again
  - `start_history(db_path: Path) -> bool` and `start_rematch(db_path: Path) -> bool`: daemon threads with their own connections; a second call while one runs returns False
- At launch the tracker calls `start_history(path)` and `deck_names_file.start_updates(lambda: start_rematch(path))`, both inside `try/except Exception: return`.

- [ ] **Step 1: Write failing tests**

```python
def test_fill_history_names_untried_matches_newest_first_and_stops_when_done(): ...
def test_fill_history_leaves_tried_rows_alone():        # a row with source "none" or "rule" is not rewritten
def test_fill_history_stops_on_the_event(): ...
def test_rematch_upgrades_a_role_name_to_a_list_name_inside_the_open_period(): ...
def test_rematch_leaves_older_periods_and_list_names_alone(): ...
def test_start_history_is_single_flight(): ...
```

- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** `deck names: fill older games, re-match on a new file`.

### Task 7: The shown name on Game Detail and replays

**Files:**
- Modify: `src/mtga_tracker/deck_names_games.py`, `src/mtga_tracker/dashboard.py` (`game_detail` participant select near line 4894 and `opponent_payload` near line 5376; `_analytics_fingerprint` near line 6988), `src/mtga_tracker/replay_stream.py` (line 430), `ui/src/api.ts`, `ui/src/components/GameDetailPage.tsx` (line 727)
- Test: `tests/test_deck_names_games.py`, `tests/test_dashboard.py`, `ui/src/components/GameDetailPage.test.tsx`

**Interfaces:**
- Produces:
  - `shown_name(deck_match, deck_match_source, deck_archetype) -> Tuple[Optional[str], Optional[str]]`: (name, source) in the order `list`/`rule` name, AI name (source `"ai"`), `role`/`makeup` name, else `(None, None)`
  - `shown_name_sql(alias: str, has_columns: bool) -> str`: the same rule as one SQL expression that is NULL when no name; with `has_columns` False it is `f"{alias}.deck_archetype"`
  - Game Detail's `opponent` payload gains `deck_label` (the shown name or the colour label), `deck_label_source` (`list` / `rule` / `ai` / `role` / `makeup` / `colors`), and `deck_match`, `deck_match_source`
- UI: Opponent Deck Type shows `deck_label`; a small line under it: `list` "Matches current meta decks", `rule` "From its signature cards", `ai` "Named by Deck AI", `role` and `makeup` "By its colours and cards"; and "Deck AI: <name>" when `deck_archetype` exists and differs from `deck_label`. In Brawl the commander display is untouched.
- The fingerprint adds `(SELECT COUNT(deck_match_source) FROM participants)` only when the columns exist.

- [ ] **Step 1: Write failing tests**: `shown_name` over all six combinations; `shown_name_sql` evaluated in SQLite gives the same answers; `game_detail` on a database with and without the columns (drop them by building the table by hand) returns `deck_label`; the fingerprint changes after a `deck_match` write; vitest: the label, each source line, and the AI line only when it differs.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** pytest and the UI commands — pass.
- [ ] **Step 5: Commit** `deck names: shown on Game Detail and replays`.

### Task 8: Live naming (`/api/live`, `/api/overlay`, scoreboard, overlay, Stream Kit)

**Files:**
- Modify: `src/mtga_tracker/live_api.py` (`now` block near line 1250; `_overlay_opponent` near line 1540; both memo keys), `ui/src/api.ts`, `ui/src/components/LiveLogPage.tsx` (line 297), `ui/src/stream/liveView.ts` (line 14), `ui/src/stream/demo.ts`, `overlay/src/types.ts` (line 104), `overlay/src/opponentModel.ts` (lines 59-75)
- Test: `tests/test_live_api.py`, `ui/src/stream/liveView.test.ts`, `overlay/src/opponentModel.test.ts`

**Interfaces:**
- Consumes: `deck_names.match`, `deck_names_file.current` / `version`, `format_normalizer.deck_pool`.
- Produces:
  - `live_api._live_match(conn, opponent_cards_json, raw_format, colours, commanders, started_at) -> Optional[Match]`: normalizes the live card names, drops lands through the `cards` table, reads `CardInfo` in one query
  - `/api/live` `now.deck_match`: `{"name": str, "source": str}` or null
  - `/api/overlay` `opponent.deck.source` may also be `list`, `rule`, `role`, `makeup`; `deck.type` (string or null) carries the role or makeup name in Brawl while `label` stays the commander
- Order outside Brawl: `list`/`rule` match, then `_archetype_guess` (`history`), then `role`/`makeup` match, then colours. The record line beside a matched name uses `_color_record` as the colours branch does.
- Both memo keys gain `deck_names_file.version()`.
- Overlay notes: `list` "Matches current meta decks"; `rule` "From its signature cards"; `role`/`makeup` "By its colours and cards"; Brawl with `deck.type`: "Commander · <type>". `overlay/src/opponentModel.ts` and `ui/src/stream/liveView.ts` mirror each other: change both.

- [ ] **Step 1: Write failing tests**: a live row whose `opponent_cards` match a list gives `now.deck_match` and the overlay's `deck` (`source: "list"`); two cards seen fall back to colours; a Brawl row keeps the commander label and sets `deck.type`; the body changes when `version()` changes; a database without the new columns and with no file answers as before; `opponentDeckName` and the overlay model for each source.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** pytest, the UI commands and the overlay commands — pass.
- [ ] **Step 5: Commit** `deck names: live on the scoreboard, overlay and Stream Kit`.

### Task 9: Matchup rows in the dashboard payloads

**Files:**
- Modify: `src/mtga_tracker/dashboard.py` (`_matchup_rows` at line 1515; its call at line 3754; `deck_detail` at line 3939), `ui/src/api.ts` (`MatchupRow` at line 232), `ui/src/App.test.tsx` (fixtures)
- Test: `tests/test_dashboard.py` (update `test_dashboard_snapshot_reports_opponent_threats_and_matchups`, add the cases below), `tests/test_scaling_tools.py` if it lists payload keys

**Interfaces:**
- Consumes: `deck_names_games.shown_name_sql`, `format_normalizer.deck_pool`.
- Produces: `_matchup_rows(conn, where, params) -> List[Dict]`, each row `{"deck_name": str, "opponent_deck": Optional[str], "games": int, "wins": int, "losses": int, "win_rate": Optional[float], "g1_wins": int, "g1_losses": int, "later_wins": int, "later_losses": int}`. `opponent_deck` is null for the "Not named" row of each own deck. Rows exist whenever the filtered games do (the old early return on "no AI names" goes).
  - Games whose `deck_pool(format)` is `None` or `brawl` are left out: the statement also groups by `m.format` and Python merges the kept rows.
  - `g1_*` and `later_*` count only games of matches whose `normalize_match_format(format).best_of == 3`; a game's number in its match comes from `ROW_NUMBER() OVER (PARTITION BY g.match_id ORDER BY g.started_at, g.id)` over every game of the matches in view.
  - `deck_detail` payload gains `matchups` (the same rows for that deck). The Overview payload keeps the key `matchups`.
- TypeScript `MatchupRow` matches the row above (`opponent_archetype` is removed).

- [ ] **Step 1: Write failing tests**: hand-counted games give the expected rows (a list name, an AI-only name, a role name, an unnamed game under `opponent_deck: None`); a Bo3 match fills `g1_*` and `later_*`; Brawl and draft games are absent; a database without the new columns groups by the AI name as before; `deck_detail` carries `matchups`.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite, then check cost on a large copy: `venv/bin/python scripts/build_scaled_db.py --factor 10 --out <copy>` and time the Overview before and after with `scripts/dashboard_payloads.py dump`; the dump's diff shows changes only in `matchups`. If the statement adds more than 50 ms on the copy, restrict the numbering CTE to matches with more than one game.
- [ ] **Step 5: Commit** `dashboard: matchup rows by shown deck name, Bo3 split`.

### Task 10: The Matchups table

**Files:**
- Create: `ui/src/matchups.ts`, `ui/src/matchups.test.ts`, `ui/src/components/MatchupsTable.tsx`, `ui/src/components/MatchupsTable.test.tsx`
- Modify: `ui/src/App.tsx` (Overview section after Decks), `ui/src/nav.ts` (`{ id: 'matchups', label: 'Matchups' }` after `decks`; `{ id: 'deck-matchups', label: 'Matchups' }` in the deck page list), `ui/src/components/DeckDetailPage.tsx`, `ui/src/styles.css`

**Interfaces:**
- Consumes: `MatchupRow` from Task 9.
- Produces:
  - `LOW_SAMPLE = 5`
  - `groupMatchups(rows: MatchupRow[]): MatchupGroup[]` where `MatchupGroup = { opponentDeck: string | null; games; wins; losses; winRate: number | null; g1: Rate; later: Rate; decks: MatchupRow[] }` and `Rate = { wins: number; losses: number; rate: number | null }`; groups sum their rows; the `null` group sorts last whatever the sort
  - `hasBo3(rows: MatchupRow[]): boolean`
  - `<MatchupsTable rows={MatchupRow[]} expandable={boolean} />`
- Rendering: `SortableTable` with pagination, 10 rows a page, default sort Games descending, a search box over the opponent deck name. Columns: Opponent deck, Games, Record, Win rate, and Game 1 and Games 2-3 only when `hasBo3`. A win rate over fewer than `LOW_SAMPLE` decided games is wrapped in brackets with class `low-sample` (faint) and a title "Fewer than 5 games". The null group reads "Not named". With `expandable` (Overview) a row opens to its own decks; the deck page passes false. Empty state: "No constructed games in view."

- [ ] **Step 1: Write failing tests**: grouping sums and the null group last; `hasBo3`; the table hides and shows the Bo3 columns; brackets and the class under five games; "Not named"; expanding a row lists the decks; the empty state.
- [ ] **Step 2: Run** `npx vitest run` — fail. **Step 3: Implement.**
- [ ] **Step 4: Run** the four UI commands — pass. Check the layout in Firefox at 1280 px and at about 800 px tall (headless recipe in the project memory "Browser layout checks").
- [ ] **Step 5: Commit** `dashboard: Matchups table on the Overview and the deck page`.

### Task 11: The Settings card

**Files:**
- Modify: `src/mtga_tracker/settings_api.py` (payload near line 426, `handle_post` near line 459, `_restore_defaults` near line 339), `ui/src/api.ts`, `ui/src/components/SettingsPage.tsx` (Features group, after Buy on Paper near line 712), `ui/src/components/RestoreDefaults.tsx`
- Test: `tests/test_settings_api.py` (the file that covers `/api/settings/buy-on-paper`), `ui/src/components/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: `deck_names_file.status`, `set_enabled`.
- Produces: the settings payload's `deck_names` (Task 4's `status()`); `POST /api/settings/deck-names` with `{"enabled": bool}` returning the new status, 400 on anything else; Restore defaults turns it on as one more step.
- UI: card id `settings-deck-naming`, title "Deck naming", a `FeatureSwitch` in the badge slot saved on flip, and this text:

  > Deck naming rules, updated daily. Tapps downloads the current meta decks and compares the cards your opponent plays with them to name the deck you are facing, so you can see which decks beat the ones you play. Nothing about your games is sent.

  Under it, small: "Deck data from <built date> · Sources: untapped.gg ladder data, MTGOFormatData (MIT)". With no file: "No deck data yet." The Restore defaults dialog's "goes back" list gains "Deck naming updates".

- [ ] **Step 1: Write failing tests** (API: get, post true/false, bad body, restore; UI: the card renders the text, the switch posts, the built date shows).
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** pytest and the UI commands — pass.
- [ ] **Step 5: Commit** `settings: Deck naming card and switch`.

### Task 12: The builder

**Files:**
- Create: `scripts/deck_names_builder.py`, `scripts/build_deck_names.py`, `deck_rules/aliases.json` (`{}`), `deck_rules/README.md`, `scripts/com.tappstracker.decknames.plist.example`
- Modify: `pyproject.toml` (`[project.optional-dependencies] deckdata = ["boto3"]`)
- Test: `tests/test_deck_names_builder.py` (loads the script with `importlib` as `tests/test_scaling_tools.py` does; made-up payloads only)

**Interfaces:**
- Consumes: `mtga_tracker.deck_names` (`parse_file`, `match`, `normalize_card`), `mtga_deck_downloader.scrapers.untapped.UntappedScraper` (`API_BASE`, `_get_json`, `_build_tag_lookup`, `_build_archetype_names`, `_aggregate_ranked_stats`, `_deckstring_decoder`).
- Produces, in `deck_names_builder.py`:
  - `EVENTS = {"standard": ("Ladder", "Traditional_Ladder"), "alchemy": ("Alchemy_Ladder", "Traditional_Alchemy_Ladder"), "explorer": ("Explorer_Ladder", "Traditional_Explorer_Ladder"), "historic": ("Historic_Ladder", "Traditional_Historic_Ladder"), "timeless": ("Timeless_Ladder", "Traditional_Timeless_Ladder"), "brawl": ("Brawl_Ladder",)}`
  - `OWN_RULES = {"standard": "Standard", "explorer": "Pioneer"}`; `RULE_FORMATS = ("Standard", "Pioneer", "Modern", "Legacy", "Vintage", "Pauper")`
  - `fetch_ladder(scraper, pause: float = 1.0) -> Dict[str, List[RawPeriod]]`: per pool, the open period of each event (`/meta-periods/active`, then the archetype and deck endpoints with `RankingClassScopeFilter=BRONZE_TO_PLATINUM`), one pause between requests; the only function that uses the network besides the two below
  - `download_formatdata(dest: Path) -> Path` (zip of `Badaro/MTGOFormatData` main) and `upload_r2(files: Mapping[str, Path], env: Mapping[str, str]) -> None` (`boto3` S3 client at `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`, `ContentType` `application/json` or `text/plain`, `CacheControl` `public, max-age=3600`)
  - `ladder_decks(raw: RawPeriod, aliases: Mapping[str, str]) -> dict`: one entry per name after aliases, Bo1 and Bo3 merged; `cards[card]` is the share of that name's lists holding the card in the main deck, each list weighted by `max(1, matches)`, shares under 0.05 dropped and rounded to 2 places; `colors` from the colour identity of the nonland cards at a share of 0.25 or more, else the colours the name states. Card colours and land types come from `card_facts(names) -> Dict[str, Tuple[str, bool]]` (letters, is-land): Arena's local card database through `mtga_tracker.card_database.CardDatabase` (the lookups the `cards.color_identity` backfill uses), then MTGOFormatData's `card_colors.json`; a card unknown to both adds no colour and counts as a nonland; `plain` when the name has only colour words
  - `read_rules(formats_dir: Path, fmt: str) -> List[dict]` and `read_roles(formats_dir: Path) -> Dict[str, List[str]]` (pooled over `RULE_FORMATS`; role names folded: `GenericControl` to Control, `GenericMidrange` to Midrange, `RDW` and `Other Aggro` to Aggro, `BigMana` to Ramp). The files allow trailing commas. A rule with a positive sideboard-only condition (`InSideboard`, `OneOrMoreInSideboard`, `TwoOrMoreInSideboard`) is skipped; `DoesNotContainSideboard` is ignored; `InMainboard` and `InMainOrSideboard` cards go to `all`, each `OneOrMore...` condition is one entry of `any`, each `TwoOrMore...` one entry of `two`, `DoesNotContain` and `DoesNotContainMainboard` go to `none`.
  - `vet_borrowed(rule: dict, decks: List[dict]) -> bool`: run the rule over each ladder deck's cards at a share of 0.5 or more; keep it when it fires on some deck, at least 70% of the play it fires on belongs to at most three names, and, if its name holds a colour word, at least 80% of that play has exactly those colours
  - `known_answer(file: dict, pool: str, deals: int = 2000, cards: int = 5, seed: int = 7) -> Tuple[float, float]` (share named, share right) over non-plain decks, dealing from deck entries by `played` with each card drawn by its share; `role_check(...)` and `tune_makeup(...) -> Optional[dict]` the same way over decks whose name ends in Aggro, Midrange or Control (`tune_makeup` tries cut-offs on a grid around the design's values and returns the best block, or None under 0.75 right)
  - `build(ladder, formats_dir: Path, rules_dir: Path, previous: Optional[dict], today: str) -> dict`: applies everything above, replaces the open period, keeps the newest four periods a pool, and raises `BuildRefused(reason)` when a pool with lists scores under 0.85 right in `known_answer`, or a pool's count of names falls under half of the previous file's. A pool's roles are written only at 0.80 right in `role_check`. `brawl` gets the pooled roles and, when its own ladder names carry no role, `historic`'s makeup block with `"provisional": true`.
- `build_deck_names.py`: `--out PATH` (default `./deck_names.json`), `--previous PATH_OR_URL` (default the published URL; `none` starts fresh), `--bundle` (also writes `src/mtga_tracker/assets/deck_names.json`), `--publish` (reads `~/.config/tapps-tracker/deck-names-r2.env`; uploads `deck_names.json` and a `SOURCES.txt`; without the env file it stops with a message and exit code 2). A refused build prints the reason, changes nothing and exits 1.
- `deck_rules/README.md`: rules of our own go in `deck_rules/<pool>/<Name>.json` in MTGOFormatData's shape and are read as `own`; `aliases.json` maps a name to the name it should become.

- [ ] **Step 1: Write failing tests** with made-up payloads and a made-up rules folder in `tmp_path`: `ladder_decks` shares, weights, colours, `plain` and aliases; `read_rules` for each condition kind, a skipped sideboard rule, a file with a trailing comma; pooled and folded roles; `vet_borrowed` keeping a tight rule and dropping one that fires across four names and one whose colour word contradicts the lists; `known_answer` is deterministic for a seed; `build` keeps four periods, replaces the open one, refuses on a low score and on lost names, leaves roles out under the bar, marks Brawl provisional; the result passes `deck_names.parse_file`; `--publish` without the env file exits 2 (no client is created).
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** the full suite — pass.
- [ ] **Step 5: Commit** `scripts: deck names builder`.

### Task 13: First real build and the check against real games (maintainer, by hand)

**Files:**
- Create: `scripts/deck_names_report.py`
- Modify: `src/mtga_tracker/assets/deck_names.json` (the real file)
- Test: `tests/test_deck_names_builder.py` (the report on a made-up database)

**Interfaces:**
- Produces: `deck_names_report.py --db PATH [--file PATH] [--since DATE]`: opens the database read-only and prints, without writing, games per pool, the share named by each source, the split by queue and by nonland cards seen (0-2, 3-4, 5-7, 8+), and the 15 most given names.

- [ ] **Step 1:** Write the report script and its test (a made-up database gives the expected counts). Commit `scripts: deck names report`.
- [ ] **Step 2:** The maintainer runs `venv/bin/pip install -e '.[deckdata]'` and `venv/bin/python scripts/build_deck_names.py --out /tmp/deck_names.json --previous none`. Expected: a file, with each pool's known-answer line at 85% or more. A pool that is refused is reported, not forced.
- [ ] **Step 3:** Run `venv/bin/python scripts/deck_names_report.py --db data/mtga_tracker.sqlite3 --file /tmp/deck_names.json --since 2026-09-29`. Expected for Standard, from the design's measurement: about 44% of games named by lists (about 75% in ranked, about 35% in unranked Play), nothing named under three cards, and more with rules, roles and makeup on top. A list share under 35% means the port differs from the measured matcher: stop and compare with design section 4 before going on.
- [ ] **Step 4:** With the bucket set up (design section 2a), run with `--publish --bundle`, then `curl -sI https://decks.tappstracker.com/deck_names.json` (200 with an `ETag`; 304 with `If-None-Match`). Commit the bundled file: `deck names: first bundled file`.

### Task 14: Documentation

**Files:**
- Create: `docs/DECK_NAMES.md` (how names are made, the file format, the bucket setup from design section 2a, the weekly job, how to add a rule or an alias)
- Modify: `README.md` (feature section; the list of what the app contacts gains `decks.tappstracker.com`; credits), `AGENTS.md` (the three modules, the columns and migration 40, the shown-name order, the builder and its rules), `CHANGELOG.md` (under the release being prepared), `docs/RELEASING.md` (run the builder with `--bundle` before tagging), `docs/plans/INDEX.md` (the row becomes "built, needs a live check"), `docs/plans/opponent_deck_research.md` (status line), `docs/plans/OPPONENT_PANEL.md` (the deck line now uses the matcher)

- [ ] **Step 1:** Write the docs. No competitor is named anywhere in the repository.
- [ ] **Step 2:** Run the full Python suite and the UI and overlay commands once more.
- [ ] **Step 3:** Commit `docs: deck names and matchups`.

## Order and dependencies

Tasks 1 to 6 are a chain. Tasks 7, 8, 9 and 11 each need 1 to 5 and are independent of one another. Task 10 needs 9. Task 12 needs 1 to 3. Task 13 needs 12 and, for step 4, the bucket. Task 14 is last. Everything through Task 11 works with the placeholder bundled file: the matcher names nothing until Task 13's file is in place.
