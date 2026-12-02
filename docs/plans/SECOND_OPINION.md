# Second Opinion

Design for the AI review features and the coach report. Status: stage 1 (the coach report), stage 2 (AI settings, the provider layer, prices and the usage log), stage 3 (the game review), stage 4 (the sideboard plan) and stage 5 (the losses review) built. The
task-by-task build plan is [SECOND_OPINION_PLAN.md](SECOND_OPINION_PLAN.md).

## What it is

Four things:

- **Game review.** An AI opinion on one finished game, a win or a loss. It is asked for from
  Game Detail and can take an optional question ("Should I have kept this hand?"). The
  answer pins each point to a turn, with links to that turn in the timeline and in the
  replay. It is saved with the game.
- **Sideboard plan.** On a matchup's Sideboard guide tab, the AI suggests cards in and cards
  out for one of the player's decks against that opponent archetype. One click saves the
  suggestion as the player's plan, which the overlay already shows between Best-of-3 games.
- **Losses review.** The player's last N losses with one deck (N = 10 by default; 5 and 20
  are offered), read together to answer "what keeps going wrong". It lives on the deck page
  and on the matchup page.
- **Coach report.** A PDF made in the browser for a deck and a period: summary, matchups,
  losses with the player's notes and tags, and optionally the saved AI answers. It needs no
  AI and works with every AI switch off.

The first three use the provider the user already sets up for Deck AI. That is their own key
(OpenAI, Anthropic, Google, xAI) or a model on their own computer (Ollama, LM Studio).

## Rules

- **No Tapps server and no account.** One request goes from this computer to the provider
  the user picked, and only on a click. Deck AI's automatic naming call is unchanged.
- **No player names are sent**, neither the user's nor the opponent's. The scrub fails
  closed: if a name is still in the prompt, nothing is sent.
- **One switch turns off all AI** (Settings → AI). Each AI feature also has its own switch.
- **Every answer is labelled as an opinion**, written from the game log. It cannot see the
  opponent's hand, either library, or the player's reasons, and it can misread a card.
- **Cost is shown before each click and after each answer**, always as "about". A local
  model shows "Free, runs on this computer".
- **Calls never block the tracker or the dashboard handler.** A request runs as a background
  job, one at a time, and can be cancelled.

The AI invariant in AGENTS.md (Tracker Invariants) becomes:

> AI calls happen only while Settings → AI is on, and are of two kinds; nothing else calls an
> AI provider.
>
> **Automatic (Deck AI):** at most ONE identification job per game, only after the game
> completes, only for tracked matches, only while Deck AI is on, always on a background
> thread. Normally one request; the OpenAI token-starvation retry is the sole exception.
> Keep it cheap.
>
> **User-started (Second Opinion):** only from a click while that feature's switch is on.
> One request per click (plus the same retry), never queued, repeated or retried on its own.
> One job at a time on a background job thread, never on the tracker thread or the dashboard
> handler. No player names in what is sent (`name_scrub`, failing closed). The provider,
> size and estimated cost are shown before the click, and the reported usage is logged after.

The deck-names download invariant ("The tracker fetches exactly one URL") is unchanged.
The price lookup is a new, separate and optional fetch of public price data, with its own
invariant (see Cost → Price lookup).

## Settings: the AI group

A new `SettingsGroup` **AI** sits after Features:

1. **The master card.** "AI in Tapps Tracker", with a `FeatureSwitch`. Off means:
   - no AI buttons or sections anywhere;
   - no automatic deck naming;
   - every AI route answers 403.

   The key and the saved answers are kept. On the card's right is the monthly total, for
   example "This month: about 2¢ · 38 requests: 31 deck names, 7 second opinions", with
   "See requests".
2. **AI provider.** The provider, key, model and local-address form, moved out of today's
   Deck AI card. It also holds:
   - a model table: price per million tokens (in / out) and "a typical game review: about
     N¢";
   - one line on where the prices come from: "Prices from models.dev (or LiteLLM's public
     list), looked up when you pick a model; last looked up <date>";
   - Local model context (4,096 / 8,192 / 16,384 / 32,768) and Wait for a local model (2 /
     5 / 10 / 20 minutes).
3. **Sub-feature cards.** Each has its own switch and a saved-answer count with Delete:
   - **Deck AI**: automatic naming after each game; keeps each user's current state;
   - **Game review**: on by default;
   - **Sideboard plan**: on by default;
   - **Losses review**: on by default.

While the master switch is off, the cards under it are greyed out and cannot be changed.

Deck naming from the published file is not AI and stays in Features. The coach report is
not AI either; only its "include saved second opinions" option follows the switches.

### `settings.json`

The provider and Deck AI keys stay in `deck_ai`, as today, so nothing migrates:

```json
"deck_ai": { "DECK_LLM_ENABLED": false, "DECK_LLM_PROVIDER": "openai", "…": "…" },
"ai": { "enabled": true, "game_review": true, "sideboard_plan": true, "losses_review": true,
        "local_context_tokens": 4096, "local_timeout_seconds": 600 }
```

- A missing section or key reads as its default. AI is on by default, new installs
  included; a provider still has to be set up before anything is sent.
- **Deck AI's effective state** is `ai.enabled AND DECK_LLM_ENABLED`, checked inside
  `deck_llm.is_deck_llm_enabled()`.
- **A sub-feature's effective state** is `ai.enabled AND ai.<feature>`.

### Restore defaults

Restore defaults:

- puts the three review switches back on and Deck AI off (as today);
- puts context and wait back to 4,096 tokens and 600 s.

It does not touch the master switch: turning AI off is a consent choice, like the key. It
also does not touch the key, the provider, the models, the local addresses, the saved
answers or the usage log.

### What each page shows

| Case | Game page | Sideboard guide | Deck and matchup pages | Coach dialog | After a game |
| --- | --- | --- | --- | --- | --- |
| AI off | no section | no Suggest button | no losses section | no AI option | no deck-naming call |
| AI on, that feature off | its section or button gone | its section or button gone | its section or button gone | option without that kind | as Deck AI says |
| AI on, feature on, no provider | "Set up a provider" state linking to Settings → AI | the same | the same | option only if any answers are saved | Deck AI shows "No API key" |
| AI on, feature on, provider ready | the feature, with its cost line | the feature, with its cost line | the feature, with its cost line | option | as Deck AI says |

A switched-off feature's saved answers stay in the database. They are hidden, and its routes
answer 403.

## The features

### Game review (Game Detail)

**Where.** A **Second Opinion** section under the metric cards, above Notes & Tags.

**Before the first answer:**

- a question box;
- the **Get a second opinion** button;
- a cost line, for example "About 0.1¢, at most 0.3¢. Sends this game's log, about 3,700
  tokens, to OpenAI (gpt-6-luna), billed to your key. Never your name or your opponent's.
  *What is sent*". The link shows the exact prompt.

**A saved answer** has two views, remembered in `tapps.secondOpinion.view`:

- **Key moments** (the default):
  - a verdict card;
  - the answer to the question, with the kept and mulliganed hands as card images when the
    question is about the opener;
  - a life-by-turn chart with numbered pins;
  - one card per moment, holding: a turn chip, the key card's art, a tag (good, mistake,
    unclear or unlucky), the real log lines of that turn (from `game_events`, never written
    by the model), the model's text, "Show in timeline" and "Replay turn N";
  - a side column with takeaways, "What it could not see" and the ask box.
- **Written**: the same content as prose, with linked turn chips.

**Replay links** use the existing deep link,
`replayRouteHash(gameId, { row, returnHash })`. Here `row` is the `game_events.id` of turn
N's header row.

**The header** shows the save date and the actual cost.

**Older answers** are kept under "Earlier (n)".

### Sideboard plan (Sideboard guide tab)

**Where:**

- in the plan's empty state, **✦ Suggest a plan** sits beside "Start from your last match"
  and "Start empty";
- once a plan exists, the button is "Suggest changes".

**The Suggested plan card:**

- a confidence line from the evidence, not from the model ("Low: 1 match, 2 games, 22 of
  their cards seen");
- In and Out columns, each line with art, count, cost and a reason;
- "60 cards after swaps";
- a comparison with the player's last swaps;
- "Watch for" chips;
- the cost;
- **Use as my plan**, **Edit first** and **Ask again**.

**Use as my plan** posts to the existing `POST /api/sideboard-plans`, with the note
"Suggested by AI, <date>".

**The server checks the reply.**

- Cards brought in must be in the sideboard.
- Cards taken out must be in the main deck.
- A card never moves more copies than the list holds.
- Failed lines are dropped and listed.
- An unbalanced total is shown as it is, not fixed.

### Losses review (deck page; matchup page)

**Where:**

- on the deck page, after Matchups;
- on the matchup page's Overview tab, for the deck in `deck=`.

It needs 3 or more losses. Its controls are Last 5 / 10 / 20 losses (10 by default) and
Every opponent / one opponent deck.

**The answer shows:**

- a strip of loss cards lettered A, B, C…;
- the verdict;
- pattern cards with game letters, which light up their games in the strip;
- a luck card with a lands-seen vs expected chart;
- next steps;
- the cost before the click and after the answer.

### Coach report (deck page and All Games)

**The `DeckModal` dialog** offers:

- **Deck**, or all decks.
- **Period**: 7 / 30 / 90 days, All, or From–To (calendar days).
- **Include**:
  - summary and matchups;
  - losses with notes and tags (all of them, or only those with notes);
  - each loss's turn table;
  - saved second opinions (only while AI and that feature are on, and only if any exist).
- **Hide opponents' names**: on every time the dialog opens; it also scrubs notes.
- **Show my name as \<nickname\>**: optional.
- **Light or Dark.**
- **Download PDF.**

**Page 1:**

- six tiles: Record, Ranked, On the play, On the draw, Mana (flood · screw games), Game
  length;
- "What stands out": three computed lines, no AI;
- matchups;
- a draw-quality paragraph;
- losses with notes;
- the first saved opinion, marked AI;
- the 10 newest losses.

**Page 2** lists every loss. **Optional pages** hold the turn tables and the saved opinions
in full.

**There are no links in the PDF**, because the dashboard listens on 127.0.0.1 only. The
report cites dates and turns instead.

## Data sent, and the scrub

**A game review sends:**

- format, Bo3 game number, play or draw, result, the end turn and reason, and the final
  life;
- the user's deck name and the opponent deck's shown name, labelled "a name from the
  tracker, not certain";
- the submitted main deck and sideboard, and the swaps when this is game 2 or 3;
- mulligans, each hand, the kept hand, the bottomed cards, and the draws by turn;
- draw quality (`draw_quality.py`): lands seen against expected, the longest run, and the
  flood / screw / land-streak flags;
- the opponent's cards seen, with their turns;
- the printed log (`game_events.visible = 1`) by turn, with life totals, cut to the budget;
- card rules text from Arena's local card database for the cards in the game, with Arena's
  `{oT}` symbols rewritten to `{T}`;
- the note and tags, scrubbed;
- the question.

**A losses review** sends one short summary per loss:

- opponent deck and its colours;
- play or draw, and mulligans;
- the end turn and reason, the final life, and life every few turns;
- lands seen against expected, with the flags;
- the user's spells by the turn they were first cast;
- the opponent's key cards;
- the note and tags.

**A sideboard plan** sends:

- the newest registered main deck and sideboard;
- the opponent's cards seen across the matchup;
- the Bo3 record;
- earlier swaps and their results;
- card text.

**Never sent:** player names, account or deck ids, game ids, file paths, raw payloads.

**Names in the log.** Printed rows name the actors "You" and "Opponent". A display name can
still appear by chance inside card rules text, as a substring (a three-letter name inside
"…you gain 1 life"), never as a whole word. Notes are free text and can contain names.

**The scrub.** `name_scrub.py` ports `ui/src/share/names.ts`'s rule to Python:

- NFC normalisation;
- apostrophe forms and runs of whitespace;
- case, including the Turkish İ and ı;
- whole words plus possessives in spaced scripts, and anywhere in unspaced scripts;
- `[card]` brackets, links and the product name are never altered.

The opponent's name becomes "Opponent" and the user's becomes "You".

**What is checked before sending.** The prompt is assembled from structured fields, and no
player name is ever inserted:

- actors are written "You" and "Opponent";
- card names in brackets come from the card table and decklists, never from a display
  name;
- log lines are the tracker's own text.

The free-text parts are the note, the tags, the question and the two deck names (a player
can type a deck name or a rename). They are scrubbed, then checked with
`name_scrub.find_names`. If a name survives, nothing is sent.

`find_names` skips brackets, links and the product name, as `scrub` does. So a player name
that is a word of the product name ("Tapps") is never matched and can pass through a note.
This is a known limit, stated in the reference guide.

Both rules read one shared fixture, `tests/fixtures/name_rule_cases.json`. The coach report
uses the same scrub when names are hidden.

## Prompts and replies

**System prompts** are short, for small models. Each one says:

- use only what the record shows, and say when hidden information matters;
- cite a turn for every claim;
- read the card text given, not memory;
- give two or three turning moments, and praise good plays;
- say "maybe" when unsure;
- answer the question first.

**Replies are JSON only.**

- Game: `{verdict, answer, moments:[{turn, title, what_happened, assessment, advice}],
  takeaways, confidence, limits}`.
- Losses: `{summary, patterns:[{title, games, explanation, kind, advice}], luck_note,
  next_steps, confidence}`.
- Sideboard: `{summary, in:[{card, count, why}], out:[…], on_play_vs_draw, watch_for,
  confidence}`.

**Parsing:**

1. strip `<think>` blocks;
2. strip code fences;
3. take the first `{` through the matching last `}`;
4. `json.loads`;
5. validate.

**Validation:**

- turns must fall from 1 to the game's total turns;
- an assessment outside the list becomes "unclear";
- a moment naming a card that is not in the game is dropped;
- at most 6 moments and 3 takeaways.

**When the reply is not JSON** but is text, it is stored as `plain` and shown as written,
with "turn N" linked.

**When the reply is empty**, an unclosed `<think>` block, or an error, nothing is stored.

**There is no automatic retry.**

## Local models and budgets

**Local servers** often load a model with a 4,096-token context. Requests are built to fit
the **Local model context** setting, minus a 1,000-token reply reserve and the system prompt.

**Game prompts are cut in this order** until they fit:

1. Drop plain "[resolved]" lines. Inside log lines, replace rules text with "[Card] ability".
2. Drop the opponent's "drew a card" lines, and merge repeated lines.
3. In the card text, drop mana-only lands and cards seen only in a mulligan.
4. Turn the middle turns into one line each. Keep the first 4 turns, the last 6, and any turn
   where either life total moved by 5 or more.
5. Keep card text only for the opponent's cards and the cards the user cast.
6. Drop "draws by turn".
7. If it still does not fit, refuse with "Too long for this model".

| Request | Cloud input budget | Local input (4k context) | Reply cap |
| --- | --- | --- | --- |
| Game | 12,000 tokens | about 2,600 | 1,500 cloud / 1,000 local |
| Losses | 6,000 | about 2,600 | 1,000 |
| Sideboard | 6,000 | about 2,600 | 800 |

**Measured** on a real 1,362-game history, at about 3.8 characters per token:

| Request | Characters | About tokens |
| --- | --- | --- |
| Short loss (9 turns) | 6,541 | 1,700 |
| Median loss (14 turns) | 10,150 | 2,670 |
| Longest loss (21 turns) | 26,885 | 7,080 (5,450 at cut level 2) |
| Losses review, 10 losses | 6,859 | 1,810 |
| Sideboard plan | 9,501 | 2,500 |

**Timeouts:**

- reviews on a cloud provider: 120 s;
- local: from the setting, 600 s by default.

**Streaming** is used on the OpenAI-style path, which covers OpenAI, Grok, Ollama and LM
Studio.

**Cancel** closes the connection.

**Local quality is untested.** Before release, test:

1. Ollama with Llama 3.1 8B, Qwen3 8B and Gemma 3. LM Studio with its "Require API key"
   option on.
2. Whether Ollama's `/v1` endpoint silently truncates prompts above its context, and whether
   `options.num_ctx` on `/api/chat` is needed.
3. The JSON success rate over 10 games for each model.
4. How accurate the moments are.
5. The total time on an M-series Mac and on a mid-range Windows PC.
6. Thinking models: is there an answer left within the reply cap after `<think>` is
   stripped?
7. Cancel stops the server's generation.
8. A second click while a job runs is refused.

## Cost

### Prices

Verified on 1 December 2026, per million tokens, standard tier:

| Provider | Default model | Input | Output | Notes |
| --- | --- | --- | --- | --- |
| OpenAI | gpt-6-luna | $0.10 | $0.50 | Reasoning-class: hidden reasoning is billed as output. |
| Anthropic | claude-haiku-5-5 | $0.10 | $0.50 | Prompts up to 100,000 tokens. |
| Google | gemini-3.5-flash-lite | $0.30 | $2.50 | The output price includes thinking tokens. A free tier exists. |
| xAI | grok-4.20-0309-non-reasoning | $1.25 | $2.50 | Prompts under 200,000 tokens. |

Only xAI's model list returns prices: `GET /v1/models` and `GET /v1/language-models` give
`prompt_text_token_price`, `completion_text_token_price` and
`cached_prompt_text_token_price`, in USD cents per 100 million tokens. The OpenAI, Anthropic
and Gemini model lists have no price fields.

### Price lookup

Nobody maintains a price file. The app looks prices up itself from public, community-kept
lists, only for the models it needs:

1. **xAI's model list**, when Settings loads it: Grok prices in USD cents per 100 million
   tokens.
2. **models.dev**, `https://models.dev/api.json` (about 6.7 MB). Providers are top-level
   keys (`openai`, `anthropic`, `google`, `xai`). Each has `models[<id>].cost.input` and
   `.output` in dollars per million tokens, plus `cache_read` and `tiers` by context size.
3. **LiteLLM's list**,
   `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`
   (about 5.3 MB). Used when models.dev fails or lacks the model. Keys are model ids, some
   prefixed (`xai/`, `gemini/`). `input_cost_per_token` and `output_cost_per_token` are in
   dollars per token.

On 1 December 2026 both lists held the four default models, at the prices above.

**When a lookup runs:**

- on a model pick or save in Settings;
- when the AI section opens;
- otherwise at most once a day.

It runs only while the master AI switch is on and a cloud provider is chosen. Without that
provider's key, only the player's own pick in the Settings form looks a price up (an
install that never set AI up downloads nothing). It always
runs on a daemon thread, never on a request's thread and never in the tracker loop.
`MTGA_TRACKER_DISABLE_UPDATES=1` stops it. There is no separate price switch: the master
switch already stops it.

**How the lists are read:**

- Stream-parsed (`ijson`), up to a 16 MB cap.
- Only the needed providers or keys are read.
- A price must be a number from 0 to 1,000 per million, or it counts as no price.
- Nothing is sent but the request.
- A failed lookup keeps the last cache and is never an error on a page.

**The cache.** `<data dir>/ai_prices/prices.json` holds only the configured models and the
models in the last loaded model list (at most 200), each with its source and lookup date.
The large files are never kept.

**Matching.** A model id matches exactly, or with a trailing date stripped (`-2026-11-03`
or `-20261103`).

**No price found:** the cost line shows tokens only, with the provider's pricing link.

**The lookup invariant.** This is a new, separate and optional fetch of public price data.
The deck-names invariant ("The tracker fetches exactly one URL") is unchanged. New text for
AGENTS.md:

> The AI price lookup fetches only `MODELS_DEV_URL` and, when that fails or lacks a model,
> `LITELLM_URL`: public price lists, read on a daemon thread when a model is picked or
> saved, when Settings' AI section opens, or at most daily. It runs only while Settings →
> AI is on, a cloud provider is chosen, and `MTGA_TRACKER_DISABLE_UPDATES` is not set.
> Without that provider's key nothing is fetched except on the player's own pick in the
> Settings form. It
> sends nothing but the request and keeps only the prices of the models in use.

### Estimates

```
cost ≈ input_tokens × input_price + expected_output × output_price
```

Prices are per million tokens.

- **`input_tokens`.** The real prompt's characters ÷ characters-per-token. That ratio starts
  at 3.8. After 5 requests with a model, it becomes the median of `input_chars /
  input_tokens` from the usage log.
- **`expected_output`.** The median logged output for that kind and model. Without history:
  800 for a game, 600 for losses, 500 for a sideboard plan.
- **Reasoning models** add the median logged reasoning tokens (600 without history).
- **"At most"** is `input × in + (max_tokens + 4,000) × out`, plus the input again: the reply
  cap and one token-starvation retry are the most a provider can bill.

**Display:**

- every figure is "about";
- under 0.1¢: "under 0.1¢";
- under 1¢: one decimal;
- under $1: whole cents;
- otherwise: dollars with two decimals;
- "at most" is shown only for reasoning models;
- local: "Free, runs on this computer";
- Gemini adds "Free if your Google key has no billing";
- a model with no price found shows tokens only, with the provider's pricing link.

### Usage

Each request logs the provider's own counts:

- **OpenAI-style:** `usage.prompt_tokens`, `usage.completion_tokens` and
  `completion_tokens_details.reasoning_tokens`.
- **Anthropic:** `usage.input_tokens` and `usage.output_tokens`.
- **Gemini:** `usageMetadata.promptTokenCount`, `candidatesTokenCount` and
  `thoughtsTokenCount`.

When no count is reported, the estimate is logged and marked "estimated".

Deck AI's automatic calls are logged too, so the monthly total covers the whole bill. A
saved answer shows "cost about 0.1¢ (OpenAI counted 3,512 tokens in, 1,684 out)".

## Storage

Migration 45, also in the schema baseline:

```sql
CREATE TABLE IF NOT EXISTS ai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,              -- 'deck_name' | 'game' | 'losses' | 'sideboard'
    provider TEXT NOT NULL, model TEXT NOT NULL, local INTEGER NOT NULL,
    input_chars INTEGER, input_tokens INTEGER, output_tokens INTEGER,
    reasoning_tokens INTEGER, cached_tokens INTEGER,
    reported INTEGER NOT NULL,       -- 1 = provider's count, 0 = local estimate
    input_price REAL, output_price REAL,   -- per million, as used; NULL = no price
    cost_usd REAL,                   -- NULL when local or unpriced
    ok INTEGER NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at);

CREATE TABLE IF NOT EXISTS ai_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,              -- 'game' | 'losses' | 'sideboard'
    game_id TEXT, own_deck TEXT, own_deck_id TEXT, opponent TEXT COLLATE NOCASE,
    question TEXT, provider TEXT NOT NULL, model TEXT NOT NULL,
    prompt_version INTEGER NOT NULL, input_chars INTEGER, cut_level INTEGER,
    status TEXT NOT NULL,            -- 'structured' | 'plain'
    reply_json TEXT, reply_text TEXT NOT NULL, scope_json TEXT,
    usage_id INTEGER, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_reviews_game ON ai_reviews(game_id);
CREATE INDEX IF NOT EXISTS idx_ai_reviews_deck ON ai_reviews(kind, own_deck, opponent);
```

**Reset and backups:**

- `ai_reviews` goes in `RESET_TABLES`: the answers describe games that a reset deletes.
- `ai_usage` goes in `RESET_KEPT_TABLES`: it is a spending log, and a reset must not hide
  money already spent.
- Both tables go in `MERGE_SKIP_TABLES`. `merge_reviews` adds the backup's answers by
  `(kind, game_id, own_deck, opponent, created_at, model)`. Usage is not merged.
- The dashboard never migrates. Readers check that the tables exist, and writes answer 409
  `NOT_READY` without them.
- Writes go under `game_derived.WRITE_LOCK`, with `BEGIN IMMEDIATE`.

## Endpoints

Every AI route answers 403 while the master switch or that kind's switch is off.

POST routes take local-origin JSON only (403 otherwise), up to 64 KB (400 beyond). They
answer 409 `NOT_READY` without the tables, and 503 when the database stays busy.

| Route | Answer |
| --- | --- |
| `GET /api/ai-review/status` | `{enabled, features, provider_ready, provider_missing, provider, model, local, context_tokens, timeout_seconds, job}` |
| `GET /api/ai-review?kind=game&game_id=` (also `kind=losses&deck=[&opponent=]`, `kind=sideboard&deck=&group=`) | `{ready, reviews}`, newest first |
| `POST /api/ai-review/estimate` | `{input_tokens, input_chars, cut_level, cut_text, fits, provider, model, local, cost}`. Makes no network call. |
| `POST /api/ai-review/preview` | `{text}`: exactly what would be sent |
| `POST /api/ai-review/start` | 202 `{job}`. Errors: 409 `busy`, 409 `no_provider`, 409 `NOT_READY`, 422 `too_long`, 400. |
| `GET /api/ai-review/job?id=` | `{state, step, elapsed, tokens_sent, review?, error?}` |
| `POST /api/ai-review/cancel` | Ends the job as `cancelled`; nothing is stored |
| `POST /api/ai-review/remove` | `{id}`, `{kind}` or `{all: true}` |
| `GET /api/ai-usage?month=YYYY-MM` | `{month, requests, by_kind, cost_usd, unpriced, rows}` |
| `POST /api/settings/ai` | Any subset of the `ai` section's keys |
| `GET /api/coach-report?deck=&format=&days=&since=&until=&hide_names=&reviews=` | The report data, read-only |

**Jobs** follow `collection_api.py`'s single-job pattern:

- one job at a time, on a daemon thread;
- progress is reported in a `step` field;
- `job_running()` feeds `updater_gate.busy_reasons`, which blocks automatic installs only.

**The page** polls every 1.5 s while it is visible, and reattaches to a running job when it
loads.

## Limits

**What the data cannot show:**

- the opponent's hand;
- the order of either library;
- the player's reasons;
- the full board. Whether a creature is tapped has to be inferred from attacks and
  vigilance.

**What models get wrong:**

- card rules. This is why card text is sent.
- sequencing and mana claims;
- invented cards;
- combat math.

Validation removes the worst of these. The UI says the answer is an opinion.

**Not built in this version:** a view of the hand on each turn (it could be rebuilt from the
replay stream), and any coach or marketplace integration.
