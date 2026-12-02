# Second Opinion: build plan

This is the plan for building [SECOND_OPINION.md](SECOND_OPINION.md). Read that design first.
It holds the rules, the settings matrix, the prompts, the price list and the table schemas
that this plan refers to.

Six stages. Each stage lands on `main` on its own and leaves it releasable: tests green, the
UI built, and `CHANGELOG.md` (Unreleased) and `AGENTS.md` updated for what landed. Within a
stage, do the tasks in order.

## Ground rules for every task

**Read before writing.** Read `AGENTS.md` first. It is the rulebook. The parts that matter
most here:

- the dashboard never migrates;
- every schema table is in `RESET_TABLES` or `RESET_KEPT_TABLES`;
- no SQL statement binds one parameter per game (use `_in_chunks`);
- POST routes accept local-origin JSON only;
- Windows paths and `CREATE_NO_WINDOW`;
- black at line length 100, Python 3.9 syntax.

**No live services.**

- Never call a real AI provider or fetch a real URL in a test. Patch
  `urllib.request.urlopen` or `http.client`, or run a local fake server. Tests that build
  prompts never touch the network.
- Never stop, restart or launch the user's running tracker.

**Run after every task:**

```bash
venv/bin/python -m pytest tests -q --ignore=tests/test_menu_app.py \
  --deselect "tests/test_log_parser.py::test_find_log_path_error_handling"
(cd ui && npx vitest run && npx tsc -b && npm run lint && npm run build)
```

**Commits.** One commit per task, with a plain message ("Coach report: data endpoint"). No
attribution trailer.

**Shared names.** The modules and types below are created in early tasks and used by later
ones. Use these exact names.

| Name | Kind | Created in |
| --- | --- | --- |
| `name_scrub.scrub(text, *, opponent_names, player_names) -> str` | function | 1.1 |
| `name_scrub.find_names(text, names) -> list[str]` | function | 1.1 |
| `ai_settings.feature_enabled(kind) -> bool` | function | 2.2 |
| `deck_llm.Completion` | dataclass | 2.1 |
| `ai_prices.estimate(...) -> CostEstimate` | function | 2.3 |
| `ai_store.tables_ready(conn) -> bool` | function | 2.4 |
| `ai_usage.log_usage(...) -> int` | function | 2.4 |
| `ai_prompts.Prompt` | dataclass | 3.2 |
| `ai_replies.parse_reply(...) -> ParsedReply` | function | 3.3 |
| `ai_review_api.start_job(...) -> str` | function | 3.4 |

---

## Stage 1: Coach report (no AI)

When this stage lands, a player can download a coach PDF for a deck and a period, with
opponent names hidden by default. It needs no AI.

### 1.1 Python name scrub and the shared fixture

**Files.**

- New: `src/mtga_tracker/name_scrub.py`.
- New: `tests/fixtures/name_rule_cases.json`.
- New: `tests/test_name_scrub.py`.
- Change: `ui/src/share/names.test.ts`, so it also reads the fixture.

**Interface.**

```python
def scrub(text: str, *, opponent_names: Sequence[str], player_names: Sequence[str]) -> str
def find_names(text: str, names: Sequence[str]) -> List[str]   # names still present
class NameLeft(ValueError): ...                                 # raised by callers that fail closed
```

**Rules.** Port `ui/src/share/names.ts` exactly:

- NFC normalisation;
- apostrophe variants;
- any run of whitespace inside a name;
- case-insensitive, with Turkish İ/ı;
- whole words plus a possessive (`'s`, `’s`, a trailing `'`) in spaced scripts;
- anywhere in unspaced scripts (Han, kana, Hangul, Thai);
- never touch text inside `[...]`, `http(s)://` links, bare domains, or the product name.

Opponent names become "Opponent". Player names become "You", or "your" for a possessive.
Names shorter than 2 characters are ignored.

**Fixture.** A list of `{text, opponent, player, expected}`. It covers:

- hostile names: "Tim" next to "time", "Gain", "Pest", "Opt";
- a name with an apostrophe;
- Turkish "İpek";
- a Han name;
- a name inside `[Card Name]`;
- a name inside a link;
- the product name.

**Tests.**

- Every fixture case matches in Python.
- `names.test.ts` iterates the same file and gets the same results from `scrubNames`. Where
  the TS function's signature differs, map the fields; if the TS output differs, the case
  documents it and both are fixed to agree.
- `find_names` returns `[]` after `scrub` for every case.
- Text inside brackets is byte-identical after `scrub`.

### 1.2 Coach report data endpoint

**Files.**

- New: `src/mtga_tracker/coach_report.py`.
- New: `tests/test_coach_report.py`.
- Change: `dashboard.py`, adding a GET dispatch in the handler beside `sideboard_plans`.

**Interface.**

```python
def coach_report(db_path: Path, deck: Optional[str] = None, fmt: Optional[str] = None,
                 days: Optional[int] = None, since: Optional[str] = None, until: Optional[str] = None,
                 hide_names: bool = True, reviews: bool = False) -> Dict[str, Any]
def handle_get(path: str, query: Dict[str, List[str]], db_path: Path) -> Optional[Tuple[int, Dict[str, Any]]]
```

`GET /api/coach-report?deck=&format=&days=&since=&until=&hide_names=1|0&reviews=1|0` goes
through `dashboard.cached_response`. The filter is built with `dashboard._games_filter`.

**Payload.**

```
{deck, format_label, period: {since, until, days}, games, wins, losses, win_rate,
 ranked: {wins, losses}, unranked: {...}, play: {wins, losses}, draw: {...},
 flood_games, screw_games, flood_losses, screw_losses, avg_turns,
 standouts: [{kind, text}],             # computed, no AI (rules below)
 matchups: [{opponent_deck, games, wins, losses}],   # from _matchup_rows, most faced first
 matchups_rest: {decks, games, wins, losses},
 losses: [{game_id, started_at, opponent_deck, colors, went_first, mulligans, total_turns,
           outcome_reason, player_life, opponent_life, lands_seen, total_cards_seen,
           expected_lands_seen, flags, note, tags}],
 reviews: []}                           # filled in stage 3 (3.6); [] until then
```

**Standouts.**

- A play/draw gap of 10 points or more, with at least 10 games on each side.
- The best matchup with 2 or more games.
- The worst matchup with 2 or more games.
- The flood or screw losses.

At most three.

**Names.** With `hide_names`, the note and tag text pass through `name_scrub.scrub`, using
that game's two `participants.display_name` values. No display name is ever in the payload.

**Tests**, run on a small built database (reuse the fixtures in `tests/test_matchup_*`):

- The totals equal `deck_detail`'s summary for the same filters.
- The play/draw split matches the `participants.went_first` counts.
- With `hide_names=1`, a note that contains the opponent's display name comes back with
  "Opponent".
- No key anywhere in the payload holds a display name (walk the JSON).
- `days=7` uses calendar days, the same as `_day_window_start`.
- Over `_SQL_IN_CHUNK` games, there is no "too many SQL variables" error (add the endpoint
  to `tests/test_scaling_tools.py`).

### 1.3 Coach report dialog

**Files.**

- New: `ui/src/coach/coachApi.ts` (`fetchCoachReport(params)`).
- New: `ui/src/coach/CoachReportDialog.tsx`.
- New: `ui/src/coach/coachDialog.test.tsx`.
- Change: `components/DeckDetailPage.tsx`, with a "Coach report" button beside Copy Arena
  Deck.
- Change: `components/GamesPage.tsx`, with a button in the toolbar.

**The dialog.**

- It uses `DeckModal`.
- Fields: deck select (or "All decks"), Period segmented control (7 / 30 / 90 / All /
  From–To), Include checkboxes, Hide opponents' names (on each open, never remembered),
  optional nickname, Light/Dark, Download PDF.
- The AI option is not shown in this stage.
- The file name is `coachFileBase({deck, until})` in `ui/src/share/fileName.ts`:
  `<deck>-coach-<YYYY-MM-DD>`, made safe by `safeFileBase`.

**Tests.**

- Hide names is checked on every open.
- Download calls the PDF loader with `hide_names=1` by default.
- The file name follows the rule.
- The dialog has no AI text in this stage.

### 1.4 Coach report PDF

**Files.**

- New: `ui/src/coach/pdf/index.ts` (`downloadCoachReport(data, opts)`).
- New: `ui/src/coach/pdf/model.ts` (pure: `coachReportModel(data, opts)`).
- New: `CoachReport.tsx`, `CoachPageOne.tsx`, `CoachLosses.tsx`.
- New: `ui/src/coach/coachPdfLoader.ts` (the only `import()` of `coach/pdf`).
- New: `model.test.ts` and `render.test.ts`, mirroring `share/pdf`.

**Reuse.** Use `share/pdf/theme.ts`, `fonts.ts`, `parts.tsx`, `text.ts` (`printable`) and
`TurnPages.tsx` for the optional turn tables. That last one fetches `/api/game` per loss,
which is fine because it runs only when ticked.

**Pages.** Page 1 and page 2 as the design says. Footer: "Opponents' names hidden" when they
are, "Tapps Tracker · tappstracker.com · n / N". No links.

**Tests.**

- The model's tiles equal the payload.
- The standouts are rendered.
- The losses table has every loss.
- A name hidden in the data stays hidden.
- `render.test.ts` renders light and dark to a non-empty PDF.
- Build check: `npm run build` emits no `@react-pdf` code in the entry chunk. Copy the
  existing Share chunk test pattern if one exists; otherwise assert from
  `dist/.vite/manifest.json` that `coach/pdf/index.ts` is a dynamic import only.

### 1.5 Stage close

- `CHANGELOG.md` (Unreleased): "Coach report".
- `AGENTS.md`: `coach_report.py`, `name_scrub.py`, `ui/src/coach/`, the endpoint.
- `docs/plans/INDEX.md`: the row says stage 1 is built.

---

## Stage 2: The provider layer, the AI Settings group, the price list and usage

When this stage lands:

- Settings has the AI group: the master switch, the provider card with the price table, the
  four sub-feature switches and the monthly total.
- The master switch stops Deck AI.
- Deck AI's calls are logged with their cost.

No review feature exists yet, so this stage ships only the master card, the provider card and
the Deck AI card. Each review card is added by the stage that builds its feature (3.5, 4.3,
5.2), so no switch ever controls nothing. The settings keys for all three exist from 2.2.

### 2.1 `deck_llm`: `complete()`, system messages, usage, timeouts, cancel

**Files.**

- Change: `src/mtga_tracker/deck_llm.py`.
- Tests: `tests/test_deck_llm_providers.py` (extend it) and new
  `tests/test_deck_llm_complete.py`.

**Interface.**

```python
@dataclass(frozen=True)
class Completion:
    text: Optional[str]            # None on failure; <think> NOT stripped here
    input_tokens: Optional[int]
    output_tokens: Optional[int]
    reasoning_tokens: Optional[int]
    cached_tokens: Optional[int]
    reported: bool                 # True when the provider returned usage
    finish_reason: Optional[str]
    error: Optional[str]           # same wording as last_error()

class CancelToken:                 # set() closes the active connection
    def set(self) -> None: ...
    def is_set(self) -> bool: ...

def complete(prompt: str, *, purpose: str, system: Optional[str] = None,
             max_tokens: int = 1024, timeout: Optional[float] = None,
             stream_progress: Optional[Callable[[int], None]] = None,
             cancel: Optional[CancelToken] = None) -> Completion
```

**Gate.**

- `purpose="deck_name"` requires `is_deck_llm_enabled()`.
- `purpose in ("game", "losses", "sideboard")` requires
  `ai_settings.feature_enabled(purpose)`. Until 2.2 lands, use a stub that reads the
  section and defaults to True.

**Other behaviour.**

- `_complete_raw` becomes a thin wrapper that calls `complete(purpose="deck_name")` and
  returns `.text`, so `identify_deck` keeps its behaviour.
- `is_deck_llm_enabled()` returns False when `settings.json` `ai.enabled` is false,
  whatever `DECK_LLM_ENABLED` says.
- System messages per provider:
  - OpenAI-style: `{"role": "system"}` first;
  - Claude: the `system` field;
  - Gemini: `systemInstruction: {parts: [{text}]}`.
- Usage per provider is mapped as in the design.
- Streaming applies on the OpenAI-style path only, when `stream_progress` is given:
  `stream: true` and `stream_options: {"include_usage": true}`; read SSE lines and call
  `stream_progress(characters_so_far)`. Local servers that ignore `include_usage` leave
  usage `None`.
- Use `http.client` connections, so `CancelToken.set()` can close the socket.
- `timeout` defaults to the existing constants when `None`.
- `identify_deck(..., on_usage: Optional[Callable[[Completion], None]] = None)` calls
  `on_usage` once per completed request.
- Update `PROVIDERS` `models_url`: xAI to `https://docs.grok.com/developers/models`, Gemini
  to `https://aistudio.google.com/docs/pricing`. Check both URLs when you build this.

**Tests** (a fake HTTP server per provider shape):

- `complete` sends the system message in each provider's field.
- Usage is parsed into `Completion` for each provider, including reasoning tokens (OpenAI
  `completion_tokens_details`, Gemini `thoughtsTokenCount`).
- A streamed answer is assembled, and `stream_progress` is called with growing counts.
- Cancel during a stream ends with `error == "cancelled"` within 1 s.
- `purpose="game"` with the feature off returns `error == "disabled"` and makes no request.
- `ai.enabled=false` makes `is_deck_llm_enabled()` False even with `DECK_LLM_ENABLED: true`.
- `identify_deck` still returns the same label for the existing test replies.

### 2.2 AI settings section and switches

**Files.**

- New: `src/mtga_tracker/ai_settings.py`.
- Change: `settings_api.py` (GET adds `ai`; `POST /api/settings/ai`; Restore defaults step
  "AI").
- Tests: `tests/test_ai_settings.py`, plus `tests/test_settings.py` additions.

**Interface.**

```python
SECTION = "ai"
DEFAULTS = {"enabled": True, "game_review": True, "sideboard_plan": True, "losses_review": True,
            "local_context_tokens": 4096, "local_timeout_seconds": 600, "prices_update": True}
FEATURE_KEYS = {"game": "game_review", "sideboard": "sideboard_plan", "losses": "losses_review"}
CONTEXT_CHOICES = (4096, 8192, 16384, 32768); TIMEOUT_CHOICES = (120, 300, 600, 1200)
def load(path: Optional[Path] = None) -> Dict[str, Any]          # defaults filled, invalid values -> default
def save(changes: Dict[str, Any], path: Optional[Path] = None) -> Dict[str, Any]  # ValueError on bad input
def master_enabled() -> bool
def feature_enabled(kind: str) -> bool                          # master AND the feature
def restore_defaults() -> None                                  # everything but "enabled"
```

**Endpoints.**

- `GET /api/settings` adds `"ai"`: `load()` plus `provider_ready`, `provider_missing` (from
  `deck_llm.diagnose()["missing"]`), `usage_month` (from 2.4, `None` until then), and
  `prices` (from 2.3, `None` until then).
- `POST /api/settings/ai` accepts any subset of the keys. It answers 400 on an unknown key
  or a bad value.

**Restore defaults.** Add the step `("AI", ai_settings.restore_defaults)`. The existing
"Deck AI" step stays: Deck AI off.

**Tests.**

- An empty file gives `DEFAULTS`.
- A missing key gives its default.
- A bad context (5000) gives 4096.
- `save({"enabled": False})` keeps the other keys.
- `feature_enabled("game")` is False when the master is off.
- `restore_defaults` leaves `enabled` false when it was false, and resets the others.
- An existing `deck_ai` section is untouched by every write.
- `POST /api/settings/ai` with `{"foo": 1}` gives 400.

### 2.3 Price list, download and estimate

**Files.**

- New: `src/mtga_tracker/ai_prices.py`.
- New: `src/mtga_tracker/assets/ai_prices.json`, filled from the design's verified table.
  Add each provider's chat models from its pricing page; record the date in `checked`.
- New: `scripts/fetch_ai_prices_bundle.py`.
- Change: `.github/workflows/release.yml`, adding a step beside `fetch_deck_names_bundle.py`.
- Change: `deck_names_file.start_updates`, so its daily check also calls
  `ai_prices.check_now` when `ai.prices_update` is on.
- Change: `packaging/mtga_tracker.spec`, if assets are listed by name.
- Tests: `tests/test_ai_prices.py`.

**Interface.**

```python
AI_PRICES_URL = "https://raw.githubusercontent.com/pattont/MTGA-Tapps-DeckNames/main/ai_prices.json"
URL_ENV = "MTGA_TRACKER_AI_PRICES_URL"
@dataclass(frozen=True)
class ModelPrice: input: float; output: float; cached_input: Optional[float]; reasoning: bool;
                  long_from: Optional[int]; long_input: Optional[float]; long_output: Optional[float]
@dataclass(frozen=True)
class CostEstimate: about_usd: Optional[float]; at_most_usd: Optional[float]; priced: bool;
                    local: bool; free_tier: bool; pricing_url: Optional[str]
def parse_bytes(raw: bytes) -> PriceList                       # PriceFileError outside limits
def current() -> Optional[PriceList]                            # newer `checked` of bundled vs downloaded
def price_for(provider: str, model: str) -> Optional[ModelPrice]  # exact, then trailing date stripped; API prices first
def note_api_prices(provider: str, rows: Iterable[dict]) -> None  # xAI model-list rows, cents per 100M tokens
def estimate(provider: str, model: str, input_tokens: int, *, max_tokens: int,
             expected_output: int, reasoning_allowance: int) -> CostEstimate
def cost_usd(price: ModelPrice, input_tokens: int, output_tokens: int) -> float
def check_now(fetch=None) -> str                                # same contract as deck_names_file.check_now
def status() -> Dict[str, Any]                                  # {checked, source, error}
```

**Estimate rules.**

- `at_most_usd` is set only for reasoning models (or when `deck_llm._wants_low_effort` is
  true). It is `(input_tokens*2)*in + (max_tokens + 4000)*out`.
- Local providers give `local=True`, `about_usd=0`.
- The long tier applies when `input_tokens >= long_from`.

**xAI prices from the model list.** `deck_llm._fetch_models` for grok passes
`prompt_text_token_price` and `completion_text_token_price` to `note_api_prices`; divide by
100 for dollars per million. Keep the cache in memory and in `<data dir>/ai_prices/api.json`.

**Tests.**

- The bundled file parses.
- Over 256 KB, a negative price, or a price over 1000 raises `PriceFileError`.
- `price_for("openai", "gpt-6-luna-2026-11-03")` finds `gpt-6-luna`.
- An unknown model gives None.
- xAI rows `20000/80000` give `2.00/8.00`.
- `estimate` for gpt-6-luna at 3000 in / 800 out gives `about_usd ≈ 0.0007` and a set
  `at_most_usd`.
- Haiku at 3000 / 800 gives `≈ 0.0007` and `at_most_usd is None`.
- Ollama gives `local=True`, `about_usd == 0`.
- `check_now` with a fake fetch replaces the file only when it parses; a 304 keeps it.
- With `prices_update` off, `check_now` is never called.

### 2.4 Migration 45 (`ai_usage`, `ai_reviews`) and the usage log

Both tables land here: the usage log is needed now, and `ai_reviews` stays empty until
stage 3. This fixes the schema version once.

**Files.**

- New: `src/mtga_tracker/ai_store.py` (`SCHEMA_STATEMENTS`, `create_tables(conn)`,
  `tables_ready(conn, schema="main")`).
- New: `src/mtga_tracker/ai_usage.py`.
- Change: `analytics.py`, adding `(45, AnalyticsStore._migrate_v45_ai_tables)` and the
  baseline `CREATE … IF NOT EXISTS`.
- Change: `dashboard.py`, putting `ai_reviews` in `RESET_TABLES` and `ai_usage` in
  `RESET_KEPT_TABLES`.
- Change: `backup.py` `MERGE_SKIP_TABLES`, adding both.
- Change: `components/ResetPage.tsx`, adding the deleted line "Second opinions (AI answers
  about your games)" and the kept line "AI usage log".
- Tests: `tests/test_ai_usage.py`, plus the existing reset-table test.

**Interface.**

```python
def log_usage(db_path: Path, *, kind: str, provider: str, model: str, local: bool,
              completion: "deck_llm.Completion", input_chars: int,
              price: Optional[ModelPrice], estimate_tokens: Optional[int] = None) -> Optional[int]
    # WRITE_LOCK + BEGIN IMMEDIATE; never raises (prints one diagnostics line); None without tables
def month_summary(db_path: Path, month: Optional[str] = None) -> Dict[str, Any]
    # {month, requests, by_kind: {deck_name: n, ...}, cost_usd, unpriced, rows: [...newest 200]}
def calibration(db_path: Path, provider: str, model: str, kind: str) -> Dict[str, Optional[float]]
    # {chars_per_token, median_output, median_reasoning}; None until 5 reported rows
def handle_get(path, query, db_path)   # GET /api/ai-usage?month=YYYY-MM
```

**Rows.** `reported=0` rows store the estimate; their `input_tokens` is `input_chars / 3.8`.

**Tests.**

- The migration runs once and the baseline is idempotent.
- `tables_ready` is False on a pre-45 copy, and `handle_get` answers `{ready: false}`.
- `log_usage` stores the reported counts and the cost (`cost_usd` = tokens × prices).
- Local rows have NULL cost.
- `month_summary` counts by kind and uses local-time month bounds.
- `calibration` returns None under 5 rows and the median above.
- The reset-membership test passes.
- A merge skips both tables.

### 2.5 Deck AI logs its usage

**Files.**

- Change: `tracker_analytics._start_opponent_archetype_lookup`, which passes `on_usage` to
  `identify_deck` and calls `ai_usage.log_usage(kind="deck_name", …)` on the same daemon
  thread.
- Tests: extend the existing deck-AI lookup tests.

**Tests.**

- One completed lookup writes one `ai_usage` row.
- A failing write does not stop the archetype from being stored.
- With `ai.enabled=false`, no lookup starts and no row is written.

### 2.6 The AI Settings group

**Files.**

- New: `ui/src/components/settings/AiSettings.tsx`, containing the master card with the
  monthly total, the provider card (move `DeckAiForm` here), the model price table, and the
  Deck AI sub-feature card. The three review cards are added by 3.5, 4.3 and 5.2.
- New: `ui/src/components/settings/AiUsageDialog.tsx`.
- New: `ui/src/ai/aiCost.ts` (pure: `formatCost(usd, {atMost?, local?, freeTier?})`).
- New: `ui/src/ai/aiApi.ts` (`fetchAiUsage`, `saveAiSettings`).
- Change: `SettingsPage.tsx`, adding `SettingsGroup title="AI"` after Features and removing
  the Deck AI card from Features.
- Change: `RestoreDefaults.tsx`, updating its lists.
- Change: `api.ts` types.
- Tests: `ui/src/ai/aiCost.test.ts`, `AiSettings.test.tsx`, and updated
  `SettingsPage`/`RestoreDefaults` tests.

**`formatCost` rules.**

| Amount | Shown as |
| --- | --- |
| Under $0.001 | "under 0.1¢" |
| Under $0.01 | "about N.N¢" |
| Under $1 | "about N¢" |
| Otherwise | "about $N.NN" |

- Local: "Free, runs on this computer".
- `atMost` appends ", at most …".

**The model table** lists the provider's models (the existing `/api/settings/deck-ai/models`
list). Each row gets its price from `prices` and "a typical game review: about N¢", using
`ai_prices.estimate` with 3,000 input tokens (or the calibrated median), served in `GET
/api/settings` as `prices.models`.

**Greyed state.** With the master off, every card under the master card is `aria-disabled`
and shows "AI is off. Nothing is sent to any AI provider."

**Tests.**

- `formatCost(0.0011)` gives "about 0.1¢".
- `formatCost(0.0007)` gives "under 0.1¢".
- `formatCost(0.021)` gives "about 2¢".
- Master off disables the sub-cards.
- Toggling the master posts `{enabled: false}` to `/api/settings/ai`.
- The Deck AI switch still posts to `/api/settings/deck-ai`.
- The monthly total renders `month_summary`.
- The Restore defaults dialog lists "AI: Game review, Sideboard plan, Losses review back on;
  the AI switch and your key are not changed".

### 2.7 Stage close

**`AGENTS.md`.**

- New modules: `ai_settings`, `ai_prices`, `ai_store`, `ai_usage`.
- The `deck_llm` changes.
- The two reworded invariants: the AI invariant and "fetches exactly two published files".
- The new tables, and their reset and merge treatment.

**`CHANGELOG.md`.** "AI settings: one switch for all AI, the cost of each model, a monthly
total".

**`docs/DECK_NAMES.md`.** The price file lives in the same repository. It is hand-edited,
and the daily job never touches it.

**`docs/RELEASING.md`.** The bundle step.

**Owner action, outside the repo.** Commit `ai_prices.json` to the public deck-names
repository before release. Until then the download returns 404, which is recorded and
harmless.

---

## Stage 3: Game review

When this stage lands, Game Detail has the Second Opinion section (all states), with cost
before and after, replay links at a turn, and saved answers. The coach report can include
saved reviews.

### 3.1 Review storage

**Files.**

- New: `src/mtga_tracker/ai_reviews.py`.
- Change: `backup.py`, adding a `merge_reviews` call beside `merge_plans`.
- Tests: `tests/test_ai_reviews.py`.

**Interface.**

```python
def save_review(db_path: Path, *, kind: str, provider: str, model: str, prompt_version: int,
                status: str, reply_text: str, reply_json: Optional[dict], input_chars: int,
                cut_level: int, usage_id: Optional[int], game_id: Optional[str] = None,
                own_deck: Optional[str] = None, own_deck_id: Optional[str] = None,
                opponent: Optional[str] = None, question: Optional[str] = None,
                scope: Optional[dict] = None) -> int
def list_reviews(db_path: Path, *, kind: str, game_id=None, own_deck=None, opponent=None) -> List[dict]
    # newest first; each row joined to its ai_usage row: {..., usage: {input_tokens, output_tokens, reasoning_tokens, reported, cost_usd}}
def remove(db_path: Path, *, review_id=None, kind=None, all_=False) -> int
def counts(db_path: Path) -> Dict[str, int]                      # per kind, for Settings
def merge_reviews(conn: sqlite3.Connection, schema: str) -> int
```

**Writes.** Every write uses `WRITE_LOCK` with `BEGIN IMMEDIATE`. On a busy database it
raises the `Busy` error used by the routes (503). Without the tables it raises `NotReady`
(409).

**Tests.**

- Round trip.
- Newest first.
- The usage join.
- `remove(kind="game")` keeps the other kinds.
- A reset deletes the reviews and keeps the usage rows.
- `merge_reviews` adds the backup's rows once, and keeps the local copy on an exact
  duplicate.
- 409 without the tables.

### 3.2 Card text and the game prompt

**Files.**

- New: `src/mtga_tracker/ai_prompts.py`.
- Change: `card_database.py`, adding `rules_text_by_name(names: Iterable[str]) -> Dict[str,
  CardText]`. It is read-only through `_connect_mtga_db`, looks titles up by name (front
  face; strip a " (Type)" suffix), returns `{cost, power, toughness, texts}`, and rewrites
  Arena's `{oT}` / `{o2oW}` symbols to `{T}` / `{2}{W}`. No network: it must not trigger the
  17lands, Scryfall or MTGJSON paths.
- New: `tests/test_ai_prompts.py`.
- New: snapshot fixtures under `tests/fixtures/ai_prompts/`, built from the anonymized
  replay fixtures in `tests/fixtures/replay/`.

**Interface.**

```python
PROMPT_VERSION = 1
SYSTEM_GAME: str                     # text as in the design
@dataclass(frozen=True)
class Prompt: system: str; user: str; input_chars: int; cut_level: int; cut_text: Optional[str];
              fits: bool; max_tokens: int; scope: dict
def budget_for(kind: str, *, local: bool, context_tokens: int, chars_per_token: float) -> Tuple[int, int]
    # (input token budget, max_tokens): game cloud 12000/1500, local context-1000-400/1000
def build_game_prompt(db_path: Path, game_id: str, question: Optional[str], *,
                      budget_tokens: int, chars_per_token: float, max_tokens: int) -> Prompt
```

**Building the prompt.**

- Reads `dashboard.game_detail` (the timeline, hands, draws, `draw_quality`, opponent cards,
  swaps) and `game_deck_cards`.
- Sections and cut levels exactly as the design.
- `cut_text` describes the cut for the UI, for example "turns 5–15 as one line each".
- Every text field passes through `name_scrub.scrub` with the game's two display names. The
  final `system+user` is checked with `find_names`, and `NameLeft` is raised if any name
  remains.
- The question is capped at 600 characters.

**Tests.**

- A snapshot of a recorded game at levels 0 to 6.
- Each level is no longer than the one before.
- `fits` is false at level 6 over budget.
- No display name appears in any output (a game whose opponent is named "Gain", where card
  text says "gain").
- A note containing the opponent's name is scrubbed.
- `NameLeft` is raised when a name survives (patch `scrub` to a no-op).
- Bo3 game 2 includes swaps.
- A reconstructed (pre-replay) game builds.
- `rules_text_by_name` makes no network call (patch `urlopen` to fail).

### 3.3 Reply parsing

**Files.**

- New: `src/mtga_tracker/ai_replies.py`.
- Tests: `tests/test_ai_replies.py`.

**Interface.**

```python
@dataclass(frozen=True)
class ParsedReply: status: str  # 'structured' | 'plain'
                   data: Optional[dict]; text: str; dropped: List[str]
def parse_reply(raw: Optional[str], kind: str, *, total_turns: Optional[int] = None,
                known_cards: Optional[Set[str]] = None, decklist: Optional[dict] = None) -> Optional[ParsedReply]
    # None = nothing usable (empty, unclosed <think>)
```

**Parsing.** Strip `<think>`, strip fences, take the first `{` through the last matching
`}`, `json.loads`, then validate per kind as the design says. Card names are matched with
`sideboard_plans.clean_card_name` and case folding.

**Tests.**

- Fenced JSON parses.
- A `<think>` block before the JSON parses.
- An unclosed `<think>` gives None.
- Prose with JSON inside parses.
- Pure prose gives `plain`.
- An empty reply gives None.
- A turn of 0 or above `total_turns` is dropped.
- An unknown card is dropped and listed.
- An unknown assessment becomes "unclear".
- More than 6 moments are cut to 6.

### 3.4 Job runner and routes

**Files.**

- New: `src/mtga_tracker/ai_review_api.py`.
- Change: `dashboard.py`, adding GET and POST dispatch.
- Change: `updater_gate.busy_reasons`, adding `"second-opinion"` for the `auto` gate only,
  with its label text.
- Tests: `tests/test_ai_review_api.py`.

**Interface.**

```python
def start_job(db_path: Path, payload: dict) -> str          # raises Busy / NoProvider / NotReady / TooLong / ValueError
def job_payload(job_id: str) -> Optional[dict]              # {state, step, elapsed, tokens_sent, review?, error?, error_code?}
def cancel(job_id: str) -> bool
def job_running() -> bool
def handle_get(path, query, db_path) / handle_post(path, payload, db_path)
```

The routes are those in the design. Payloads:

- `start` and `estimate`: `{kind: "game", game_id, question?}`. Stages 4 and 5 add their
  kinds.
- `estimate`: the `Prompt` fields plus `cost` from `ai_prices.estimate`, using
  `ai_usage.calibration`. It makes no network call.
- `status`: `{enabled, features, provider_ready, provider_missing, provider, model, local,
  context_tokens, timeout_seconds, job}`, where `job` is the running job's id and kind, or
  null.

**A job** runs these steps, in order:

1. Build the prompt.
2. Set `step="sending"` and `tokens_sent`.
3. `deck_llm.complete(purpose=kind, system, max_tokens, timeout, stream_progress, cancel)`,
   with steps `"reading"` then `"writing"`.
4. `ai_usage.log_usage` (always, also when the request failed with reported tokens).
5. `parse_reply`.
6. On a usable reply, `ai_reviews.save_review`.
7. `state="done"` with the review, or `state="error"` with a user-facing message (the same
   wording as the design's failed state).

One job at a time: a second `start` gives 409 `busy`. Finished jobs are pruned after 15
minutes.

**Tests.**

- 403 when the master or the feature is off.
- 403 from a foreign Origin.
- 409 `no_provider` when `diagnose()["missing"]` is set.
- 409 `busy` while a job runs.
- 422 `too_long` when the prompt does not fit at level 6.
- `estimate` and `preview` never open a connection.
- A fake provider reply gives a stored review plus a usage row with `reported=1`.
- Cancel gives `cancelled`, no review, and a usage row only if the provider reported tokens.
- An HTTP 401 gives `error` "OpenAI did not accept the API key (401)" and no review.
- `busy_reasons("auto")` includes `second-opinion` while running, and `("manual")` does not.

### 3.5 Game page section

**Files.**

- New: `ui/src/ai/secondOpinion.ts`, pure:
  - `lifeSeries(timeline)`;
  - `momentLogLines(timeline, moment)`, which returns the turn's printed rows naming the
    moment's cards, or the turn's first 4 rows;
  - `turnHeaderRowId(timeline, turn)`;
  - `linkTurns(text)`, which splits text into text and turn-link segments for "turn 13" and
    "T13".
- New: `ui/src/ai/SecondOpinionSection.tsx`.
- New: `KeyMoments.tsx`, `WrittenReview.tsx`, `CostLine.tsx`, `ProviderMissing.tsx`,
  `JobProgress.tsx`, `LifeRace.tsx` (SVG).
- New: `ui/src/ai/useAiJob.ts`. It polls every 1.5 s while `usePageVisible`, and reattaches
  from `status.job`.
- Change: `components/GameDetailPage.tsx`, adding the section after the metric cards. The
  timeline gets `highlightTurn` (scroll and highlight) from "Show in timeline".
- Change: `components/settings/AiSettings.tsx`, adding the **Game review** sub-feature card
  (switch plus saved count and Delete through `POST /api/ai-review/remove {kind: "game"}`).
- New: the `--ai` colour token in `styles.css`, for dark and light themes.
- Tests: `ui/src/ai/secondOpinion.test.ts`, `SecondOpinionSection.test.tsx`.

**Replay links.** Use `replayRouteHash(gameId, { row: turnHeaderRowId(timeline, turn),
returnHash: <this game page> })`. These links are `replay-wide-only`, as other replay
affordances are.

**What renders.**

- **Master or Game review off**: nothing.
- **No provider**: `ProviderMissing`, with a link to `#/settings` and the AI group anchor.
- **Ready**: the question box, the button, and `CostLine`. CostLine shows `formatCost`
  from the estimate (fetched on mount and when the question changes, debounced 500 ms), the
  token count, the provider and model, and "What is sent" (opens the preview text).
- **Running**: `JobProgress` (steps, elapsed, Cancel).
- **Saved**: the Key moments view by default (localStorage `tapps.secondOpinion.view`,
  read in try/catch), the Written view, "Earlier (n)", and the actual cost from `usage`
  ("cost about 0.1¢ (OpenAI counted 3,512 tokens in, 1,684 out)", or "estimated").
- **Plain reply**: the text with `linkTurns` and the "Plain text" tag.
- **Error**: the message and Try again.

**Tests.**

- The section is absent when `features.game` is false.
- Toggling the Game review card in Settings posts `{game_review: false}`.
- The no-provider state links to Settings.
- The cost line shows "about 0.1¢, at most 0.3¢" for a reasoning estimate, and "Free, runs
  on this computer" for a local one.
- The replay link carries the turn header's row id.
- `linkTurns("on turn 13 and T4")` gives two links.
- The plain state renders the text.
- The view choice persists.
- Cancel posts to `/api/ai-review/cancel`.
- A running job found in `status` on mount shows progress.

### 3.6 Coach report: saved game reviews

**Files.**

- Change: `coach_report.py`. `reviews=1`, honoured only when `ai_settings.feature_enabled
  ("game")`, fills `reviews` with the newest structured or plain game review of each loss in
  the period (`verdict`, `moments` and `takeaways`, or the text), scrubbed when names are
  hidden.
- Change: the dialog's "Include saved second opinions" checkbox, shown only while that
  feature is on and at least one exists (`reviews_available` count in the payload).
- Change: the PDF's teaser on page 1 and the "Second opinions" pages, each headed "An AI
  opinion from the game log, <model>, <date>".

**Tests.**

- `reviews=1` with the feature off gives `reviews == []`.
- With the feature on and one saved review, one review appears.
- Names are scrubbed.
- The checkbox is absent when the count is 0.
- The PDF model marks each one AI.

### 3.7 Stage close

- `AGENTS.md`: the modules, the routes, `ui/src/ai/`, the section's states, the job runner,
  the updater gate reason.
- `CHANGELOG.md`: "Second Opinion on a game".
- Manual check:
  - one cloud provider per family, with a real key, on a copy of a database (not the live
    one);
  - a screenshot of the section in headless Chrome and Firefox at 1440×800 and 900 px, in
    both themes.

---

## Stage 4: AI sideboard plan

### 4.1 Sideboard prompt and validation

**Files.**

- Change: `ai_prompts.py`, adding `SYSTEM_SIDEBOARD` and
  `build_sideboard_prompt(db_path, deck, group_or_names, *, budget_tokens, chars_per_token,
  max_tokens) -> Prompt`. It uses `matchup_sideboard.matchup_sideboard` for the decklist,
  record, matches and swaps, and the opponent's `game_card_summary` over the matchup's
  games, through `_in_chunks`. Card text covers the user's nonland cards, the sideboard and
  the opponent's cards.
- Change: `ai_replies.py`, adding sideboard validation against the decklist.
- Tests: extend `tests/test_ai_prompts.py` and `tests/test_ai_replies.py`.

**Tests.**

- The prompt holds every main-deck and sideboard line with its count, and the opponent's
  cards with games and plays.
- A thin matchup (1 match) states the record.
- Validation drops a card brought in that is not in the sideboard, and one with too many
  copies, and lists both.
- An unbalanced plan keeps `in_total != out_total` and does not fix it.
- No display names appear.

### 4.2 Routes for the sideboard kind

**Files.**

- Change: `ai_review_api.py`.
  - `start` and `estimate` accept `{kind: "sideboard", deck, group | opponent_deck}`.
  - `GET /api/ai-review?kind=sideboard&deck=&group=`.
  - The stored review's `scope` holds `decklist_digest` and the match ids.
- Tests: extend `tests/test_ai_review_api.py`.

**Tests.**

- 403 with Sideboard plan off.
- A stored suggestion is listed by deck and group.
- A digest change sets `stale: true` on the listed review.

### 4.3 Suggested plan card

**Files.**

- New: `ui/src/ai/SuggestedPlan.tsx`.
- New: `ui/src/ai/sideboardSuggestion.ts`, pure. `planFromSuggestion(suggestion, decklist)`
  gives the body for `POST /api/sideboard-plans`, with the note "Suggested by AI, <date>"
  prepended within `MAX_NOTE_LENGTH`. `suggestionDiff(suggestion, lastMatchSwaps)` gives the
  comparison line.
- Change: `components/SideboardGuide.tsx`.
  - The "✦ Suggest a plan" button sits in the empty state, and "Suggest changes" in the plan
    header.
  - The card sits beside the evidence.
  - "Use as my plan" saves through `sideboardApi.ts`. "Edit first" opens the existing editor
    with the lines filled in.
  - The cost line and the actual cost are shown.
- Change: `AiSettings.tsx`, adding the **Sideboard plan** sub-feature card.
- Tests: `sideboardSuggestion.test.ts`, `SideboardGuide.test.tsx` additions.

**Tests.**

- `planFromSuggestion` keeps counts.
- It drops nothing that passed the server's validation.
- It caps the note.
- "Use as my plan" posts once and shows the saved plan.
- The button is absent with the feature off.
- The confidence line comes from `bo3_matches`, games and cards seen, not from the model.
- The stale banner appears when the list changed.

### 4.4 Stage close

- `docs/SIDEBOARD_GUIDE.md` gets a section on the AI suggestion.
- `AGENTS.md` and `CHANGELOG.md`.

---

## Stage 5: Losses review

### 5.1 Loss summaries and the prompt

**Files.**

- Change: `ai_prompts.py`, adding `SYSTEM_LOSSES` and
  `build_losses_prompt(db_path, deck, opponent_names: Optional[Sequence[str]], n: int, *,
  budget_tokens, chars_per_token, max_tokens) -> Prompt`.
  - It picks the newest `n` losses first, then reads per-game rows in a few statements:
    `game_derived` summary columns, `participants`, `game_card_summary` through
    `_in_chunks`, and life by turn from `game_events` visible rows. It never calls
    `game_detail` in a loop.
  - It letters them A, B, C… newest first. `scope.game_ids` keeps the order.
- Change: `ai_replies.py`, adding losses validation: pattern game letters must exist; kind
  must be one of `play`, `deck`, `matchup`, `luck`.
- Tests: extend both test files.

**Tests.**

- With 12 losses and `n=10`, there are 10 blocks, newest first.
- Fewer than 3 losses raises `ValueError` ("needs 3 losses").
- The per-loss fields match the coach-report loss rows for the same games.
- An unknown letter in a pattern is dropped.
- No display names appear.
- Statement count is bounded: patch `sqlite3.Connection.execute` to count calls; it stays
  under 12 for `n=20`.

### 5.2 Losses section on the deck and matchup pages

**Files.**

- New: `ui/src/ai/LossesReview.tsx`.
- New: `ui/src/ai/lossesReview.ts`, pure: `patternGames(reply)`, `lossCards(scope,
  coachLossRows)`.
- Change: `components/DeckDetailPage.tsx` (after Matchups).
- Change: `components/MatchupFocus.tsx` (Overview tab, with `deck=`).
- Change: `ai_review_api.py`, adding `kind: "losses"` (`deck`, `opponent_deck | group`,
  `n` ∈ {5, 10, 20}).
- Change: `AiSettings.tsx`, adding the **Losses review** sub-feature card.
- Tests: component and pure tests, and the API kind test.

**Tests.**

- The section is absent with Losses review off.
- It is absent with fewer than 3 losses.
- The N select only offers 5, 10 and 20.
- Hovering a pattern marks its loss cards.
- The cost line and the actual cost render.
- The matchup variant sends the opponent.

### 5.3 Stage close

- `coach_report.py`: `reviews=1` also includes the newest losses review for the deck while
  Losses review is on.
- `AGENTS.md` and `CHANGELOG.md`.

---

## Stage 6: Documentation and validation

### 6.1 Reference docs

- Move the built behaviour into a new reference guide, `docs/SECOND_OPINION.md`.
- Delete both plan files from `docs/plans/`.
- Update `docs/plans/INDEX.md`, removing the row or keeping only what is left.
- Add a README section linking the guide.
- Do a final `AGENTS.md` pass: one entry per module, the invariants, and the settings
  matrix.
- Polish `CHANGELOG.md`.

### 6.2 Local-model validation

Run the design's local-model test list on a Mac and on a Windows PC, with Ollama and LM
Studio, and record the results in the reference guide.

Then adjust:

- the default context;
- the timeouts;
- the reply caps;
- the local cut levels.

Each adjustment gets its own commit, with its tests updated.

---

## Task count

| Stage | Tasks |
| --- | --- |
| 1. Coach report | 5 |
| 2. Provider layer, AI settings, prices, usage | 7 |
| 3. Game review | 7 |
| 4. Sideboard plan | 4 |
| 5. Losses review | 3 |
| 6. Docs and validation | 2 |
| **Total** | **28** |
