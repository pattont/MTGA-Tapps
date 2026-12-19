# Draft and Limited build checklist

Reviewed 2026-12-19. Proposed implementation and acceptance tests. No runtime changes yet.
Read with [the page and storage plan](DRAFTS.md), [17Lands evidence](17lands.md)
and [ratings and contributions](DRAFT_DATA.md).

**First deliverable** — replay invented Arena fragments through the real file reader
into a disposable database. Compare the saved run and the sequence of states available
to an overlay with expected snapshots after each poll. Only then wire capture into
the running tracker. Build history independently of the overlay, ratings and upload.

| Order | Deliverable | Ready to move on when |
| --- | --- | --- |
| 1 | Offline reader and evidence fixtures | Splits, duplication and rotation produce the expected observations without raw diagnostics |
| 2 | Storage, reconciliation, recovery and match links | Live and replay converge, the 24-game check below passes, reset, merge and deletion work |
| 3 | Read APIs, approved mock, history UI | Coverage, unknowns and partial results are visible, existing pages pass regression checks |
| 4 | Format validation | Only the capabilities observed on current Arena logs are enabled per queue |
| Independent | Public statistics builder | Two licensed datasets pass arithmetic, mapping and publication checks before app integration |
| Independent | Overlay preview and contribution simulator | Fixtures only. See separate release criteria below |

## 1. Don't lose the entry between polls

A scratch-file check against `MTGALogParser.read_new_entries` reproduced both
failures below. The intact messages parsed. Splitting the append between calls
left no usable JSON. The complete notification also routes as `unknown`,
which can send the body to diagnostics in `_process_new_events`.

- Write `[UnityCrossThreadLogger]Draft.Notify {"draftId":"x","SelfPack":1,"SelfPick":2,"PackCards":"1,2,3"}`
  with a trailing newline. Poll after 57 characters, then after the rest.
- Write a timestamped logger header, then `<== BotDraftDraftStatus(x)` on a
  second line. Poll. Append `{"DraftStatus":"PickNext","PackNumber":0,"PickNumber":1,"DraftPack":["2"]}`
  on a third line and poll again.

`log_parser.py` flushes `LineBuffer` at each poll. A handler receiving only
those flushed entries has already lost context. Add a bounded draft reader at
the physical input boundary, before that flush. Keep the existing GRE path
and Deck Manager consumers intact. Reuse the same draft framing for catch-up.

- Preserve an incomplete line, UTF-8 sequence, response header and nested JSON
  across reads. Bound bytes, nesting and queued entries. On overflow or malformed
  input recover at the next header and count a gap. No partial guesses.
- Detect replacement even at equal or greater file size. Never join fragments
  from different files. At `tracker_runtime.run`'s `reset_position()`, capture
  file identity and end position consistently. Replay the previous file and
  the current file up to that boundary as history. Bridge a split there once,
  treating the spanning message as historical. New complete messages can go live.
- Route draft markers and fragments away from unknown-body diagnostics and raw
  game archives. Preserve existing deck and course handling. Test nested names,
  account fields, tokens and unrelated courses with sentinels. Check stored
  rows, decompressed evidence, logs and HTTP responses for leaks.
- Parameterize every byte split, including CRLF, a missing final newline, several
  events per poll, unrelated GRE traffic, a truncated file and a replacement.
  Repeat with catch-up finishing last, worker failure, a locked database and
  a second launch. No phantom packs, lost complete picks or duplicated copies.
  Keep live processing nonblocking. Measure startup, steady throughput and
  pick-to-payload latency separately on the same input before and after.

## 2. Reconcile facts before drawing anything

Keep the filtered observations and their provenance. Derive the following
views deterministically, independent of the order in which workers finish.

| Observation | History | Live display |
| --- | --- | --- |
| Fresh notification or Quick `PickNext` | Save ordered pack with multiplicities | Show only while current and unambiguous |
| Pick request | Pending choice by draft, pack, pick and slot | Clear pack immediately, wait for new evidence |
| Business event or accepted result | Reconcile pack and evidenced picks, flag discrepancies | Never reopen a pack from a retrospective record |
| Resumed pool | Subtract already confirmed quantities covered by that snapshot | Earlier unknown positions stay unknown |
| Completion with both IDs | Join provisional draft and course atomically | Clear pack and end drafting |
| Course list or deck submission | Update only matching runs, keep outgoing lists provisional | No focus change from a background refresh |
| Prize claim, exit or disconnect | Only verified terminal evidence finishes a run | Hide, await fresh evidence |

Normalize numbering per message type. Test Quick 0/0 → 1/1 and human 1/1 → 1/1.
Preserve unknown bases until verified. Keep an observation key independent of
file path, offset and ingestion time, using stable event IDs where available
or canonical fields including position, quantities and source time. Retain
legitimate repeated states. A missing identity stays unresolved. Neither a
replay nor a duplicate notification changes revision or reopens a picked pack.

One reported pick plus a two-card request confirms only the overlapping
multiplicity. A later authoritative result can replace a requested card on
timeout. Equal-strength contradictions stay flagged and excluded from totals.
For two identical cards offered with one taken, mark one copy by count without
claiming which physical copy. Never attach a specific pick to a deck slot when
several copies fit. Preserve pack order only where the log provides it.

Test two concurrent courses, two entries into the same event, a changed deck
ID, a reused ID, a switch of Arena account, a stale snapshot after completion
and a course that disappears. Clear transient context on account change.
Never bridge ambiguous accounts. A newer course can fill gaps in a provisional
run. Remap every child row and link in one transaction and preserve existing
detail links through a stable surviving ID or redirect.

### Historical acceptance case

Read-only review of the source database on 2026-12-19, schema maximum 53.
Recreate with invented IDs and cards in tests. Use a copy for integration checks.

| Queue | Games | Expected interpretation |
| --- | ---: | --- |
| Premier Draft MSH | 8 | One inferred deck group, seven wins and one loss |
| Sealed MSH | 6 | Two different deck groups, three losses each |
| Traditional Draft MSH | 2 | One deck group, two game losses, match record unknown |
| Traditional Sealed MSH | 4 | Two deck groups, four game losses, match record unknown |
| Sealed TRK | 4 | Three losses on one valid ID and one win with an all-zero ID |

The 20 MSH games lack submitted lists and raw match IDs. The six Traditional
rows each say game 1 and best-of-one despite their best-of-three queues.
Keep those six game results. Do not manufacture matches, settle them from
elapsed time or rewrite the original rows. The four TRK games span two
tracker sessions within 32 minutes and match exactly on zone, Arena ID and
quantity across 40 main and 56 sideboard cards. Show the zero-ID game as
a possible link to the unique matching group. Leave it unassigned by default.

**Pass** — 24 games shown once each, seven inferred groups and one unresolved
game, no invented picks, pools, final records or trophies. Deliberately add
another identical list and verify even the suggested link disappears.

For current runs prefer explicit course evidence. Otherwise require one
compatible candidate within the same raw event and a valid deck ID with no
contradictory evidence. Show inferred links as such. A time window can exclude
a candidate. It cannot establish a link. A match belongs to at most one run.

Keep the latest authoritative course score with its observation time and
show linked results separately when newer, incomplete or inconsistent.
Never add the two. Without a course score count decided Bo1 games and resolved
Bo3 matches once, using `match_results.match_outcome` on trustworthy groupings.
Re-read late results, including concessions during sideboarding. Separate
game and match records. Report totals with their denominators and exclusions.
Only complete, resolved runs with known rules qualify for final averages and
trophies. Unknown is distinct from zero.

### Migration and lifecycle checks

- Use reserved migration 50 and the schema baseline. Test a fresh database,
  an older one and one already through 53 with 50 absent. The migration loop
  checks missing versions. Backup compatibility compares the **maximum**.
  Add the capture state and revision in a new highest migration in the same
  release (54 if still free). Verify older builds flag newer backups. Document
  that opening the live file in older builds can still bypass run maintenance.
- Put run data in `RESET_TABLES`. Keep a separate database-local
  `limited_capture_state` singleton in `RESET_KEPT_TABLES` for revision,
  reset generation, cutoff and file boundaries. Advance it within reset,
  clear live state, discard old queued writes and invalidate all readers.
  `maintenance_state` is cleared during reset and merge. Test relaunch with
  the same logs, rotation to previous, an unavailable log at reset and a
  resumed draft. Skip uncertain pre-reset history. A new live event can begin
  partial history. Keep no old cards or personal data in the boundary.
- Put these tables in `MERGE_SKIP_TABLES`. Merge runs explicitly after games,
  resolving local IDs by strong evidence. Union compatible observations,
  preserve local conflicts for review and skip missing or tombstoned matches.
  Merge twice with no change. Never import another installation's live state,
  cutoff or cursor. Test full restore separately, including an older backup,
  loss counts for drafts without games, and clearing transient state.
- `game_delete.MATCH_TABLES` requires a nullable `game_id`. Add a separate
  match-only link deletion using `temp.gd_matches` before deleting emptied
  matches. Update schema coverage in `tests/test_game_delete.py`. Preserve
  independently captured drafts, remove empty games-only groups and recompute
  derived totals. Verify reset, audit, repair, merge and individual deletion.

## 3. Read paths and displays

- Use the selected database throughout. Paginate lists with deterministic ties.
  Chunk SQL IDs. Invalidate on committed run revision, late results, relevant
  metadata repairs, settings, ratings generation and local date boundaries.
  Test two updates in one second, including from a separate dashboard process.
  Avoid invalidating unrelated pages on every pick.
- Make a mock including a missing pack, two picks, duplicate cards, incomplete
  Bo3, no ratings, Sealed with only a submitted list and a missing image.
  Keep the existing mock approval step. Avoid leaking an opponent name via
  reused columns, notes or tooltips. Check direct links, keyboard navigation,
  themes, colorblind mode and no horizontal overflow.
- Check the full Python suite and replay baseline, the scaled database and
  before/after payload dumps on copies. Require zero differences on unchanged
  routes. Review intentional fields separately. Run dashboard Vitest, TypeScript,
  lint and production build. Run the overlay frontend tests, build, Rust tests
  and fixture screenshots when touching it. Follow [project commands](../../AGENTS.md).

### Overlay preview

Use the existing deck poller. Opt the desktop view into draft data explicitly,
keeping ordinary Stream Kit responses unchanged. Publish a small expiring
snapshot on change, scoped to the selected database and current tracker
session. The idle heartbeat cannot establish pack freshness. Check expiry
before returning a 304 and hide expired cards locally even if requests hang.

`overlay/src/poll.ts` polls every 300 ms in games, 2 s idle and 10 s offline.
Use active polling while drafting or awaiting the next pack. Measure first
pack latency separately from subsequent updates. End preview on real draft
activity including a 304. Test idle → pack → submitted → waiting → next pack
→ deck building → game → results. A real game takes precedence. Never show
the last game's frozen deck, opponent, sideboard plan or bookmark in a draft.
Respect deck disabled, opponent-only, both bar styles, pinning, click-through,
short screens, accessibility and reconnect. Restore the existing layout on exit.
No per-pick network access, automation or stream broadcast of draft choices.

## 4. Validate by capability before release

Track evidence per platform, Arena build, raw event, Detailed Logs setting and
date. Keep original logs private. Use small scrubbed examples for regression
tests. Compare against an independent manual record of visible cards, choices,
pool, submission and result. A retrospective log alone cannot prove when
the pack appeared on screen.

| Case | What must agree |
| --- | --- |
| Quick | Initial pack, pause, resume, prior quantities, next pick, final pool |
| Premier | First pack separately, later packs before submission, last pick, timed picks if naturally observed |
| Traditional | Draft and course link, submitted list, game 2 swaps, one match result, final course score |
| Sealed and Traditional Sealed | Actual opened pool, added basics, resubmission and match linkage, no invented packs |
| Pick-Two | Both slots, repeated copies, partial reports and pack transitions |
| Cube, Contender, Midweek and special events | Exact queue, rules, card pool, privacy and saved-game exclusions verified independently |

For each supported capability require exact card quantities and positions
where claimed, zero false live packs and no cross-run links on the validation
cases. Record observed versus expected counts and missing positions. If a
format lacks pre-pick evidence, keep retrospective capture and omit the live
pack. Avoid forcing timeouts or restarting Arena during a timed event.

[Wizards' event schedule](https://magic.wizards.com/en/news/mtg-arena/secrets-of-strixhaven-event-schedule)
documents four-player Pick-Two, eight-player Premier and variants of Sealed.
[The formats overview](https://magic.wizards.com/en/news/mtg-arena/state-of-the-formats-2026)
also distinguishes Contender and Cube. Store rules by verified event variant.
Never infer a universal pod size, trophy condition or rating population.
Before releasing real-time features, review [Wizards' terms, §2.2](https://company.wizards.com/en/legal/terms)
and applicable event rules for the actual behavior, including active dashboard
views. No specific authorization for live pick assistance was established.
Keep ratings and pick comparisons retrospective pending that review.

## Independent acceptance tests

- [Ratings](17lands.md#full-file-check) — reproduce exact counts for the
  pinned inputs, then verify a second set with a different header. Reject
  corrupt, truncated, duplicated or mismatched input. Simulate a failed
  publication and confirm the previous valid file and attribution remain.
  See [data plan](DRAFT_DATA.md) for download and release checks.
- **Contributions** — run a development-only fake worker with external
  networking blocked. Include pre-consent and post-disable lines, historical
  replay, a second client, token refusal, crash, timeout after acceptance
  and withdrawal. Assert exactly the expected synthetic fields, no backlog
  and no secrets in logs or backups. Inspect packaged artifacts for absence
  of production upload and credential entry. An approved protocol and a
  sanctioned end-to-end test are still required.
