# Sideboard guide

What the matchup page's **Sideboard guide** tab and the overlay's between-games plan
do, and how they are stored and read. The design and its decisions are in
[the plan](plans/sideboard_guide_design.md).

## What you see

On an opponent deck's page (`#/matchup/<name>`, heading **Matchup**), a tab row sits
under the header: **Overview** (the page as it was) and **Sideboard guide**. The tab is
part of the address (`tab=sideboard`), so a link opens it cold; switching tabs
replaces the address, so Back still leaves the page.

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

## In the overlay

Between game 1 and game 2, and between game 2 and game 3, of a Best-of-3 match, the
deck panel shows, in the library's place, the saved plan for the deck being played
against the opponent deck's group; with no plan, the swaps of the last finished match
with that deck against that group (its game for the next game number, or its game 2);
with neither, the panel is unchanged. The header names the opponent deck with the
match's game chips; "Game N next" says who chooses play (the loser of the last game).
It goes back to the library when the next game starts. The Stream Kit `overlay` widget
shows the same view.

## Rules

- **Finished match.** A Bo3 match counts when it is over by `match_results`' one rule:
  its stored result, else two game wins. A conceded game does not end a Best-of-3:
  Arena plays game 2 after an opponent concedes game 1 (in the owner's history 7 of the
  8 times a Bo3 game was followed by another, it followed a concession). A conceded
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
- `GET /api/overlay` carries `sideboard_plan` (`live_api._overlay_sideboard_plan`), null
  outside the games of an open Bo3. Its memo key adds the frozen match's opponent rows
  and, so that every save shows, the process's plan-write counter
  (`sideboard_plans.generation`) with the plan table's newest `updated_at` (stored to
  the microsecond) and row count.
