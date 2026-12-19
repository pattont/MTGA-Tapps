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

## Review update (2026-12-19)

[Evidence and overlay proposal](17lands.md) covers public log examples, both
17Lands parsers and the split between history and live pack availability.
Start with those shapes now. Verify each format against local logs before
claiming complete coverage. The overlay is a parallel follow-up.
Use the [build checklist](DRAFT_BUILD.md) for implementation order, reader
and storage decisions, test cases and release criteria.

## What was found (2026-12-04)

- The tracker reads no draft line today. `event_router` files `EventJoin`,
  `EventClaimPrize` and `EventEnterPairing` under `event_lifecycle` and nothing acts on
  them; there is no table for packs, picks or pools.
- No draft line exists in any Arena log on the development Mac (current, previous and the
  14 archived sessions): no `Draft.Notify`, no `BotDraft*`, no `*DraftMakePick`, and no
  limited course in any `EventGetCoursesV2` answer. **The line shapes below are reported by
  public open-source parsers and are unverified against our own logs.** Stage 0 exists
  because of this.
- The [24-game recheck](DRAFT_BUILD.md#historical-acceptance-case) found
  seven inferred deck groups, an all-zero deck id and six Traditional games
  with unreliable match grouping. Only four games have submitted lists.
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
| Draft finished | `DraftCompleteDraft`, or a course with `CurrentModule` `DeckSelect`, or `DraftStatus` `Completed` | look for `DraftId`, `CourseId`, `InternalEventName` and `CardPool` together, or a final bot `PickedCards` |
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

Check per format as logs become available:
whether pack 1 pick 1 of a player draft arrives as `Draft.Notify` or inside another
message; which responses link the separate draft and course IDs; how a draft resumed after Arena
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
3. **Keep rebuildable evidence.** Decode nested request and Payload strings,
   then retain only allowlisted draft fields and the relevant course. Compress
   with `payload_codec`. Never retain entire course lists, inventory or raw
   diagnostics. `log_sanitize.scrub_raw_log` alone misses escaped name fields.
   Test nested secrets and names. Deduplicate evidence across files and
   launches. A reset needs a catch-up boundary to keep old runs deleted.
4. **Structured rows, not a blob**: one row per card in a pack, one per pick. Later
   questions ("what did I pass", "how late did this card go") are queries.
5. **Catch up at launch.** After "Now ready to track", a daemon thread replays
   `Player-prev.log` and the historical portion of `Player.log` through the same
   draft reader. Respect the reset boundary. Deduplicate evidence before
   deriving rows. Replaying history never opens the overlay.
6. **Arena's numbers win.** The record is the course's `CurrentWins` / `CurrentLosses`
   when seen, else counted from the run's matches by the Bo1 game outcome or
   `match_results.match_outcome` once per Bo3. Prefer the completed course's
   `CardPool`, then the observed picks. Without either, show a submitted
   deck and sideboard as such. Added basics make it unreliable as a pool.
7. **History is shown honestly.** Group compatible older games into inferred
   runs (`source` `games`) and list unresolved matches separately. Show
   "Packs and picks were not recorded" when only games are available.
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

## Storage

All nullable where a value can be unknown. Readers check the tables exist; the dashboard
never creates them.

- `limited_runs`: `id` (the tracker's own), `kind`, `event_name` (Arena's raw id, as
  `matches.event_name` holds it; the label and set code come from `format_normalizer`,
  never stored), `arena_course_id`, `arena_draft_id`, `deck_id` (the course deck's Arena
  id), `started_at`, `drafted_at`, `ended_at`, `status` (`drafting` / `building` /
  `playing` / `finished`; NULL = unknown), `wins`, `losses`, `record_source` (`arena` /
  `games`), `source` (`live` / `catch_up` / `games`), `picks_expected`, `picks_seen`,
  `cards_per_pick` (when known), `created_at`, `updated_at`. Count pick
  positions separately from cards. Keep score observation time and coverage.
  Unique on `arena_course_id` and
  on `arena_draft_id` where not NULL.
- `limited_run_pack_cards`: `(run_id, pack_number, pick_number, position)` primary key,
  `arena_id`, `display_name`, `seen_at`. Numbers are stored from 1 whatever Arena writes.
  `position` preserves the order in the message. Flag unknown presentation order.
- `limited_run_picks`: `(run_id, pack_number, pick_number, slot)` primary key,
  `arena_id`, `display_name`, `picked_at`, `auto_pick`, `confidence`
  (pending, confirmed or conflicting). Require all four key
  fields. Merge multiple reports of a pick without duplicating slots or losing
  a second card. Treat outgoing requests as provisional until corroborated.
- `limited_run_earlier_cards`: (run_id, arena_id) with quantity for copies
  recovered without positions. Reconcile against known picks as more evidence
  arrives. No fabricated pick numbers or nullable composite keys.
- `limited_run_pool`: `(run_id, arena_id)` primary key, `display_name`, `quantity`.
- `limited_run_deck_cards` keyed by run, observation, deck zone and Arena ID,
  with name and quantity. Retain the newest confirmed registration separately
  from pending requests and post-board lists. A sideboard alone cannot prove
  the contents of the opened pool.
- `limited_run_matches`: `match_id` primary key, `run_id`, `linked_by` (`course` /
  `deck_id`), with inferred links marked. Unresolved matches have no link.
- `limited_run_raw` with a unique observation key, `run_id` (nullable until
  linked), `seq`, `logged_at`, `kind`, source and filtered compressed payload.

Names follow the existing card tables: `display_name` from the card database at capture,
"Card #N" when unknown. Extend label repair to the new tables. Each captured card
also gets its `cards` row (`analytics_persistence.upsert_card`) so colours, cost and type
are there for cards never played in a game; the colour, mana and stats backfills run
after a draft completes as they do after a game.

Follow the [migration and lifecycle checks](DRAFT_BUILD.md#migration-and-lifecycle-checks)
in the same change. Use migration 50 for runs, a new highest migration for
`limited_capture_state` and both in the baseline. Maintain a revision for
draft readers. Use a dedicated match-only delete path, explicit `merge_runs`
in `backup.merge_snapshot_into` and orphan checks in `db_audit`.

## Capture (Stage 1)

- `draft_log.py`, pure: `parse(entry) -> list[DraftEvent]`. An entry can
  give both pack and pick or multiple courses. Handle nested JSON, both
  spellings of event keys and timestamped continuation lines.
  Tolerant by rule: field-name variants accepted, a missing field leaves a value None, a
  bad line returns an empty list and never raises. Typed events: `PackShown`, `PickMade`,
  `DraftFinished`, `CourseSeen`, `DeckSubmitted`, `RunEnded`.
- `draft_capture.py` tracks multiple courses and drafts by ID. A background
  worker with its own connection saves filtered evidence and derived changes
  together under `game_derived.WRITE_LOCK`. Older
  catch-up observations can fill gaps but cannot roll back live state or
  open the overlay. Handle concurrent courses and partial log writes.
- Frame draft messages before the per-poll buffer flush. A check in
  `_process_new_events` alone loses split entries. Keep the cheap marker
  check and benchmark against the same archived session before and after.
- `capture_log(conn, path)` for the launch catch-up (Decision 5), started beside the
  `game_derived` backfill and stopped from the same `finally`.
- A pick with no pack, a pack with no pick, a draft abandoned half way and a run with no
  games are all valid stored states, never errors.

## Runs, games and history (Stage 2)

- Extend `format_normalizer` to recognize `PickTwoDraft_OM1_20250923`
  and resolve event set and queue separately. Preserve the raw name.
  Unmapped formats keep their history without borrowing another queue's ratings.
- `limited_runs.py` prefers a verified course link. Within the exact raw
  event, a unique compatible nonzero player deck ID supports an inferred
  link. Time alone never links a match. Reconcile after game save and on
  later evidence, under `WRITE_LOCK`. A failure never costs the game.
- History pass (a daemon thread with a `maintenance_state` watermark by `games.rowid`,
  batches of 50): group limited games by event name and a known, nonzero
  player deck id into `source` `games` runs. Never join ambiguous runs by time alone.
  Keep unmatched games grouped by match until stronger evidence arrives.
- Use the newest confirmed registered list for run colors and deck display.
  Use `game_derived.deck_colors` for a matching game or `score_deck_colors`
  on the confirmed list. Post-board changes stay with their games.

## Routes (Stage 3)

Both read-only, through `cached_response`, id lists through `_in_chunks`. No display
name of either player is in either payload.

- `GET /api/drafts?kind=&set=&days=|since=&until=&cursor=` returns
  `{ready, runs, unresolved, sets, totals, next_cursor}`. Filter by local
  start day, using the earliest known activity when marked estimated.
  Totals cover all matching runs before pagination. A run includes
  `id`, `kind`, `label` ("Premier Draft"), `set`, `started_at`, `colors`, `wins`,
  `losses`, `status`, `games`, `picks` (`full` / `partial` / `none`), `trophy` (true at
  verified completion with the event's full wins, null when unknown),
  link confidence, score source and coverage. Return unresolved games
  separately. Totals carry counts and exclusions for each statistic.
  `ready: false` and empty lists without the tables.
- `GET /api/draft?id=` (404 for an unknown id): the list row plus
  - `packs`: `[{pack, picks: [{pick, seen_at, cards: [{arena_id, name, mana_cost, colors,
    type, image, print, picked, in_deck}], picked: [...], seconds_remaining,
    auto_pick, pool_before, coverage}]}]`. `in_deck` is `main` / `left_out` /
    null. Use counts when copies cannot be distinguished.
    `image` is a local cards.scryfall.io url from `card_art.card_images`; `print`
    (`set/number`) is sent for a card the id cache misses, as replays do.
  - `earlier_picks` (picks with no position), `pool`, and `wheel` when it can be worked
    out (Stage 6).
  - `deck`: `main` and `left_out` rows (`name`, `quantity`, `mana_cost`, `type`,
    `picked_at` listing known positions without assigning ambiguous copies),
    `card_info` as the Deck Manager's dialogs take it, `curve`, `colors`,
    `lands`, and `arena_export` (the text
    Copy Arena Deck gives). With only a submitted list, label the other
    pile Sideboard. Reserve Left out for a known pool and verified list.
  - `games`: All Games rows (`_GAME_LIST_COLUMNS`, `_finish_game_list_rows`) with the
    match's `match_result`, newest first. Project only the needed fields.
    The shared SQL includes `opponent_name`, which must be omitted here.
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
    a card that ended in the deck when known. A line gives "Pack 2, pick 4 · 11 cards".
    Time remaining on a pick is never presented as time spent.
  - "Your pool so far": the picks before this one as compact card stacks, which grow by
    the confirmed copies at each step, with a colour-count bar above them.
    Label incomplete pools and exclude cards whose presence then is unknown.
  - Left and right arrows step a pick, up and down a pack; the address follows with
    `location.replace`, so Back leaves the page.
- **Deck tab**: the main deck as full-size card stacks, unambiguous cards with a pick tag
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

0. **Evidence.** Start now with synthetic examples based on the
   [public fixtures](17lands.md). Validate each format independently with
   Detailed Logs on when the player next plays it. A Quick Draft is a useful
   first check for pause and resume. Capture a Premier Draft normally without
   interrupting the timer, and a Sealed pool when available. Archive current
   and previous logs before rotation. Keep originals private. Record verified
   shapes in `docs/MTGA_LOG_FORMAT.md` and anonymized fixtures in
   `tests/fixtures/drafts/`. Test rare formats as their logs become available.
1. **Capture**: migration 50 and the baseline, `draft_log.py`, `draft_capture.py`, the
   gate, the launch catch-up, reset / merge / fingerprint / audit. Tests: each shape and
   its variants, replaying a log twice changes nothing, a resumed draft, a pick with no
   pack, a failing consumer never stops `_process_new_events`, and the
   `replay_capture_baseline` console output is byte-identical.
2. **Runs and history**: `limited_runs.py`, the link at game end, the history pass.
   Tests on a database built from fixtures; on a copy of a real database the 24 existing
   limited games must meet the [historical check](DRAFT_BUILD.md#historical-acceptance-case).
3. **Routes**: both endpoints, the payload dump entries and the scaling test.
   `dashboard_payloads.py diff` on every existing page must print `0 differ`.
4. **Mock, before any page code.** A static page in the dashboard's own styles from a
   real captured run (until one exists, the submitted Sealed list plus picks
   marked as made up): list, Picks with the strip and the pool as card stacks, Deck as
   card stacks, Games, both themes, at 1440 and
   900 px wide and 800 px tall. The maintainer picks `--draft` and approves the look
   here; a plain table of picks is not an acceptable Picks tab.
5. **The page**: routes, the tile, the three tabs, every state above, the cross links.
   vitest, `tsc -b`, lint, build; headless Chrome and Firefox at 1440×800 and 900 px in
   both themes on a database copy.
6. **The wheel, deferred.** Require verified pod and passing rules and a
   unique compatible returning pack. Compare quantities after the player's
   own picks. Mark inferred differences. Omit on ambiguity, missing evidence
   or bot drafts. A subset alone cannot identify a pack.
7. **Docs**: `docs/DRAFTS.md` as the reference, the README, `CHANGELOG.md`, the Reset
   page's lists, `AGENTS.md` (modules, tables, invariants), and this plan cut down to
   what is left.

## Invariants to add to AGENTS.md when built

- Draft capture never blocks tracking, game end or launch, and is independent of which
  game modes are saved.
- A stored pack, pick or pool is only what Arena wrote. A pick position that was not
  seen is stored as unknown, and a run without picks says so.
- Replaying a log never changes a stored run.
- Only decoded, allowlisted evidence is archived. Never store raw log lines.
- A reset deletes runs with the games; a backup carries them; a merge keeps the local
  run.

## Not checked

No full local draft log has been validated, no query has been timed, and no
layout exists yet.
