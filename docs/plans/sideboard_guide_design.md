# Sideboard guide: design

Status: accepted. Direction A was chosen from three mockups, and the owner decided the
four open questions (see [Decisions](#decisions)).

## Intent

A Best-of-3 player wants to know what to bring in and take out against a given
opponent deck. Today the dashboard can tell them their game 1 and games 2–3 record
against it, but not what they boarded or what they meant to board.

The sideboard guide is a tab on the opponent deck's page. It holds the player's own
plan for one of their decks against that opponent deck, and puts beside it what they
actually did in recorded matches.

## What the data allows

The owner's history holds 20 Bo3 matches out of 1,344. Only 8 games came after
sideboarding, and no pairing of own deck and opponent deck has 5 or more. Decks grew to
61–63 cards after boarding, so ins and outs rarely pair up one for one.

So the plan, written by the player, is the core of the tab. Swaps seen in real games
are supporting evidence. Every part of the tab must read sensibly with zero or one
post-board game.

`game_deck_cards` holds each game's submitted main deck (`deck_zone = 'deck'`) and
sideboard. For a recorded Bo3 match, the cards brought in and taken out are each later
game's main deck compared with game 1's main deck of the same match.

Some old Bo3 matches are incomplete: later games were never saved. They are left out
of the evidence (see [Unfinished matches](#unfinished-matches)).

## Goals

- A saved plan per own deck and opponent deck: cards in, cards out, a short note.
- The plan first: it is the largest thing on the tab and the first thing read.
- Observed swaps from recorded matches, per card, with how often and the record.
- A Bo3 record split: game 1 and games 2–3, on the play and on the draw.
- The plan on the in-game overlay's deck panel between the games of a Bo3 match.
- Plain empty states for no plan, no Bo3 games, and one game.
- No change to any existing page's numbers.
- No new work for the tracker during play. The overlay reads the plan when it builds
  its payload between games; the tracker writes nothing new.

## Non-goals

- No suggested plan from card statistics. With 8 post-board games any suggestion
  would be noise.
- No plans for Brawl or limited. The matchup page covers constructed games only, and
  so does the tab.
- No changes to Arena decks. The plan is text in the tracker's database.
- No change to the deck page's existing "Sideboarding (Bo3)" section in this work
  (see [Things to know](#things-to-know-in-the-current-code)).

## Approaches

Three mockups were built from a copy of the owner's database.

**A. Plan first, on the opponent deck page (chosen).** A "Sideboard guide" tab beside
the matchup page's current content. The saved plan is the big card; the Bo3 record
split and a sortable swap list sit around it.
Cost: one opponent at a time. The player picks their deck on each opponent page, and
nothing shows one card across all matchups.

**B. The sideboard grid, on the deck page.** A deck page section: the player's cards
down the side, the opponent decks met in Bo3 across the top, tinted cells for what came
in and out.
Cost: the widest view. It needs column paging past about six opponent decks, and with
today's data most columns rest on one match. It puts observed data first, which is the
weakest data the tracker has.

**C. Match by match, a page of its own.** A new page with every matchup as a tile, each
match drawn as game 1 → swaps → game 2 → swaps → game 3.
Cost: a new page and nav entry, and it leads with match history that barely exists.
Long histories need folding.

**Why A.** The plan is the core, so it should sit where the player already goes to read
about an opponent. The matchup page already has the header, the record, the filters in
its address and the group/exact-name rules. A adds one tab and reuses all of it. B and C
both lead with observed swaps, which today are one match deep.

## Where it lives

The matchup page, `#/matchup/<name>` (heading "Matchup", `MatchupPage.tsx` hosting
`MatchupFocus.tsx`). The header card stays as it is on both tabs.

Under the header, a tab row: **Overview** (today's body: names in the group, record
cards, your decks, their cards, latest games) and **Sideboard guide**.

- The tab is part of the address: `tab=sideboard` in the query, so a link opens it
  cold, as the rest of the page's address does. `routes.matchupRouteHash` takes a `tab`
  option and `parseMatchupRoute` returns it. No `tab` means Overview.
- Switching tabs replaces the address (`location.replace`), so Back still leaves the
  page for the Matchups section, with the return mark as today.
- The tab is always shown on a constructed matchup page. A plan can be written before
  the first Bo3 match. A Bo1-only player sees one extra tab word; its empty state says
  what it is for.

### Own deck picker

A plan belongs to one of the player's decks. A "Your deck" picker sits at the top of
the tab.

- It writes the page's existing `deck=` filter into the address. The header then reads
  "With <deck>", and the Overview tab shows the same deck. One deck for the whole page
  is easier to follow than a second, tab-only deck.
- It lists the decks from `matchup_detail`'s `decks` (your decks against it), then any
  deck with a saved plan against this opponent that has no games in view.
- With no `deck` in the address, the tab picks: the deck whose plan was saved last,
  else the deck with the most Bo3 games against it, else the deck with the most games.
  The pick is shown, not written to the address, until the player changes it.
- Beside it, a hint: "N matches in Best-of-3 · M games after sideboarding".

### Layout

As in mockup A (its last section, the overlay, is the deck panel, not part of the tab):

```
[ Your deck: <picker> ]   N matches in Best-of-3 · M games after sideboarding

+------------------------------------+  +--------------------------+
| Your plan              saved <date>|  | Best-of-3 record         |
|  In  +3          | Out  -2         |  |         Play  Draw  All  |
|  +2 Card A  made 1 of 1            |  | Game 1   ..    ..    ..  |
|  +1 Card B  never                  |  | Games 2-3 ..   ..    ..  |
|  -2 Card C  made 1 of 1            |  | [Game 2] [Game 3] [Matches]
|  note                              |  +--------------------------+
|  61 cards after swaps   [Edit plan]|
+------------------------------------+
+------------------------------------------------------------------+
| What you boarded      M games after sideboarding                 |
| Card | Swap (+/- bar) | Made in | Record with it | Plan          |
+------------------------------------------------------------------+
```

Two columns above a 900 px container (as `.matchup-focus-columns`), stacked under it.
The tab shows at every width.

### The plan card

**Saved plan.** Title "Your plan", a "saved <date>" badge, and Edit plan.

- Two columns, In and Out, each with its total (+3, −2). Each line: count, card name
  (a `CardLink` with hover preview), mana cost, and "made N of M" from the evidence, or
  "never". With no post-board games the "made" column is not drawn.
- The count line: "<base> +in −out = <total> cards". The base is the main deck size of
  the deck's newest submitted list. The line is plain when the total is at or above the
  base, and in the warning colour only when it falls below (Arena would refuse the
  deck). Going to 61–63 is normal and gets no warning.
- The note, if any, under the columns.
- Lines that no longer fit the newest decklist are marked (see
  [Decklist changes](#decklist-changes)).
- Plans are keyed by group, so on an exact name's page, or a group with several names,
  a small line says whose plan it is: "Plan for every <group> deck".

**Editing.** Mockup A's editor: steppers on each line (1 to the copies available), ×
to remove, and two chip pickers under the columns. "Your sideboard" lists the
sideboard of the deck's newest submitted list; "Main deck" lists its main deck, lands
last. A chip already used is dimmed. A textarea for the note (up to 2,000 characters).
Save plan and Cancel. Saving posts the whole plan; Cancel drops the draft. Remove plan
sits in the editor behind a confirmation.

### The record split

"Best-of-3 record", counted over finished Bo3 matches with this deck against this
opponent deck, under the page's filters:

- rows Game 1 (before boarding) and Games 2–3 (after boarding);
- columns On the play, On the draw, All (`participants.went_first`);
- each cell a rate over W–L, tinted as the matchup grid does (`opponentGrid.cellTint`),
  bracketed and faint under `LOW_SAMPLE` (5) decided games, a dim dash for none;
- a strip under it: Game 2, Game 3 and Matches (each match once).

Its title says "finished matches", because the Overview tab's Best-of-3 card counts
unfinished matches too (see [Things to know](#things-to-know-in-the-current-code)).

### What you boarded

One row per card that changed between game 1 and a later game of the same match:

- Card (name, cost, type), Swap (a split bar, out to the left and in to the right,
  with the signed count), Made in ("N of M" post-board games), Record with it (W–L of
  the games where that swap was made), Plan ("✓ In plan", or "+ Add", which opens the
  editor with that line added).
- A `SortableTable`, default by Made in. No pagination below 12 rows.
- Rates are not shown here: W–L only. With 8 post-board games in the whole history a
  percentage per card would mislead.

### Empty states

| State | What the tab shows |
| --- | --- |
| No plan, no Bo3 games with this deck | "No plan for <deck> against <opponent> yet." and Start empty. The record and "What you boarded" are replaced by one line: "No Best-of-3 games with <deck> against this deck in view." |
| No plan, some post-board games | As above, plus Start from your last match (fills the editor with that match's game 2 swaps) and one line naming them: "Last match you brought in 2 Card A and took out 2 Card C." |
| Plan, no post-board games | The plan without the "made" column. "What you boarded": "No games after sideboarding yet. Your swaps show here after your next game 2." |
| One post-board game | Rows drawn as usual. Records are W–L only; the subtitle says "1 game after sideboarding so far". |
| Game 1 only (opponent left, or match unfinished) | Unfinished: left out, counted in the hint. No swaps. |
| Unfinished matches left out | A hint under the record: "2 unfinished matches left out". |
| No decklist recorded for the deck | The plan still shows. The editor cannot offer cards: "No decklist recorded for <deck> yet. Play a game with it and the tracker saves the list." |
| Database without the plan table | Evidence shows. The plan card says "Open the tracker once to save plans here." and Edit is disabled. |
| Own deck "(unknown)" | Not offered in the picker. |

## Unfinished matches

A Bo3 match counts in the evidence only when it finished, by the rule in
`match_results.py`: its stored result (Arena's own, stored since migration 44, or
settled from its games once it is certainly over), else two game wins. Every other Bo3
match is left out of the tab's record, swaps and "made" counts.

A first version also took a match whose last saved game ended by concession as over,
from a guess in the investigation query (`incomplete.sql`) that Arena ends the whole
match then. It does not: in the owner's history match `…:match:11` had game 1
"Opponent conceded/disconnected" and then games 2 and 3, and 7 of the 8 times a Bo3 game
was followed by another, it followed a concession. Nor does the database hold a
match-complete signal: `matches.ended_at` and `winner_participant_id` are rewritten at
each game's end and always equal the last saved game's (checked on all 21 Bo3 matches of
a copy), and the tracker's in-memory `arena_match_over` (Arena's
`MatchState_MatchComplete` / `finalMatchResult`) was not stored. Migration 44 stores
Arena's match result (`finalMatchResult`'s `MatchScope_Match` entry) and settles the
history: a match stopped one game ahead and certainly over counts for the side ahead
(`inferred`), a level one stays unknown. See [the reference](../SIDEBOARD_GUIDE.md).

A match is judged on all of its saved games: the matches with a game in view are picked
first (the opponent's shown name, the page's filters and the own deck), then every game
of them is read, one statement per slice of match ids.

A later game also needs a game 1 in the same match (by `games.game_number`, never by
position) and a submitted main deck for both games. Without them the game counts in the
record but adds no swaps.

Swaps are each later game against game 1 of the same match, not against the game before
it. Game 3 against game 1 says what the player had in for game 3; that is what a plan
describes.

## Storage

### Tables (migration 43)

A new additive migration, number 43, `AnalyticsStore._migrate_v43_sideboard_plans`,
in its own transaction with its `schema_migrations` row, as every migration is. Two
`CREATE TABLE IF NOT EXISTS` statements and one index; no `executescript`, no commit.
The same statements also go in the schema baseline, as migration 41's rules table did,
so both paths are idempotent.

```sql
CREATE TABLE IF NOT EXISTS sideboard_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  own_deck TEXT NOT NULL,
  opponent TEXT NOT NULL COLLATE NOCASE,
  opponent_kind TEXT NOT NULL DEFAULT 'group',  -- 'group' or 'name'
  side TEXT NOT NULL DEFAULT 'any',             -- 'any', 'play' or 'draw'
  own_deck_id TEXT,         -- Arena deck id when known
  note TEXT,
  base_main_count INTEGER,  -- main deck size when saved
  decklist_digest TEXT,     -- the newest list (main + sideboard) when saved
  created_at TEXT,
  updated_at TEXT,
  UNIQUE (own_deck, opponent, opponent_kind, side)
);

CREATE TABLE IF NOT EXISTS sideboard_plan_cards (
  plan_id INTEGER NOT NULL REFERENCES sideboard_plans(id),
  direction TEXT NOT NULL,  -- 'in' or 'out'
  position INTEGER NOT NULL,
  display_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  arena_id INTEGER,
  UNIQUE (plan_id, direction, display_name)
);
```

- Structured rows, not a JSON blob, as AGENTS.md asks for analytics data.
- The key columns are `NOT NULL` so the `UNIQUE` holds (SQLite treats NULLs as
  distinct). Every other column is nullable.
- `opponent` folds ASCII case (`NOCASE`), as rename rules and group lookups do.
  `own_deck` keeps its case, as `participants.deck_name` does.
- `opponent_kind` and `side` let the owner's answers below change without another
  migration. The first version writes one kind and `side = 'any'` only.
- Cards are keyed by display name, cleaned as decklists are (`_clean_card_name`, front
  face), so a reprint keeps its plan line. `arena_id` is only for images.
- No `ON DELETE CASCADE`: foreign keys are not switched on everywhere. A delete
  removes the plan's cards in the same transaction.

### The dashboard never migrates

Readers check that the table exists (`_table_exists`). Without it the plan read answers
`{"ready": false, "plan": null}` and the page shows the not-ready line. Every write
answers 409 with the message "Open the tracker once, then try again." This is the
pattern `deck_name_edits` uses for rename rules.

### Reset, backup, restore and merge

- **Reset:** `RESET_KEPT_TABLES`. A plan is the player's own writing, not tracked
  history, like the Deck Manager library. Add both tables there, and add "Sideboard
  plans" to the Reset page's kept list. The existing test that every table is in
  exactly one list catches a miss.
- **Backup and restore:** carried with the database, as every table is. No change.
  The restore preview may later count plans the restore would drop, as it counts Deck
  Manager decks; not in the first version.
- **Merge:** both tables go in `MERGE_SKIP_TABLES` (row ids would collide). A
  `merge_plans(conn, "src")` step, beside `merge_rules`, adds the backup's plans by key,
  and the local plan wins on a clash.

## Endpoints

### Reads

**`GET /api/sideboard-plans?group=<group>[&deck=<own deck>][&deck_id=<arena id>]`**, in a
new module `sideboard_plans.py`. Read-only connection, `no-store`, not cached: it is one
indexed row and its cards. It returns `{ready, plan}` where `plan` is
`{own_deck, own_deck_id, opponent, opponent_kind, side, note, base_main_count,
decklist_digest, created_at, updated_at, cards_in: [{name, quantity, arena_id}],
cards_out: [...]}` or null. `group` is the opponent's archetype group, which the evidence
endpoint returns as `plan_group` for the names in view; the page passes it, so the plan
read never resolves names. With `deck_id`, a plan saved under another name with that
Arena deck id is found when the name has none (an Arena rename). Without `deck` it
returns every plan against that group as `plans`, for the picker.

Keeping plans out of the cached response means a save never has to touch the response
cache or `_analytics_fingerprint`.

**`GET /api/matchup/sideboard?opponent_deck=<name>|group=<group>&deck=<own deck>&...`**,
the evidence, in `dashboard.py` through `cached_response`, with the page's filters. It
resolves names exactly as `matchup_detail` does (factor out that resolution so both
use one function) and returns:

- `deck`: the own deck read and its Arena `deck_id`; `decks`: every own deck with
  constructed games against it, under the filters but not the deck filter, with its games
  and Bo3 games, for the picker; `plan_group`: the group the plan is keyed by;
- `decklist`: the deck's newest submitted main deck and sideboard, each line with name,
  quantity, type and cost (`card_mana`), and its digest;
- `record`: the split above, over finished matches;
- `matches`: newest first, each with its date and games (number, play/draw, outcome,
  `in` and `out` against game 1);
- `swaps`: per card and direction, copies, games made in, wins, losses;
- `post_games`, `left_out` (unfinished matches).

It reads only the Bo3 games of this pairing: games picked by the page's
`_games_filter`, the shown-name scopes and the own deck, then their decklists through
`_in_chunks` on participant ids. One statement per slice, never one per game. Time it on
a `scripts/build_scaled_db.py` copy, and check that `scripts/dashboard_payloads.py diff`
prints `0 differ` for the existing pages.

### Writes

**`POST /api/sideboard-plans`** saves a whole plan:

```json
{"deck": "<own deck>", "deck_id": "<arena id or null>",
 "opponent": "<group or name>", "kind": "group", "side": "any",
 "note": "...", "cards_in": [{"name": "Card A", "quantity": 2}],
 "cards_out": [{"name": "Card C", "quantity": 2}]}
```

**`POST /api/sideboard-plans/remove`** takes `{deck, opponent, kind, side}`.

Both follow the guard of the other dashboard writes (`/api/deck-renames`):

- 403 unless the `Origin` host is `localhost`, `127.0.0.1` or `::1` (or absent) and
  `Content-Type` is `application/json`;
- 400 for a body over 64 KB, bad JSON, or a field out of bounds: deck and opponent 1–200
  characters, `kind` and `side` from their lists, quantity 1–60, at most 40 lines a
  side, no name on both sides, note at most 2,000 characters;
- 409 without the table; 503 when the database stays busy;
- one `BEGIN IMMEDIATE` transaction under `game_derived.WRITE_LOCK`: replace the plan
  row by key, delete its cards, insert the new ones. The response is the saved plan.
- The server does not check lines against the decklist. The list may change; the page
  marks lines that no longer fit.

The POSTs close the connection, as the others do. `scripts/preview_deck_manager.py`
keeps them disabled, as it does every POST outside its list.

## Decklist changes

A plan is kept by own deck name and stays when the list changes
([Decisions](#decisions), 2). Each time it is shown, its lines are checked against the
deck's newest submitted list:

- an In line whose card is not in the sideboard, or has fewer copies, is marked "not in
  your sideboard now";
- an Out line whose card is not in the main deck, or has fewer copies, is marked "not in
  your deck now";
- when the list's digest differs from the one saved with the plan, a line under the plan
  says "Your list changed after you saved this plan."

Nothing is deleted or rewritten automatically. When an Arena rename changes the deck's
name, `own_deck_id` finds the plan, and the next save stores the new name.

## Decisions

The owner decided the four questions this design left open.

**1. A plan belongs to your deck plus the opponent's archetype group.** One plan covers
every name in the group. Rows are stored with `opponent_kind = 'group'` and `opponent` the
group's name (`deck_names.group_of`, as the Matchups grid groups names). An exact name's
page shows its group's plan and says so ("Plan for every <group> deck"). The evidence
endpoint returns the group of the names in view (`plan_group`), and the plan read takes
that group, so the page never resolves a name's group twice.

**2. When your decklist changes, the plan is kept** and lines that no longer fit are
marked, as [Decklist changes](#decklist-changes) describes. Nothing is deleted or
rewritten automatically.

**3. One plan per pairing**, with the note for play/draw differences. Rows are stored with
`side = 'any'`; the column stays so a later split needs no migration.

**4. The in-game overlay shows the plan in the first version.** See
[In the overlay](#in-the-overlay).

## In the overlay

Between game 1 and game 2, and between game 2 and game 3, of a Best-of-3 match, the
overlay's deck panel shows, in place of the library:

- the saved plan for the deck being played against the opponent's deck (its group);
- with no plan, the swaps made in the last finished match with that deck against that
  group (the game about to be played against game 1 of that match, or its game 2 when it
  had no such game);
- with neither, nothing changes: the panel shows what it shows today.

It goes back to the library when the next game starts. Mockup A's last section shows the
look: the deck name and colours, "vs <opponent deck>" with the match's game chips (W/L for
games played, the next game dashed), "Game N next" with who chooses play (the loser of the
last game), In and Out rows with counts and costs, the note, and a footer ("61 cards after
swaps · Your plan", or the last match's date and record · "Last match").

- `/api/overlay` carries it as `sideboard_plan` (`live_api._overlay_sideboard_plan`):
  null during a game, in Bo1, once a side has two game wins, when the tracker is off,
  and when there is nothing to show. Once Arena's match result is stored (a player
  conceded or left the match, even during sideboarding), the plan comes off. Its inputs are the frozen last game
  (`last_game_json`, already in the memo key), the match's saved games, the opponent's
  shown deck name and the plan table; the memo key adds the frozen match's opponent
  rows, the process's plan-write counter and the plan table's newest `updated_at` (to
  the microsecond) and row count, one indexed read each on the poll connection.
- A database without the plan table, or an opponent deck with no name yet, gives no plan;
  the last match's swaps still show when the group is known.
- The panel view lives in `overlay/src` (`sideboardPlan.ts` for the pure helpers,
  `components/PlanView.tsx`), and the Stream Kit `overlay` widget mirrors it
  (`ui/src/stream/overlayView.ts` and `OverlayWidget.tsx`, with its CSS in
  `stream.css`), as every mirrored overlay view does.
- No overlay setting turns it off in the first version (a new setting is mirrored in
  `settings.rs`); the panel's other settings still apply.

## Known limits

- A rename rule can move an opponent name into another group. Its plan stays under the
  old key and does not show on the new group's page. Moving plans with renames is a
  follow-up.
- Plans do not follow the page's Period filter. Evidence does.
- No plan list across all opponents. A "Sideboard plans" view on the deck page could
  come later.
- The overlay names the opponent's deck from the match's saved games. Before Deck AI or
  the deck-names file has named it, the overlay shows the library as usual.

## Things to know in the current code

- The deck page already has a "Sideboarding (Bo3)" section
  (`dashboard._deck_decklist_analysis`, rendered in `DeckDetailPage.tsx`). It diffs each
  game against the game before it, takes the first game in view as game 1 (by position,
  not `game_number`), and runs one query per post-board game for opponent colours. The
  guide uses game 1 by number and reads in slices. The two will show different counts for
  game 3 swaps. Aligning the deck page is a separate change.
- `_matchup_bo3_matches` counts a level (unfinished) match in `matches`, and the Bo3
  game split counts its game 1. The guide leaves unfinished matches out, so its record
  says "finished matches" to explain any difference.
- AGENTS.md's matchup page heading line was corrected to "Matchup" before this work.

## Tests

Python (`tests/test_sideboard_plans.py`, `tests/test_matchup_sideboard.py`):

- migration 43 creates both tables, runs twice safely, and rolls back alone on failure;
- reads on a database without the tables answer `ready: false`; writes answer 409;
- save, replace and remove; cards replaced in one transaction; key folding of opponent
  case; `own_deck_id` finds a renamed deck;
- every 400 bound; 403 for a foreign Origin and for a non-JSON Content-Type;
- `merge_plans` adds the backup's plans and keeps the local one on a clash; the reset
  table test passes with both tables in `RESET_KEPT_TABLES`;
- evidence over small built matches: 2–0, 2–1, a conceded 1–1 (left out), an unfinished
  1–1 (left out, counted in `left_out`), a match whose game 1 was not saved (record only),
  a game with no decklist; game 3 compared with game 1; two-faced names cleaned once;
- zero and one post-board game; group and exact-name resolution matching
  `matchup_detail`; the page filters; more names than one SQL slice (`_in_chunks`);
- `scripts/dashboard_payloads.py diff` prints `0 differ` for existing pages.

UI (vitest), pure helpers in `ui/src/sideboardGuide.ts`:

- the count line and its warning rule; lines that no longer fit a list; "made N of M";
  the start-from-last-match draft; the picker's default deck;
- `routes` round-trips `tab=sideboard` with group and filters;
- `SideboardGuide.test.tsx`: tab switch replaces the address; each empty state; edit,
  save (JSON body and Content-Type), cancel, remove; 409 and 403 messages; an older
  tracker with neither endpoint: the tab still shows (the page cannot know without a
  request, and the dashboard and tracker ship together) and says the tracker has no
  Sideboard guide yet.

Then `tsc -b`, lint and a fresh build, and the usual layout checks in Firefox and at
about 800 px tall.

## When this is accepted

- Done with the build: a row in `docs/plans/INDEX.md`, the reference page
  `docs/SIDEBOARD_GUIDE.md`, AGENTS.md (tables, endpoints, reset/merge lists) and a
  `CHANGELOG.md` entry.
