# Opponents section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Overview's Matchups and Opponents sections with one Opponents section whose main table is a grid of opponent decks against the player's decks, with a colour grid, the people table and a focus view for one opponent deck.

**Architecture:** The backend adds two derived lists to payloads it already builds (`matchup_decks`, `opponent_color_decks`) and one new read-only endpoint (`/api/matchup`) for the focus view. The browser builds both grids from rows it already has, through one pure model (`opponentGrid.ts`) and one grid component used twice.

**Tech Stack:** Python 3.9+ (sqlite3, pytest, black at 100), React + TypeScript (vitest, eslint), plain CSS in `ui/src/styles.css`.

**Spec:** `docs/plans/opponent_deck_research.md`, section 8a. Read it first; it says what the player sees.

## Global Constraints

- Work in the worktree `/Users/travispatton/Repo/MTGA-Tapps-deck-names`, branch `opponent-deck-names`. Never push.
- Python runs as `PYTHONPATH=src /Users/travispatton/Repo/MTGA-Tapps/venv/bin/python ...` from the worktree. Never `pip install -e` from the worktree.
- Node: prefix commands with `unfunction node npm npx nvm 2>/dev/null; export PATH="$HOME/.nvm/versions/node/v22.13.0/bin:$PATH";`. Quote globs in zsh.
- Never start, stop or restart the tracker or the desktop app. Never open the live database for writing; tests build their own under `tmp_path`.
- The dashboard never migrates. A reader of `deck_match*` columns or `game_derived` must answer the same without them (`_table_columns`, `game_derived.table_exists`, the live-compute twin).
- Never bind one SQL parameter per game, deck or participant. Never loop a query per game. A query filtered by `{where}` starts `FROM games g CROSS JOIN ...`.
- `opponent_colors` and `matchups` in existing payloads stay byte-identical.
- Python: black, line length 100, no syntax newer than 3.9. TypeScript passes `tsc -b` and eslint.
- UI text says "Colors" (US spelling), "Opponents", "Not named", "Win rate". Win rates are always printed as numbers; tint and bars only repeat them. Both themes must work: colours come from the CSS variables (`--success`, `--danger`, `--panel`, `--accent`, `--muted`, `--subtle`, `--border`), never hex values.
- No dropdown arrow may touch its right edge (the global `select` rule in `styles.css` handles it; do not override it).
- Do not name or compare with other trackers anywhere: code, comments, docs, commit messages.
- Never bump a version. Never add a `CLAUDE.md`. Never commit `ui/dist/`, databases or `settings.json`.
- Commit after each task with a message starting `opponents section:`.

## Review Focus

- **A payload without the new keys** (an older dashboard process still serving, or a key that failed to build): both grids render from what is there, with no pips or name tag and, for Colors, only the "All your decks" column. Test in Task 3 and Task 6.
- **One own deck, or no constructed games:** the grid has one deck column; with no rows the section shows "No constructed games in view." and no tiles. Test in Task 3 and Task 6.
- **Awkward deck names** (`&`, `?`, `#`, `/`, quotes, a 60-character name) as the `opponent_deck` query value and as a column header: the request is encoded and answers; the header truncates with the full name in `title`. Test in Task 2 and Task 4.
- **A database the tracker has not opened since the update** (no `deck_match` columns, no `game_derived` table): `matchup_decks` and `/api/matchup` still answer, from the AI name and live-computed colours. Test in Task 1 and Task 2.
- **Filters change while a deck is focused** and it has no games in the new view, or a slower earlier request answers last: the focus closes back to the grid, and only the newest request's answer is shown. Test in Task 5 and Task 6.

---

### Task 1: Payload additions (`matchup_decks`, `opponent_color_decks`)

**Files:**
- Modify: `src/mtga_tracker/deck_names_games.py` (beside `shown_name_sql`)
- Modify: `src/mtga_tracker/colors.py`
- Modify: `src/mtga_tracker/dashboard.py` (`_opponent_color_tallies` ~1607, `_opponent_color_rows` ~1665, new helpers beside `_matchup_rows` ~1535, snapshot ~3817-3980, `deck_detail` ~4067-4483)
- Test: `tests/test_deck_names_games.py`, `tests/test_colors.py` (create if absent), `tests/test_dashboard.py` (beside `test_matchup_rows_*`, ~4875), `tests/test_dashboard_side_by_side.py`

**Interfaces:**
- Produces:
  - `deck_names_games.shown_source_sql(alias: str, has_columns: bool) -> str`: one SQL expression, the source of the name `shown_name_sql` gives: `'list'`, `'rule'`, `'ai'`, `'role'`, `'makeup'` or NULL.
  - `colors.colors_in_name(name: Optional[str]) -> str`: WUBRG letters when the name's leading word states a colour combination, else `""`.
  - `dashboard._opponent_color_tallies(conn, where, params, group_sql: Sequence[str] = ())`: with `group_sql`, each expression's value is appended to the key tuple after `outcome`. Expressions may use `g`, `m`, `po` and `pp` (the player's participant row, joined only when `group_sql` is given). Callers passing nothing get exactly today's result.
  - `dashboard._matchup_deck_info(conn, where, params) -> List[Dict[str, Any]]`: `[{"opponent_deck": str, "colors": str, "source": str}]`, named decks only, sorted by name casefold.
  - `dashboard._opponent_color_deck_rows(conn, where, params) -> List[Dict[str, Any]]`: `[{"color_label", "colors", "deck_name", "games", "wins", "losses"}]`, sorted by `(color_label, -games, deck_name.casefold())`.
  - Snapshot keys `"matchup_decks"` and `"opponent_color_decks"`; deck payload key `"matchup_decks"`.

- [ ] **Step 1: Failing tests**

```python
# tests/test_deck_names_games.py
def test_shown_source_sql_agrees_with_shown_name():
    # every combination of deck_match in (None, "", " ", "X"), deck_match_source in
    # (None, "none", "list", "rule", "role", "makeup", "odd"), deck_archetype in
    # (None, "", " ", "AI"): SELECT shown_source_sql("p", True) over a one-row
    # participants table equals shown_name(match, source, archetype)[1].
    # With has_columns False it equals shown_name(None, None, archetype)[1].

# tests/test_colors.py
@pytest.mark.parametrize("name, letters", [
    ("Azorius Control", "WU"), ("Mono-Red Aggro", "R"), ("mono green landfall", "G"),
    ("Mono Black Midrange", "B"), ("Jeskai Control", "WUR"), ("5c Legends", "WUBRG"),
    ("Lifegain", ""), ("4c Legends", ""), ("Redirect Burn", ""), ("Monolith Ramp", ""),
    ("", ""), (None, ""),
])
def test_colors_in_name(name, letters):
    assert colors_in_name(name) == letters

# tests/test_dashboard.py
def test_matchup_deck_info_takes_colours_from_the_name_first(tmp_path): ...
    # "Azorius Control" games whose opponents revealed only R -> colors "WU"
def test_matchup_deck_info_falls_back_to_colours_seen_in_half_the_games(tmp_path): ...
    # "Lifegain": 4 games W, 1 game WB, 1 game with no colours -> "W"
    # (the game with no colours is not in the denominator)
    # "Burn": 1 game R, 1 game W, 1 game U -> one letter, the first in WUBRG among the tied
def test_matchup_deck_info_reports_the_commonest_source(tmp_path): ...
    # a name stored twice as "rule" and once as an AI name -> "rule"
def test_matchup_deck_info_leaves_out_brawl_limited_and_unnamed_games(tmp_path): ...
def test_matchup_deck_info_without_the_deck_match_columns_or_game_derived(tmp_path): ...
    # drop the columns / the table: names from deck_archetype, source "ai", colours computed live
def test_opponent_color_deck_rows_sum_to_opponent_color_rows(tmp_path): ...
    # for each color_label: sum of games/wins/losses over deck_name == _opponent_color_rows' row
def test_snapshot_and_deck_detail_carry_the_new_lists(tmp_path): ...
    # snapshot has matchup_decks and opponent_color_decks; deck_detail has matchup_decks;
    # snapshot["opponent_colors"] and ["matchups"] equal the values computed before this change
```

Use the helpers the existing `test_matchup_rows_*` tests use to build games.

- [ ] **Step 2: Run them, expect failures** (`... -m pytest tests/test_deck_names_games.py tests/test_colors.py tests/test_dashboard.py -q -k "shown_source or colors_in_name or matchup_deck_info or color_deck_rows or new_lists"`)

- [ ] **Step 3: Implement**
  - `colors_in_name`: case-insensitive match on the first word, or on "mono" plus the next word joined by `-` or a space. Recognise every label `color_combo_label` can return for one to three colours and its named four-colour combinations, plus `5c`. A word that merely starts with a colour name does not count.
  - `_matchup_deck_info`: one tally pass grouped by `(shown_name_sql("po"), shown_source_sql("po"))`, constructed pools only as in `_matchup_rows` (`deck_pool`). Colours seen: over that name's games whose `_display_opponent_colors` is not empty, each of W/U/B/R/G seen in at least half; if none reaches half, the single most seen (ties: first in WUBRG); `"C"` only when nothing else was seen and colourless was. `colors_in_name` wins when it returns letters. Source ties break in the order list, rule, ai, role, makeup.
  - On the Overview the tally statement runs at most twice: once grouped by the player's deck (`COALESCE(pp.deck_name, '(unknown)')`), feeding both `opponent_colors` and `opponent_color_decks`; once grouped by name and source. Keep per-game reads on the request's thread (see `_PageReads` in AGENTS.md).

- [ ] **Step 4: Run the full suite**

Run: `PYTHONPATH=src /Users/travispatton/Repo/MTGA-Tapps/venv/bin/python -m pytest tests -q --ignore=tests/test_menu_app.py --deselect "tests/test_log_parser.py::test_find_log_path_error_handling"`
Expected: all pass.

- [ ] **Step 5: Commit**

### Task 2: The focus read (`matchup_detail`, `GET /api/matchup`)

**Files:**
- Modify: `src/mtga_tracker/dashboard.py` (new `matchup_detail` beside `opponent_detail` ~5488; route beside `/api/opponent` ~8407)
- Modify: `scripts/dashboard_payloads.py` (sample opponent deck names like it samples opponents; entries named `matchup.<slug>`)
- Test: `tests/test_dashboard.py`, `tests/test_scaling_tools.py` (`test_read_endpoints_work_with_more_games_than_sqlite_binds`)

**Interfaces:**
- Consumes: `_matchup_rows`, `_matchup_deck_info`, `shown_name_sql`, `_games_filter`, `cached_response`, `_parse_common_filters`.
- Produces: `matchup_detail(db_path, opponent_deck: str, deck=None, fmt=None, days=None, since=None, until=None) -> Dict[str, Any]`, raising `LookupError` for an empty name or no games, and the route `GET /api/matchup?opponent_deck=<name>[&deck=&format=&days=&since=&until=]` (400 without `opponent_deck`, 404 on `LookupError`), returning:

```json
{
  "opponent_deck": "Lifegain", "colors": "W", "source": "rule",
  "games": 56, "wins": 25, "losses": 31, "win_rate": 44.6,
  "last_faced": "2026-11-27T21:14:03",
  "play": {"wins": 12, "losses": 14}, "draw": {"wins": 13, "losses": 17},
  "g1": {"wins": 0, "losses": 0}, "later": {"wins": 0, "losses": 0},
  "cards": [{"display_name": "Ajani's Pridemate", "type_category": "creature", "games": 41}],
  "recent": [{"game_id": "...", "started_at": "...", "deck_name": "...", "outcome": "win",
              "went_first": 1, "format_label": "Standard (Ranked)"}]
}
```

- [ ] **Step 1: Failing tests**

```python
def test_matchup_detail_totals_equal_the_matchup_rows(tmp_path): ...
    # games/wins/losses/g1/later == sums of _matchup_rows rows with that opponent_deck,
    # with no filter, with deck=, and with since=
def test_matchup_detail_splits_play_and_draw_by_went_first(tmp_path): ...
    # went_first NULL counts in neither
def test_matchup_detail_lists_nonland_cards_by_games_played(tmp_path): ...
    # played_count 0 and lands left out; "Opt" and "Opt (Instant)" are one card, a game counted once;
    # at most 12, most games first then name; [] when the deck was faced fewer than 3 times
def test_matchup_detail_recent_is_the_newest_eight(tmp_path): ...
def test_matchup_detail_leaves_out_brawl_and_limited_games(tmp_path): ...
def test_matchup_detail_without_the_deck_match_columns_uses_the_ai_name(tmp_path): ...
def test_matchup_detail_unknown_or_empty_name_raises_lookup_error(tmp_path): ...
def test_matchup_route_answers_an_awkward_name(tmp_path): ...
    # a deck named 'R&D "Burn" / 100%? #1' requested url-encoded through the handler -> 200, same name back;
    # no opponent_deck -> 400; unknown name -> 404
```

- [ ] **Step 2: Run them, expect failures**
- [ ] **Step 3: Implement.** Read-only connection with `PRAGMA query_only = ON`, like `opponent_detail`. The name test is `shown_name_sql("po", has_columns) = ?`. Limit to constructed pools without a parameter per game. Land test and name cleaning: reuse what the dashboard's card tables already use (`type_category`, `_clean_card_name`). `colors` and `source` come from the same rule as `_matchup_deck_info`. The route's `compute` reads only the database and its own values.
- [ ] **Step 4: Full suite** (command in Task 1), then `PYTHONPATH=src ... python scripts/dashboard_payloads.py dump --db <a tmp test db> --out <dir>` twice and `diff` must print `0 differ`.
- [ ] **Step 5: Commit**

### Task 3: Types, fetch and the grid model

**Files:**
- Modify: `ui/src/api.ts` (types beside `MatchupRow` ~234 and `OpponentColorRow` ~187; `DashboardSnapshot` ~423; `DeckDetail` ~711; fetch beside `fetchOpponentDetail` ~1290)
- Create: `ui/src/opponentGrid.ts`, `ui/src/opponentGrid.test.ts`

**Interfaces:**
- Produces:

```ts
// api.ts
export interface MatchupDeckInfo { opponent_deck: string; colors: string; source: string }
export interface OpponentColorDeckRow { color_label: string; colors: string; deck_name: string; games: number; wins: number; losses: number }
export interface WinLoss { wins: number; losses: number }
export interface MatchupCard { display_name: string; type_category: string | null; games: number }
export interface MatchupRecentGame { game_id: string; started_at: string | null; deck_name: string | null; outcome: string | null; went_first: number | null; format_label: string | null }
export interface MatchupDetail { opponent_deck: string; colors: string; source: string | null; games: number; wins: number; losses: number; win_rate: number | null; last_faced: string | null; play: WinLoss; draw: WinLoss; g1: WinLoss; later: WinLoss; cards: MatchupCard[]; recent: MatchupRecentGame[] }
export async function fetchMatchupDetail(opponentDeck: string, filters?: SnapshotFilters, signal?: AbortSignal): Promise<MatchupDetail>
// DashboardSnapshot gains: matchup_decks?: MatchupDeckInfo[]; opponent_color_decks?: OpponentColorDeckRow[]
// DeckDetail gains: matchup_decks?: MatchupDeckInfo[]

// opponentGrid.ts
export const GRID_FULL_TINT_GAMES = 5;
export const MAX_DECK_COLUMNS = 7;
export const HIGHLIGHT_MIN_GAMES = 8;
export const NOT_NAMED = 'Not named';
export const SOURCE_LABELS: Record<string, string>; // list: 'Meta list', rule: 'Archetype', role: 'Deck type', makeup: 'Deck type', ai: 'Deck AI'
export interface GridCell { games: number; wins: number; losses: number }
export interface GridRow { key: string; label: string; colors: string; source: string | null; opensFocus: boolean; notNamed: boolean; games: number; total: GridCell; cells: Record<string, GridCell> }
export interface OpponentGridModel { columns: string[]; rows: GridRow[]; totalGames: number; maxGames: number }
export type GridSortKey = 'label' | 'games' | 'total' | `deck:${string}`;
export interface GridSort { key: GridSortKey; direction: 'asc' | 'desc' }
export function buildDeckGrid(rows: MatchupRow[] | null | undefined, info?: MatchupDeckInfo[] | null, maxColumns?: number): OpponentGridModel
export function buildColorGrid(totals: OpponentColorRow[] | null | undefined, byDeck?: OpponentColorDeckRow[] | null, maxColumns?: number): OpponentGridModel
export function sortGridRows(rows: GridRow[], sort: GridSort): GridRow[]
export function cellTint(cell: GridCell): { tone: 'win' | 'loss' | 'even' | 'none'; strength: number }
export function cellRate(cell: GridCell): { text: string; low: boolean } | null
export function matchupHighlights(model: OpponentGridModel): { mostFaced: GridRow | null; best: GridRow | null; toughest: GridRow | null }
```

- [ ] **Step 1: Failing tests** (`opponentGrid.test.ts`), with these values:
  - `buildDeckGrid`: columns are the own decks by games summed over all rows, most first, ties by name, cut to `maxColumns`; a row's `total` sums every own deck, including decks without a column; the "Not named" row has `notNamed: true`, `opensFocus: false`, key `'\u0000not-named'`; `colors`/`source` come from `info` by name and are `''`/`null` without it; `null`, `undefined` and rows in an older shape (through `usableMatchupRows`) give an empty model; one own deck gives one column.
  - `buildColorGrid`: one row per `totals` entry, `total` from that entry (so it equals today's table), cells from `byDeck`; without `byDeck` the model has rows and no columns; `opensFocus` false everywhere.
  - `sortGridRows`: `games` desc is the default order; `total` sorts by win rate with no-decided-games rows last in both directions; `deck:<name>` sorts by games in that cell, rows without the cell last in both directions; the `notNamed` row is last in every sort; ties fall back to games desc then label.
  - `cellTint`: `{games: 0}` → `none`, strength 0; 5–0 → `win`, strength `0.55`; 0–5 → `loss`, `0.55`; 1–0 → `win`, `0.11`; 3–2 (60%) → `win`, `0.08 + (10/30)*0.47` to 3 places; 2–2 → `even`, `0.08 * 0.8`; draws only (games 2, no wins or losses) → `none`.
    Formula: `t = clamp((rate - 50) / 30, -1, 1)`, `k = min(1, decided / GRID_FULL_TINT_GAMES)`, `strength = (0.08 + |t| * 0.47) * k`.
  - `cellRate`: 4–2 → `{text: '67%', low: false}`; 1–0 → `{text: '(100%)', low: true}`; no decided games → `null`.
  - `matchupHighlights`: only rows with `opensFocus`; `mostFaced` is the most games; `best`/`toughest` are the highest/lowest win rate among rows with at least 8 decided games, ties to more games; one qualifying row gives `best` and a `null` `toughest`; none gives both `null`.
  - `fetchMatchupDetail`: requests `/api/matchup?opponent_deck=...` with the name and filters encoded (`'R&D "Burn" #1'` round-trips through `URLSearchParams`); a 404 rejects with `No games against <name> in view.`.
- [ ] **Step 2: Run** `(cd ui && npx vitest run src/opponentGrid.test.ts)`, expect failures
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `(cd ui && npx vitest run && npx tsc -b && npm run lint)`, expect all green
- [ ] **Step 5: Commit**

### Task 4: The grid component

**Files:**
- Create: `ui/src/components/OpponentGrid.tsx`, `ui/src/components/OpponentGrid.test.tsx`
- Modify: `ui/src/styles.css` (new `.opponent-grid*` rules beside `.low-sample` ~1607)

**Interfaces:**
- Consumes: Task 3's model; `TablePagination` (read `SortableTable.tsx` for how it is driven), `ColorPips`.
- Produces:

```ts
export interface OpponentGridProps {
  caption: string;                 // visually hidden table caption
  rowHeader: string;               // "Opponent deck" / "Opponent colors"
  model: OpponentGridModel;
  rows?: GridRow[];                // filtered rows; defaults to model.rows
  pageSize?: number;               // default 12
  paginationKey?: string;          // resets to page 1 when it changes
  onOpen?: (row: GridRow) => void; // rows with opensFocus become buttons
  labelHref?: (row: GridRow) => string | undefined; // Colors: link to All Games
  emptyText: string;
}
export function OpponentGrid(props: OpponentGridProps): JSX.Element
```

- [ ] **Step 1: Failing tests**
  - renders a column header per `model.columns` after "Faced" and "All your decks"; a 60-character deck name is truncated by CSS and carries the full name in `title`;
  - a cell shows `67%` over `4–2`; under 5 decided games `(100%)` with class `low-sample`; no games shows `·`; each cell's `title` reads `<row label> vs <deck>: 4–2 in 6 games`;
  - a cell's tint is set through the CSS custom properties `--tint-tone` (`win`/`loss` class) and `--tint-strength` from `cellTint`;
  - clicking a header button sorts and sets `aria-sort`; clicking again reverses; the "Not named" row stays last;
  - with `onOpen`, a row with `opensFocus` renders its label as a button and its non-empty cells as buttons, all calling `onOpen(row)`; the "Not named" row has no button; without `onOpen` nothing is a button except headers;
  - `labelHref` renders the label as a link;
  - more than `pageSize` rows page; changing `paginationKey` returns to page 1;
  - the Faced column shows the count, the share of `model.totalGames` to one decimal, and a bar whose width is `games / model.maxGames`;
  - no rows renders `emptyText`.
- [ ] **Step 2: Run, expect failures**
- [ ] **Step 3: Implement.** A real `<table>`; header cells hold `<button>`s; the first column is `position: sticky; left: 0` with the panel background, inside a wrapper with `overflow-x: auto`. Cell background: `color-mix(in srgb, var(--success|--danger) calc(var(--tint-strength) * 100%), var(--panel))`. Under the table: the count line, a 0%–100% legend and "Color gets stronger with more games; under 5 the rate is in brackets." Default sort `games` desc. Deck column minimum width 72 px; header text wraps to three lines at most.
- [ ] **Step 4: Run** vitest, tsc, lint
- [ ] **Step 5: Commit**

### Task 5: The focus view

**Files:**
- Create: `ui/src/components/MatchupFocus.tsx`, `ui/src/components/MatchupFocus.test.tsx`, `ui/src/components/RateCell.tsx` (moved out of `MatchupsTable.tsx`, which imports it)
- Modify: `ui/src/styles.css` (`.matchup-focus*`)

**Interfaces:**
- Consumes: `fetchMatchupDetail`, `MatchupRow`, `MatchupDeckInfo`, `SOURCE_LABELS`, `LOW_SAMPLE`, `rateOf`, `SortableTable`, `DeckLink`, `CardLink`, `ColorPips`, `WinRateBar`, `Badge`, `gameRouteHash`.
- Produces:

```ts
export interface MatchupFocusProps {
  opponentDeck: string;
  info?: MatchupDeckInfo;          // pips and tag before the request answers
  ownDecks?: MatchupRow[];         // omit on the deck page: no "Your decks against it" table
  filters: SnapshotFilters;        // the page's filters; the deck page adds its deck
  onClose: () => void;
}
export function MatchupFocus(props: MatchupFocusProps): JSX.Element
```

- [ ] **Step 1: Failing tests**
  - shows "← All opponent decks" and a `vs <name>` chip with a button labelled "Clear"; both call `onClose`;
  - header: pips, name, the source label, "Last faced <date>", the win rate, `25–31 in 56 games`;
  - tiles "On the play" and "On the draw" always; "Game 1" and "Games 2–3" only when `g1` or `later` holds a decided game; a tile under 5 decided games shows the bracketed faint rate; a tile with none shows "No games";
  - "Your decks against it" lists `ownDecks` with Games, Record, Win rate, sorted by games desc at first, each header sorting; absent when `ownDecks` is undefined;
  - "What they played against you" lists `cards` as `N of M games` with M the detail's `games`; with an empty list it reads "Shown after 3 games against this deck.";
  - "Latest games" renders each game as a link to its game page with W/L, the own deck, a Play/Draw badge when `went_first` is 0 or 1, and the date;
  - while loading: the header from `info` and a "Loading…" line; on failure: the error text and the back link still work;
  - changing `opponentDeck` or `filters` aborts the earlier request, and a slower earlier answer arriving last is not shown;
  - a 404 calls `onClose`.
- [ ] **Step 2: Run, expect failures**
- [ ] **Step 3: Implement.** `useEffect` with an `AbortController`. Two columns (own decks, cards) that stack under 900 px of container width. Card names use `CardLink`.
- [ ] **Step 4: Run** vitest, tsc, lint
- [ ] **Step 5: Commit**

### Task 6: The Opponents section on the Overview

**Files:**
- Create: `ui/src/components/OpponentsSection.tsx`, `ui/src/components/OpponentsSection.test.tsx`
- Modify: `ui/src/App.tsx` (the `matchups` section ~1767 becomes the `opponents` section; delete the old `opponents` section ~1972), `ui/src/nav.ts`, `ui/src/styles.css`, `ui/src/App.test.tsx`, any nav test

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces:

```ts
export interface OpponentsSectionProps {
  matchups: MatchupRow[] | undefined;
  matchupDecks: MatchupDeckInfo[] | undefined;
  opponentColors: OpponentColorRow[] | undefined;
  opponentColorDecks: OpponentColorDeckRow[] | undefined;
  people: ReactNode;               // today's Most-faced table and its footer, built in App.tsx
  filters: SnapshotFilters;
}
export function OpponentsSection(props: OpponentsSectionProps): JSX.Element
```

- [ ] **Step 1: Failing tests**
  - `dashboardNavItems` ids in order: `overview, trend, rank-progress, recent-games, decks, opponents, land-drops, habits, brawl, formats, challenges, days, all-games`; no `matchups`;
  - the section shows three tiles (Most faced, Best matchup, Toughest matchup) with pips, name, rate and `W–L in N games`; a missing highlight leaves its tile out; no named decks leaves the tile row out;
  - the segmented control has Decks, Colors, People with `aria-pressed`; the choice is written to and read from `localStorage` key `tapps.overview.opponentsView`; an unknown stored value or a throwing `localStorage` falls back to Decks;
  - Decks shows the deck grid and a search box "Search opponent decks" that filters rows and resets the page; no match shows "No opponent decks match."; no constructed games shows "No constructed games in view." and no tiles;
  - Colors shows the colour grid, each label linking to `gamesRouteHash({ colors })`; without `opponentColorDecks` it still lists the colours with only "All your decks";
  - People shows the `people` node;
  - clicking a row label, a cell or a tile shows `MatchupFocus` for that deck with `ownDecks` = that deck's rows, in place of tiles and views; `onClose` returns to the same view;
  - when the rows change and the focused deck is no longer among them, the grid is shown again;
  - without `matchupDecks` the grid renders with no pips and no tag.
- [ ] **Step 2: Run, expect failures**
- [ ] **Step 3: Implement.** Section text: title "Opponents", description "What you play against and how you do against it: by deck, by color and by player. Constructed games only for decks; click a deck to open it." Move the people table JSX and the color link helper from the old section; remove the now unused `homeOpponentColorColumns` and the Overview's `MatchupsTable` import if nothing else uses them. Tiles reuse the look of `.metric-card`; the segmented control is three `<button aria-pressed>` in one bordered group.
- [ ] **Step 4: Run** `(cd ui && npx vitest run && npx tsc -b && npm run lint && npm run build)`
- [ ] **Step 5: Commit**

### Task 7: The deck page

**Files:**
- Modify: `ui/src/components/MatchupsTable.tsx`, `ui/src/components/MatchupsTable.test.tsx`, `ui/src/components/DeckDetailPage.tsx` (~1266 and ~1415), `ui/src/nav.ts` (`deckNavItems`), `ui/src/styles.css`

**Interfaces:**
- Consumes: `MatchupFocus`, `RateCell`, `SOURCE_LABELS`, `MatchupDeckInfo`.
- Produces: `MatchupsTable({ rows, info, filters })` with `rows: MatchupRow[]`, `info?: MatchupDeckInfo[]`, `filters: SnapshotFilters` (already carrying the deck). The `expandable` prop is gone.

- [ ] **Step 1: Failing tests**
  - each row shows pips and the source label from `info`, a faced bar with the count, a win/loss bar with the record, and Win rate / Game 1 / Games 2-3 as today (Bo3 columns only with Bo3 games);
  - a named row's name is a button that swaps the table for `MatchupFocus` with those `filters` and no "Your decks against it"; "Not named" has no button; closing returns to the table;
  - search, sorting, paging at 10 and the two empty states behave as before;
  - `deckNavItems` lists `deck-opponent-colors` directly after `deck-matchups`; on the page the "Vs Opponent Colors" section directly follows "Matchups".
- [ ] **Step 2: Run, expect failures**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** vitest, tsc, lint, build
- [ ] **Step 5: Commit**

### Task 8: Documents

**Files:**
- Modify: `AGENTS.md` (Overview sections and nav, the new endpoint and payload keys beside the existing matchup text), `CHANGELOG.md` (the release being prepared), `docs/DECK_NAMES.md`, `README.md` where it describes the Matchups table, `docs/plans/INDEX.md` (the row's "Left" list), `docs/plans/opponent_deck_research.md` (section 8a heading to "built"; "As built" notes)

- [ ] **Step 1:** `grep -rn "Matchups" AGENTS.md README.md CHANGELOG.md docs` and bring every description in line with what was built. Plain words, no version numbers invented.
- [ ] **Step 2:** Run the Python suite and `(cd ui && npx vitest run && npx tsc -b && npm run lint && npm run build)`.
- [ ] **Step 3:** Commit.
