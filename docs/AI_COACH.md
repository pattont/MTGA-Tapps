# AI Coach

What the AI Coach's features and the deck report do, what they send, what they cost, and
how their answers are checked and stored. Everything here is described from the code as
built. The one piece of work left, testing local models, is listed at the end
([Local-model validation: not run yet](#local-model-validation-not-run-yet)) and tracked
in [the plans index](plans/INDEX.md).

## Coach reviews and reports

- **[Match review](#best-of-3-match-review).** Review a finished Best-of-3 from any of its games.

- **Game review.** An AI opinion on one finished game, a win or a loss. It lives in Game
  Detail's **AI Coach and Review** section (the sidebar's **Coach & Review**), just above the
  Timeline. The **AI Coach** appears first, followed by **Review**
  (what decided it, your note, and the game's bookmarks folded into one
  **Bookmarks (N)** line that opens their list). Write a question of up to 600 characters or
  choose one under **Example questions**. You can edit it before asking. The examples ask
  the coach to judge a play using only the cards and information you had seen by that
  point in the turn. The coach still receives the game log, including later turns.
  A blank question asks for a general review. **Example questions** and
  **Review options** start closed in both views. Review options summarizes
  the current choices. **Notes and reasons** starts on **Private**. Choose
  **Share** to add the game note and selected win or loss reasons.
  **Replay bookmarks** starts **Off**. **Turns only** identifies marked turns
  for the Coach to focus on. **Turns + notes** also shares bookmark text.
  **What is sent** previews both messages. A failed note save blocks both preview and send.
  The answer leads with your question when present, then a verdict with evidence coverage,
  decision links and a takeaway. **Add to my note** appends a takeaway once, up to the
  note's 4,000 character limit. When a review has key moments, **Show the full answer** opens
  additional takeaways and the Key moments and Written views. Otherwise all takeaways
  appear together. **Review notes** holds any game-specific caveat and reasons for
  omitted moments. **Earlier answers** opens the saved history separately.
  New reviews can highlight the **Best decision** and **Biggest mistake**.
  Select either to open the exact decision, including from a folded review.
  Select a life chart marker to focus the moment. **View evidence** shows matching log lines and recorded observations.
  The note saves on its own (when the box loses focus
  with a change, before asking, when a takeaway is added, and as the page is left), with a
  quiet "Saved" under it; there is no Save button. With AI or Game review off the
  section is **Notes & Reasons** without a separate **Review** heading.
  Replay shows the newest saved review's key moments as blue markers above
  the timeline while Game review is on. Hover or focus for a preview of
  the advice, and click to jump to a matching event or the start of the turn. Moments on the
  same turn share a marker. Replay Options remembers whether to show them
  in this browser. They stay out of exported videos. Replay reads the saved
  answer locally and never asks a provider for a review.
- **AI sideboard plan.** On an opponent deck's page, **Sideboard guide** tab: **✦ Suggest a
  plan** (no plan yet) or **✦ Suggest changes** (a plan exists) asks for cards in and out
  for one of your decks against that opponent deck. The footer shows the estimate and
  lets you opt in to sharing a saved note. **What is sent** previews the request.
  Nothing becomes your plan until you
  click **Use as my plan** (or save it from the editor after **Edit first**). The tab's
  details are in the [sideboard guide reference](SIDEBOARD_GUIDE.md#the-ai-suggestion).
- **Losses review.** Your last 5, 10 or 20 losses with one deck, read together to answer
  "what keeps going wrong". It lives on the deck page after Matchups (**AI Coach on
  your losses**, against every opponent or one opponent deck), and on a matchup page's
  Overview tab when the page's filters name your deck (**AI Coach on your losses to
  <name>**, against that opponent deck only). It needs 3 or more losses in scope; with
  fewer the section is not shown.
- **Deck Report.** A PDF made in the browser for a deck (or all decks) and a period, from
  the **PDF** tab of a deck page's **Share** and the **Deck Report** button on All Games. It
  uses no AI and works with every AI switch off. Only its **Saved AI Coach answers** option
  follows the AI switches (see [The deck report](#the-deck-report)).
- **The game report.** Game Detail's **Share → PDF** prints a game's saved AI Coach answer
  on a page of its own when the game has one (see
  [The game report](#the-game-report)).

The four Coach reviews use the provider set up in Settings → AI → **AI provider**: your own key
(OpenAI, Anthropic, Google or xAI) or a model on your computer (Ollama or LM Studio).
There is no Tapps server and no account: each request goes from this computer to the
provider you picked, and only when you click.

## Best-of-3 match review

**Entire match** opens by default in Game Detail and Review → Game details
when the match has a result and at least two consecutive completed games
starting at Game 1. **This game** keeps its own question and saved answers.
A single game or an incomplete record uses game review. Each scope has its
own Settings → AI switch. Viewing, switching and exporting never ask a provider.

**Full log** is selected each time you open the match. It includes the
submitted lists, swaps, openers, draws, mana, public actions, outcomes,
replay observations and available shared card rules. Both log choices cover
every game in one request. Compare their estimates beside the review button.
**What is sent** previews the selected request. Expand **Example questions**
for editable prompts. **Review options** explains matchup history and lets you
share notes and selected win or loss reasons from every game in the match.
Choosing **Private** still includes the gameplay from every game. Bookmark
sharing has its own setting. Match pricing and usage are tracked separately.
The log selector stays in place while estimates update. Preview and submission
wait for the current estimate. Restart a tracker that still offers only the
older automatic log length before requesting a match review.

Choose **Shorter log** to reduce input tokens. It keeps key replay events
and sideboard rules, trims routine log lines and may summarize middle turns.
At the smallest setting only focused turns keep detail and rules are omitted.
The panel shows the reduction before sending. Hosted providers may reject a
full match that exceeds their context window. Tapps never resends it automatically.
Local requests must fit the configured context. If neither choice fits, try
**This game** or raise the local context if the model supports it.

The Coach is asked to judge each boarding decision only from information
available at that point, explain each inclusion and cut, and distinguish
good decisions from favorable draws. It sees later games too and may make
mistakes. Check its advice against the displayed swaps. Each cited turn is
checked in its own game. Your actual changes compare consecutive games.
The Coach can recommend keeping the submitted list even when no changes were
made. Suggested alternatives use Game 1 as the base. Each inclusion and cut
needs a reason, available copies and equal totals. If a list is missing or
fails validation, check **Review notes**. Earlier reviews can contain comments
without a verified alternative.

The saved review opens with a match assessment and takeaways. The Coach
can highlight one **Best decision** and one **Biggest mistake** across the
whole match. Selecting one opens its game tab and focuses the decision.
The highlights come from the original request. Earlier answers have no
ranking and opening them costs nothing. Under **Key
decisions**, select a game to see its turns, card art, advice and sideboarding.
The first tab selected is the game you opened. Switching tabs leaves your
notes and the rest of the page on that game. **View evidence** shows the
recorded events for the decision. A timeline link for another game opens its
turn in a new tab. **Why these swaps?** expands the reasons for individual
cards. Teal **Play** and purple **Draw** pills mark advice specific to each
side. When the suggested swaps already match your saved plan, you see one
copy and a confirmation.

**Next time** requires Sideboard plan, a named constructed matchup and a
current list with a sideboard. It includes the newest list and any saved swaps.
**Matchup history** defaults to **On** for eligible match reviews. It adds aggregate evidence from this deck
against the archetype across versions, including this match, frequent opposing
cards, results and common swaps. Card counts include matching Best-of-1 games
and all games from the guide's completed matches, even if some games had
different opponent labels. Each game counts once. The match record and
swaps cover completed Best-of-3 matches only. Turning it off keeps the current list and
saved swaps. The [Sideboard Guide](SIDEBOARD_GUIDE.md#from-a-match-review)
explains saving and replacing a plan. In **Share → PDF → Whole match**, one **AI Coach**
switch controls the saved match review and all saved game reviews. The match
review follows the summary. Each game review follows its game’s first page.

## Settings → AI

The **AI** group sits after Features on the Settings page
(`#/settings?section=settings-ai-group` scrolls to it).

### The master switch

The first card, **AI in Tapps Tracker**, has one switch for every AI feature. Off means:

- no AI section or button on any page (Game Detail, the Review page's Game details, the
  Sideboard guide, the deck and matchup pages), no Saved AI Coach answers option in the Deck Report dialog, and no
  AI Coach switch on Share → PDF;
- no automatic deck naming (Deck AI) after a game;
- every AI Coach route but `GET /api/ai-review/status` answers 403;
- the Settings form asks the provider for nothing, not even its model list
  (`POST /api/settings/deck-ai/models` answers 400);
- no price lookup.

Your key, provider, models, saved answers and the usage log are kept. Deck AI's own switch
is stored apart, so turning AI off and on again leaves Deck AI as it was. A missing `ai`
section or key reads as its default, so AI is on for every install until you turn it off;
a provider still has to be set up before anything is sent.

While the master switch is off, every card under it is greyed out (`aria-disabled`, its
body `inert`) and says "AI is off. Nothing is sent to any AI provider."

### Each feature's switch

Beside the provider card is a column of feature cards, each with its own switch:

- **Deck AI** is off by default. When enabled it asks for a deck name after
  each tracked game with at least three distinct opponent cards seen. It
  sends their names and colors and a list of deck types. This normally takes
  one request. A retry can cost extra.
- **Game review**, **Match review**, **Sideboard plan**, **Losses review**: on by default.

A feature is on only while the master switch and its own switch are both on. Each review
card shows its saved answers ("3 saved game reviews"), this month's requests of that
kind and their cost, and **Delete saved …** behind a confirmation ("The usage log keeps
what they cost").

Turning a feature off hides its section or button and its saved answers; it deletes
nothing. Its routes answer 403 until it is on again.

### What each page shows

| Case | Game Detail | Sideboard guide | Deck and matchup pages | Deck Report dialog | Share → PDF | After a game (Deck AI) |
| --- | --- | --- | --- | --- | --- | --- |
| AI off | no section | no button, no card | no losses section | no Saved AI Coach answers | no AI Coach switch | no request |
| AI on, that feature off | no section | no button, no card | no losses section | no option for that kind | no AI Coach switch | as Deck AI's own switch says |
| Feature on, no provider set up | one sentence on the feature, with **Set up in Settings → AI** | the button links to Settings → AI; the cost line says a provider is needed | the section explains it, with **Set up in Settings → AI** | offered when saved answers exist | offered when a saved answer exists | Deck AI shows a "No API key" tag |
| Feature on, provider ready | the cost line and **✦ Ask the AI Coach** with an optional question | **✦ Suggest a plan** / **✦ Suggest changes** with the cost line | the selects, cost line and **✦ Ask the AI Coach** | offered when saved answers exist | offered when a saved answer exists | as Deck AI's own switch says |
| Hosted spending paused | disabled request button and Settings link | same | same | saved answers available | saved answers available | automatic lookups paused |

The Sideboard guide shows the AI parts only when the deck's newest list has a sideboard.
The losses section shows only with 3 or more losses in scope. "Provider set up" means a
cloud provider with a key, or a local provider with a model chosen.

### Restore defaults

Restore defaults turns Deck AI's own switch off (as before) and, in its "AI" step, puts
the four review switches back on, the local model context back to 4,096 tokens and the
wait back to 600 seconds. It never changes the master switch: turning AI off is a consent
choice, like the key. It also leaves the provider, keys, models, local server addresses,
monthly spending limit, saved answers and the usage log as they are.

### The AI provider card

Start with a low-cost model. You do not need a flagship model for reviews.
After you enter a hosted key, the provider form shows the estimated Deck AI
cost for one game and 100 games with your selected model. The Deck AI card
shows the cost for the saved model, which stays in use until you save.
Adding a key leaves Deck AI off unless you already enabled it. AI Coach
works independently and shows its own estimate when you request a review.

Select the provider that issued your key before pasting it. For Grok,
[xAI's API setup guide](https://docs.x.ai/developers/quickstart) asks you to
fund your console account and generate an API key. Check the console balance
even if you already pay for chat.

The provider, key, model and local server address (moved there from the old Deck AI card),
shared by every AI feature. For a hosted provider it also holds the price table: each
model's price per million tokens (in and out) and about what a typical game review would
cost with it, with a line saying where the prices come from and when they were last looked
up (see [Cost](#cost)). The model in use is first, then the others from the cheapest typical
review up; the table shows as many as fill the card beside the feature cards (six when the
cards stack), and **Show all** lists the rest. A model with no price found shows its size in tokens and a link to
the provider's own model page.

Each provider keeps its own key and model: the Provider list marks a hosted provider
whose key is saved ("· key saved"), and picking another one and saving switches to it
without losing the first. One provider is in use at a time.

**How to get a key**, beside the Provider box, opens a dialog with a tab for each hosted
provider (OpenAI, Anthropic, Google, xAI), on the one picked in the form. Each tab has the
steps (sign in to its API site, add credit, create a key, paste it here), each with a
link, and how the key is paid for: it has its own bill, apart from the provider's chat
subscription. Three rows say which plans come with free monthly API credit and how to
claim it, which plans include no API use, and whether a new key works before any money is
added (only Google's does). The plans are named as of the date they were checked, with a
link to the provider's own page, and no prices or amounts are stated. Every tab is laid
out in the same space, so the dialog keeps one size. The words are in
`ui/src/ai/providerHelp.ts`. For Ollama or LM Studio the pill reads **What to expect** and
opens the local-model notice. In the Provider list a rule separates the hosted providers
from the models on this computer.

### Local-model limits

For Ollama or LM Studio the form also shows:

- **Local model context**: 4,096, 8,192, 16,384 or 32,768 tokens (default 4,096). Requests
  are cut down to fit it (see [Budgets and cut levels](#budgets-and-cut-levels)). It
  tells Tapps what size the server loads the model with; it does not change the server's
  own setting.
- **Wait for a local model**: 2, 5, 10 or 20 minutes (default 10). How long an AI
  Coach request waits for an answer.

Both are saved as they change (`POST /api/settings/ai`).

### Monthly spending limit

The limit is off by default. In **Settings → AI**, choose **Set a monthly limit**.
The field starts at **$10.00**. Edit the amount and choose **Save limit** to
enable it for all hosted keys together. **Remove limit** turns it off again.
Set **$0** to pause hosted requests. Changing keys, switching providers and
restoring defaults keep your limit. Local models, saved answers and provider model lists stay
available.

With a limit enabled, Tapps checks the current local calendar month's recorded cost
in this database before each hosted review or automatic deck lookup. Once that total reaches
the limit, requests pause until the first day of next month or until you
raise the limit above the total. Tapps skips paused deck lookups. It never
queues them for later. If it cannot read the usage log, it pauses hosted
requests until the log is available.

The total is an estimate. A request already sent can take you over the limit.
It includes priced failures when the provider reports usage. Requests without
a known price, missing usage rows and activity outside this database do not
count. Free credits and billing adjustments can also change your actual bill.
Check your provider's own billing controls for account-wide limits.

### The month total and the request list

The master card shows this calendar month's total ("about 2¢", "Free" when every request
ran locally, "No price found", or "Nothing yet") and what it was made of ("38 requests: 31
deck names, 7 AI Coach answers", with counts run locally and without a price).
**See requests** opens a list of the month's requests, newest first (at most 200 shown),
with each one's kind, provider and model, tokens and cost, "(estimated)" where the
provider reported no counts; earlier months can be opened from it. Under the list,
**Check the real bill** links to the usage page of each hosted provider with a request in
the month, and of the provider in use (none for a local model).

### `settings.json`

```json
"deck_ai": { "DECK_LLM_ENABLED": false, "DECK_LLM_PROVIDER": "openai", "…": "…" },
"ai": { "enabled": true, "game_review": true, "match_review": true, "sideboard_plan": true, "losses_review": true,
        "local_context_tokens": 4096, "local_timeout_seconds": 600, "monthly_limit_cents": null }
```

The provider, keys, models and Deck AI's own switch stay in `deck_ai`, so nothing migrated.
An invalid value reads as its default; `POST /api/settings/ai` takes any subset of the
`ai` keys and answers 400 for an unknown key or a bad value.

## What is sent

Each request is one system message (the rules and the reply shape, written for small
models) and one user message (the record). **What is sent**, under every cost line, shows
the exact text of both (`POST /api/ai-review/preview`).

### A game review

- the format, Best-of-1 or game N of a Best-of-3, play or draw, the result with its turn
  and how it ended (the tracker's own words), and both final life totals;
- your deck's name and size, and the opponent deck's shown name and colours, labelled "a
  name from the tracker, not certain";
- the submitted main deck and sideboard with counts (and the commander in Brawl), and in
  game 2 or 3 the changes from the recorded baseline named in the prompt;
- one line with that main deck's mana curve, at every cut level: the nonland cards by mana
  value (7 and up together as "7+", the commander counted), their average, and the lands
  out of every card ("Mana curve (nonland cards by mana value): 1: 11, 2: 11, 3: 11, 4: 3.
  Average 2.17. Lands: 24 of 60 cards."). Costs come from the card table only (Arena's
  local card database, never online); cards with no known cost are left out and counted at
  the end of the line, and with no nonland card of known cost the line is not sent;
- in a Brawl game (either seat has a commander), both commanders ("Commanders: you …,
  opponent …", "not seen" when the opponent's never showed) and one line on Brawl's rules:
  singleton decks in the commander's colours, the commander cast from the command zone for
  {2} more each time, the first mulligan free;
- mulligans, each hand sent back, the kept hand, cards put on the bottom, and the draws by
  turn;
- draw quality from the decklist: lands seen against expected, the longest run of land
  draws, and the flood / mana screw / land streak flags;
- the opponent's cards seen, with the turns they were played or seen;
- the printed log (`game_events` rows with `visible = 1`) by turn, with both life totals
  after each turn. Where recorded, replay facts appear in event order, including
  moves with their sources, targets, blockers, taps, counters, power and toughness.
  An observed cast can distinguish another copy of a card returned to the library.
  No later reveal is used to identify a hidden card earlier in the game. The model is
  asked to evaluate options using only the information available at the time and to
  make assumptions about mana and legal alternatives explicit.
- the rules text, cost and power/toughness of the cards seen in the game (hands, draws,
  cards played, the opponent's cards, cards the log shows cast), from Arena's local card
  database, with Arena's `{oT}` / `{o2oW}` symbols written as `{T}` / `{2}{W}` (basic
  lands left out), and both Brawl commanders' at every cut level;
- your question and, when selected, your note and reasons, bookmark turns and optional
  bookmark text. A note that repeats the question goes only once.

### A sideboard plan

It reads all your games, not the page's filters:

- your deck's name, its format, and the opponent deck's name (the group or the exact
  names asked for) with its colours, labelled "from the tracker, not certain";
- your Best-of-3 record with this deck against it over finished matches (game 1, games 2
  and 3, matches, each on the play and on the draw), with "thin evidence" under 3
  matches;
- your deck's newest registered main deck and sideboard with counts, the main deck ending
  with the same mana curve line as a game review's, at every cut level;
- the opponent deck's cards seen across every constructed game against it, with any of
  your decks (Best-of-1 included). Cards in the main format pool and those seen
  after boarding rank first. The sample distinguishes cards sent from cards seen.
- the swaps you made before, newest first: each finished match's date and result, and
  each later game's result, play or draw, and the cards in and out against game 1;
- your saved plan for this deck and group, when there is one (listed swaps and, by choice, its note).
- the rules text of your nonland main-deck cards, your sideboard and their cards.

### A losses review

Choose all history, the page's dates and format or the latest registered main deck.
Games after sideboarding follow their match's registered list. Against a named opponent
deck only constructed games count. The comparison uses up to the same number of recent
wins from that scope. Only aggregate win counts go to the model. Each measure has
its own denominator. Early casts and land plays need recorded turn boundaries.
Quick games and missing records are flagged and excluded from pattern support.
A header gives your deck's name and record (and the opponent
deck asked for, with your record against it), then "The N most recent losses of M". Under
the deck's name, once, the mana curve line of the deck's newest registered list (the list
the deck report and Copy Arena Deck use, the commander counted in Brawl), headed "Mana
curve of your newest list"; nothing when the deck has no list or no known cost. Each loss
is one short block, lettered A (newest), B, C…:

- its date, format (and game number in a Best-of-3), the opponent deck's name and colours;
  in Brawl the opponent's commander(s) first ("vs … (commander) [colours]; deck …") and a
  line with your commander, and the header then carries the one line on Brawl's rules;
- play or draw and mulligans; the turn it ended, how (the tracker's words) and the final
  life;
- lands seen against expected, with the flags;
- life totals at a few turns;
- your spells by the turn each was first cast (from the printed log; an older game without
  those rows lists the cards played, without turns);
- the opponent's key cards (nonland, by plays);
- the kept cards when available and, by choice, your note and reasons.

### Never sent

Player names (yours and your opponents'), account ids, Arena deck ids, game and match ids,
file paths, raw log payloads and the database itself. Your API key goes only to the
provider it belongs to, as that provider asks for it. Dates are sent where listed above
(each loss, each earlier match's swaps); a game review sends none.

### Names

The prompt is assembled from structured fields, and no player name is inserted:

- actors are written "You" and "Opponent", as the tracker's log already writes them;
- card names come from the card table and decklists, never from a display name;
- figures (life, lands, turns, counts) come from the games.

The **free-text parts** are text the player can type, or that holds names the player
chose:

- game review: your note, your tags, your question, your deck's name and the opponent
  deck's name;
- sideboard plan: your deck's name, the opponent deck's name and your saved plan's note;
- losses review: your deck's name, the opponent deck asked for, and for each loss the
  opponent deck's name, how it ended, the note and the tags.

Each free-text part has its links replaced by "(link)" and its square brackets turned into
parentheses (the name rule never looks inside either, so neither can carry a name past
it), then goes through `name_scrub.scrub` with the display names of the games behind the
prompt: the game's two for a game review, every display name of the games read for a
sideboard plan or a losses review. The opponent's name becomes "Opponent" and yours "you".
Then `name_scrub.find_names` checks the same parts again. If any name is still found,
nothing is sent: the request is refused with `name_left` ("A player's name is still in
<part> after it was taken out; nothing was sent.").

The name rule is the one the Share dialog uses (`ui/src/share/names.ts`, ported to
`name_scrub.py`; both read `tests/fixtures/name_rule_cases.json`): text and name are
composed (NFC), apostrophe forms and runs of whitespace match each other, case is ignored
(with the Turkish İ and ı), a name must be a whole word (with a possessive) in spaced
scripts and matches anywhere in unspaced ones (Chinese, Japanese, Korean, Thai and their
neighbours). The tracker's placeholders for a name Arena never gave, "Opponent" and
"You", are not treated as names; otherwise every note that says "my opponent" would be
refused.

**Known limits**, plainly:

- The product name "Tapps Tracker" (and `@tappstracker`) is never altered. A display name
  that is a word of the product name ("Tapps") is therefore left where it stands inside
  "Tapps Tracker" in a note; anywhere else it is matched and replaced like any name.
- Names shorter than two characters are ignored.
- Only the display names stored for the games behind the request are known. A different
  person named in a note (a friend, a streamer) is sent as written.
- A display name that is an ordinary word ("Gain", "Opt") can also appear in a card's name
  or rules text. That text is the card's, not the player's, and is sent as it is.
- The printed log and the ending of a game review are the tracker's own text and are not
  scrubbed. They name the players only as "You" and "Opponent".

The deck report uses the same rule for notes, reasons and saved answers when it hides names.
The game report uses the share dialog's rule (`ui/src/share/names.ts`) for its saved
AI Coach answer, as it does for the note.

## Cost

Every figure is "about": the provider's own bill is what counts. A local model shows
"Free, runs on this computer".

### Where prices come from

No price file is bundled with the app or kept by anyone. The app looks prices up itself,
only for the models it needs, from public lists:

1. **xAI's own model list**, when the Settings page loads it for Grok: its rows carry
   prices in US cents per 100 million tokens (20,000 is $2.00 per million). These win over
   the public lists.
2. **models.dev** (`https://models.dev/api.json`): providers are top-level keys (OpenAI
   `openai`, Anthropic `anthropic`, Google `google`, xAI `xai`); each model's input and
   output prices per million tokens, its cached-input price and its first context tier.
3. **LiteLLM's list**
   (`https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`),
   for a model models.dev lacks or when models.dev fails: the provider-prefixed key, else
   the bare id when the list says it is that provider's; prices per token, times
   1,000,000.

Both lists are stream-parsed, only the needed entries are read, a list over 16 MB is
refused, and a price must be a number from 0 to 1,000 per million or it counts as no
price. The request sends nothing but itself: a GET with a generic User-Agent
(`TappsTracker (prices)`) and Accept, no query string. A failed lookup keeps the prices
already cached and is never an error on a page.

The cache, `<data dir>/ai_prices/prices.json`, keeps only each cloud provider's configured
model, the models of the last model list loaded in Settings and a model just picked, at
most 200 entries, each with its source and lookup time. The large lists are never kept. A
model id matches exactly, or with a trailing date removed (`-2026-11-03`, `-20261103`).

### When a lookup runs

Always on a background thread, never on a request's thread or in the tracker loop, and
only for models without a price younger than a day (a model no list had is not asked for
again within the hour):

- when you pick a model in the form or load the model list;
- when you save the provider form;
- when Settings' AI section is read;
- when AI is switched on;
- otherwise at most once a day (one background thread wakes hourly).

It runs only while the master switch is on, a hosted provider is chosen, and
`MTGA_TRACKER_DISABLE_UPDATES` is not `1`. Every lookup but your own pick of a model or
load of the model list also needs that provider's key: until a key is saved, nothing is
fetched unless you do one of those two in the form yourself. An install that never set AI
up downloads no price list.

### The estimate

Before each click the page asks `POST /api/ai-review/estimate`, which builds the real
prompt from the database and reads only cached prices (no network):

- **Input tokens**: the characters of the system and user messages ÷ characters per
  token (3.8 until the model has history; see calibration).
- **About**: input × input price + expected output × output price, prices per million
  (the long-context prices when the prompt reaches the model's first context tier).
  Expected output is the model's median reply for that kind, else 800 tokens for a game
  review, 1,800 for a match review, 600 for a losses review and 500 for a sideboard plan. For a model that may bill
  hidden reasoning, the median reasoning (else 600 tokens) is added. Claude
  models with adaptive thinking on by default use the estimate below instead.
- **At most** estimates the cost for a reasoning model whose cap includes thinking.
  OpenAI, Gemini and Claude use one estimated input and the full 16,000-token
  reply cap. Grok shows only **About**
  because billed reasoning can fall outside its reply cap. These figures depend
  on the estimated input size and cached prices. The provider measures actual usage.

A model "may bill hidden reasoning" when a price list says it can reason, or when the app
asks it for low reasoning effort (OpenAI reasoning-class models, Grok models other
than the `-non-reasoning` ones, and Gemini models other than the `-lite` ones).
For Claude, Tapps follows Anthropic’s [thinking defaults](https://platform.claude.com/docs/en/build-with-claude/thinking).
Claude 5 and Mythos Preview get [low effort](https://platform.claude.com/docs/en/build-with-claude/effort).
Their first estimates allow 3,800 extra tokens, based on the 4,592 total output
tokens in [issue 70](https://github.com/pattont/MTGA-Tapps/issues/70) and our
800-token game answer estimate. This is a starting estimate for all three
requests. Once five successful requests of that kind have output counts, their
median already includes thinking. Older opt-in models keep thinking off.

Shown as "under 0.1¢", "about 0.4¢", "about 2¢" or "about $1.25", ", at most …" for a
reasoning model, "Free, runs on this computer" for a local one, and with Google "(free if
your Google key has no billing)" as a note, never a price. With no price found the line
gives the size in tokens and a link to the provider's prices.

Deck AI has its own estimate. The sample assumes 600 input tokens for a prompt
with ten cards and a format's deck types, 12 tokens for a short label and
600 more if the model may bill for thinking. After five successful deck
lookups with reported counts for that model, Tapps uses the median input and
median total billed output from up to 200 recent lookups. The output already
includes thinking. The 100-game figure multiplies the unrounded estimate
by 100 and assumes every game qualifies. Provider credits can change the bill.

The Settings price table uses the same 16,000-token reply cap. A typical game review
starts at 3,000 tokens in and 800 visible tokens out, plus the model's reasoning
allowance. The table uses the model's own medians once it has five reported game
reviews and marks those estimates as measured from your reviews.

### Calibration

From a model's own requests (`ai_usage` rows the provider counted and answered, the newest
200 of that provider, model and kind): characters per token is the median of characters
sent ÷ input tokens, the expected reply is the median visible output, and the reasoning
allowance is the median reasoning. Each replaces its default once 5 rows have it. The
characters-per-token figure also decides how much of a prompt fits the budget.

### The usage log

Every AI request, Deck AI's included, writes one `ai_usage` row: the kind (`deck_name`,
`game`, `sideboard`, `losses`), provider, model, local or not, characters sent, input,
output (every billed output token, hidden reasoning included), reasoning and cached
tokens, whether the provider reported them, the prices per million as used, the cost,
whether an answer came back, and the local time. When the provider reports no counts the
row holds an estimate (input and reply characters ÷ 3.8) and is marked estimated. The
cost is empty for a local model, a model with no price, and a failed request that counted
nothing. A failed write prints one line and is dropped; it never costs the answer or the
deck name. A saved answer shows its own cost: "cost about 0.1¢ (OpenAI counted 3,512
tokens in, 1,684 out)", or "(estimated)".

## Requests

- **Only from a click**, while that feature is on and a provider is set up. Nothing is
  queued, repeated or retried on its own, and there is no automatic retry after a
  failure: **Try again** is another click.
- **Hosted reviews** get one generation per click. A reply that reaches the
  token limit ends the job, even when all the output went into thinking.
  OpenAI, Grok and Gemini can resend once without the low effort setting
  if the model rejects it with HTTP 400. Only automatic Deck AI retries a 503.
- **Local reviews** can retry an empty reply cut off at the token limit once,
  with up to 4,000 output tokens. For Ollama and LM Studio the retry must fit
  the estimated space left in the configured context and allow more tokens
  than the first attempt.
- **Usage.**
  The counts from one click are added into one usage row. For Grok, Tapps adds
  reasoning separately only when the reported total confirms it was excluded
  from the completion count.
- **Unfinished answers.** A token limit or refusal discards even a partial answer.
  Tapps also checks for a thinking block without an answer and broken JSON at
  the start of a line, even if the server reports a normal stop. The usage
  log keeps any reported counts. A hosted model can charge for these tokens.
  No partial answer triggers another request.
- **One job at a time.** `POST /api/ai-review/start` builds the prompt on the request's
  thread (a local read, so `too_long`, `name_left`, `no_decklist` and `too_few_losses`
  answer at once), then one background thread sends it. A second start while one runs
  answers 409 `busy`. The job never runs on the tracker thread and never holds up the
  dashboard handler.
- **Progress.** A job's steps are `sending`, `reading`, `writing` (with the characters
  received, on the streamed OpenAI-style path) and `saving`; its state `running`, `done`,
  `error` or `cancelled`. The page polls `GET /api/ai-review/job` every 1.5 s while it is
  visible and picks a running job up again from `GET /api/ai-review/status` when it loads,
  so you can leave the page. A finished job is kept for 15 minutes.
- **Cancel** closes the connection (the socket is shut, also while waiting for headers or
  a streamed reply). The job ends `cancelled` and nothing is saved; a usage row is
  written only if the provider had already reported its counts.
- **HTTPS certificates.** On macOS, the tracker uses the bundled `certifi` roots
  if OpenSSL finds neither a certificate file nor a populated certificate directory.
  An existing `SSL_CERT_FILE` takes precedence. Certificate and hostname checks
  stay enabled. Windows keeps its system certificate store.
- **Timeouts**: 120 seconds for a hosted provider; for a local one the **Wait for a local
  model** setting (600 seconds by default). Deck AI's own timeouts are unchanged.
- **Failures** are worded for the page, with a next step, and save nothing: "OpenAI did not
  accept the API key (401)", "… says too many requests, or no credit left (429)", "… does
  not know the model …", "No answer from LM Studio at localhost:1234 after 10 minutes",
  "Could not reach …", "The model's reply had no answer in it".
- **Updates** wait: while a job runs, `updater_gate.busy_reasons("auto")` includes
  `second-opinion`, so an automatic install holds off. A manual install is not blocked.

### What is stored, and where

All in the tracker's SQLite database (migration 45, also in the schema baseline):

- `ai_reviews`, one row per saved answer: its kind; what it is about (a game id; or your
  deck's name, its Arena id for a sideboard plan, and the opponent: the plan group for a
  sideboard plan, the group or exact name asked for a losses review, several names joined
  with " / ", empty for every opponent); the question as entered (the request uses the scrubbed version), the provider and model;
  the prompt's version, size and cut level; `structured` or `plain`; the checked JSON and
  the reply's text; a `scope`; and the link to its usage row.
- `scope` holds no names: for a game the turns, the turns sent as one line, whether a
  question was asked; for a sideboard plan the plan group, the deck's list digest, the
  match ids it read, the Best-of-3 matches, games and cards behind it, whether a plan
  existed; for a losses review the game ids of its letters in order, how many losses were
  sent of how many, and the record. Every kind adds the cut's description and what the
  reply check left out.
- `ai_usage`, the usage log above.

Nothing is stored for a failed or cancelled request except, where described, its usage
row. A sideboard suggestion made from an older list is marked stale when the deck's newest
list differs from the one sent.

**Reset tracker data** deletes the saved answers (they describe games a reset deletes) and
keeps the usage log (money already spent). A **backup** file holds both tables and the
`ai` settings; restoring it replaces them. **Merging** a backup adds the backup's answers
this database lacks (same kind, game, deck, opponent, time and model is a duplicate, and
the local copy wins), without their usage rows; the usage log is never merged. Deleting
answers from Settings never deletes their usage rows. The dashboard never creates the
tables: without them the pages show no saved answers, writes answer 409 `NOT_READY`, and
the request list says it starts once the tracker has opened the database.

## Budgets and cut levels

| Request | Hosted input budget | Local input budget | Reply cap (hosted / local) |
| --- | --- | --- | --- |
| Match review, Full log | Provider limit | at most context − 1,400 | 16,000 / 1,000 |
| Match review, Shorter log | 16,000 tokens | at most context − 1,400 | 16,000 / 1,000 |
| Game review | 16,000 tokens | at most context − 1,400 | 16,000 / 1,000 |
| Sideboard plan | 16,000 tokens | at most context − 1,400 | 16,000 / 800 |
| Losses review | 16,000 tokens | at most context − 1,400 | 16,000 / 1,000 |

The estimated input includes the
system instructions. Tapps reserves their size before trimming the game, matchup
or losses. The requested output cap is 16,000 tokens, including thinking where
the provider counts it toward the cap. A model can have a smaller limit of its own.
Longer prompts and replies can cost more. A hosted reply cut off at the limit
saves no answer and triggers no retry. The usage log keeps the reported counts.
Automatic Deck AI keeps its initial 1,024-token cap.

The local budget keeps 1,000 tokens for the reply and at least 400 for the system message, so the
default 4,096 context leaves at most 2,696 tokens for the record. The budget is measured on the
user message at the model's characters per token. For matches, Full log stays at
level 0 and Shorter log uses levels 1 through 3. Other reviews start at level 0
and advance one level at a time until they fit.

**Game review** (levels 0 to 6):

1. resolved stack lines dropped, and long rules text inside log lines shortened to
   "[Card] ability";
2. the opponent's "drew a card" lines dropped, and repeated lines merged ("(x3)");
3. less card text: mana-only lands and cards seen only in a mulligan left out; in a Brawl
   game your main deck's lands are written as a count ("…; and 38 lands") when that is
   shorter, and the commanders' text stays at every level;
4. the middle turns written as one line each (the cards played), keeping the first 4
   turns, the last 6 and any turn where a life total moved by 5 or more;
5. card text only for the opponent's cards and the cards cast;
6. no draws by turn.

**Sideboard plan** (levels 0 to 4): at most 60 of their cards at level 0; then their lands
left out and at most 40; then cards they showed only once left out, swaps of only the 5
newest matches and at most 30; then shorter card text and at most 20; then no card text
for your main deck and at most 15.

**Losses review** (levels 0 to 3): per loss, 7 life points, 12 spells, 6 of their cards
and the whole note; then 4 life points, 8 spells and 5 cards; then the final life only, 5
spells, 4 cards and notes cut to 300 characters; then no spell lists, 3 cards and notes
cut to 160.

The mana curve line is never cut: it is one short line, and it stays in every level of
all three requests (in a Brawl game also when the lands are written as a count).

Sizes measured once while the features were built, on a copy of one real history of 1,362
games: the sideboard plan's prompt for 304 own deck and group pairs had a median of about
17,600 characters (about 4,600 tokens) and a largest of 22,300, all within the hosted
budget at level 0, and all fitting a 4,096 context at levels 0 to 3. Every deck's losses
review (82 decks with 3 or more losses) fit a 4,096 context, 3 of them at level 2.

A cut prompt says so before the click ("To fit your local model (4,096 tokens), Tapps
sends a shorter log: …"). A prompt that still does not fit at the last level is **too
long**: the estimate answers `fits: false`, the page says "Too long for this model" with
its size (and the local context) and disables the button, and a start answers 422
`too_long` with the hint to raise the local model's context if the model allows it.

## Replies and their checks

Every system message asks for JSON only. A reply is read the same way for every kind:
`<think>` blocks are removed (a reply that opens one and never closes it has nothing
usable; a lone `</think>` drops what comes before it), then code fences, then the first
`{` through its matching `}` is read as JSON. Each text field is trimmed and kept to 2,000
characters.

- **Game and match decisions** use event numbers assigned within each game's
  detailed log after shortening. The Coach cites the action in `decision` and
  optionally an earlier event in `prior`. Tapps checks the turn, card and order
  of those events. **View evidence** shows the earlier line when available in
  the timeline. Opening choices with a recorded hand link to turn 1.
  A true `highlight` flag requires a titled, checked good play or mistake.
  When multiple decisions in one category claim the highlight, the review
  keeps those decisions without ranking them.
  Tapps derives `limits` from the original log's numbered turns and the recorded
  final turn. Summarized turns are separate. Reaching the last turn cannot
  establish whether Arena reported every action within it.
- **Game review**: `{verdict, answer, moments: [{turn, decision, prior, highlight, title, card, what_happened,
  assessment, advice, alternative, tradeoff}], takeaways, confidence}`. A moment whose turn is not from 1
  to the game's total turns is dropped, and so is one naming a card that was not in the
  game (matched by name or either face, case aside). An assessment other than good,
  mistake, unclear or unlucky becomes unclear. The model is asked for up to three key decisions. The parser accepts up to six
  moments and three takeaways. Named cards need a matching record on the cited turn.
  Folded turns cannot support a detailed moment. A matching row anchors the replay.
  These checks cannot establish that an explanation or suggested play is correct.
- **Sideboard plan**: `{summary, in: [{card, count, why}], out: [...], on_play, on_draw, on_play_vs_draw,
  watch_for: [{card, why}], confidence}`. A card brought in must be in the sideboard and a
  card taken out in the main deck (written back as the list spells it); a card's lines on
  one side are added up, and more copies than the list holds drops the line; a card on
  both sides is dropped from both; a watch-for card they were never seen with is dropped.
  At most 15 lines a side and 3 watch-for notes. The totals in and out are kept as given:
  an unbalanced plan needs editing. Play and draw variants undergo the same checks.
  **Use as my plan** rechecks the list digest, available copies and totals in the save
  transaction. Only the selected swaps become the active list. Valid play and draw
  alternatives are summarized in the plan note, subject to its 2,000 character limit.
  Matching play and draw lists appear once in the review, Sideboard guide,
  saved plan note and match PDF. The two explanations remain available
  under **Why these swaps?** in the match review. Different counts, different
  cards or incomplete lists keep the two choices separate.
- **Losses review**: `{summary, patterns: [{title, games, explanation, kind, advice}],
  luck_note, next_steps, confidence}`. A pattern's game letter that was not sent is
  dropped ("Game C" reads as C); a kind other than play, deck, matchup or luck becomes
  empty (the card shows no kind tag). New patterns need at least two eligible game
  letters. A named comparison metric restricts those letters to games supporting
  that measure. At most 5 patterns and 3 next steps.

The answer lists what the checks dropped. Tapps displays complete prose as **plain**
text with turn links. JSON without usable fields is rejected.
Empty answers, thinking alone, broken JSON objects, refusals and replies cut off
by the token limit leave no saved review. The usage log keeps the reported counts.

The pages never let the model write facts: a game review's log lines under each moment are
the game's own printed rows; a sideboard plan's confidence line ("Low confidence: 1 match
with this deck, 3 games against them, 28 cards of theirs seen"; low under 3 matches and 10
games, high from 8 matches and 15 games) and its comparison with your last boarded game are
worked out from the evidence; the losses strip reads each loss from the database by its
letter.

## Limits of an answer

Every answer is marked AI and labelled as an opinion, written from the tracker's record. The
record cannot show the opponent's hand, the order of either library, why the player made a
play, or the whole board (whether a creature was tapped is known only when the log says
so). Models can misread a rule (which is why card text is sent), get sequencing, mana and
combat math wrong, and invent cards; the checks above remove the worst of these, not all.
A losses review reads short summaries, not whole games. Not built: a view of the hand on
each turn, and any link to a site that sells lessons, or to a marketplace.

## Routes

The dashboard passes explicit `include_notes` (off initially), `focus_bookmarks`
and `bookmark_notes` options. Older clients omitting `include_notes` retain their
previous behavior. Losses requests may carry `filters` with `days`, `since`, `until`,
`format` or `latest`. The estimate returns `estimate_id`. Preview and start rebuild
the messages and check the supplied ID. A changed prompt or provider returns 409
`changed` before sending. The server checks the destination again at dispatch.

A match estimate includes a second quote in `alternative` with its own
`estimate_id`, size, price, fit and cut details. The primary quote follows
`short_log` (default false). Preview and start use the chosen value and
its corresponding ID. The hosted full log has `budget_tokens: null`.

The AI Coach's routes (`ai_review_api.py`). POSTs take local-origin JSON of at most 64 KB:
another origin or another content type answers 403, a body that is not JSON or is too
large 400. Errors answer `{error, error_code, hint?}`.

| Route | Answer |
| --- | --- |
| `GET /api/ai-review/status` | Always 200: `{enabled, features, provider, provider_label, model, local, provider_ready, provider_missing, base_url, context_tokens, timeout_seconds, job}`; `job` is the running job's id, kind and its game or deck and opponent, or null. |
| `GET /api/ai-review?kind=match&game_id=` | `{ready, reviews}` for the match containing this game, newest first. |
| `GET /api/ai-review?kind=game&game_id=` | `{ready, reviews, images}`, newest first; 400 without `game_id`. |
| `GET /api/ai-review?kind=sideboard&deck=&group=` | `{ready, reviews, decklist_digest, images}`, each review with `stale`; 400 without both. |
| `GET /api/ai-review?kind=losses&deck=[&group= \| &opponent_deck=]` | `{ready, reviews, loss_count, record, loss_games}`; 400 without `deck`. |
| `GET /api/ai-review/job?id=` | The job: `{id, kind, state, step, elapsed, tokens_sent, chars_received, provider, model, local, error, error_code, error_hint, review, …}`; 404 `unknown_job`. |
| `POST /api/ai-review/estimate` | `{kind, input_tokens, input_chars, cut_level, cut_text, fits, budget_tokens, max_tokens, folded_turns, provider, model, local, provider_ready, provider_missing, context_tokens, cost}`; a sideboard estimate adds `evidence` and `plan_group`, a losses estimate `losses` and `opponent`. No network. |
| `POST /api/ai-review/preview` | `{text, fits}`: exactly what would be sent. |
| `POST /api/ai-review/start` | 202 with the new job. |
| `POST /api/ai-review/cancel` | `{job}` or `{id}` (or nothing: any running job); `{cancelled}`. |
| `POST /api/ai-review/remove` | `{id}`, `{kind}` or `{all: true}`; `{removed, counts}`. |

`estimate`, `preview` and `start` take `{kind: "match", game_id, question?, history?, short_log?, include_notes?, focus_bookmarks?, bookmark_notes?}`, `{kind: "game", game_id, question?}`, `{kind:
"sideboard", deck, group | opponent_deck}` (`opponent_deck` one name or a list of up to
50) or `{kind: "losses", deck, n?, group? | opponent_deck?}` (`n` 5, 10 or 20, 10 when left
out; neither opponent field means every opponent).

| Status | `error_code` | When |
| --- | --- | --- |
| 400 | `bad_request` | A malformed body; an unknown kind; no game, deck or opponent; `n` not 5, 10 or 20; a game not in the database; no games against that opponent deck. |
| 403 | `disabled` | The master switch or that kind's switch is off: every route but status (cancel and removing by id or all check the master switch only). |
| 404 | `unknown_job` | A job id the tracker does not know (finished more than 15 minutes ago, or before a restart). |
| 409 | `NOT_READY` | The database has no AI tables yet (the tracker has not opened it since the update), or no database. |
| 409 | `no_provider` | No API key, or a local provider with no model. |
| 409 | `spending_paused` | The hosted spending limit is reached or the usage log cannot be read. The estimate carries the message in `spending_pause`. |
| 409 | `busy` | A job is already running. |
| 422 | `too_long` | The prompt does not fit at the last cut level. |
| 422 | `name_left` | A display name is still in a free-text part after the scrub. Nothing is sent. |
| 422 | `no_decklist` | Sideboard plan: the deck has no recorded list, or its newest list has no sideboard. |
| 422 | `too_few_losses` | Losses review: fewer than 3 losses in scope. |
| 503 | `db_busy` | The database stayed busy for a write (remove). |

A job that fails reports one of `auth`, `rate_limited`, `http`, `timeout`, `network`,
`no_provider`, `disabled`, `spending_paused`, `provider_changed`, `output_limit`, `refused`, `incomplete`, `empty`, `cancelled`,
`NOT_READY`, `db_busy` or `error` in its
`error_code`, with the headline in `error` and the next step in `error_hint`.

Related routes: `GET /api/ai-usage?month=YYYY-MM` (the month's requests, read-only; 400
for a bad month), `POST /api/settings/ai` (any subset of the `ai` section; local-origin
JSON only), `POST /api/settings/ai/prices {provider, model}` (a model picked in the form:
its price is looked up in the background, and the answer is the prices as they are now,
with `running`), and `GET /api/settings`, whose `ai` carries the section, `provider_ready`
/ `provider_missing`, this month's `usage_month`, `prices` and `review_counts`.

Only removing answers and saving one clear the dashboard's response cache (the deck
report reads saved answers); estimates, previews and jobs leave every cached page alone.

## The deck report

`GET /api/coach-report?deck=&format=&days=&since=&until=&hide_names=1|0&reviews=1|0&results=losses|wins|both&newest=10|25|50|100` gives
the report's data; nothing in it is written by an AI. With `hide_names` (the default) each
loss's note, reasons and opponent deck name have that game's names taken out; your own name
is always taken out.

`results` says which games the report lists: the losses (the server's default when the
parameter is left out, and anything that is not `wins` or `both`), the wins, or both (what
the dialog asks for unless the player picks another). Left out, the payload is byte for
byte what it was before the parameter existed. `wins` or `both` adds `results`, `win_games` (every win in
view, newest first, read by the losses' own reader, so each win has the same fields: lands
seen against expected, colours, how it ended, the note, and its tags followed by the
Review page's win reasons, through the same name rule), `win_reviews` and
`win_reviews_available` (as `reviews` and `reviews_available` below, for the wins).
`loss_games` is always there.

`newest` (10, 25, 50 or 100; anything else is ignored) makes the report the newest N games
of all time with the deck and format, whatever their result, in place of the period: every
figure, list and saved answer is over those games, and `period` adds `newest` and `of`
(every game with the deck and format). Left out, the payload is what it was before.

Every listed game (in `loss_games` and `win_games`) also carries its match, so the PDF
can group a best-of-three: `match_id` (the tracker's own id for the match), `match_games`,
`match_wins` and `match_losses` (every recorded game of the match, listed or not) and
`match_result`, the match's result by the tracker's one rule (`match_results.match_outcome`:
the result Arena stored, else two game wins, else `null` while the match is not finished;
on a database without the stored-result columns, two game wins or `null`). They are read
in one grouped statement per slice of match ids. The Review page reads the same rows
without them, so `/api/review` is unchanged.

Saved answers are added only while their feature is on:

- **Game reviews** (Game review on): `reviews_available` counts the losses in view with a
  saved game review, and is left out at 0. With `reviews=1`, `reviews` lists the newest
  saved review of each such loss, in the losses' order: `game_id`, `started_at`,
  `opponent_deck`, `colors`, `provider`, `provider_label`, `model`, `created_at`,
  `status`, `question`, `verdict`, `answer`, `moments` (`turn`, `title`, `what_happened`,
  `assessment`, `advice`), `takeaways`, and `text` for a plain answer. Without
  `reviews=1`, `reviews` is `[]`.
- **The losses review** (Losses review on, one deck only): `losses_review_available` is 1
  when the deck has a losses review against every opponent, and is left out otherwise.
  With `reviews=1`, `losses_review` holds the newest: `provider`, `provider_label`,
  `model`, `created_at`, `status`, `losses_sent`, `losses_total`, `summary`, `patterns`
  (`title`, `games` as letters, `explanation`, `kind`, `advice`), `luck_note`,
  `next_steps`, `text` for a plain answer, and `games` (each letter's `game_id`,
  `started_at`, `opponent_deck`, `colors`, `went_first`, `total_turns`,
  `outcome_reason`, read from the database now).

The words of saved answers pass through the same name rule, with the names of the games
they came from. A history with no saved answers gives exactly the payload it gave before
these fields existed.

Two more keys carry no AI and no name. `deck_list` (one deck with a registered list in
view; left out for every deck or with no list) is the deck's cards as the deck page's Copy
Arena Deck has them (`dashboard._deck_export_snapshot`, the newest registered list among
the games in view, so with `newest` among those games), the Brawl commander added back:
each card's `display_name`, `quantity`, `type_category`, `deck_zone` (`deck`, `sideboard`,
`commander`), `mana_cost` and `mana_value` (the card table's, as the deck page's
`card_mana`; null when it has none), and `source_game_id`. `interaction` (left out with no
stats rows) is the deck page's Combat & Resources over the same games
(`dashboard._interaction_deck_profile`, with its `damage_basis`), for one deck or every deck.

The dialog's Include section lists **Both**, **Wins** or **Losses** (Both on every
open). Saved answers follow that choice: a win's game review is offered and printed only
with the wins, a loss's and the losses review only with the losses. With both, the PDF
lists the games as one table newest first with a W or L on each row (in the win and loss
colours), and page 1 shows the ten newest games. On the full list the listed games of a
best-of-three match sit together under one match line (the day, the opponent deck and
colours, and the whole match's result: "Match won 2–1", "Match lost 0–2", "Match lost ·
game score 1–0, ended early" when the stored result is not what the score says, "Game
score 1–0" while the match has no result, and "2 of 3 games listed" when the filters left
some of its games out), newest match first, its games under it as G1 / G2 / G3 behind a
thin rule, never split across pages. Counts still count games. Page 1's table tags a
best-of-three game G1 / G2 / G3, and its headline, its turn table's heading and its AI
Coach heading say the game ("game 2 of a Bo3", "… · game 2"). The dialog offers **Saved AI Coach
answers** (ticked every time it opens) only when one of them is there. In the PDF, the losses review comes first on the AI Coach
pages, headed "An AI opinion from game summaries, <model>, <date>", and each game review
is headed "An AI opinion from the game log, <model>, <date>". Page 1 shows the newest game
review's short version under What stands out, or the losses review's when no game review
is included.

With **Deck list** and **Combat & Resources** ticked (both every time the dialog opens,
offered only when the answer has `deck_list`, one deck, and `interaction`), the PDF adds
after page 1 the deck list (type tiles, a mana curve, the cards under their types in the
dashboard's order, the sideboard under its own heading) and Combat & Resources (the deck
page's groups and labels from `ui/src/combatResources.ts`), on the deck list's last
page when it fits there, else on a page of its own. Damage averages include only
games with reliable damage events. The report shows the sample size when it covers
part of the history and a dash when no reliable figure is available. The deck page's two mana
rows under Cards are not in the report: the page fills missing costs from Scryfall, which
the report never asks.

## The game report

Game Detail's **Share → PDF** (the game report, `ui/src/share/pdf/`) prints the game's
saved AI Coach answer when there is one. Nothing in it is asked of an AI provider: the
dialog reads `GET /api/ai-review?kind=game&game_id=` once as it opens, in the background,
and takes the newest answer (the first of `reviews`), structured or plain. Any failure is
no answer: a 403 while Settings → AI or Game review is off, a 404 from an older tracker,
an empty list, or no reply within 4 seconds. The dialog opens and works as before
meanwhile; a **Download PDF** clicked before the read comes back waits for it.

With an answer, the PDF tab shows an **AI Coach** switch, on every time
the dialog opens and never remembered, and its drawing of the report adds the page.
Unticked, or with no answer, the report is exactly what it was before.

The page comes after page 1 and before the turn by turn, headed **AI Coach**, "An
AI opinion from the game log, <model>, <date>". A structured answer prints the short version with evidence coverage, what you wrote (**You wrote**) with its answer, each key moment as a card (the turn, whose turn it
was from the log's turn headers, the title, a good / mistake / unclear / unlucky tag in
the dashboard's colours, what happened, and its advice as "Try:"), the takeaways as a
numbered list, and the same optional review notes as Game Detail. Empty sections
are skipped. A plain answer prints as written with the question. It runs on to more pages when it is long, and the
page count in the header follows.

Every word of the answer (the question as typed, the verdict, the answer, each moment's
title, what happened and advice, the takeaways, the limits, what was left out, a plain
answer) goes through the share dialog's name rule as the note does: your own Arena name
always comes out, your opponent's while **Hide opponent's name** is on. The deck report
draws its saved game reviews with the same parts (`share/pdf/reviewParts.tsx`).

## Local models

Pick **Ollama (local)** or **LM Studio (local)** in Settings → AI → AI provider. A notice
first says what to expect (it must be running with a model downloaded, small models are
rougher, a computer without a graphics card or Apple silicon is slow, and thinking models
take far longer). The **Server address** defaults to `http://localhost:11434/v1` (Ollama)
or `http://localhost:1234/v1` (LM Studio) and may point at another computer; **Load models**
lists what the server has downloaded (no default model is chosen for you); an API key is
sent only when you set one. A local provider counts as set up once a model is chosen.

What is different for a local model:

- requests use the OpenAI-style chat path with `max_tokens` and a temperature of 0.2, no
  reasoning-effort parameter, and streaming;
- the input budget is the **Local model context** setting less at least 1,400 tokens, and the reply
  cap is 1,000 tokens for a game review, 1,000 for a losses review and 800 for a sideboard
  plan;
- the wait is the **Wait for a local model** setting;
- the cost is "Free, runs on this computer", and its usage rows carry no cost;
- a reply's `<think>` blocks are removed before it is read.

The context setting does not change the server: Ollama and LM Studio load a model with
their own context size, and a prompt larger than that may be cut by the server without a
word. Set it to what the server uses.

### Local-model validation: not run yet

Nothing in this checklist has been run. Every request path was tested only against fake
servers in the test suite and a fake OpenAI-shaped server on 127.0.0.1. Run each item on
macOS (Apple silicon) and on a Windows PC, with Ollama and with LM Studio:

- [ ] The tracker connects to the server at its default address and at another address.
- [ ] **Load models** lists the downloaded models.
- [ ] A game review completes at each context size: 4,096, 8,192, 16,384 and 32,768
      tokens. Note the cut level, the total time and whether the answer refers to turns
      that were cut.
- [ ] JSON success rate: over 10 games for each model, how many replies are structured
      rather than plain or empty. Models to try: Llama 3.1 8B, Qwen3 8B and Gemma 3.
- [ ] How accurate the moments are (turns, cards and what happened, against the log).
- [ ] Thinking models: is there an answer left within the reply cap once `<think>` is
      removed?
- [ ] Whether Ollama's `/v1` endpoint silently truncates a prompt above its context, and
      whether `options.num_ctx` on `/api/chat` is needed.
- [ ] LM Studio with its "Require API key" option on, with a key set in Settings.
- [ ] **Cancel** ends the job at once, and the server stops generating.
- [ ] **Timeout**: with a short wait and a slow model, the job ends with "No answer from …
      after N minutes" and saves nothing.
- [ ] A second click while a job runs is refused (`busy`).
- [ ] The sideboard plan on a small model, at prompts of about 8,000 to 11,700
      characters: are the In and Out lines in the sideboard and main deck, within the
      list's counts, or dropped by the check?
- [ ] The losses review at 5, 10 and 20 losses: the JSON success rate, and whether the
      pattern letters stay within the losses sent.
- [ ] The total time on an M-series Mac and on a mid-range Windows PC.

Then adjust, each with its own commit and its tests:

1. the default **Local model context** (4,096);
2. the timeouts (the **Wait** choices and its 600-second default; 120 seconds for hosted
   providers);
3. the reply caps (1,000 / 1,000 / 800 tokens locally);
4. the local cut levels (the 1,000-token reply reserve and 400-token system reserve, and
   each kind's levels).

## Hosted provider checks

- Run the offline Python suite. For each provider fix, check the same failure on
  every adapter. Cover a normal answer, thinking with no text, a partial reply,
  refusal, usage and the number of attempts. Compare the cap and price estimate
  with the actual request. Use sanitized fixtures and fake keys.
- When changing a provider, a default model or a shared prompt, check the current
  provider documentation and test each affected default model. With explicit
  approval for the cost, test a game review, a match review, a sideboard plan and a losses review
  for each provider. Never put keys, game logs or thinking blocks in release notes
  or fixtures.
- From a development checkout, run
  `venv/bin/python scripts/check_ai_coach.py --provider claude --kind all`
  for offline estimates. Choose `openai`, `grok`, `gemini`, `claude`, `ollama` or
  `lmstudio`. Use `--kind game`, `match`, `sideboard` or `losses` for a single job.
  The script reads that provider’s configured key and model without changing
  settings. It uses anonymized test fixtures and a new temporary database per job.
- Only `--send` contacts the provider and can incur charges. The script stops on
  the first failed or unstructured answer. Keep the printed estimates and results
  for comparison, including the date, model, stop reason, attempts and usage.
  The temporary database is discarded, so these charges will only appear on the
  provider’s bill, outside the tracker’s usage history.
- Keep these live checks out of unattended tests. Record skipped checks explicitly.
  The offline tests cannot establish how many tokens a hosted model will use.

### Live checks on 2026-12-15

These checks used the earlier limits shown in the Cap column. The current
16,000-token limits have been checked offline against simulated providers.

All 12 AI Coach jobs finished in one request each and saved a structured
answer in their temporary databases. Each provider reported usage. The table
shows the requested output cap, reported input and output tokens, the initial
estimate and the cost calculated from reported usage at cached rates. The
estimates totaled $0.1951 and the calculated costs totaled $0.0959. The
provider invoices may differ.

| Model | Review | Cap | Input | Output | Stop | Estimate | Usage cost |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: |
| `claude-sonnet-5-5` | game | 8000 | 5079 | 857 | `end_turn` | $0.0516640 | $0.0187280 |
| `claude-sonnet-5-5` | sideboard | 8000 | 1285 | 466 | `end_turn` | $0.0445200 | $0.0072300 |
| `claude-sonnet-5-5` | losses | 8000 | 2501 | 815 | `end_turn` | $0.0467800 | $0.0131520 |
| `gpt-6-luna` | game | 1500 | 3263 | 439 | `stop` | $0.0009832 | $0.0005458 |
| `gpt-6-luna` | sideboard | 800 | 879 | 552 | `stop` | $0.0006260 | $0.0003639 |
| `gpt-6-luna` | losses | 1000 | 1808 | 548 | `stop` | $0.0007390 | $0.0004548 |
| `grok-4.7` | game | 1500 | 4466 | 2083 | `stop` | $0.0140640 | $0.0214300 |
| `grok-4.7` | sideboard | 800 | 2103 | 1097 | `stop` | $0.0081200 | $0.0107880 |
| `grok-4.7` | losses | 1000 | 3041 | 1237 | `stop` | $0.0099800 | $0.0135040 |
| `gemini-flash-latest` | game | 1500 | 3423 | 512 | `STOP` | $0.0073740 | $0.0044872 |
| `gemini-flash-latest` | sideboard | 800 | 906 | 352 | `STOP` | $0.0046950 | $0.0019995 |
| `gemini-flash-latest` | losses | 1000 | 1985 | 456 | `STOP` | $0.0055425 | $0.0031988 |

Grok 4.7 exceeded the requested cap in all three output counts. The game
review alone reported 2,083 tokens on a 1,500-token request. Tapps now omits
Grok's upper estimate in both Settings and the Coach. These fixtures test
request handling, usage and saving. They cannot establish the quality of
the advice or predict completion on longer games. Other model variants,
local servers, errors and retries were outside this live run.

### Original test coverage

- The initial automated coverage used per-provider response shapes and an
  OpenAI-shaped server on 127.0.0.1.
- The automated suite cannot verify the real usage counts for each provider (OpenAI's reasoning tokens,
  Gemini's thinking tokens, Anthropic's counts), streaming with `include_usage` on OpenAI
  and xAI, the system message in Anthropic's `system` and Gemini's `systemInstruction`
  fields, cancel against a real connection, the HTTP error wordings (401, 404, 429, 5xx),
  the token-starvation retry and the reasoning-effort resend, and the real cost of a
  review against the estimate.
- The model-list links for xAI and Gemini (`PROVIDERS.models_url`) were left as they were
  and have not been checked.
- The price lookup was run once against the real models.dev list while it was built; the
  LiteLLM fallback and xAI's price fields have only been read from recorded slices in the
  tests.
- Windows has not been checked for any of it, and no local model has been run (see
  above).
