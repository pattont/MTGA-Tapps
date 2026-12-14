# Drafts

A **Drafts** section: every limited event the player enters, saved on its own. For a
draft, every pack shown and every card taken; for Sealed, the pool; then the deck built
from it and the games played with it. The games stay where they are (Recent Games, All
Games, the deck page, Formats); this section is a window over limited play only.

Not for the release being prepared. Nothing here is built.

## Why

The tracker records limited games but nothing before the first game: which cards were
offered, which were taken, what was left out of the deck. A draft is half decided before
a game starts, so a player reviewing limited play has only half of it. The section's
unit is the **run**: one entry into a limited event, from the first pack (or the opened
pool) to the last game.

## What was found (2026-12-04)

- The tracker reads no draft line today. `event_router` files `EventJoin`,
  `EventClaimPrize` and `EventEnterPairing` under `event_lifecycle` and nothing acts on
  them; there is no table for packs, picks or pools.
- No draft line exists in any Arena log on the development Mac (current, previous and the
  14 archived sessions): no `Draft.Notify`, no `BotDraft*`, no `*DraftMakePick`, and no
  limited course in any `EventGetCoursesV2` answer. **The line shapes below are reported by
  public open-source parsers and are unverified against our own logs.** Stage 0 exists
  because of this.
- The database holds 24 limited games (Premier Draft, Traditional Draft, Sealed,
  Traditional Sealed). In them one Arena deck id is one run: two Sealed deck ids with three
  losses each, one Premier Draft deck id with eight games. The newest Sealed games carry
  `game_deck_cards` rows for the main deck (40) and the sideboard (56), so a limited game's
  submitted list holds the cards left out too. Older ones have no list.
- Arena starts a new `Player.log` at each launch and keeps one older file,
  `Player-prev.log`. The tracker tails from the end of the file, so a draft made before
  the tracker started is in the log but never read.
- The pattern to copy exists: `tracker_lifecycle._process_new_events` hands whole log
  entries to `deck_capture.DeckCapture` behind a cheap substring test, before any
  tracked-match gate, inside a `try` that can never stop tracking, and
  `deck_capture.capture_log` replays a whole log file through the same consumer.

### Line shapes to verify (Stage 0)

| Event | Reported line | Reported fields |
| --- | --- | --- |
| Pack shown, player draft (Premier, Traditional) | `[UnityCrossThreadLogger]Draft.Notify {...}` | `draftId`, `SelfPack`, `SelfPick` (from 1), `PackCards` (comma-joined Arena ids) |
| Pick, player draft | `==> EventPlayerDraftMakePick {"id", "request": "<JSON text>"}` | `DraftId`, `GrpIds` (a list; two in Pick-Two), `Pack`, `Pick` |
| Pack and pick together, player draft | a `LogBusinessEvents` line whose JSON has `PickGrpId` | `DraftId`, `EventId`, `PackNumber`, `PickNumber`, `CardsInPack`, `PickGrpId`, `AutoPick`, `TimeRemainingOnPick` |
| First pack and state, bot draft (Quick) | `BotDraftDraftStatus` | `EventName`, `DraftStatus`, `PackNumber`, `PickNumber` (from 0), `DraftPack`, `PickedCards` |
| Pick and next pack, bot draft | `BotDraftDraftPick` request and answer | `PickInfo.CardIds` (or `CardId`), `PackNumber`, `PickNumber`; the answer carries the next `DraftPack` |
| Draft finished | `DraftCompleteDraft`, or a course with `CurrentModule` `DeckSelect`, or `DraftStatus` `Completed` | the course, with `CardPool` |
| Event joined; Sealed pool | `EventJoin` answer | `Course`: `CourseId`, `InternalEventName`, `CardPool` |
| Run state | `EventGetCoursesV2` answer | `Courses[]`: `CourseId`, `InternalEventName`, `CurrentModule`, `CurrentWins`, `CurrentLosses`, `CardPool`, `CourseDeck`, `CourseDeckSummary` |
| Deck submitted | `==> EventSetDeckV3` (already read by `deck_capture`) | `EventName`, `Summary.DeckId`, `Deck` piles |
| Run over | `EventClaimPrize` | the event name |

A second reference, read 2026-12-10: 17Lands' open-source uploader
(`github.com/rconroy293/mtga-log-client`, GPL v3) is kept working against live Arena logs
and reads these same lines, under the keys `Event_Join`, `BotDraft_DraftPick`,
`Event_SetDeck`, `Event_GetCourses` and `Event_ClaimPrize`; a bot-draft pack is any JSON
with `DraftStatus` `PickNext`. It is where the `LogBusinessEvents` row above comes from.
Read it beside the real logs in Stage 0. It is still a report, not our own evidence.

Open questions for Stage 0, each answered from a real log before Stage 1 is finished:
whether pack 1 pick 1 of a player draft arrives as `Draft.Notify` or inside another
message; whether `draftId` is the course's `CourseId`; how a draft resumed after Arena
restarts reads (a bot draft is reported to return earlier picks in `PickedCards` sorted
by id, with no pick position); what a timed-out automatic pick looks like; what a
Pick-Two draft, a Cube draft and a Midweek Magic draft write; and whether a limited
deck's id ever changes inside one run.

## Decisions

1. **The unit is the run.** One row per entry into a limited event. Drafts and Sealed are
   both runs (`kind` `draft` / `sealed`); a Sealed run has a pool and no packs.
2. **Capture is independent of game tracking**, like the Deck Manager's deck capture: it
   runs for every limited event whatever Saved game modes says, never blocks tracking,
   and a failure costs one diagnostics line. Games link to a run only when they were
   saved.
3. **The raw lines are kept.** Every draft and course line a run was built from is stored
   scrubbed (`log_sanitize.scrub_raw_log`) and compressed (`payload_codec`), about 45
   small lines a draft. The shapes are unverified and Arena changes them, so a run must be
   rebuildable after a parser fix, and a reported draft must be able to become a fixture.
   Unlike `raw_game_payloads` these are never pruned: they are small and are the only
   copy.
4. **Structured rows, not a blob**: one row per card in a pack, one per pick. Later
   questions ("what did I pass", "how late did this card go") are queries.
5. **Catch up at launch.** After "Now ready to track", a daemon thread replays
   `Player-prev.log` and then `Player.log` through the capture, draft lines only. Every
   write is an upsert keyed by run, pack and pick, so replaying is harmless. This is what
   saves a draft made before the tracker was opened.
6. **Arena's numbers win.** The record is the course's `CurrentWins` / `CurrentLosses`
   when seen, else counted from the run's matches by `match_results.match_outcome` (a Bo3
   once). The pool is the course's `CardPool` when seen, else the picks, else the newest
   linked game's main deck plus sideboard.
7. **History is shown honestly.** Limited games recorded before this feature become runs
   built from the games alone (`source` `games`): record, deck and games, with "Packs and
   picks were not recorded" where the picks would be. Nothing is guessed.
8. **Gold is the pick.** The site already reserves gold for what the player chose. The
   card taken is outlined in gold with a "Your pick" tag. The section's own accent is a
   new token (`--draft`), chosen in the mock from colours not already reserved (violet
   Review, teal Replay, orange Deck Manager, pink support, `--ai` blue, `--on-play` teal,
   `--on-draw` purple, green Buy on Paper).
9. **Picked cards are shown as card stacks**, the way Arena's own deck builder lays a
   deck out: one column per mana value, rising left to right, lands in the last column
   on the far right, the cards of a column lying on top of each other so each shows its
   name bar and the lowest shows whole. This is the view for the pool so far, the deck,
   the cards left out and a Sealed pool. A list of names is the fallback, never the
   first view (see The page, Card stacks).
10. **No setting.** Drafts are saved like games. No network request is added: card names
   and types come from Arena's local card database, pictures from the existing image
   path.
11. **Out of this plan** (each a later plan of its own): card ratings from public data
    and sending games to 17Lands (planned in [Draft data in and out](DRAFT_DATA.md)), a
    pick helper in the in-game overlay during a draft, an AI Coach draft review, a
    shareable draft image, and the Stream Kit's event-run widget (`STREAMING.md` already
    lists it; it should read these tables when built).

## Storage (migration 50 and the schema baseline)

All nullable where a value can be unknown. Readers check the tables exist; the dashboard
never creates them.

- `limited_runs`: `id` (the tracker's own), `kind`, `event_name` (Arena's raw id, as
  `matches.event_name` holds it; the label and set code come from `format_normalizer`,
  never stored), `arena_course_id`, `arena_draft_id`, `deck_id` (the course deck's Arena
  id), `started_at`, `drafted_at`, `ended_at`, `status` (`drafting` / `building` /
  `playing` / `finished`; NULL = unknown), `wins`, `losses`, `record_source` (`arena` /
  `games`), `source` (`live` / `catch_up` / `games`), `picks_expected`, `picks_seen`,
  `cards_per_pick` (1 or 2), `created_at`, `updated_at`. Unique on `arena_course_id` and
  on `arena_draft_id` where not NULL.
- `limited_run_pack_cards`: `(run_id, pack_number, pick_number, position)` primary key,
  `arena_id`, `display_name`, `seen_at`. Numbers are stored from 1 whatever Arena writes.
  `position` is Arena's order in the pack.
- `limited_run_picks`: `(run_id, pack_number, pick_number, slot)` primary key,
  `arena_id`, `display_name`, `picked_at`, `auto_pick`. `pack_number` and `pick_number`
  are NULL-able for picks recovered without a position (their key then uses a negative
  running `pick_number`); the page lists those as "Earlier picks".
- `limited_run_pool`: `(run_id, arena_id)` primary key, `display_name`, `quantity`.
- `limited_run_deck_cards`: `(run_id, deck_zone, arena_id)` primary key, `display_name`,
  `quantity`: the newest list submitted for the run, replaced whole on each submit.
- `limited_run_matches`: `(run_id, match_id)` primary key, `linked_by` (`course` /
  `deck_id` / `window`).
- `limited_run_raw`: `run_id` (NULL until the line is tied to a run), `seq`, `logged_at`,
  `kind`, `payload` (compressed).

Names follow the existing card tables: `display_name` from the card database at capture,
"Card #N" when unknown and repaired by the existing label repair. Each captured card
also gets its `cards` row (`analytics_persistence.upsert_card`) so colours, cost and type
are there for cards never played in a game; the colour, mana and stats backfills run
after a draft completes as they do after a game.

Housekeeping, all in the same change as the migration: every table in `RESET_TABLES`
(runs describe games a reset deletes; the Reset page's deleted list says so) and
`MERGE_SKIP_TABLES`, with a `merge_runs` called from `backup.merge_snapshot_into` (a run
found again by course id, draft id, or event name and start time; the local run wins;
match links re-made by match id); the dashboard fingerprint folds in the runs' count and
newest `updated_at` only when the table exists; `db_audit` reports runs whose links point
at missing matches.

## Capture (Stage 1)

- `draft_log.py`, pure: `parse(entry) -> Optional[DraftEvent]` for the shapes above.
  Tolerant by rule: field-name variants accepted, a missing field leaves a value None, a
  bad line returns None and never raises. Typed events: `PackShown`, `PickMade`,
  `DraftFinished`, `CourseSeen`, `DeckSubmitted`, `RunEnded`.
- `draft_capture.py`: `DraftCapture(conn, name_resolver).consume(entry)`, shaped like
  `DeckCapture`. It keeps the run under way in memory, writes each event in one
  transaction under `game_derived.WRITE_LOCK`, and stores the raw line first.
- The gate in `_process_new_events` tests only the start of the entry's body (the
  marker follows the logger tag), so a multi-kilobyte game message costs one short
  comparison. Measure the tracker's line rate before and after on an archived session;
  it must not move.
- `capture_log(conn, path)` for the launch catch-up (Decision 5), started beside the
  `game_derived` backfill and stopped from the same `finally`.
- A pick with no pack, a pack with no pick, a draft abandoned half way and a run with no
  games are all valid stored states, never errors.

## Runs, games and history (Stage 2)

- `limited_runs.py` owns the rules. A match joins a run when its `matches.event_name` is
  the run's and, in order: the course named it (`course`), its player `deck_id` is the
  run's (`deck_id`), or it started inside the run's window, from the run's start to its
  end or the next run of that event (`window`). The link is written after the game save,
  beside the match-result write, under `WRITE_LOCK`, and never costs the game.
- History pass (a daemon thread with a `maintenance_state` watermark by `games.rowid`,
  batches of 50): limited games with no run are grouped by event name and player deck id
  into `source` `games` runs; a game with a missing or all-zero deck id joins the nearest
  run of its event within 12 hours, else stands alone.
- The run's colours are the newest linked game's stored `game_derived.deck_colors`, else
  `score_deck_colors` over `limited_run_deck_cards`. One rule, in this module.

## Routes (Stage 3)

Both read-only, through `cached_response`, id lists through `_in_chunks`. No display
name of either player is in either payload.

- `GET /api/drafts?kind=&set=&days=|since=&until=`: `{ready, runs, sets, totals}`. A run:
  `id`, `kind`, `label` ("Premier Draft"), `set`, `started_at`, `colors`, `wins`,
  `losses`, `status`, `games`, `picks` (`full` / `partial` / `none`), `trophy` (true at
  the event's full wins). `totals`: runs, record, win rate, average wins a run, trophies.
  `ready: false` and empty lists without the tables.
- `GET /api/draft?id=` (404 for an unknown id): the list row plus
  - `packs`: `[{pack, picks: [{pick, seen_at, cards: [{arena_id, name, mana_cost, colors,
    type, image, print, picked, in_deck}], picked: [...], seconds, auto_pick,
    pool_before}]}]`. `in_deck` is `main` / `left_out` / null, from the run's deck.
    `image` is a local cards.scryfall.io url from `card_art.card_images`; `print`
    (`set/number`) is sent for a card the id cache misses, as replays do.
  - `earlier_picks` (picks with no position), `pool`, and `wheel` when it can be worked
    out (Stage 6).
  - `deck`: `main` and `left_out` rows (`name`, `quantity`, `mana_cost`, `type`,
    `picked_at`: a list of `{pack, pick}`, one per copy), `card_info` as the Deck
    Manager's dialogs take it, `curve`, `colors`, `lands`, and `arena_export` (the text
    Copy Arena Deck gives).
  - `games`: All Games rows (`_GAME_LIST_COLUMNS`, `_finish_game_list_rows`) with the
    match's `match_result`, newest first.
- `scripts/dashboard_payloads.py` dumps `drafts.all` and one `draft.<id>`;
  `tests/test_scaling_tools.py` reads the list over more runs than SQLite binds.

## The page

`#/drafts` (the newest run selected) and `#/drafts/<id>?tab=picks|deck|games&pack=&pick=`
(`routes.draftsRouteHash` / `parseDraftsRoute`; the address alone opens any pick cold).
Opened from a Drafts tile in the sidebar with the Review and Replay tiles, in `--draft`.

Two panes, one window tall like the Live Scoreboard, each pane scrolling on its own:

```
 Drafts                                                      [ Deck report ]
 ┌ All | Draft | Sealed   Set ▾ ┐  ┌ PREMIER DRAFT · TRK            7–2 ┐
 │ Premier Draft · TRK      7–2 │  │ Dec 3, 21:40  ●●   Finished        │
 │ Dec 3, 21:40  ●●             │  │ [ Picks ] [ Deck ] [ Games ]       │
 │ Quick Draft · TRK        5–3 │  │ Pack 1  ▣▣▣▣▣▣▣▣▣▣▣▣▣▣             │
 │ Sealed · TRK             1–3 │  │ Pack 2  ▣▣▣■▣▣▣▣▣▣▣▣▣▣  <- pick    │
 │ Premier Draft · MSH      7–1 │  │ Pack 3  ▣▣▣▣▣▣▣▣▣▣▣▣▣▣     strip   │
 │   Picks not recorded         │  │ Pack 2, pick 4 · 11 cards          │
 │ ...                          │  │ [card][card][PICK][card][card]...  │
 └──────────────────────────────┘  │ Your pool so far · 17 cards        │
                                   │  1    2    3    4    5   6+  Lands │
                                   │ ┌──┐ ┌──┐ ┌──┐ ┌──┐ ┌──┐           │
                                   │ ├──┤ ├──┤ ├──┤ │  │ │  │   card    │
                                   │ │  │ ├──┤ ├──┤ └──┘ └──┘   stacks  │
                                   │ └──┘ ├──┤ │  │                     │
                                   │      │  │ └──┘                     │
                                   │      └──┘                          │
                                   └────────────────────────────────────┘
```

### Card stacks

One component, `CardStacks` (pure layout in `ui/src/drafts/cardStacks.ts`, tested), used
wherever picked cards are shown:

- Columns by mana value, left to right: 0 and 1 together, 2, 3, 4, 5, 6 and more, then
  **Lands** as the last column on the far right. Mana value is `cards.mana_value` (X is
  0, a two-faced card its front face, as everywhere else); a card with no known cost goes
  in a "?" column before Lands, and an empty column keeps its place so the shape of the
  curve stays readable.
- Inside a column the cards lie on top of each other, each offset down by the height of
  its name bar, so every card's name and cost show and the lowest card shows whole. Each
  copy is its own card (two copies are two cards, as in Arena). Order inside a column:
  creatures first, then the rest, each by colour (WUBRG, multicolour, colourless), then
  name.
- The column's head gives its mana value and its count, so the stacks are the mana curve
  and no separate chart is needed beside them.
- Pointing at or focusing a card lifts it above its stack and shows the site's hover
  preview (`CardLink previewOnly`). Each card can carry one small tag on its name bar:
  its pick ("P1·P3") on the Deck tab.
- To a screen reader the stacks are one list per column ("3 mana, 5 cards"), each card a
  link named by the card. Arrow keys move inside and between columns.
- Sizes: `compact` (the pool so far under a pack) and `full` (the Deck tab, the Sealed
  pool). The columns shrink with the pane; under 640 px of container width the view is
  the list by type (`DeckCardLists`).
- Pictures follow the page's one rule (local urls first, one batched lookup for the
  rest); a card without a picture is drawn as a name bar with its cost and colour, which
  is all a stacked card shows anyway.

- **Run list** (left): All / Draft / Sealed, a Set select when the history holds more
  than one set; each row the label and set, the date, the deck's colour pips, the record
  in the W/L colours, a trophy mark at full wins, and one faint line for a run without
  picks or still under way. Above the list, small tiles from `totals`.
- **Header** (right): label and set, date, pips, the record large, the status.
- **Picks tab** (Sealed: **Pool**, the whole pool as card stacks, one row of stacks per
  colour, cards that made the deck marked):
  - The **pick strip**, ours: one row a pack, one small tile a pick showing the taken
    card's art with a colour edge, so the whole draft and its colour drift read at a
    glance; a gap where a pick was not seen. The selected tile is outlined. It replaces
    plain numbered buttons.
  - Under it the selected pick's pack as card pictures in Arena's order, the taken card
    outlined in gold with "Your pick"; each card a `CardLink previewOnly`; a small mark on
    a card that ended in the deck. A line gives "Pack 2, pick 4 · 11 cards · took 14 s".
  - "Your pool so far": the picks before this one as compact card stacks, which grow by
    one card as the player steps through the picks (the card just taken arrives in its
    column), with a colour-count bar above them.
  - Left and right arrows step a pick, up and down a pack; the address follows with
    `location.replace`, so Back leaves the page.
- **Deck tab**: the main deck as full-size card stacks, each card with its pick tag
  ("P1·P3") on its name bar; colours and land count in the heading; "Left out · N cards"
  under it as a second, compact set of stacks with the same tags; Copy Arena Deck. A
  Stacks | List switch (remembered in localStorage) gives the list by type
  (`DeckCardLists`, cost on the right, pick tags as pills). Clicking a pick tag opens
  that pick.
- **Games tab**: a `SortableTable` of the run's games with the shared Recent Games
  columns (`makeRecentGameColumns`), a Traditional run rolled up by match
  (`matchResult.matchOutcome`), game and replay links that return here.
- States, each padded inside its box: no runs at all (what gets saved from the next
  event on, and that earlier picks cannot be recovered because Arena's log no longer has
  them); a run from games only; a draft under way (what is saved so far, read again when
  the tab regains focus); a pick whose pack was not seen; `ready: false`.
- Under 900 px the list becomes a select above the run. Card pictures never burst
  Scryfall: local urls first, the rest in one `scryfallFetch` collection batch by
  printing, a named placeholder until found.
- Pure rules in `ui/src/drafts/` with tests (`draftsModel.ts`: the strip, pool before a
  pick, pick tags, stepping, the words; `draftsApi.ts`; `useDraft.ts`), components beside
  them, styles in a `.drafts-*` block with a container query on the page.

Links in: Game Detail's header names the run ("Premier Draft · TRK, 7–2") for a game that
has one; a limited row of the Formats table links to the section filtered by its set.

## Stages

Each stage is one agent's work and ends green on its own checks. 1 and 4 can run side by
side; 2 needs 1; 3 needs 2; 5 needs 3 and an approved mock; 6 needs 5.

0. **Evidence.** Needs the maintainer: with Detailed Logs on, play one Quick Draft, one
   Premier Draft (restart Arena once in the middle of pack 2) and open one Sealed pool,
   archiving the log after each (`/log-watch` archives it before Arena overwrites it).
   An agent then answers the open questions, writes a Drafts section in
   `docs/MTGA_LOG_FORMAT.md`, and cuts anonymized fixtures into `tests/fixtures/drafts/`
   with a small export script. Stage 1 may start before this from the reported shapes;
   it is not done until its tests run on the real fixtures.
1. **Capture**: migration 50 and the baseline, `draft_log.py`, `draft_capture.py`, the
   gate, the launch catch-up, reset / merge / fingerprint / audit. Tests: each shape and
   its variants, replaying a log twice changes nothing, a resumed draft, a pick with no
   pack, a failing consumer never stops `_process_new_events`, and the
   `replay_capture_baseline` console output is byte-identical.
2. **Runs and history**: `limited_runs.py`, the link at game end, the history pass.
   Tests on a database built from fixtures; on a copy of a real database the 24 existing
   limited games must come out as the runs their deck ids show.
3. **Routes**: both endpoints, the payload dump entries and the scaling test.
   `dashboard_payloads.py diff` on every existing page must print `0 differ`.
4. **Mock, before any page code.** A static page in the dashboard's own styles from a
   real captured run (until one exists, the real Sealed pool in the database plus picks
   marked as made up): list, Picks with the strip and the pool as card stacks, Deck as
   card stacks, Games, both themes, at 1440 and
   900 px wide and 800 px tall. The maintainer picks `--draft` and approves the look
   here; a plain table of picks is not an acceptable Picks tab.
5. **The page**: routes, the tile, the three tabs, every state above, the cross links.
   vitest, `tsc -b`, lint, build; headless Chrome and Firefox at 1440×800 and 900 px in
   both themes on a database copy.
6. **The wheel.** From the first pick where a pack comes back, show that pack as first
   opened with the cards taken since greyed out and the player's own earlier pick
   marked: the one place a draft shows what the table took. The table size is worked out
   from the packs (which later pack is a subset of which earlier one, pooled over the
   whole pack), never assumed to be eight. Bot drafts have no table and show nothing.
7. **Docs**: `docs/DRAFTS.md` as the reference, the README, `CHANGELOG.md`, the Reset
   page's lists, `AGENTS.md` (modules, tables, invariants), and this plan cut down to
   what is left.

## Invariants to add to AGENTS.md when built

- Draft capture never blocks tracking, game end or launch, and is independent of which
  game modes are saved.
- A stored pack, pick or pool is only what Arena wrote. A pick position that was not
  seen is stored as unknown, and a run without picks says so.
- Replaying a log never changes a stored run.
- The raw draft lines are scrubbed before they are stored and are never pruned.
- A reset deletes runs with the games; a backup carries them; a merge keeps the local
  run.

## Not checked

Everything. No draft line has been seen by this project, no query has been timed, and no
layout exists yet.
