# Second Opinion: build plan

This is the plan for building [SECOND_OPINION.md](SECOND_OPINION.md). Read that design first.
It holds the rules, the settings matrix, the prompts, the price lookup and the table schemas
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

**Built** (commits `8be88e7`..`aea457a` on `second-opinion`). The tasks below are kept as a
record; the "As built" notes give the differences later stages depend on.

When this stage lands, a player can download a coach PDF for a deck and a period, with
opponent names hidden by default. It needs no AI.

**As built.**

- `coach_report.handle_get` returns `(status, bytes)`: the JSON body is already encoded,
  because it goes through `cached_response`.
- The payload's list of losses is `loss_games`. `losses` stays the count, beside `wins`.
- 1.4 (the PDF) was built before 1.3 (the dialog).
- `name_scrub.find_names` skips text inside `[...]`, links and the product name, exactly
  as `scrub` does. A player name that is a word of the product name ("Tapps") is therefore
  never matched by either.
- `ui/vite.config.ts` has `server.fs.allow` for `../tests/fixtures`, so vitest can read
  shared fixtures such as `name_rule_cases.json`. Later stages may use it.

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
def handle_get(path: str, query: Dict[str, List[str]], db_path: Path) -> Optional[Tuple[int, bytes]]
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
 loss_games: [{game_id, started_at, opponent_deck, colors, went_first, mulligans, total_turns,
               outcome_reason, player_life, opponent_life, lands_seen, total_cards_seen,
               expected_lands_seen, flags, note, tags}],   # `losses` is the count above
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

## Stage 2: The provider layer, the AI Settings group, price lookup and usage

**Built** (commits on `second-opinion` after `5f91df5`, one per task). The tasks below are
kept as a record; the "As built" notes give the differences later stages depend on.

**As built.**

- `deck_llm.Completion` has five more fields: `provider`, `model`, `local`, `requests`
  (HTTP requests sent; 0 when nothing went out) and `input_chars`. `output_tokens` is every
  billed output token: Gemini's `thoughtsTokenCount` is added to `candidatesTokenCount`,
  and `reasoning_tokens` is the reasoning part. After the token-starvation retry the counts
  are both requests' together, and `complete()` returns one `Completion` per call.
- Requests stay on `urllib`: without `cancel` they go through `urllib.request.urlopen`
  exactly as before (proxies, TLS, the existing tests' patches); with `cancel` through an
  opener whose connection factory registers each `http.client` connection with the
  `CancelToken`, which shuts the socket (kept aside at connect, since urllib drops
  `conn.sock` once headers arrive). Cancel ends within a second while streaming and while
  waiting for headers.
- The retry budget is Deck AI's 2,048 tokens for `deck_name` and 4,000 for a review (the
  "at most" formula's allowance).
- `deck_llm.deck_ai_switch()` is Deck AI's own switch as saved; `is_deck_llm_enabled()`
  is the master AND it. The Settings card and the Qt dialog show and save the own switch,
  so the master off never rewrites `DECK_LLM_ENABLED`. `deck_llm.ai_enabled()` and
  `deck_llm.feature_enabled(kind)` read `ai_settings` from deck_llm's own settings path.
- `identify_deck(..., on_usage=)` is fed through a thread-local record of the last
  `_complete_raw` call (tests that replace `_complete_raw` keep working). The tracker
  logs the usage after storing the name, on the same thread.
- `PROVIDERS.models_url` were left as they were: the new xAI and Gemini addresses could
  not be checked (no network beyond the price lookup in this stage). Check them before
  stage 6.
- xAI's prices are cents per 100 million tokens, so dollars per million is the value
  ÷ 10,000 (20000 → $2.00), not ÷ 100. They are read from the rows `/v1/models` already
  returns for the model list when they carry price fields; the list endpoint was not
  changed to `/v1/language-models`.
- Both lists' reasoning flags mean "can reason". `ai_prices.counts_reasoning` counts a
  model as reasoning when the list says so or `_wants_low_effort` is true, and never for
  Claude (the app never turns thinking on). Haiku therefore has no "at most".
- `ai_prices.estimate_with(...)` takes an already-read price (a page pricing many models);
  `ai_prices.rates(price, input_tokens)` gives the per-million rates as used (long tier).
  `TYPICAL_GAME_REVIEW` (3,000 in, 800 out, 600 reasoning, 1,500 cap) prices the
  Settings table; calibration is not applied there yet (no game rows exist before stage 3).
- Lookups skip a model with a price under 24 h old and a model no list had within the
  hour, so reading Settings fetches at most daily. `POST /api/settings/ai/prices
  {provider, model?}` starts one for a model picked in the form and answers the prices
  as they are now (with `running`); the page polls it. `start_daily()` starts beside the
  deck-names updater in `tracker_analytics._start_deck_name_work`, not in `app.py`.
- `/api/settings/ai` and `/api/settings/ai/prices` take local-origin JSON only, like
  restore-defaults. `POST /api/settings/deck-ai/models` answers 400 while AI is off.
- `ai_usage.month_summary` also returns `cost_by_kind`, `local` and `estimated`, and
  takes `include_rows=False` (the Settings payload). `unpriced` counts cloud rows that were
  answered or counted but have no price; a failed request that counted nothing is not
  charged. `log_usage` waits at most 10 s for `WRITE_LOCK`, then drops the row.
- `ai_reviews` is in `MERGE_SKIP_TABLES` with no merge yet: `merge_reviews` comes with
  3.1.
- The Settings AI group in stage 2 has the master card, the AI provider card and the Deck
  AI card. The local context and wait selects are not shown yet: like the review
  switches, they control nothing until stage 3, which adds them to the provider card.
  The Restore defaults dialog already lists "AI: Game review, Sideboard plan, Losses
  review back on; ...", as this plan says.
- The shared Settings helpers moved to `ui/src/components/settings/` (`settingsShared.ts`,
  `StatusBadge.tsx`), and `FeatureSwitch` takes `disabled`.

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
            "local_context_tokens": 4096, "local_timeout_seconds": 600}
# No price switch: the master switch stops the price lookup (2.3).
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

### 2.3 Price lookup and estimate

There is no price file to maintain: no bundled copy, nothing in the deck-names repository,
nothing the maintainer edits. The app looks prices up itself from public, community-kept
lists, and keeps only the few models it needs.

**Files.**

- New: `src/mtga_tracker/ai_prices.py`.
- Change: `settings_api.py`. `GET /api/settings` starts a lookup when the AI section is read
  and the cache is older than 24 h; saving a model or loading the model list starts one for
  that model.
- Change: `app.py` (the launcher, beside the other background starts), which calls
  `ai_prices.start_daily()`. The tracker loop never fetches prices.
- Tests: `tests/test_ai_prices.py`, with recorded slices of both sources as fixtures under
  `tests/fixtures/ai_prices/`. No real fetch.

**Sources**, tried in order for each model:

1. **xAI's own model list.** When Settings loads it, Grok's prices are read from
   `prompt_text_token_price` / `completion_text_token_price` (USD cents per 100 million
   tokens; divide by 100 for dollars per million).
2. **`https://models.dev/api.json`** (about 6.7 MB). The top-level keys are providers. Map
   the app's `openai` → `openai`, `claude` → `anthropic`, `gemini` → `google`, `grok` →
   `xai`. Read `models[<id>].cost.input` / `.output` (dollars per million), plus
   `cache_read` and `tiers` (by context size) when present, and `reasoning` when present.
3. **`https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`**
   (about 5.3 MB). Used when models.dev fails or lacks the model. The keys are model ids,
   some prefixed (`xai/`, `gemini/`); try the prefixed key, then the bare id. Read
   `input_cost_per_token` / `output_cost_per_token` (dollars per token; ×1,000,000), and
   `supports_reasoning` when present.

**When it runs.** Always on a daemon thread, never on a request's thread or the tracker
loop:

- on a model pick or save in Settings;
- when the AI section is read in Settings;
- otherwise at most once a day.

It runs only while the master AI switch is on, a cloud provider is chosen, and
`MTGA_TRACKER_DISABLE_UPDATES` is not `1`. As built: a lookup nobody asked for (Settings
read, the daily check) also needs that provider's key (`provider_set_up`); the form's own
picks pass `asked=True`. There is no separate price switch: turning AI
off stops it.

**How it reads.**

- Stream-parse with `ijson`, already a dependency through Buy on Paper. Read only the four
  providers' entries (models.dev) or the wanted keys (LiteLLM), and stop as soon as they
  are found.
- Cap a response at 16 MB.
- A price must be a number from 0 to 1,000 per million. Anything else is "no price".
- Send nothing but the request, with a generic User-Agent (`TappsTracker (prices)`).
- A failed or malformed fetch keeps the last cache and is retried the next day. It is never
  an error on a page.

**Cache.** `<data dir>/ai_prices/prices.json` holds only the models the app needs:

- the configured model for each provider;
- the models in the last loaded Settings model list;
- at most 200 entries.

Each entry is `{input, output, cached_input, reasoning, long_from, long_input, long_output,
source, looked_up}`. The multi-megabyte file is never kept.

**Interface.**

```python
MODELS_DEV_URL = "https://models.dev/api.json"
LITELLM_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json"
MAX_BYTES = 16 * 1024 * 1024
@dataclass(frozen=True)
class ModelPrice: input: float; output: float; cached_input: Optional[float]; reasoning: Optional[bool];
                  long_from: Optional[int]; long_input: Optional[float]; long_output: Optional[float];
                  source: str; looked_up: str
@dataclass(frozen=True)
class CostEstimate: about_usd: Optional[float]; at_most_usd: Optional[float]; priced: bool;
                    local: bool; free_tier: bool; pricing_url: Optional[str]; source: Optional[str]
def price_for(provider: str, model: str) -> Optional[ModelPrice]   # cache only: exact id, then trailing date stripped
def wanted_models() -> Dict[str, Set[str]]                          # provider -> ids to keep
def refresh_async(reason: str, *, models: Optional[Dict[str, Set[str]]] = None) -> bool  # False when off/disabled/running
def lookup_now(models: Dict[str, Set[str]], fetch=None) -> Dict[str, ModelPrice]        # the worker; tests call it
def parse_models_dev(stream, wanted) -> Dict[str, ModelPrice]
def parse_litellm(stream, wanted) -> Dict[str, ModelPrice]
def note_api_prices(provider: str, rows: Iterable[dict]) -> None    # xAI model-list rows
def start_daily() -> bool                                           # one daemon thread, wakes hourly, fetches when >24 h old
def estimate(provider: str, model: str, input_tokens: int, *, max_tokens: int,
             expected_output: int, reasoning_allowance: int) -> CostEstimate
def cost_usd(price: ModelPrice, input_tokens: int, output_tokens: int) -> float
def status() -> Dict[str, Any]                                      # {looked_up, source, error, models}
```

**Estimate rules.**

- `at_most_usd` is set only for reasoning models. A model is reasoning when the source says
  so, or when `deck_llm._wants_low_effort` is true. It is
  `(input_tokens*2)*in + (max_tokens + 4000)*out`.
- Local providers give `local=True`, `about_usd=0`.
- The long tier applies when `input_tokens >= long_from`.
- `free_tier` is True for `gemini`, as a code constant: it is a note, not a price.
- No price gives `priced=False`, with `pricing_url` from `PROVIDERS.models_url`.

**Tests.**

- `parse_models_dev` on the fixture finds gpt-6-luna 0.1/0.5, claude-haiku-5-5 0.1/0.5,
  gemini-3.5-flash-lite 0.3/2.5 and grok-4.20-0309-non-reasoning 1.25/2.5. It keeps only
  the wanted ids.
- `parse_litellm` finds the same through the `xai/` and `gemini/` prefixes.
- models.dev failing (HTTP 500 from the fake), or lacking a model, falls back to LiteLLM
  for that model only.
- A response over `MAX_BYTES` is cut off and keeps the old cache.
- A negative price, a price over 1000, or a string gives no price.
- The cache file holds only wanted models (assert its keys) and is under 64 KB.
- `price_for("openai", "gpt-6-luna-2026-11-03")` finds `gpt-6-luna`. An unknown model
  gives None.
- xAI rows `20000/80000` give `2.00/8.00` and win over models.dev.
- `refresh_async` returns False and fetches nothing with the master off, with
  `MTGA_TRACKER_DISABLE_UPDATES=1`, or with a local provider.
- The request carries no query string and no headers beyond User-Agent and Accept.
- `estimate`: gpt-6-luna at 3000 in / 800 out gives `about_usd ≈ 0.0007` with
  `at_most_usd` set; Haiku gives `≈ 0.0007` with `at_most_usd is None`; Ollama gives
  `local=True`.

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

Under the table, one line names the source: "Prices from models.dev (or LiteLLM's public
list), looked up when you pick a model; last looked up <date>." A model without a price
shows "no price found" and the provider's pricing link. Picking a model calls
`ai_prices.refresh_async("model", models={provider: {model}})`; the row fills in on the next
settings read.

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
- The reworded AI invariant, and a new, separate invariant for the price lookup (the
  design's wording). The deck-names invariant ("The tracker fetches exactly one URL") is
  unchanged: the price lookup is a different, optional fetch of public price data, and the
  sentence about it says so.
- The new tables, and their reset and merge treatment.

**`CHANGELOG.md`.** "AI settings: one switch for all AI, the cost of each model, a monthly
total".

Nothing to do outside the repo: there is no price file to publish or maintain.

---

## Stage 3: Game review

**Built** (commits after `b6224c2` on `second-opinion`, one per task). The tasks below are
kept as a record; the "As built" notes give the differences later stages depend on.

**As built.**

- The errors are classes, not one `Busy`: `ai_reviews.NotReady` (409 `NOT_READY`) and
  `ai_reviews.DatabaseBusy` (503) for writes; `ai_review_api.Refused` and its kinds
  `Disabled` (403), `Busy` (409 `busy`, a job running), `NoProvider` (409), `NotReady`
  (409), `TooLong` (422 `too_long`) and `NameRefused` (422 `name_left`). Each has `status`
  and `code`; the routes answer `{error, error_code, hint?}`.
- `start_job` builds the prompt on the request's thread, so `too_long` and a name left in
  the free text are refused at once; only the provider request runs on the job thread.
  Job steps: `sending`, `reading`, `writing` (with `chars_received`), `saving`, `done`;
  states `running`, `done`, `error`, `cancelled`. A job's `error` is the headline and
  `error_hint` the next line, both in the page's words (`user_error`).
- The game reply has a `card` per moment (the key card: its art on the moment card and
  the check that drops a moment naming a card not in the game). `dropped` is in the saved
  `reply` and in `scope`.
- `Prompt.scope` carries `cards` (the game's card names for the reply check, never
  stored), `total_turns`, `folded_turns` and `question`. `build_game_prompt` takes
  `level=` (one cut level only; the snapshot tests). The prompt sections are the mock-up
  draft's: GAME, YOUR LIST (and "Swaps from game N", which is the game before, as the game
  payload gives it), OPENING (hands, kept, bottomed, draws by turn), MANA, OPPONENT CARDS
  SEEN, LOG, CARD TEXT, PLAYER'S NOTE, QUESTION. Card text covers the cards seen in the
  game (hands, draws, cards played, opponent cards, cards the log shows cast), not the
  whole decklist. Lists use "; " between cards (card names hold commas).
- Free text loses its links (as "(link)") and turns its brackets into parentheses before
  the scrub, so neither can carry a name past `find_names`.
- `rules_text_by_name` builds one title index per `CardDatabase` (every title, tags
  stripped, the primary printing first, tokens last), reads the plain localization
  (`Formatted` 0), replaces CARDNAME, and also returns `name` and `land`.
- `GET /api/ai-review` adds `images` (local cards.scryfall.io urls from
  `card_art.card_images`, no request). A card nothing local knows is looked up once by name
  on the page (`ui/src/ai/cardImages.ts`, through the replay's resolver and the Scryfall
  queue), else drawn as its name.
- Settings: the Game review card and the local context and wait selects (inside the
  provider form, local providers only, saved as they change). The price table's typical
  review uses `ai_usage.calibrations(db, "game")` (one statement for every model, adding
  `median_input`), marked `calibrated`. `GET /api/settings` `ai` adds `review_counts`.
- The coach payload's `reviews_available` is left out at 0, so a history without
  reviews answers exactly as before (the payload dump diff stays empty). The dialog's
  checkbox starts unticked.
- No sidebar entry for the section (the game page's nav is static); the "Show in
  timeline" highlight is `TimelineList`'s `highlightTurn` prop.
- Not checked: a real provider with a real key (the plan's manual check); everything ran
  against a fake OpenAI-shaped server on 127.0.0.1.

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
- **Names.** The prompt is assembled from structured fields, and no player name is ever
  inserted. Actors are written "You" and "Opponent"; card names in brackets come from the
  card table and decklists, never from a display name; log lines are the tracker's own text.
  The free-text parts are the note, the tags, the question and the two deck names (a deck
  name or rename can be typed by the player). They pass through `name_scrub.scrub` with the
  game's two display names. Then the fail-closed check, `find_names` over those same
  free-text parts only, raises `NameLeft` if a name survives, and nothing is sent.
  Checking the whole prompt is pointless, because `find_names` skips brackets, links and
  the product name, and the structured parts hold no names by construction.
- **Known limit, stated in the code and the reference guide:** a player name that is a word
  of the product name ("Tapps") is never matched, so it can pass through a note.
- The question is capped at 600 characters.

**Tests.**

- A snapshot of a recorded game at levels 0 to 6.
- Each level is no longer than the one before.
- `fits` is false at level 6 over budget.
- No display name appears in any output (a game whose opponent is named "Gain", where card
  text says "gain").
- A note containing the opponent's name is scrubbed.
- `NameLeft` is raised when a name survives in a note, the question or a deck name (patch
  `scrub` to a no-op).
- A display name planted in a log line's text does not raise (log lines are not free
  text), and the builder never inserts `participants.display_name` anywhere (grep the
  output for both names in a fixture whose names are unique strings).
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
  the period, matched through the payload's `loss_games` (`verdict`, `moments` and
  `takeaways`, or the text), scrubbed when names are hidden.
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

**Built** (commits after `e8a3523` on `second-opinion`, one per task). The tasks below are
kept as a record; the "As built" notes give the differences later stages depend on.

**As built.**

- The builder is `ai_sideboard.py` (`sideboard_facts`, `sideboard_prompt_from_facts`,
  `NoDecklist`, `PRIVATE_SCOPE`); `ai_prompts.SYSTEM_SIDEBOARD` and
  `ai_prompts.build_sideboard_prompt` (which calls it) are the names this plan gave.
  `ai_prompts.py` would have passed 900 lines. `group_or_names` is a string for a group
  and a list for exact names.
- It reads all of the player's games, not the page's filters (a plan is not filtered
  either). The record and swaps are the chosen deck's (`matchup_sideboard`); the
  opponent's cards come from every constructed game against the opponent deck with any
  of the player's decks, Best-of-1 included (what they play does not depend on the
  player's deck). The names scrubbed are every real display name of those games.
- Sections: MATCHUP (format pool, colours, the record, "thin evidence" under 3 matches),
  YOUR MAIN DECK, YOUR SIDEBOARD, OPPONENT CARDS SEEN (games, plays), SWAPS YOU MADE
  BEFORE (newest first, with each game's result and play/draw), YOUR SAVED PLAN (when
  there is one; the system message asks for changes to it), CARD TEXT. Cut levels 0 to 4
  (`ai_sideboard.MAX_CUT_LEVEL`, not the game's 6): their lands out and at most 40 of
  their cards (60 at level 0), cards shown once and swaps past the 5 newest matches out,
  shorter card text, no main-deck text (15 of their cards).
- Measured on a real 1,362-game copy, 304 own deck and group pairs with a sideboard:
  the cloud prompt's median is about 17,600 characters (about 4,600 tokens; the design's
  2,500 sent less card text), the largest 22,300, all within 6,000 tokens at level 0;
  at a 4,096 local context all 304 fit, at levels 0 to 3.
- `watch_for` is `[{card, why}]` (the design had strings; a string is still accepted, as
  `{card: null, why}`). The reply check drops a line over the list's copies (no clamp)
  after adding up a card's lines, drops a card on both sides and a watch-for card never
  seen, keeps at most 15 lines a side and 3 watch-for, and keeps `in_total` /
  `out_total` as given.
- Routes: `_clean_payload` returns `(kind, target, question)`, the target `{game_id}` or
  `{deck, group | names}`. A sideboard review is saved with `own_deck`, `own_deck_id` and
  the plan group as `opponent` (`COLLATE NOCASE`). `scope` stores `plan_group`, `deck_id`,
  `asked`, `decklist_digest`, `match_ids`, `bo3_matches`, `post_games`, `games`,
  `cards_seen`, `had_plan`, `swap_matches_sent`, `cut_text`, `dropped`. `stale` compares
  the digest only. A deck with no list or no sideboard answers 422 `no_decklist`; an
  opponent with no games 400. The estimate adds `evidence` and `plan_group`. The status
  job carries `deck` and `opponent`. The listing and image code moved to
  `ai_review_lists.py` (`game_list`, `sideboard_list`, `tables_ready`), so
  `ai_review_api.py` stays near 830 lines.
- UI: `useSideboardSuggestion.ts` (status read per deck and group, so a running job is
  followed), `SuggestedPlan.tsx` (`SuggestButton`, `SuggestCostLine`, `SuggestedPlan`,
  `WhatIsSent`), pure `sideboardSuggestion.ts` (`planFromSuggestion`,
  `draftFromSuggestion`, `suggestedNote`, `suggestionDiff`, `confidenceOf`, `cardsAfter`,
  `planMatches`, `sideboardCostText`). `confidenceOf`: low under 3 matches and 10 games,
  high from 8 matches and 15 games, else medium. The note is "Suggested by AI, <date>."
  then the summary, the play/draw line and the cards to watch for by name (the overlay has
  little room), then the player's own earlier note unless it was a suggestion too.
- Departures from the mock-up: the built tab already had the plan and the record side by
  side and the ledger below; with the card shown the guide becomes two columns (plan,
  record, ledger on the left, the card on the right, `.sbg-with-ai`, one column under a
  1000 px container) as in the mock. The card's head puts the confidence and the date and
  cost on a second line, with × to hide the card. After Use as my plan the card says "✓
  This is your plan". The comparison line is worked out from the swaps (which cards both
  move, which only one does), not written by the model, so it does not say why.
- Settings: Game review and Sideboard plan share `ReviewDetails` (`kind`,
  `REVIEW_WORDS`).
- Not checked: a real provider with a real key; Windows; a local model.

**For stage 5.** Add the losses kind where the sideboard kind went: `_clean_payload`'s
target, `_build`, `_run`'s `about` and reply check, `ai_review_lists` for its list,
`REVIEW_WORDS` and a third `ReviewDetails` card, `JobProgress`'s `subject` /
`leaveNote`. `useSideboardSuggestion` is the pattern for a page section that is not
Game Detail.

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

**Built** (commits after `00d99ca` on `second-opinion`, one per task). The tasks below are
kept as a record; the "As built" notes give the differences stage 6 depends on.

**As built.**

- The builder is `ai_losses.py` (`losses_facts`, `losses_prompt_from_facts`,
  `scoped_games`, `loss_rows`, `letter`, `opponent_key`, `TooFewLosses`); `ai_prompts`
  holds `SYSTEM_LOSSES` and `build_losses_prompt`, which calls it (`ai_prompts.py` would
  have passed 900 lines). The opponent argument is `opponent: Any`, as the sideboard
  builder's: None for every opponent, a string for an archetype group, a sequence for
  exact names. `TooFewLosses` is a ValueError ("needs 3 losses"); the route answers 422
  `too_few_losses`.
- It reads all of the deck's games, not the page's filters (as the sideboard plan does).
  Against one opponent deck it reads the matchup page's scopes (`_matchup_scopes`) and
  constructed games only; a group with no name among the deck's games is a LookupError
  (400).
- Each loss reads as the coach report's `loss_games` row: `coach_report._loss_rows` is
  called on the picked ids. Spells by first turn come from the printed `cast` rows
  (`_timeline_card_turns`); an older game without them lists its played nonland cards
  without turns. Their key cards are their nonland `game_card_summary` cards by plays.
  Free text also includes each loss's ending (`outcome_reason`), scrubbed and checked
  with the rest.
- Cut levels 0 to 3 (`ai_losses.MAX_CUT_LEVEL`, not the game's 6): fewer life points and
  spells; the final life only, 5 spells and notes cut to 300 characters; no spell lists,
  3 of their cards and notes cut to 160.
- Measured on the real 1,362-game copy (82 decks with 3 or more losses, every
  opponent): 10 losses median about 720 tokens, the largest 1,670; 20 losses the largest
  3,140. At a 4,096 local context all fit (3 at cut level 2).
- The statement test counts statements with a trace callback on every connection: the
  same count for 5 and 20 losses, and once the background pass has stored the games'
  `game_derived` rows, under 12 that read data (pragmas and schema lookups aside). Before
  that pass the reused readers compute colours and draw quality live, a few statements
  more, still the same for any `n`.
- Reply check: an unknown letter is dropped and listed; a kind outside the four becomes
  null (the card shows no kind tag) instead of dropping the pattern; at most 5 patterns
  (the system message asks for 4) and 3 next steps.
- Routes: `{kind: "losses", deck, n?, group? | opponent_deck?}`, `n` 5, 10 or 20 (10 when
  left out, 400 otherwise). Saved under `own_deck` and `opponent` = the opponent key
  (the group as asked, the exact name, several joined " / "; NULL for every opponent).
  `GET /api/ai-review?kind=losses&deck=[&group= | &opponent_deck=]` answers the reviews,
  `loss_count` and `record` over the games in scope, and `loss_games` (the coach report's
  rows of the losses the newest reviews read, by game id: the strip reads current data,
  never the model). The estimate adds `losses` (`n`, `losses_sent`, `losses_total`,
  `games`, `wins`) and `opponent`; the status job carries `deck` and `opponent`.
- UI: the component is `LossesReviewSection.tsx`, not `LossesReview.tsx`: macOS's file
  system does not tell `LossesReview` from `lossesReview` (the pure module the plan names),
  and TypeScript refuses two imports that differ only in case. With it
  `useLossesReview.ts`. The deck page's "one opponent deck" choices are archetype groups
  (as the Matchups grid groups them) with 3 or more losses in the page's Matchups rows,
  most losses first (`lossOpponents`; exact names from a tracker without groups). The
  matchup page shows the section on the Overview tab only when the filters name your
  deck, after "Your decks / What they played" and before Latest games. Neither page has a
  sidebar entry for it.
- Departures from the mock-up: the selects and Look again sit in the section header only
  once a review is saved; before that they sit under the cost line with ✦ Get a second
  opinion. The saved line reads "The 10 newest of 19 losses, as short summaries. Point at
  a pattern to light up its games. Looking again: <cost> (about N tokens to <provider>,
  <model>). What is sent". The lands chart's top is worked out from the games (an even
  number), not a fixed 14. The strip is ten cards a row (twenty losses wrap to two rows)
  and fills by width under 1,100 px. A note under the answer says it was read from
  summaries and lists what the check left out. The first pattern with games is lit when
  the answer opens, as in the mock.
- Coach report (5.3): for one deck, while Losses review is on, `losses_review_available`
  (1, else left out) and, with `reviews=1`, `losses_review` (the deck's newest losses
  review against every opponent, `ai_reviews.latest_losses`, scrubbed with the names of
  the losses it read, its losses by letter). Every existing payload is unchanged when
  there is none. The dialog's Saved second opinions box shows when either kind is there;
  the PDF prints the losses review first on the Second opinions page and as page 1's
  teaser when no game review is included.
- Not checked: a real provider with a real key; Windows; a local model.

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
- The per-loss fields match the coach report's `loss_games` rows for the same games.
- An unknown letter in a pattern is dropped.
- No display names appear.
- Statement count is bounded: patch `sqlite3.Connection.execute` to count calls; it stays
  under 12 for `n=20`.

### 5.2 Losses section on the deck and matchup pages

**Files.**

- New: `ui/src/ai/LossesReview.tsx`.
- New: `ui/src/ai/lossesReview.ts`, pure: `patternGames(reply)`, `lossCards(scope,
  lossGames)`.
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
| 1. Coach report (built) | 5 |
| 2. Provider layer, AI settings, price lookup, usage | 7 |
| 3. Game review | 7 |
| 4. Sideboard plan | 4 |
| 5. Losses review | 3 |
| 6. Docs and validation | 2 |
| **Total** | **28** |
