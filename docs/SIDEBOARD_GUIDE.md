# Sideboard guide

What the matchup page's **Sideboard guide** tab and the overlay's between-games plan
do, and how they are stored and read. See [opponent deck names](DECK_NAMES.md) for group matching.

## From a match review

With Match review and Sideboard plan on, **Entire match** can suggest a
plan for the same deck and opponent group. The Coach evaluates past swaps
with the original game lists. The actual changes compare consecutive games.
A checked alternative always starts from Game 1 and includes a reason for
each card. The Coach can also recommend keeping the submitted list.
**Next time** uses the latest registered list
and compares any saved swaps. Matchup history is on by default. Turn it off
to leave out aggregate results, opposing cards and swaps across matches.

Identical, complete play and draw swaps appear once, even when the cards
were listed in a different order. Expand **Why these swaps?** for the
reasoning on each side. The guide also combines matching recommendations
and keeps any distinct common plan available. If the cards or quantities
differ, choose the play or draw version to compare with your current plan.
**Save to Sideboard Guide** saves the displayed configuration for both sides.
**Replace saved swaps** requires confirmation and preserves an existing note.
Changing a plan in another window invalidates a pending replacement. A stale
decklist or incomplete suggestion cannot be applied directly. Open the guide
to edit your plan. The overlay reads this same saved plan.

## What you see

On an opponent deck's page (`#/matchup/<name>`, heading **Matchup**), a tab row sits
under the header with **Overview** and **Sideboard guide**. The tab is
part of the address (`tab=sideboard`), so a link opens it cold; switching tabs
replaces the address, so Back still leaves the page.

**Overview** compares Game 1 with Games 2 and 3 when both sides of that
comparison have games. With a deck selected, it previews up to four cards
in each direction from your saved plan for the opponent group. **Open guide**
shows every swap, notes and the editor. Viewing the preview uses no AI.

**Sideboard guide** includes the following sections.

- **Your deck.** A picker of your decks with constructed games against this opponent
  deck (under the page's filters, not its deck filter), then any deck with a saved plan
  against it. It writes the page's `deck=` filter. With none in the address the tab
  picks the deck whose plan was saved last, else the one with the most Best-of-3 games
  against it, else the most games. Beside it: "N matches in Best-of-3 · M games after
  sideboarding".
- **Your plan.** Cards in and cards out with their counts and costs, the note, and
  "<total> cards after swaps" (red only when the total falls below the main deck's
  size). With games after sideboarding, each line says "made N of M" or "never". Lines
  that no longer fit the deck's newest list are struck through and marked ("Not in your
  sideboard now", "Not in your deck now"); "Your list changed after you saved this
  plan" shows when the list's digest differs from the one saved. A plan is keyed by
  the opponent deck's archetype group, so on an exact name's page the card says
  "Plan for every <group> deck".
- **Saved AI notes.** All advice opens as bullet points, with cards to watch
  for highlighted. **Show less** keeps up to two key points. **Show all** brings
  back the full advice. A single pill marks identical play and draw swaps when
  they match your saved plan. Different swaps have separate labels and counts.
  Personal notes stay separate, and **Edit plan** opens the original text.
- **Editing.** Steppers (1 to the copies in the list), × to remove, chip pickers for
  the newest list's sideboard and main deck (lands last; used chips dimmed), a note of
  up to 2,000 characters, Save plan, Cancel and Remove plan behind a confirmation.
  With no plan: **Start from your last match** (that match's game 2 swaps) and **Start
  empty**. "+ Add" on a row of What you boarded opens the editor with that swap.
- **Best-of-3 record.** Game 1 and games 2–3, on the play, on the draw and all, each a
  win rate over its record on the matchup grid's tint (bracketed under five decided
  games), then Game 2, Game 3 and Matches. Counted over finished matches only; a hint
  says how many unfinished ones were left out, and another how many were counted from
  where they stopped (a player left one game ahead, and Arena's own result was not
  recorded).
- **What you boarded.** One row per card and direction that changed between game 1 and
  a later game of the same match: a split bar (out left, in right) with the copies,
  "Made in" N of M post-board games, the record of those games (W–L only, no rates)
  and whether it is in the plan. Sortable, 12 rows a page.

Without the plan tables (a database the tracker has not opened since the update) the
evidence still shows and the plan card says "Open the tracker once to save plans here."

## The AI suggestion

While Settings → AI and its **Sideboard plan** switch are on, and the deck's newest list
has a sideboard, the tab can ask your AI provider for a plan (see
[AI Coach](AI_COACH.md); the provider, prices and usage log are
shared with the game review).

- **Asking.** **✦ Suggest a plan** sits beside Start empty when there is no plan.
  **✦ Suggest changes** appears in the header when there is one. The footer shows
  the estimated cost, provider, model and token count. If your plan has a note,
  **Include saved plan note** lets you share it. It starts unchecked and resets
  when you save a new version. Open **What is sent** to see the opponent card
  count and check the exact text for personal details before asking.
  Without a provider the button links to Settings → AI. Only asking for a
  suggestion sends a request to the provider.
- **What is sent** (`ai_sideboard.py`): the deck's newest list (main deck and sideboard
  with counts), the Best-of-3 record before and after boarding with this deck, the swaps
  of each finished match with their results, the opponent deck's cards seen across every
  constructed game against it (with any of your decks: games seen in and plays), your
  saved swaps and optionally the saved plan note, and the rules text of your nonland cards, your sideboard
  and their cards from Arena's own card database. It reads all your games, not the page's
  filters. The players are "You" and "Opponent"; the deck names and the plan's note have
  every display name of those games taken out, and if one is still there nothing is
  sent. A small local model gets a shorter request: fewer of their cards, swaps of the 5
  newest matches, shorter card text, no text for your main deck.
- **The Suggested plan card** sits beside the evidence (the plan, record and What you
  boarded move to the left; one column on a narrow page). Its confidence line comes from
  the evidence sent, never from the model: "Low confidence: 1 match with this deck, 3
  games against them, 28 cards of theirs seen" (low under 3 matches and 10 games, high
  from 8 matches and 15 games). Then the date and what it cost, the summary, the cards in
  and out (art, count, cost and the reason), "N cards after swaps", a comparison with your
  last boarded game ("Compared with your game 2 on Nov 30: both take out 2 Salt
  Vampire. ..."), what to watch for, and what the checks left out.
- **The checks.** A card brought in must be in the sideboard and a card taken out in the
  main deck, never more copies than the list holds; a card on both sides and a watch-for
  card they were never seen with are dropped. Dropped lines are listed on the card. An
  unbalanced plan is shown as it is ("3 in, 2 out"), never evened out.
- **Using it.** Choose the common plan or a play or draw variant when available.
  Each set of swaps is checked separately. **Use as my plan** rechecks the list,
  quantities and balance before replacing the saved plan. The overlay shows the
  selected swaps between games. The note summarizes valid variants within the
  2,000-character limit. Use **Edit first** when the list has changed, the checks
  dropped lines or the swaps are unbalanced. **Ask again** makes a new request.
- **Saved** with the deck and the plan group (`ai_reviews`, kind `sideboard`), like a
  game review: backups carry them, a reset deletes them, the usage log keeps their cost.
  Settings → AI → **Sideboard plan** turns the feature off (the routes answer 403 and the
  tab shows none of it), counts the saved suggestions and deletes them.

## In the overlay

When Arena opens the sideboard editor before game 2 or 3 of a constructed
Best-of-3, a separate overlay window shows your saved plan for this deck and
the opponent's archetype group. With no plan it shows swaps from the last
finished match with that pairing, using the upcoming game number when possible
and game 2 otherwise. A color alone cannot identify the group. With neither
a plan nor previous swaps, nothing opens. The popup makes no AI request.

For a saved AI suggestion, the popup picks up to four bullet points from the
saved note. Look for **Play**, **Draw** and **Watch** when the plan includes
those details. Choose **Show all** to read the remaining advice, then **Key
points** to return. Your own notes stay visible and the saved plan stays intact.

The plan opens beside an expanded review when space allows. If the review
is closed or minimized, the plan opens in the center. It works even with the
deck panel folded or disabled. Drag the header to move it. The minus button minimizes
it above the post-game review reminder. Restoring brings it back to where you
left it. Each sideboarding period starts fresh. Submitting the deck, leaving
the match or starting the next game closes it. Turn it off with
**⚙ → Sideboard popup (Bo3)**. To minimize the review and keep your draft
automatically between games, turn on **Start minimized while sideboarding (Bo3)**
in **Settings → Review → Post-game review**. The Stream Kit `overlay`
widget displays the same plan inline in place of the library.

## Rules

- **Finished match.** A Bo3 match counts when it is over by `match_results`' one rule:
  its stored result, else two game wins. A conceded game does not end a Best-of-3:
  Arena can start game 2 after an opponent concedes game 1. A conceded
  match does, and Arena says so once per match (a `MatchGameRoomStateChangedEvent` in
  state `MatchCompleted` with `finalMatchResult`, whose `MatchScope_Match` entry names
  the winning team). The tracker stores it on the match row (`matches.match_result`,
  `match_result_reason`, `match_result_source` `arena`; migration 44), also when it
  comes during sideboarding with no game on. A match without it is settled from its
  games once it is certainly over: two game wins (`games`), or one side ahead with a
  later game of another match after it or its last game two hours past (`inferred`, the
  side ahead). A level match (1–1) stays unknown. Unknown matches are left out of the
  record, the swaps and the "made" counts (`left_out`, the "N unfinished matches left
  out" hint), and `inferred_matches` counts the settled ones in view for a short note.
  The overlay hides the plan as soon as the match has a result.
- **All of a match's games.** The matches with a game in view (the opponent's shown
  name, the page's filters and the deck) are picked first, then every saved game of
  them is read, so a filter that cuts a match in two does not change how it is judged.
- **Swaps** are each later game's submitted main deck against game 1's of the same
  match (by `games.game_number`). A match without a saved game 1, or a game without a
  decklist, counts in the record and adds no swaps. Card names are cleaned as decklists
  are (the "(Type)" suffix dropped), so "Opt" and "Opt (Instant)" are one card.
- **Newest list.** The deck's newest submitted list from any game with it, a game 1
  first (a later game's main deck is boarded); its digest covers main deck and
  sideboard.
- **Group.** `deck_names.group_of` over the shown name, as the Matchups grid groups.

## Storage

The plan applies across date filters. The evidence follows the selected
period. If an opponent rename changes its archetype group, the saved plan
remains under the original group. The new group needs its own plan.


Migration 43 (and the schema baseline) add two tables, written only by the dashboard:

- `sideboard_plans`: `own_deck`, `opponent` (`COLLATE NOCASE`), `opponent_kind`
  (`group`), `side` (`any`), `own_deck_id` (the Arena deck id, which finds a plan after
  an Arena rename), `note`, `base_main_count`, `decklist_digest`, `created_at`,
  `updated_at`; `UNIQUE (own_deck, opponent, opponent_kind, side)`.
- `sideboard_plan_cards`: `plan_id`, `direction` (`in`/`out`), `position`,
  `display_name`, `quantity`, `arena_id`.

A reset keeps both (`RESET_KEPT_TABLES`: the player's writing, not tracked history).
Backups carry them; a merge skips them as tables and adds the backup's plans by key,
the local plan winning a clash (`sideboard_plans.merge_plans`).

## Endpoints

- `GET /api/matchup/sideboard?opponent_deck=<name>|group=<group>&deck=<own deck>&...`
  (`matchup_sideboard.py`, through the response cache with the page's filters): `decks`,
  `plan_group`, `deck_id`, `decklist`, `record`, `matches`, `swaps`, `bo3_matches`,
  `post_games`, `left_out`. Names resolve as `/api/matchup` does
  (`dashboard._matchup_scopes`); every read is one statement per slice of names or
  participant ids.
- `GET /api/sideboard-plans?group=<group>[&deck=<own deck>][&deck_id=<id>]`: `{ready,
  plan}`, or `{ready, plans}` without `deck`. Read-only, outside the response cache.
- `POST /api/sideboard-plans` (a whole plan) and `POST /api/sideboard-plans/remove`
  (`{deck, opponent, kind, side}`): local origin and JSON only (403), 400 for a body over
  64 KB or a field out of bounds, 409 without the tables, 503 when the database stays
  busy. One `BEGIN IMMEDIATE` transaction under `game_derived.WRITE_LOCK`; a save does
  not clear the response cache.
- The AI suggestion's routes are the AI Coach's: `POST /api/ai-review/estimate`,
  `/preview` and `/start` with `{kind: "sideboard", deck, group | opponent_deck}`, and
  `GET /api/ai-review?kind=sideboard&deck=&group=` (each saved suggestion with `stale`).
  See `ai_review_api.py`.
- `GET /api/overlay` carries `sideboard_plan` (`live_api._overlay_sideboard_plan`), null
  unless `state.sideboarding` matches the frozen game of an open Bo3. Older trackers
  without the field use the previous between-games rule. Its memo key adds the frozen match's opponent rows
  and, so that every save shows, the process's plan-write counter
  (`sideboard_plans.generation`) with the plan table's newest `updated_at` (stored to
  the microsecond) and row count.
